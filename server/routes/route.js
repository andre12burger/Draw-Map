'use strict';

/**
 * @file server/routes/route.js
 * @description Rotas de roteamento (`GET /api/rota` e `POST /api/route-points`)
 * com proxy BRouter, failover automático (BRouter espelho + OSRM FOSSGIS),
 * cooldown temporário para provedores lentos/falhos, cancelamento quando o
 * cliente desconecta, allowlist de perfis e cache TTL de 1 h.
 */

const express = require('express');
const config = require('../config');
const CacheTTL = require('../lib/cache');
const geo = require('../lib/geo');
const logger = require('../lib/logger');
const { ErroUpstream, asyncHandler, buscarJson, responderErroUpstream } = require('../lib/http');
const {
  validarLonLats,
  normalizarPerfil,
  validarPontosRota,
  mapearPerfilRota,
  MAX_METROS_POR_PERNA,
} = require('../lib/validators');

const cache = new CacheTTL({ ttlMs: config.routeCacheTtlMs, maxEntradas: 500 });
const cachePontos = new CacheTTL({ ttlMs: config.routeCacheTtlMs, maxEntradas: 500 });

const TIMEOUT_PERNA_MS = 8_000;
const TIMEOUT_TOTAL_MS = 25_000;
const TIMEOUT_COM_FALLBACK_MS = 4_000;
const COOLDOWN_PROVEDOR_MS = 60_000;

/**
 * Cria um AbortSignal que aborta somente se o cliente fechar a conexão antes
 * do término da resposta (evita requisições órfãs no upstream).
 * @param {import('express').Response} res
 * @returns {AbortSignal}
 */
function criarSinalCliente(res) {
  const controlador = new AbortController();
  const aoFechar = () => {
    if (!res.writableEnded) controlador.abort();
  };
  const limpar = () => res.off('close', aoFechar);
  res.once('close', aoFechar);
  res.once('finish', limpar);
  return controlador.signal;
}

/**
 * Constrói a lista ordenada de provedores de roteamento a partir da config.
 * @returns {Array<{id:string, tipo:'brouter'|'osrm', baseUrl:string}>}
 */
function construirProvedores() {
  const provedores = [];

  if (config.brouterUrl) {
    provedores.push({ id: 'brouter', tipo: 'brouter', baseUrl: config.brouterUrl });
  }

  for (const url of config.brouterFallbackUrls || []) {
    if (url && url !== config.brouterUrl) {
      provedores.push({ id: 'brouter-fallback', tipo: 'brouter', baseUrl: url });
    }
  }

  if (config.osrmFallbackUrl) {
    provedores.push({ id: 'osrm-fallback', tipo: 'osrm', baseUrl: config.osrmFallbackUrl });
  }

  return provedores;
}

/**
 * Converte a resposta GeoJSON do OSRM (FOSSGIS) para o formato FeatureCollection
 * compatível com o BRouter.
 * @param {any} dados
 * @returns {Object}
 */
function converterOsrmParaGeoJson(dados) {
  if (dados?.code === 'NoRoute' || dados?.code === 'NoSegment') {
    throw new ErroUpstream('Nenhuma rota foi encontrada para os pontos informados.', {
      status: 422,
    });
  }

  const rota = dados?.routes?.[0];
  const coordenadas = rota?.geometry?.coordinates;
  if (dados?.code !== 'Ok' || !Array.isArray(coordenadas) || coordenadas.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }

  const distancia = Number(rota.distance);
  const duracao = Number(rota.duration);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          creator: 'OSRM-fallback',
          'track-length': String(
            Number.isFinite(distancia) && distancia > 0 ? Math.round(distancia) : 0,
          ),
          'total-time': String(Number.isFinite(duracao) && duracao > 0 ? Math.round(duracao) : 0),
        },
        geometry: {
          type: 'LineString',
          coordinates: coordenadas,
        },
      },
    ],
  };
}

/**
 * Monta a URL do provedor para `lonlats` (`lon,lat|lon,lat|...`) e `perfil`.
 * @param {{tipo:'brouter'|'osrm', baseUrl:string}} provedor
 * @param {string} lonlats
 * @param {string} perfil
 * @returns {URL}
 */
function montarUrlProvedor(provedor, lonlats, perfil) {
  if (provedor.tipo === 'osrm') {
    const modoOsrm = perfil === 'fastbike' || perfil === 'trekking' ? 'bike' : 'foot';
    const baseLimpa = provedor.baseUrl.replace(/\/+$/, '');
    const coordenadas = lonlats.replace(/\|/g, ';');
    const url = new URL(`${baseLimpa}/routed-${modoOsrm}/route/v1/${modoOsrm}/${coordenadas}`);
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    return url;
  }

  const url = new URL(provedor.baseUrl);
  url.searchParams.set('lonlats', lonlats);
  url.searchParams.set('profile', perfil);
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('alternativeidx', '0');
  return url;
}

