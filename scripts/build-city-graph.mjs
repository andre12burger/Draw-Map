/* global process, fetch, AbortSignal, console */
/**
 * @file scripts/build-city-graph.mjs
 * @description Gera um snapshot JSON compactado da malha viária OSM de uma
 * cidade para uso 100% local no Draw Map (`public/data/<slug>-roads.json`),
 * evitando dependência de Overpass/BRouter em áreas principais.
 *
 * Uso:
 *   node scripts/build-city-graph.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CIDADE = process.argv[2] || 'rio-grande';
const BBOX = {
  south: -32.085,
  west: -52.195,
  north: -32.015,
  east: -52.065,
};

const QUERY = `[out:json][timeout:30];way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|footway|cycleway|path|track)$"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});out geom;`;

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

function simplificarPreservandoCruzamentos(ways, tolM = 2.5) {
  const contagem = new Map();
  for (const pts of ways) {
    for (const [lat, lng] of pts) {
      const k = `${lat},${lng}`;
      contagem.set(k, (contagem.get(k) || 0) + 1);
    }
  }
  return ways
    .map((pts) => {
      if (pts.length <= 2) return pts;
      const kx = 111320 * Math.cos(((pts[0][0] + pts[pts.length - 1][0]) * 0.5 * Math.PI) / 180);
      const ky = 111320;
      const manter = new Uint8Array(pts.length);
      manter[0] = 1;
      manter[pts.length - 1] = 1;
      for (let i = 1; i < pts.length - 1; i += 1) {
        if ((contagem.get(`${pts[i][0]},${pts[i][1]}`) || 0) >= 2) manter[i] = 1;
      }

      // Simplifica apenas sub-trechos entre cruzamentos obrigatórios.
      let inicio = 0;
      for (let i = 1; i < pts.length; i += 1) {
        if (manter[i] !== 1) continue;
        const stack = [[inicio, i]];
        while (stack.length > 0) {
          const [a, b] = stack.pop();
          if (b - a <= 1) continue;
          const ax = pts[a][1] * kx;
          const ay = pts[a][0] * ky;
          const bx = pts[b][1] * kx;
          const by = pts[b][0] * ky;
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          let pior = 0;
          let idx = -1;
          for (let j = a + 1; j < b; j += 1) {
            const px = pts[j][1] * kx;
            const py = pts[j][0] * ky;
            const dist =
              len2 <= 1e-6
                ? Math.hypot(px - ax, py - ay)
                : (() => {
                    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
                    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
                  })();
            if (dist > pior) {
              pior = dist;
              idx = j;
            }
          }
          if (idx !== -1 && pior > tolM) {
            manter[idx] = 1;
            stack.push([a, idx], [idx, b]);
          }
        }
        inicio = i;
      }
      return pts.filter((_, i) => manter[i] === 1);
    })
    .filter((pts) => pts.length >= 2);
}

async function baixarOverpass() {
  for (const base of MIRRORS) {
    const url = `${base}?data=${encodeURIComponent(QUERY)}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Draw-Map-StaticBuilder/1.0' },
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      if (!res.ok || !text.trim().startsWith('{')) {
        console.warn(`${base} -> HTTP ${res.status}: ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
        continue;
      }
      return JSON.parse(text);
    } catch (erro) {
      console.warn(`${base} -> erro: ${erro?.message || erro}`);
    }
  }
  throw new Error('Nenhum mirror Overpass respondeu JSON válido.');
}

const raw = await baixarOverpass();
const brutos = raw.elements
  .filter((el) => el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2)
  .map((el) => {
    const dedup = [];
    for (const g of el.geometry) {
      const lat = Math.round(g.lat * 100000) / 100000;
      const lng = Math.round(g.lon * 100000) / 100000;
      if (
        !dedup.length ||
        dedup[dedup.length - 1][0] !== lat ||
        dedup[dedup.length - 1][1] !== lng
      ) {
        dedup.push([lat, lng]);
      }
    }
    return dedup;
  })
  .filter((pts) => pts.length >= 2);
const roads = simplificarPreservandoCruzamentos(brutos, 2.5);

const payload = {
  city: 'Rio Grande, RS, Brazil',
  attribution: '© OpenStreetMap contributors (ODbL)',
  bbox: BBOX,
  roads,
};
const json = JSON.stringify(payload);
const gz = zlib.gzipSync(json);
const destino = path.resolve(`public/data/${CIDADE}-roads.json`);
fs.mkdirSync(path.dirname(destino), { recursive: true });
fs.writeFileSync(destino, json);
console.log(
  `Saved ${destino}: ${roads.length} ways, ${(json.length / 1024).toFixed(1)} KB raw, ${(gz.length / 1024).toFixed(1)} KB gzip`,
);
