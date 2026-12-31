'use strict';

/**
 * @file server/routes/osm.js
 * @description Proxy cacheado do Overpass API para camadas de scouting:
 * - `GET /api/barriers?south=&west=&north=&east=` (rios, ferrovias, rodovias)
 * - `GET /api/roads?south=&west=&north=&east=` (grafo viário leve para snap local no lápis)
 */

const express = require('express');
const config = require('../config');
const CacheTTL = require('../lib/cache');
const logger = require('../lib/logger');
const { ErroUpstream, asyncHandler, responderErroUpstream } = require('../lib/http');

const MAX_BBOX_GRAUS = 0.25;
const TIMEOUT_OVERPASS_MS = config.upstreamTimeoutMs;
const TIMEOUT_OVERPASS_COM_FALLBACK_MS = 4_500;
const COOLDOWN_OVERPASS_MS = 60_000;
const TERRARIUM_BASE_URL = 'https://elevation-tiles-prod.s3.us-east-1.amazonaws.com/v2/terrarium';
const MAX_TERRAIN_ZOOM = 15;
const MAX_TERRAIN_BYTES = 512 * 1024;

const cacheBarreiras = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 100 });
const cacheRuas = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 60 });

function validarBbox(query) {
  const sRaw = query?.south;
  const wRaw = query?.west;
  const nRaw = query?.north;
  const eRaw = query?.east;
  const south = sRaw === '' || sRaw == null ? NaN : Number(sRaw);
  const west = wRaw === '' || wRaw == null ? NaN : Number(wRaw);
  const north = nRaw === '' || nRaw == null ? NaN : Number(nRaw);
  const east = eRaw === '' || eRaw == null ? NaN : Number(eRaw);

  if (
    !Number.isFinite(south) ||
    !Number.isFinite(west) ||
    !Number.isFinite(north) ||
    !Number.isFinite(east)
  ) {
    return { valido: false, erro: 'Parâmetros south, west, north e east são obrigatórios.' };
  }

  if (south < -90 || north > 90 || west < -180 || east > 180 || south >= north || west >= east) {
    return { valido: false, erro: 'Bounding box inválida.' };
  }

  if (north - south > MAX_BBOX_GRAUS || east - west > MAX_BBOX_GRAUS) {
    return {
      valido: false,
      erro: 'Área muito grande. Aproxime o zoom antes de carregar esta camada.',
    };
  }

  return {
    valido: true,
    bbox: `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`,
  };
}

function ordenarEndpoints(urls, cooldownAte, agora) {
  const saudaveis = [];
  const emCooldown = [];
  for (const url of urls) {
    if ((cooldownAte.get(url) ?? 0) > agora) emCooldown.push(url);
    else saudaveis.push(url);
  }
  return saudaveis.concat(emCooldown);
}

async function consultarEndpointOverpass(endpoint, consulta, timeoutMs) {
  let resposta;
  try {
    resposta = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': config.userAgent,
      },
      body: new URLSearchParams({ data: consulta }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (erro) {
    const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
    throw new ErroUpstream(
      expirou ? 'Overpass API excedeu o tempo limite.' : 'Falha de rede ao acessar a Overpass API.',
      { status: expirou ? 504 : 502, causa: erro },
    );
  }

  if (!resposta.ok) {
    const retryAfter =
      resposta.status === 429 ? (resposta.headers?.get?.('retry-after') ?? null) : null;
    throw new ErroUpstream('Overpass API indisponível no momento.', {
      status: resposta.status === 429 ? 503 : 502,
      statusExterno: resposta.status,
      retryAfter,
    });
  }

  const texto = await resposta.text();
  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new ErroUpstream('Overpass API devolveu uma resposta inválida.', {
      status: 502,
      causa: erro,
    });
  }
}

async function consultarOverpass(consulta, endpoints, cooldownAte, contexto) {
  const inicio = Date.now();
  const fila = ordenarEndpoints(endpoints, cooldownAte, inicio);
  let ultimoErro = null;

  for (let i = 0; i < fila.length; i += 1) {
    const endpoint = fila[i];
    const restante = TIMEOUT_OVERPASS_MS - (Date.now() - inicio);
    if (restante <= 0) {
      throw ultimoErro ?? new ErroUpstream('Overpass API excedeu o tempo limite.', { status: 504 });
    }
    const temProximo = i < fila.length - 1;
    const timeoutTentativa = temProximo
      ? Math.min(TIMEOUT_OVERPASS_COM_FALLBACK_MS, restante)
      : restante;

    try {
      const dados = await consultarEndpointOverpass(endpoint, consulta, timeoutTentativa);
      cooldownAte.delete(endpoint);
      return dados;
    } catch (erro) {
      ultimoErro = erro;
      cooldownAte.set(endpoint, Date.now() + COOLDOWN_OVERPASS_MS);
      if (temProximo) {
        logger.warn('Overpass endpoint failed, trying fallback', {
          context: contexto,
          endpoint,
          nextEndpoint: fila[i + 1],
          status: erro instanceof ErroUpstream ? erro.status : 500,
          upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
          error: erro.message,
        });
      }
    }
  }

  throw ultimoErro ?? new ErroUpstream('Overpass API indisponível no momento.', { status: 502 });
}

