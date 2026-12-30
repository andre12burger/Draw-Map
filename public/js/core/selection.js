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
