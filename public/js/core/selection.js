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