function extrairGeometrias(dados) {
  const elementos = Array.isArray(dados?.elements) ? dados.elements : [];
  const linhas = [];

  for (const el of elementos) {
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const coords = el.geometry
      .map((p) => [Number(p.lat), Number(p.lon)])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
    if (coords.length < 2) continue;

    const item = {
      tipo: el.tags?.waterway
        ? 'waterway'
        : el.tags?.railway
          ? 'railway'
          : el.tags?.highway || 'road',
      coords,
    };
    if (Array.isArray(el.nodes) && el.nodes.length === coords.length) {
      item.nodes = el.nodes.map((n) => String(n));
    }
    linhas.push(item);
  }

  return linhas;
}

function criarRotasOsm() {
  const router = express.Router();
  const endpoints = [config.overpassUrl, ...(config.overpassFallbackUrls || [])].filter(Boolean);
  const cooldownAte = new Map();

  router.get(
    '/barriers',
    asyncHandler(async (req, res) => {
      const validacao = validarBbox(req.query);
      if (!validacao.valido) return res.status(400).json({ erro: validacao.erro });

      const emCache = cacheBarreiras.get(validacao.bbox);
      if (emCache) {
        return res.set('X-Cache', 'HIT').set('Cache-Control', 'public, max-age=1800').json(emCache);
      }

      const query = `[out:json][timeout:10];(
        way["waterway"~"river|canal"](${validacao.bbox});
        way["railway"~"rail|subway|light_rail"](${validacao.bbox});
        way["highway"~"motorway|trunk"](${validacao.bbox});
      );out geom 250;`;

      try {
        const dados = await consultarOverpass(query, endpoints, cooldownAte, 'barreiras Overpass');
        const resposta = { barriers: extrairGeometrias(dados) };
        cacheBarreiras.set(validacao.bbox, resposta);
        return res
          .set('X-Cache', 'MISS')
          .set('Cache-Control', 'public, max-age=1800')
          .json(resposta);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'barreiras Overpass');
      }
    }),
  );

  router.get(
    '/roads',
    asyncHandler(async (req, res) => {
      const validacao = validarBbox(req.query);
      if (!validacao.valido) return res.status(400).json({ erro: validacao.erro });

      const emCache = cacheRuas.get(validacao.bbox);
      if (emCache) {
        return res.set('X-Cache', 'HIT').set('Cache-Control', 'public, max-age=1800').json(emCache);
      }

      const query = `[out:json][timeout:10];(
        way["highway"~"residential|unclassified|tertiary|secondary|primary|living_street|pedestrian|footway|path|cycleway|service"]["access"!~"^(private|no)$"](${validacao.bbox});
      );out geom 400;`;

      try {
        const dados = await consultarOverpass(query, endpoints, cooldownAte, 'ruas Overpass');
        const resposta = { roads: extrairGeometrias(dados) };
        cacheRuas.set(validacao.bbox, resposta);
        return res
          .set('X-Cache', 'MISS')
          .set('Cache-Control', 'public, max-age=1800')
          .json(resposta);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'ruas Overpass');
      }
    }),
  );

  router.get(
    '/terrain/:z/:x/:y.png',
    asyncHandler(async (req, res) => {
      const z = Number.parseInt(req.params.z, 10);
      const x = Number.parseInt(req.params.x, 10);
      const y = Number.parseInt(req.params.y, 10);
      const maxIdx = 2 ** z;
      if (
        !Number.isInteger(z) ||
        z < 0 ||
        z > MAX_TERRAIN_ZOOM ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= maxIdx ||
        y >= maxIdx
      ) {
        return res.status(400).json({ erro: 'Coordenadas de tile inválidas.' });
      }

      const endpoint = `${TERRARIUM_BASE_URL}/${z}/${x}/${y}.png`;
      try {
        const resposta = await fetch(endpoint, {
          headers: { 'User-Agent': config.userAgent },
          signal: AbortSignal.timeout(6_000),
        });
        if (!resposta.ok) {
          throw new ErroUpstream('Tiles de elevação indisponíveis.', {
            status: resposta.status === 404 ? 404 : 502,
            statusExterno: resposta.status,
          });
        }
        const buf = Buffer.from(await resposta.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > MAX_TERRAIN_BYTES) {
          throw new ErroUpstream('Tile de elevação inválido.', { status: 502 });
        }
        return res
          .set('Content-Type', 'image/png')
          .set('Cache-Control', 'public, max-age=604800')
          .send(buf);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'tile Terrarium');
      }
    }),
  );

  return router;
}

module.exports = criarRotasOsm;
