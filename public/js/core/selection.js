/**
 * @file core/selection.js
 * @description Utilitários puros de seleção geométrica (Caixa e Laço por
 * ray-casting) para edição em bloco de pontos da rota.
 */

/**
 * Testa se o ponto `[lat, lng]` está dentro de um polígono arbitrário via
 * ray-casting par-ímpar.
 * @param {{lat:number, lng:number}|[number, number]} ponto
 * @param {Array<{lat:number, lng:number}|[number, number]>} poligono
 * @returns {boolean}
 */
export function pontoEmPoligono(ponto, poligono) {
  if (!ponto || !Array.isArray(poligono) || poligono.length < 3) return false;
  const py = Number(Array.isArray(ponto) ? ponto[0] : ponto.lat);
  const px = Number(Array.isArray(ponto) ? ponto[1] : ponto.lng);
  if (!Number.isFinite(py) || !Number.isFinite(px)) return false;

  let dentro = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i, i += 1) {
    const yi = Number(Array.isArray(poligono[i]) ? poligono[i][0] : poligono[i].lat);
    const xi = Number(Array.isArray(poligono[i]) ? poligono[i][1] : poligono[i].lng);
    const yj = Number(Array.isArray(poligono[j]) ? poligono[j][0] : poligono[j].lat);
    const xj = Number(Array.isArray(poligono[j]) ? poligono[j][1] : poligono[j].lng);

    const cruza = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-12) + xi;
    if (cruza) dentro = !dentro;
  }
  return dentro;
}

/**
 * Devolve os índices de `coords` contidos dentro de um polígono de laço.
 * @param {Array<{lat:number, lng:number}>} coords
 * @param {Array<{lat:number, lng:number}|[number, number]>} poligono
 * @returns {number[]}
 */
export function indicesNoPoligono(coords, poligono) {
  if (!Array.isArray(coords) || !Array.isArray(poligono) || poligono.length < 3) return [];
  const hits = [];
  for (let i = 0; i < coords.length; i += 1) {
    if (pontoEmPoligono(coords[i], poligono)) hits.push(i);
  }
  return hits;
}

function orientacao(ax, ay, bx, by, cx, cy) {
  return (by - ay) * (cx - bx) - (bx - ax) * (cy - by);
}

function noSegmento(ax, ay, bx, by, cx, cy) {
  return (
    bx <= Math.max(ax, cx) + 1e-12 &&
    bx + 1e-12 >= Math.min(ax, cx) &&
    by <= Math.max(ay, cy) + 1e-12 &&
    by + 1e-12 >= Math.min(ay, cy)
  );
}

