/**
 * @file core/text-shape.js
 * @description Gerador de formas de texto em traço único (estilo Hershey)
 * normalizadas em `[0, 1]`, sem dependências externas. Ideal para GPS Art
 * porque evita contornos duplos nas letras.
 */

// Cada glifo está em uma caixa local [0, 1] x [0, 1] (y=0 topo, y=1 base).
const GLIFOS = Object.freeze({
  A: [
    [0, 1],
    [0.5, 0],
    [1, 1],
    [0.75, 0.55],
    [0.25, 0.55],
  ],
  B: [
    [0, 1],
    [0, 0],
    [0.75, 0],
    [0.95, 0.2],
    [0.75, 0.48],
    [0, 0.48],
    [0.85, 0.48],
    [1, 0.75],
    [0.8, 1],
    [0, 1],
  ],
  C: [
    [0.95, 0.18],
    [0.7, 0],
    [0.25, 0],
    [0, 0.25],
    [0, 0.75],
    [0.25, 1],
    [0.7, 1],
    [0.95, 0.82],
  ],
  D: [
    [0, 1],
    [0, 0],
    [0.65, 0],
    [0.95, 0.25],
    [0.95, 0.75],
    [0.65, 1],
    [0, 1],
  ],
  E: [
    [0.95, 0],
    [0, 0],
    [0, 0.5],
    [0.75, 0.5],
    [0, 0.5],
    [0, 1],
    [0.95, 1],
  ],
  F: [
    [0, 1],
    [0, 0],
    [0.95, 0],
    [0, 0],
    [0, 0.5],
    [0.75, 0.5],
  ],
  G: [
    [0.95, 0.18],
    [0.7, 0],
    [0.25, 0],
    [0, 0.25],
    [0, 0.75],
    [0.25, 1],
    [0.8, 1],
    [0.95, 0.75],
    [0.95, 0.52],
    [0.52, 0.52],
  ],
  H: [
    [0, 0],
    [0, 1],
    [0, 0.5],
    [0.95, 0.5],
    [0.95, 0],
    [0.95, 1],
  ],
  I: [
    [0.15, 0],
    [0.85, 0],
    [0.5, 0],
    [0.5, 1],
    [0.15, 1],
    [0.85, 1],
  ],
  J: [
    [0.2, 0],
    [0.9, 0],
    [0.65, 0],
    [0.65, 0.8],
    [0.45, 1],
    [0.15, 1],
    [0, 0.78],
  ],
  K: [
    [0, 0],
    [0, 1],
    [0, 0.55],
    [0.95, 0],
    [0.2, 0.45],
    [0.95, 1],
  ],
  L: [
    [0, 0],
    [0, 1],
    [0.95, 1],
  ],
  M: [
    [0, 1],
    [0, 0],
    [0.5, 0.55],
    [1, 0],
    [1, 1],
  ],
  N: [
    [0, 1],
    [0, 0],
    [0.95, 1],
    [0.95, 0],
  ],
  O: [
    [0.25, 0],
    [0.75, 0],
    [1, 0.25],
    [1, 0.75],
    [0.75, 1],
    [0.25, 1],
    [0, 0.75],
    [0, 0.25],
    [0.25, 0],
  ],
  P: [
    [0, 1],
    [0, 0],
    [0.75, 0],
    [1, 0.22],
    [0.75, 0.48],
    [0, 0.48],
  ],
  Q: [
    [0.25, 0],
    [0.75, 0],
    [1, 0.25],
    [1, 0.75],
    [0.75, 1],
    [0.25, 1],
    [0, 0.75],
    [0, 0.25],
    [0.25, 0],
    [0.55, 0.65],
    [1, 1],
  ],
  R: [
    [0, 1],
    [0, 0],
    [0.75, 0],
    [1, 0.22],
    [0.75, 0.48],
    [0, 0.48],
    [0.5, 0.48],
    [0.95, 1],
  ],
  S: [
    [0.95, 0.16],
    [0.72, 0],
    [0.25, 0],
    [0, 0.22],
    [0.25, 0.46],
    [0.75, 0.54],
    [1, 0.78],
    [0.75, 1],
    [0.25, 1],
    [0, 0.82],
  ],
  T: [
    [0, 0],
    [1, 0],
    [0.5, 0],
    [0.5, 1],
  ],
  U: [
    [0, 0],
    [0, 0.75],
    [0.25, 1],
    [0.75, 1],
    [1, 0.75],
    [1, 0],
  ],
  V: [
    [0, 0],
    [0.5, 1],
    [1, 0],
  ],
  W: [
    [0, 0],
    [0.2, 1],
    [0.5, 0.5],
    [0.8, 1],
    [1, 0],
  ],
  X: [
    [0, 0],
    [0.5, 0.5],
    [1, 0],
    [0.5, 0.5],
    [0, 1],
    [0.5, 0.5],
    [1, 1],
  ],
  Y: [
    [0, 0],
    [0.5, 0.5],
    [1, 0],
    [0.5, 0.5],
    [0.5, 1],
  ],
  Z: [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  0: [
    [0.25, 0],
    [0.75, 0],
    [1, 0.25],
    [1, 0.75],
    [0.75, 1],
    [0.25, 1],
    [0, 0.75],
    [0, 0.25],
    [0.25, 0],
  ],
  1: [
    [0.2, 0.2],
    [0.55, 0],
    [0.55, 1],
    [0.15, 1],
    [0.9, 1],
  ],
  2: [
    [0, 0.2],
    [0.25, 0],
    [0.75, 0],
    [1, 0.22],
    [0.85, 0.45],
    [0, 1],
    [1, 1],
  ],
  3: [
    [0, 0.16],
    [0.25, 0],
    [0.75, 0],
    [1, 0.22],
    [0.6, 0.48],
    [1, 0.76],
    [0.75, 1],
    [0.25, 1],
    [0, 0.84],
  ],
  4: [
    [0.75, 1],
    [0.75, 0],
    [0, 0.68],
    [1, 0.68],
  ],
  5: [
    [0.95, 0],
    [0.05, 0],
    [0.05, 0.45],
    [0.72, 0.45],
    [1, 0.68],
    [0.75, 1],
    [0.22, 1],
    [0, 0.82],
  ],
  6: [
    [0.9, 0.12],
    [0.65, 0],
    [0.25, 0],
    [0, 0.28],
    [0, 0.78],
    [0.25, 1],
    [0.75, 1],
    [1, 0.76],
    [0.75, 0.52],
    [0, 0.52],
  ],
  7: [
    [0, 0],
    [1, 0],
    [0.3, 1],
  ],
  8: [
    [0.25, 0.48],
    [0, 0.25],
    [0.25, 0],
    [0.75, 0],
    [1, 0.25],
    [0.75, 0.48],
    [0.25, 0.48],
    [0, 0.74],
    [0.25, 1],
    [0.75, 1],
    [1, 0.74],
    [0.75, 0.48],
  ],
  9: [
    [0.1, 0.88],
    [0.35, 1],
    [0.75, 1],
    [1, 0.72],
    [1, 0.25],
    [0.75, 0],
    [0.25, 0],
    [0, 0.25],
    [0.25, 0.48],
    [1, 0.48],
  ],
  '-': [
    [0.15, 0.5],
    [0.85, 0.5],
  ],
  '!': [
    [0.5, 0],
    [0.5, 0.72],
    [0.5, 0.96],
  ],
});

/**
 * Converte um texto curto (ex.: `"2026"`, `"AMOR"`) em um objeto de forma
 * compatível com `map/shapes.js` (pontos normalizados em `[0, 1]`).
 * @param {string} texto
 * @returns {{id:string, name:string, type:'polyline', closed:false, tension:number, aspectRatio:number, points:Array<[number, number]>}|null}
 */
export function criarFormaTexto(texto) {
  const limpo = String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\-! ]/g, '')
    .trim()
    .slice(0, 16);

  if (!limpo) return null;

  const larguraGlifo = 1;
  const espaco = 0.35;
  const pontosBrutos = [];
  let offsetX = 0;

  for (let idx = 0; idx < limpo.length; idx += 1) {
    const char = limpo[idx];
    if (char === ' ') {
      offsetX += 0.65;
      continue;
    }

    const glifo = GLIFOS[char];
    if (!glifo) continue;

    // Conecta letras vizinhas pela linha de base inferior (y = 1), evitando
    // saltos diagonais no meio da palavra (como nos GPX reais de GPS Art).
    const primeiro = glifo[0];
    if (pontosBrutos.length > 0) {
      const anterior = pontosBrutos[pontosBrutos.length - 1];
      if (Math.abs(anterior[1] - 1) > 0.05) {
        pontosBrutos.push([anterior[0], 1]);
      }
      pontosBrutos.push([offsetX + primeiro[0] * larguraGlifo, 1]);
    }

    for (const [gx, gy] of glifo) {
      pontosBrutos.push([offsetX + gx * larguraGlifo, gy]);
    }
    const ultimo = glifo[glifo.length - 1];
    if (idx < limpo.length - 1 && Math.abs(ultimo[1] - 1) > 0.05) {
      pontosBrutos.push([offsetX + ultimo[0] * larguraGlifo, 1]);
    }

    offsetX += larguraGlifo + espaco;
  }

  if (pontosBrutos.length < 2) return null;

  const larguraTotal = Math.max(1, offsetX - espaco);
  const pontos = pontosBrutos.map(([x, y]) => [
    Math.round((x / larguraTotal) * 1000) / 1000,
    Math.round(y * 1000) / 1000,
  ]);

  return {
    id: `texto-${limpo.toLowerCase().replaceAll(' ', '-')}`,
    name: limpo,
    type: 'polyline',
    closed: false,
    tension: 0.2,
    aspectRatio: Math.max(1, Math.min(6, larguraTotal / 1.05)),
    points: pontos,
  };
}