/**
 * Ordena os provedores colocando fora de cooldown primeiro (fail-open se todos
 * estiverem em cooldown).
 * @param {Array<{id:string, tipo:'brouter'|'osrm', baseUrl:string}>} provedores
 * @param {Map<string, number>} cooldownAte
 * @param {number} agora
 */
function ordenarProvedores(provedores, cooldownAte, agora) {
  const saudaveis = [];
  const emCooldown = [];

  for (const provedor of provedores) {
    const expira = cooldownAte.get(provedor.baseUrl) ?? 0;
    if (expira > agora) emCooldown.push(provedor);
    else saudaveis.push(provedor);
  }

  return saudaveis.concat(emCooldown);
}

/**
 * Decide se um erro do upstream não deve acionar failover (erro de entrada /
 * ponto não roteável, ou cancelamento pelo cliente).
 * @param {unknown} erro
 * @returns {boolean}
 */
function erroSemFailover(erro) {
  if (!(erro instanceof ErroUpstream)) return false;
  if (erro.cancelado) return true;
  if (erro.status === 422) return true;
  const statusExterno = Number(erro.statusExterno);
  return (
    Number.isFinite(statusExterno) &&
    statusExterno >= 400 &&
    statusExterno < 500 &&
    statusExterno !== 404 &&
    statusExterno !== 429
  );
}

/**
 * Consulta o provedor primário com failover automático para espelhos BRouter e
 * OSRM FOSSGIS, respeitando o orçamento de tempo e colocando provedores lentos
 * em cooldown temporário.
 */
async function buscarGeoJsonRota({
  lonlats,
  perfil,
  timeoutMs,
  signal,
  provedores,
  cooldownAte,
  contexto,
}) {
  const inicio = Date.now();
  const fila = ordenarProvedores(provedores, cooldownAte, inicio);
  let ultimoErro = null;

  for (let i = 0; i < fila.length; i += 1) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
      });
    }

    const provedor = fila[i];
    const restante = timeoutMs - (Date.now() - inicio);
    if (restante <= 0) {
      throw (
        ultimoErro ?? new ErroUpstream('O serviço externo excedeu o tempo limite.', { status: 504 })
      );
    }

    const temProximo = i < fila.length - 1;
    const timeoutTentativa = temProximo ? Math.min(TIMEOUT_COM_FALLBACK_MS, restante) : restante;

    try {
      const url = montarUrlProvedor(provedor, lonlats, perfil);
      const bruto = await buscarJson(url, { timeoutMs: timeoutTentativa, signal });
      const dados = provedor.tipo === 'osrm' ? converterOsrmParaGeoJson(bruto) : bruto;

      if (!dados || !Array.isArray(dados.features) || dados.features.length === 0) {
        throw new ErroUpstream('Nenhuma rota foi encontrada para os pontos informados.', {
          status: 422,
        });
      }

      const geometria = dados.features[0]?.geometry?.coordinates;
      if (!Array.isArray(geometria) || geometria.length < 2) {
        throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
      }

      cooldownAte.delete(provedor.baseUrl);
      return { dados, provider: provedor.id };
    } catch (erro) {
      if (erroSemFailover(erro)) throw erro;

      ultimoErro = erro;
      cooldownAte.set(provedor.baseUrl, Date.now() + COOLDOWN_PROVEDOR_MS);

      if (temProximo) {
        logger.warn('Routing provider failed, trying fallback', {
          context: contexto,
          provider: provedor.id,
          nextProvider: fila[i + 1].id,
          status: erro instanceof ErroUpstream ? erro.status : 500,
          upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
          error: erro.message,
        });
      }
    }
  }

  throw (
    ultimoErro ?? new ErroUpstream('Nenhum provedor de roteamento disponível.', { status: 502 })
  );
}

/**
 * Chave de cache estável (5 casas decimais ≈ 1 m) por perfil e sequência de pontos.
 * @param {string} perfil
 * @param {Array<[number, number]>} pontos
 * @returns {string}
 */
function chaveCachePontos(perfil, pontos) {
  return `${perfil}|${pontos.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(';')}`;
}

/**
 * Extrai coordenadas `[lat, lng]`, distância e duração de uma resposta GeoJSON
 * do BRouter (`track-length`/`total-time`), com fallback para Haversine.
 * @param {any} dados
 * @returns {{coordinates:Array<[number,number]>, distance:number, duration:number}}
 */
