'use strict';

/**
 * @file server/routes/osm.js
 * @description Proxy cacheado do Overpass API para camadas de scouting:
 * - `GET /api/barriers?south=&west=&north=&east=` (rios, ferrovias, rodovias)
 * - `GET /api/roads?south=&west=&north=&east=` (grafo viário leve para snap local no lápis)
 */

const express = require('express');
const CacheTTL = require('../lib/cache');
const { ErroUpstream, asyncHandler, responderErroUpstream } = require('../lib/http');

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const MAX_BBOX_GRAUS = 0.25;
const TIMEOUT_OVERPASS_MS = 12_000;

const cacheBarreiras = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 100 });
const cacheRuas = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 60 });

function validarBbox(query) {
  const south = Number(query?.south);
  const west = Number(query?.west);
  const north = Number(query?.north);
  const east = Number(query?.east);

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

async function consultarOverpass(consulta) {
  const resposta = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'DrawMap/2.0 (GPS Art Studio)',
    },
    body: new URLSearchParams({ data: consulta }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_OVERPASS_MS),
  });

  if (!resposta.ok) {
    throw new ErroUpstream('Overpass API indisponível no momento.', {
      status: resposta.status === 429 ? 503 : 502,
      statusExterno: resposta.status,
    });
  }

  return resposta.json();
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

    linhas.push({
      tipo: el.tags?.waterway
        ? 'waterway'
        : el.tags?.railway
          ? 'railway'
          : el.tags?.highway || 'road',
      coords,
    });
  }

  return linhas;
}

function criarRotasOsm() {
  const router = express.Router();

  router.get(
    '/barriers',
    asyncHandler(async (req, res) => {
      const validacao = validarBbox(req.query);
      if (!validacao.valido) return res.status(400).json({ erro: validacao.erro });

      const emCache = cacheBarreiras.get(validacao.bbox);
      if (emCache) return res.set('X-Cache', 'HIT').json(emCache);

      const query = `[out:json][timeout:10];(
        way["waterway"~"river|canal"](${validacao.bbox});
        way["railway"~"rail|subway|light_rail"](${validacao.bbox});
        way["highway"~"motorway|trunk"](${validacao.bbox});
      );out geom 250;`;

      try {
        const dados = await consultarOverpass(query);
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
      if (emCache) return res.set('X-Cache', 'HIT').json(emCache);

      const query = `[out:json][timeout:10];(
        way["highway"~"residential|unclassified|tertiary|secondary|primary|living_street|pedestrian|footway|path|cycleway|service"](${validacao.bbox});
      );out geom 400;`;

      try {
        const dados = await consultarOverpass(query);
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

  return router;
}

module.exports = criarRotasOsm;
