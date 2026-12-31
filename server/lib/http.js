'use strict';

/**
 * @file server/lib/http.js
 * @description Cliente HTTP para APIs externas com timeout, User-Agent
 * identificável, verificação de status e parsing seguro de JSON.
 */

const config = require('../config');
const logger = require('./logger');

class ErroUpstream extends Error {
  constructor(
    mensagem,
    { status = 502, statusExterno = null, retryAfter = null, cancelado = false, causa = null } = {},
  ) {
    super(mensagem);
    this.name = 'ErroUpstream';
    this.status = status;
    this.statusExterno = statusExterno;
    this.retryAfter = retryAfter;
    this.cancelado = cancelado;
    this.causa = causa;
  }
}

/**
 * Executa um GET e devolve o JSON validado.
 * @param {string|URL} url
 * @param {{timeoutMs?:number, headers?:Object, signal?:AbortSignal|null}} [opcoes]
 * @returns {Promise<any>}
 */
async function buscarJson(
  url,
  { timeoutMs = config.upstreamTimeoutMs, headers = {}, signal = null } = {},
) {
  let resposta;
  const sinalCombinado = signal
    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
    : AbortSignal.timeout(timeoutMs);

  try {
    resposta = await fetch(url, {
      signal: sinalCombinado,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        'User-Agent': config.userAgent,
        ...headers,
      },
    });
  } catch (erro) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
        causa: erro,
      });
    }
    const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
    throw new ErroUpstream(
      expirou
        ? 'O serviço externo excedeu o tempo limite.'
        : 'Falha de rede ao acessar o serviço externo.',
      { status: expirou ? 504 : 502, causa: erro },
    );
  }

  if (!resposta.ok) {
    throw new ErroUpstream('O serviço externo retornou um erro.', {
      status: resposta.status === 429 ? 503 : 502,
      statusExterno: resposta.status,
      retryAfter: resposta.headers?.get?.('retry-after') ?? null,
    });
  }

  const texto = await resposta.text();
  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new ErroUpstream('O serviço externo devolveu uma resposta inválida.', {
      status: 502,
      causa: erro,
    });
  }
}

/**
 * Encapsula handlers assíncronos para que rejeições cheguem ao middleware de erro
 * do Express 4 (que não faz isso automaticamente).
 * @param {Function} handler
 * @returns {Function}
 */
function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/**
 * Responde ao cliente preservando a natureza do erro (4xx do próprio cliente,
 * 502/503/504 para falhas do upstream).
 */
function responderErroUpstream(res, erro, contexto) {
  const status = erro instanceof ErroUpstream ? erro.status : 500;

  if (status >= 500) {
    logger.error('Upstream request failed', {
      context: contexto,
      status,
      upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
      error: erro.message,
    });
  }

  const corpo = { erro: erro.message || 'Erro interno.' };
  if (erro instanceof ErroUpstream && erro.statusExterno) {
    corpo.upstream = erro.statusExterno;
  }
  if (erro instanceof ErroUpstream && erro.retryAfter) {
    res.set('Retry-After', String(erro.retryAfter));
  }

  res.status(status).json(corpo);
}

module.exports = { ErroUpstream, asyncHandler, buscarJson, responderErroUpstream };