function extrairPerna(dados) {
  const feature = dados?.features?.[0];
  const coordenadas = feature?.geometry?.coordinates;

  if (!Array.isArray(coordenadas) || coordenadas.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }

  const pontos = coordenadas
    .map((coordenada) => [Number(coordenada?.[1]), Number(coordenada?.[0])])
    .filter((ponto) => geo.pontoValido(ponto));

  if (pontos.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }

  const propriedades = feature?.properties ?? {};
  const distancia = Number(propriedades['track-length']);
  const duracao = Number(propriedades['total-time']);

  return {
    coordinates: pontos,
    distance: Number.isFinite(distancia) && distancia > 0 ? distancia : geo.totalLength(pontos),
    duration: Number.isFinite(duracao) && duracao > 0 ? duracao : 0,
  };
}

/**
 * Roteia uma perna usando a cadeia de provedores com timeout próprio.
 */
async function rotearPerna(inicio, fim, perfil, timeoutMs, { signal, provedores, cooldownAte }) {
  const lonlats = `${inicio[1]},${inicio[0]}|${fim[1]},${fim[0]}`;

  try {
    const { dados } = await buscarGeoJsonRota({
      lonlats,
      perfil,
      timeoutMs,
      signal,
      provedores,
      cooldownAte,
      contexto: 'roteamento multi-ponto',
    });
    return extrairPerna(dados);
  } catch (erro) {
    if (
      erro instanceof ErroUpstream &&
      Number(erro.statusExterno) >= 400 &&
      Number(erro.statusExterno) < 500 &&
      Number(erro.statusExterno) !== 429
    ) {
      throw new ErroUpstream('O roteador não encontrou rota para uma das pernas.', {
        status: 422,
        statusExterno: erro.statusExterno,
        causa: erro,
      });
    }
    throw erro;
  }
}