function arestasCruzam(a, b, c, d) {
  const ay = Number(Array.isArray(a) ? a[0] : a.lat);
  const ax = Number(Array.isArray(a) ? a[1] : a.lng);
  const by = Number(Array.isArray(b) ? b[0] : b.lat);
  const bx = Number(Array.isArray(b) ? b[1] : b.lng);
  const cy = Number(Array.isArray(c) ? c[0] : c.lat);
  const cx = Number(Array.isArray(c) ? c[1] : c.lng);
  const dy = Number(Array.isArray(d) ? d[0] : d.lat);
  const dx = Number(Array.isArray(d) ? d[1] : d.lng);

  const o1 = orientacao(ax, ay, bx, by, cx, cy);
  const o2 = orientacao(ax, ay, bx, by, dx, dy);
  const o3 = orientacao(cx, cy, dx, dy, ax, ay);
  const o4 = orientacao(cx, cy, dx, dy, bx, by);

  if (o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0) return true;
  if (Math.abs(o1) <= 1e-12 && noSegmento(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(o2) <= 1e-12 && noSegmento(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(o3) <= 1e-12 && noSegmento(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(o4) <= 1e-12 && noSegmento(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

function segmentoCruzaPoligono(a, b, poligono) {
  if (pontoEmPoligono(a, poligono) || pontoEmPoligono(b, poligono)) return true;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i, i += 1) {
    if (arestasCruzam(a, b, poligono[j], poligono[i])) return true;
  }
  return false;
}

/**
 * Devolve os índices de `coords` selecionados por um polígono (Caixa ou Laço),
 * incluindo ambos os extremos de qualquer trecho (`segmentosRota[i]`) que passe
 * por dentro ou cruze a área — funciona mesmo com poucos waypoints.
 * @param {Array<{lat:number, lng:number}>} coords
 * @param {Array<Array<[number, number]>>} segmentosRota
 * @param {Array<{lat:number, lng:number}|[number, number]>} poligono
 * @returns {number[]}
 */
export function indicesTocandoPoligono(coords, segmentosRota, poligono) {
  if (!Array.isArray(coords) || !Array.isArray(poligono) || poligono.length < 3) return [];
  const hits = new Set();
  for (let i = 0; i < coords.length; i += 1) {
    if (pontoEmPoligono(coords[i], poligono)) hits.add(i);
  }
  if (Array.isArray(segmentosRota)) {
    for (let i = 1; i < Math.min(coords.length, segmentosRota.length); i += 1) {
      const seg = segmentosRota[i];
      if (!Array.isArray(seg) || seg.length < 2) continue;
      for (let j = 1; j < seg.length; j += 1) {
        if (segmentoCruzaPoligono(seg[j - 1], seg[j], poligono)) {
          hits.add(i - 1);
          hits.add(i);
          break;
        }
      }
    }
  }
  return Array.from(hits).sort((a, b) => a - b);
}

/**
 * Calcula interseções paramétricas `t ∈ (0, 1)` da aresta `a→b` com as bordas
 * de um polígono fechado.
 */
function intersecoesArestaPoligono(a, b, poligono) {
  const ay = Number(a[0]);
  const ax = Number(a[1]);
  const by = Number(b[0]);
  const bx = Number(b[1]);
  const dx1 = bx - ax;
  const dy1 = by - ay;
  const ts = [];

  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i, i += 1) {
    const cy = Number(Array.isArray(poligono[j]) ? poligono[j][0] : poligono[j].lat);
    const cx = Number(Array.isArray(poligono[j]) ? poligono[j][1] : poligono[j].lng);
    const dy = Number(Array.isArray(poligono[i]) ? poligono[i][0] : poligono[i].lat);
    const dx = Number(Array.isArray(poligono[i]) ? poligono[i][1] : poligono[i].lng);
    const dx2 = dx - cx;
    const dy2 = dy - cy;
    const denom = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(denom) < 1e-15) continue;

    const t = ((cx - ax) * dy2 - (cy - ay) * dx2) / denom;
    const u = ((cx - ax) * dy1 - (cy - ay) * dx1) / denom;
    if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
      ts.push(t);
    }
  }

  ts.sort((p, q) => p - q);
  const unicos = [];
  for (const t of ts) {
    if (unicos.length === 0 || t - unicos[unicos.length - 1] > 1e-7) unicos.push(t);
  }
  return unicos;
}

function distMCoordenadas(a, b) {
  const mLat = 111_320;
  const mLng = 111_320 * Math.cos(((Number(a[0]) + Number(b[0])) * 0.5 * Math.PI) / 180);
  return Math.hypot((Number(b[0]) - Number(a[0])) * mLat, (Number(b[1]) - Number(a[1])) * mLng);
}

function interpolarPt(a, b, t) {
  const lat = Number(a[0]) + (Number(b[0]) - Number(a[0])) * t;
  const lng = Number(a[1]) + (Number(b[1]) - Number(a[1])) * t;
  if (a.length >= 3 || b.length >= 3) {
    const za = Number(a[2]) || 0;
    const zb = Number(b[2]) || 0;
    return [lat, lng, za + (zb - za) * t];
  }
  return [lat, lng];
}

/**
 * Recorta geometricamente `segmentosRota` contra um polígono (Caixa ou Laço)
 * sem mutar o estado (lazy split). Devolve apenas os pedaços internos à área,
 * com posições exatas de corte nas bordas (snap para evitar pontos duplicados).
 * @param {Array<{lat:number, lng:number}>} coords
 * @param {Array<Array<[number, number, number?]>>} segmentosRota
 * @param {Array<{lat:number, lng:number}|[number, number]>} poligono
 * @param {{modosTraco?:Array<string>, snapM?:number}} [opcoes]
 */
export function cliparSegmentosNoPoligono(
  coords,
  segmentosRota,
  poligono,
  { modosTraco = [], snapM = 4 } = {},
) {
  if (
    !Array.isArray(coords) ||
    !Array.isArray(segmentosRota) ||
    !Array.isArray(poligono) ||
    poligono.length < 3
  ) {
    return { pedacos: [], comprimentoTotalM: 0, pontosCorte: [] };
  }

  const pedacos = [];
  const pontosCorte = [];
  let comprimentoTotalM = 0;

  for (let segIdx = 1; segIdx < Math.min(coords.length, segmentosRota.length); segIdx += 1) {
    const seg = segmentosRota[segIdx];
    if (!Array.isArray(seg) || seg.length < 2) continue;

    const distAcum = [0];
    for (let j = 1; j < seg.length; j += 1) {
      distAcum.push(distAcum[j - 1] + distMCoordenadas(seg[j - 1], seg[j]));
    }
    const totalSegM = distAcum[distAcum.length - 1];
    if (totalSegM < 0.2) continue;

    let atual = null;

    const fecharAtual = () => {
      if (!atual) return;
      if (atual.inicio.distM <= snapM) {
        atual.entraNaBorda = false;
        atual.inicio = { j: 1, u: 0, distM: 0, pt: [...seg[0]] };
        atual.polyline[0] = [...seg[0]];
      } else {
        atual.entraNaBorda = true;
      }
      if (totalSegM - atual.fim.distM <= snapM) {
        atual.saiNaBorda = false;
        atual.fim = {
          j: seg.length - 1,
          u: 1,
          distM: totalSegM,
          pt: [...seg[seg.length - 1]],
        };
        atual.polyline[atual.polyline.length - 1] = [...seg[seg.length - 1]];
      } else {
        atual.saiNaBorda = true;
      }
      let comp = 0;
      for (let k = 1; k < atual.polyline.length; k += 1) {
        comp += distMCoordenadas(atual.polyline[k - 1], atual.polyline[k]);
      }
      if (comp >= 0.5) {
        atual.comprimentoM = comp;
        atual.totalSegM = totalSegM;
        pedacos.push(atual);
        comprimentoTotalM += comp;
        if (atual.entraNaBorda) pontosCorte.push([atual.inicio.pt[0], atual.inicio.pt[1]]);
        if (atual.saiNaBorda) pontosCorte.push([atual.fim.pt[0], atual.fim.pt[1]]);
      }
      atual = null;
    };

    for (let j = 1; j < seg.length; j += 1) {
      const a = seg[j - 1];
      const b = seg[j];
      const subLen = distAcum[j] - distAcum[j - 1];
      const ts = [0, ...intersecoesArestaPoligono(a, b, poligono), 1];

      for (let k = 1; k < ts.length; k += 1) {
        const t0 = ts[k - 1];
        const t1 = ts[k];
        if (t1 - t0 < 1e-8) continue;
        const mid = interpolarPt(a, b, (t0 + t1) * 0.5);
        if (pontoEmPoligono(mid, poligono)) {
          const p0 = interpolarPt(a, b, t0);
          const p1 = interpolarPt(a, b, t1);
          const d0 = distAcum[j - 1] + subLen * t0;
          const d1 = distAcum[j - 1] + subLen * t1;
          if (!atual) {
            atual = {
              segIdx,
              modo: modosTraco[segIdx] || 'rua',
              inicio: { j, u: t0, distM: d0, pt: p0 },
              fim: { j, u: t1, distM: d1, pt: p1 },
              polyline: [p0, p1],
              entraNaBorda: false,
              saiNaBorda: false,
            };
          } else {
            atual.polyline.push(p1);
            atual.fim = { j, u: t1, distM: d1, pt: p1 };
          }
        } else {
          fecharAtual();
        }
      }
    }
    fecharAtual();
  }

  return { pedacos, comprimentoTotalM, pontosCorte };
}

/**
 * Aplica translação, escala e rotação (CCW em radianos) em torno de `pivot`.
 * @param {number} lat
 * @param {number} lng
 * @param {{lat:number, lng:number}} pivot
 * @param {{dLat?:number, dLng?:number, scale?:number, rotRad?:number}} tf
 * @returns {[number, number]}
 */
export function transformarCoord(
  lat,
  lng,
  pivot,
  { dLat = 0, dLng = 0, scale = 1, rotRad = 0 } = {},
) {
  const mLat = 111_320;
  const mLng = 111_320 * Math.cos((pivot.lat * Math.PI) / 180);
  const dx = (lng - pivot.lng) * mLng * scale;
  const dy = (lat - pivot.lat) * mLat * scale;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return [pivot.lat + dLat + ry / mLat, pivot.lng + dLng + rx / mLng];
}

/**
 * Encontra os índices das quebras lógicas (`pausa` / `<trkseg>`) da rota.
 * @param {Array<string>} modosTraco
 * @returns {number[]}
 */
export function indicesQuebrasRota(modosTraco) {
  if (!Array.isArray(modosTraco)) return [];
  const res = [];
  for (let i = 1; i < modosTraco.length; i += 1) {
    if (modosTraco[i] === 'pausa') res.push(i);
  }
  return res;
}
