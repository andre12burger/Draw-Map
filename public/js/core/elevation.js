/**
 * @file core/elevation.js
 * @description Amostragem client-side de elevação (D+) a partir de tiles RGB
 * AWS Open Data Terrarium servidos pelo proxy local `/api/terrain/{z}/{x}/{y}.png`
 * (mantém CSP `connect-src 'self'`, zero API key e zero custo).
 */

const ZOOM_TERRENO = 12;
const MAX_TILES_CACHE = 36;
const TIMEOUT_TILE_MS = 6_000;
const cacheTiles = new Map();

/**
 * Converte `(lat, lng)` para coordenadas inteiras de tile Slippy Map.
 * @param {number} lat
 * @param {number} lng
 * @param {number} [zoom=12]
 */
export function latLngParaTilePixel(lat, lng, zoom = ZOOM_TERRENO) {
  const n = 2 ** zoom;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  const fx = ((lng + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  const px = Math.min(255, Math.max(0, Math.floor((fx - tx) * 256)));
  const py = Math.min(255, Math.max(0, Math.floor((fy - ty) * 256)));
  return { zoom, tx, ty, px, py };
}

/**
 * Fórmula oficial Terrarium: `elevation = (R * 256 + G + B / 256) - 32768`.
 */
export function decodificarPixelTerrarium(r, g, b) {
  return r * 256 + g + b / 256 - 32_768;
}

async function carregarTile(zoom, tx, ty) {
  const chave = `${zoom}/${tx}/${ty}`;
  if (cacheTiles.has(chave)) {
    const data = cacheTiles.get(chave);
    cacheTiles.delete(chave);
    cacheTiles.set(chave, data);
    return data;
  }

  if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return null;

  try {
    const res = await fetch(`/api/terrain/${zoom}/${tx}/${ty}.png`, {
      signal:
        typeof AbortSignal?.timeout === 'function'
          ? AbortSignal.timeout(TIMEOUT_TILE_MS)
          : undefined,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width || 256;
    canvas.height = bitmap.height || 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    cacheTiles.set(chave, imgData);
    while (cacheTiles.size > MAX_TILES_CACHE) {
      cacheTiles.delete(cacheTiles.keys().next().value);
    }
    return imgData;
  } catch {
    return null;
  }
}

/**
 * Estima o ganho de elevação acumulado (D+ em metros) de uma lista de
 * segmentos `[lat, lng]` ativos, amostrando até 60 pontos para economia.
 * @param {Array<Array<[number, number, number?]>>} segmentos
 * @param {Array<string>} [modosTraco=[]]
 * @returns {Promise<number|null>} metros ou `null` se indisponível
 */
export async function calcularGanhoElevacaoTerrarium(segmentos, modosTraco = []) {
  const amostra = [];
  const arr = Array.isArray(segmentos) ? segmentos : [];
  let runId = 0;
  for (let s = 1; s < arr.length; s += 1) {
    if (modosTraco[s] === 'pausa') {
      runId += 1;
      continue;
    }
    const seg = arr[s];
    if (!Array.isArray(seg)) continue;
    for (const pt of seg) {
      if (Array.isArray(pt) && pt.length >= 2) {
        amostra.push({ lat: Number(pt[0]), lng: Number(pt[1]), runId });
      }
    }
  }
  if (amostra.length < 2) return 0;

  const passo = Math.max(1, Math.floor(amostra.length / 60));
  const reduzida = [];
  for (let i = 0; i < amostra.length; i += passo) reduzida.push(amostra[i]);
  const ultimo = amostra[amostra.length - 1];
  if (reduzida[reduzida.length - 1] !== ultimo) reduzida.push(ultimo);

  const necessarios = new Map();
  const pontosTile = reduzida.map((p) => {
    const t = latLngParaTilePixel(p.lat, p.lng, ZOOM_TERRENO);
    const key = `${t.zoom}/${t.tx}/${t.ty}`;
    if (!necessarios.has(key)) necessarios.set(key, t);
    return { ...t, runId: p.runId };
  });

  const carregados = new Map();
  await Promise.all(
    Array.from(necessarios.entries()).map(async ([key, t]) => {
      carregados.set(key, await carregarTile(t.zoom, t.tx, t.ty));
    }),
  );

  let elevAnterior = null;
  let runAnterior = -1;
  let ganho = 0;
  let validos = 0;
  for (const pt of pontosTile) {
    const img = carregados.get(`${pt.zoom}/${pt.tx}/${pt.ty}`);
    if (!img) continue;
    const idx = (pt.py * img.width + pt.px) * 4;
    const elev = decodificarPixelTerrarium(img.data[idx], img.data[idx + 1], img.data[idx + 2]);
    if (!Number.isFinite(elev)) continue;
    validos += 1;
    // Ignora salto de elevação entre trechos separados por pausa e micro-ruído (< 1.5 m).
    if (pt.runId === runAnterior && elevAnterior !== null && elev - elevAnterior >= 1.5) {
      ganho += elev - elevAnterior;
    }
    elevAnterior = elev;
    runAnterior = pt.runId;
  }

  return validos >= 2 ? Math.round(ganho) : null;
}