function criarRotasRota() {
  const router = express.Router();
  const provedores = construirProvedores();
  const cooldownAte = new Map();

  /**
   * POST /api/route-points
   * Roteia 2–25 pontos (25 no máximo), validando cada perna (≤ 8000 m),
   * com cache em memória de 500 entradas e orçamento total de 25 s.
   * Corpo: `{ points: [[lat, lng], ...], profile?: 'bike' | 'foot' }`.
   */
  router.post(
    '/route-points',
    asyncHandler(async (req, res) => {
      const validacao = validarPontosRota(req.body?.points);
      if (!validacao.valido) {
        return res.status(400).json({ erro: validacao.erro });
      }

      const perfil = mapearPerfilRota(req.body?.profile ?? 'bike');
      if (!perfil) {
        return res.status(400).json({
          erro: 'Perfil inválido. Use "bike", "foot", "shortest", "trekking", "fastbike" ou "hiking-beta".',
        });
      }

      const pontos = validacao.valor;

      for (let i = 1; i < pontos.length; i += 1) {
        const distancia = geo.haversine(pontos[i - 1], pontos[i]);
        if (distancia > MAX_METROS_POR_PERNA) {
          return res.status(422).json({
            erro: `A perna ${i} tem ${Math.round(distancia)} m; o máximo permitido é ${MAX_METROS_POR_PERNA} m.`,
          });
        }
      }

      const chave = chaveCachePontos(perfil, pontos);
      const emCache = cachePontos.get(chave);
      if (emCache) {
        return res.set('X-Cache', 'HIT').set('Cache-Control', 'public, max-age=3600').json(emCache);
      }

      const inicioExecucao = Date.now();
      const CONCORRENCIA_PERNAS = 4;
      const signal = criarSinalCliente(res);

      try {
        const totalPernas = pontos.length - 1;
        const pernas = new Array(totalPernas);
        let proximoIndice = 0;

        async function executarWorker() {
          while (proximoIndice < totalPernas) {
            const indice = proximoIndice;
            proximoIndice += 1;

            const restante = TIMEOUT_TOTAL_MS - (Date.now() - inicioExecucao);
            if (restante <= 0) {
              throw new ErroUpstream('O roteamento excedeu o tempo limite total.', { status: 504 });
            }

            const inicioPerna = pontos[indice];
            const fimPerna = pontos[indice + 1];
            const chavePerna = `perna|${chaveCachePontos(perfil, [inicioPerna, fimPerna])}`;
            const pernaCache = cachePontos.get(chavePerna);

            if (pernaCache) {
              pernas[indice] = pernaCache;
              continue;
            }

            const resultado = await rotearPerna(
              inicioPerna,
              fimPerna,
              perfil,
              Math.min(TIMEOUT_PERNA_MS, restante),
              { signal, provedores, cooldownAte },
            );
            cachePontos.set(chavePerna, resultado);
            pernas[indice] = resultado;
          }
        }

        const workers = Array.from({ length: Math.min(CONCORRENCIA_PERNAS, totalPernas) }, () =>
          executarWorker(),
        );
        await Promise.all(workers);

        const ultima = pernas[pernas.length - 1];
        const resposta = {
          coordinates: pernas.reduce(
            (acumulado, perna, indice) =>
              acumulado.concat(indice === 0 ? perna.coordinates : perna.coordinates.slice(1)),
            [],
          ),
          distance_m: pernas.reduce((soma, perna) => soma + perna.distance, 0),
          duration_s: pernas.reduce((soma, perna) => soma + perna.duration, 0),
          snapped_waypoints: pernas
            .map((perna) => perna.coordinates[0])
            .concat([ultima.coordinates[ultima.coordinates.length - 1]]),
          legs: pernas.map((perna) => ({
            distance_m: Math.round(perna.distance),
            duration_s: Math.round(perna.duration),
          })),
          profile: perfil,
        };

        cachePontos.set(chave, resposta);

        return res
          .set('X-Cache', 'MISS')
          .set('Cache-Control', 'public, max-age=3600')
          .json(resposta);
      } catch (erro) {
        if (erro instanceof ErroUpstream && erro.cancelado) return;
        return responderErroUpstream(res, erro, 'roteamento multi-ponto');
      }
    }),
  );

  router.get(
    '/snap',
    asyncHandler(async (req, res) => {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (
        req.query.lat === undefined ||
        req.query.lng === undefined ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return res.status(400).json({ erro: 'Parâmetros "lat" e "lng" válidos são obrigatórios.' });
      }

      const perfil = normalizarPerfil(req.query.profile);
      const modoOsrm = perfil === 'fastbike' || perfil === 'trekking' ? 'bike' : 'foot';
      const chave = `snap:${modoOsrm}:${lat.toFixed(5)},${lng.toFixed(5)}`;
      const emCache = cache.get(chave);
      if (emCache) {
        return res
          .set('X-Cache', 'HIT')
          .set('X-Routing-Provider', 'osrm-nearest')
          .set('Cache-Control', 'public, max-age=3600')
          .json(emCache.dados);
      }

      if (!config.osrmFallbackUrl) {
        return res.status(503).json({ erro: 'Serviço de snap indisponível.' });
      }

      const baseLimpa = config.osrmFallbackUrl.replace(/\/+$/, '');
      const url = new URL(`${baseLimpa}/routed-${modoOsrm}/nearest/v1/${modoOsrm}/${lng},${lat}`);
      url.searchParams.set('number', '1');
      const signal = criarSinalCliente(res);

      try {
        const dados = await buscarJson(url, { timeoutMs: 4_000, signal });
        const loc = dados?.waypoints?.[0]?.location;
        if (dados?.code !== 'Ok' || !Array.isArray(loc) || loc.length < 2) {
          throw new ErroUpstream('Nenhum ponto de via próximo encontrado.', { status: 422 });
        }
        const ponto = {
          lat: Number(loc[1]),
          lng: Number(loc[0]),
          distance_m: Math.round(Number(dados.waypoints[0].distance) || 0),
        };
        cache.set(chave, { dados: ponto, provider: 'osrm-nearest' });
        return res
          .set('X-Cache', 'MISS')
          .set('X-Routing-Provider', 'osrm-nearest')
          .set('Cache-Control', 'public, max-age=3600')
          .json(ponto);
      } catch (erro) {
        if (erro instanceof ErroUpstream && erro.cancelado) return;
        return responderErroUpstream(res, erro, 'snap OSRM');
      }
    }),
  );

  router.get(
    '/rota',
    asyncHandler(async (req, res) => {
      const validacao = validarLonLats(req.query.lonlats);
      if (!validacao.valido) {
        return res.status(400).json({ erro: validacao.erro });
      }

      const perfil = normalizarPerfil(req.query.profile);
      const chave = `${perfil}:${validacao.valor}`;
      const emCache = cache.get(chave);

      if (emCache) {
        return res
          .set('X-Cache', 'HIT')
          .set('X-Routing-Provider', emCache.provider)
          .set('Cache-Control', 'public, max-age=3600')
          .json(emCache.dados);
      }

      const signal = criarSinalCliente(res);

      try {
        const resultado = await buscarGeoJsonRota({
          lonlats: validacao.valor,
          perfil,
          timeoutMs: config.upstreamTimeoutMs,
          signal,
          provedores,
          cooldownAte,
          contexto: 'roteamento',
        });

        cache.set(chave, resultado);

        return res
          .set('X-Cache', 'MISS')
          .set('X-Routing-Provider', resultado.provider)
          .set('Cache-Control', 'public, max-age=3600')
          .json(resultado.dados);
      } catch (erro) {
        if (erro instanceof ErroUpstream && erro.cancelado) return;
        return responderErroUpstream(res, erro, 'roteamento');
      }
    }),
  );

  return router;
}

module.exports = criarRotasRota;
