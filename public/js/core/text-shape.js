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
    [0.25, 1],
    [0, 0.75],
    [0, 0.25],
    [0.25, 0],
    [0.75, 0],
    [1, 0.25],
    [1, 0.75],
    [0.75, 1],
    [0.25, 1],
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

// Grade 5x3 (espessura 1 bloco = 20% da altura, baseline y=5, fenda inferior
// nos furos internos) derivada diretamente dos GPX reais do usuário
// (Tchau_2025, Despedida_2024, love_route, dia_dos_namorados, I_love_you e
// Feliz_dia_das_Mães_).
const GLIFOS_GRADE_RG = Object.freeze({
  A: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 5],
      [2, 5],
      [2, 3],
      [1.5, 3],
      [1.5, 2],
      [2, 2],
      [2, 1],
      [1, 1],
      [1, 2],
      [1.5, 2],
      [1.5, 3],
      [1, 3],
      [1, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  B: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [2.5, 0],
      [2.5, 2],
      [3, 2],
      [3, 5],
      [1.5, 5],
      [1.5, 4],
      [2, 4],
      [2, 3],
      [1.5, 3],
      [1.5, 2],
      [2, 2],
      [2, 1],
      [1, 1],
      [1, 2],
      [1.5, 2],
      [1.5, 3],
      [1, 3],
      [1, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3, 5],
  },
  C: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 4],
      [3, 4],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  D: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [2.5, 0],
      [3, 1],
      [3, 4],
      [2.5, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 1],
      [2, 1],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [2.5, 5],
  },
  E: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 2],
      [2.5, 2],
      [2.5, 3],
      [1, 3],
      [1, 4],
      [3, 4],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  F: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 2],
      [2.5, 2],
      [2.5, 3],
      [1, 3],
      [1, 5],
      [0, 5],
    ],
    ex: [1, 5],
  },
  G: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 4],
      [2, 4],
      [2, 3],
      [1.5, 3],
      [1.5, 2],
      [3, 2],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  H: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 2],
      [2, 2],
      [2, 0],
      [3, 0],
      [3, 5],
      [2, 5],
      [2, 3],
      [1, 3],
      [1, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  I: {
    w: 1,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 5],
      [0, 5],
    ],
    ex: [1, 5],
  },
  J: {
    w: 3,
    pts: [
      [0, 5],
      [0, 3],
      [1, 3],
      [1, 4],
      [2, 4],
      [2, 1],
      [1, 1],
      [1, 0],
      [3, 0],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  K: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 2],
      [2, 2],
      [2, 0],
      [3, 0],
      [3, 2],
      [2, 2.5],
      [3, 3],
      [3, 5],
      [2, 5],
      [2, 3],
      [1, 3],
      [1, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  L: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 4],
      [3, 4],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  M: {
    w: 5,
    pts: [
      [0, 5],
      [0, 0],
      [1.5, 0],
      [2.5, 1.5],
      [3.5, 0],
      [5, 0],
      [5, 5],
      [4, 5],
      [4, 2],
      [2.5, 3.5],
      [1, 2],
      [1, 5],
      [0, 5],
    ],
    ex: [5, 5],
  },
  N: {
    w: 4,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [3, 3],
      [3, 0],
      [4, 0],
      [4, 5],
      [3, 5],
      [1, 2],
      [1, 5],
      [0, 5],
    ],
    ex: [4, 5],
  },
  O: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 1],
      [2, 1],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3, 5],
  },
  P: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 3],
      [1, 3],
      [1, 5],
      [0, 5],
      [0, 3],
      [1, 3],
      [1.5, 3],
      [1.5, 2],
      [2, 2],
      [2, 1],
      [1, 1],
      [1, 2],
      [1.5, 2],
      [1.5, 3],
      [1, 3],
      [1, 5],
    ],
    ex: [1, 5],
  },
  Q: {
    w: 3.5,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 4],
      [3.5, 4],
      [3.5, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 1],
      [2, 1],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3.5, 5],
  },
  R: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 2],
      [2, 2.5],
      [3, 3],
      [3, 5],
      [2, 5],
      [2, 3],
      [1.5, 3],
      [1.5, 2],
      [2, 2],
      [2, 1],
      [1, 1],
      [1, 2],
      [1.5, 2],
      [1.5, 3],
      [1, 3],
      [1, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  S: {
    w: 3,
    pts: [
      [0, 5],
      [3, 5],
      [3, 2],
      [1, 2],
      [1, 1],
      [3, 1],
      [3, 0],
      [0, 0],
      [0, 3],
      [2, 3],
      [2, 4],
      [0, 4],
      [0, 5],
    ],
    ex: [3, 5],
  },
  T: {
    w: 3,
    pts: [
      [1, 5],
      [1, 1],
      [0, 1],
      [0, 0],
      [3, 0],
      [3, 1],
      [2, 1],
      [2, 5],
      [1, 5],
    ],
    ex: [2, 5],
  },
  U: {
    w: 3,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 4],
      [2, 4],
      [2, 0],
      [3, 0],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  V: {
    w: 3,
    pts: [
      [1, 5],
      [1, 4],
      [0, 4],
      [0, 0],
      [1, 0],
      [1, 3],
      [2, 3],
      [2, 0],
      [3, 0],
      [3, 4],
      [2, 4],
      [2, 5],
      [1, 5],
    ],
    ex: [2, 5],
  },
  W: {
    w: 5,
    pts: [
      [0, 5],
      [0, 0],
      [1, 0],
      [1, 3],
      [2.5, 1.5],
      [4, 3],
      [4, 0],
      [5, 0],
      [5, 5],
      [3.5, 5],
      [2.5, 3.5],
      [1.5, 5],
      [0, 5],
    ],
    ex: [5, 5],
  },
  X: {
    w: 3,
    pts: [
      [0, 5],
      [0, 3],
      [1, 2.5],
      [0, 2],
      [0, 0],
      [1, 0],
      [1.5, 1.2],
      [2, 0],
      [3, 0],
      [3, 2],
      [2, 2.5],
      [3, 3],
      [3, 5],
      [2, 5],
      [1.5, 3.8],
      [1, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  Y: {
    w: 3,
    pts: [
      [1, 5],
      [1, 3],
      [0, 2],
      [0, 0],
      [1, 0],
      [1, 1.5],
      [1.5, 2],
      [2, 1.5],
      [2, 0],
      [3, 0],
      [3, 2],
      [2, 3],
      [2, 5],
      [1, 5],
    ],
    ex: [2, 5],
  },
  Z: {
    w: 3,
    pts: [
      [0, 5],
      [0, 3.8],
      [1.7, 1],
      [0, 1],
      [0, 0],
      [3, 0],
      [3, 1.2],
      [1.3, 4],
      [3, 4],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  0: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 1],
      [2, 1],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3, 5],
  },
  1: {
    w: 3,
    pts: [
      [0, 5],
      [0, 4],
      [1, 4],
      [1, 1],
      [0, 1],
      [0, 0],
      [2, 0],
      [2, 4],
      [3, 4],
      [3, 5],
      [0, 5],
    ],
    ex: [3, 5],
  },
  2: {
    w: 3,
    pts: [
      [0, 5],
      [3, 5],
      [3, 4],
      [1, 4],
      [1, 3],
      [3, 3],
      [3, 0],
      [0, 0],
      [0, 1],
      [2, 1],
      [2, 2],
      [0, 2],
      [0, 5],
    ],
    ex: [3, 5],
  },
  3: {
    w: 3,
    pts: [
      [0, 5],
      [3, 5],
      [3, 0],
      [0, 0],
      [0, 1],
      [2, 1],
      [2, 2],
      [0, 2],
      [0, 3],
      [2, 3],
      [2, 4],
      [0, 4],
      [0, 5],
    ],
    ex: [3, 5],
  },
  4: {
    w: 3,
    pts: [
      [2, 5],
      [2, 3],
      [0, 3],
      [0, 0],
      [1, 0],
      [1, 2],
      [2, 2],
      [2, 0],
      [3, 0],
      [3, 5],
      [2, 5],
    ],
    ex: [3, 5],
  },
  5: {
    w: 3,
    pts: [
      [0, 5],
      [3, 5],
      [3, 2],
      [1, 2],
      [1, 1],
      [3, 1],
      [3, 0],
      [0, 0],
      [0, 3],
      [2, 3],
      [2, 4],
      [0, 4],
      [0, 5],
    ],
    ex: [3, 5],
  },
  6: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 2],
      [3, 2],
      [3, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 3],
      [2, 3],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3, 5],
  },
  7: {
    w: 3,
    pts: [
      [2, 5],
      [2, 1],
      [0, 1],
      [0, 0],
      [3, 0],
      [3, 5],
      [2, 5],
    ],
    ex: [3, 5],
  },
  8: {
    w: 3,
    pts: [
      [1.5, 5],
      [0, 5],
      [0, 0],
      [3, 0],
      [3, 5],
      [1.5, 5],
      [1.5, 4],
      [1, 4],
      [1, 3],
      [1.5, 3],
      [1.5, 2],
      [1, 2],
      [1, 1],
      [2, 1],
      [2, 2],
      [1.5, 2],
      [1.5, 3],
      [2, 3],
      [2, 4],
      [1.5, 4],
      [1.5, 5],
    ],
    ex: [3, 5],
  },
  9: {
    w: 3,
    pts: [
      [0, 5],
      [3, 5],
      [3, 1.5],
      [2, 1.5],
      [2, 1],
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 1.5],
      [3, 1.5],
      [3, 0],
      [0, 0],
      [0, 3],
      [2, 3],
      [2, 4],
      [0, 4],
      [0, 5],
    ],
    ex: [3, 5],
  },
  '-': {
    w: 3,
    pts: [
      [0, 3],
      [0, 2],
      [3, 2],
      [3, 3],
      [0, 3],
    ],
    ex: [3, 3],
  },
  '!': {
    w: 1,
    pts: [
      [0, 5],
      [0, 4],
      [1, 4],
      [1, 5],
      [0, 5],
      [0, 3.2],
      [0, 0],
      [1, 0],
      [1, 3.2],
      [0, 3.2],
      [0, 5],
    ],
    ex: [1, 5],
  },
});

export const ESTILOS_TEXTO = Object.freeze([
  { id: 'sans', label: 'Sans' },
  { id: 'script', label: 'Script' },
  { id: 'hand', label: 'Hand' },
  { id: 'outline', label: 'Outline' },
  { id: 'block', label: 'Bloco' },
  { id: 'grid', label: 'Grade RG' },
]);

function suavizarChaikin(pontos) {
  if (pontos.length < 3) return pontos;
  const out = [pontos[0]];
  for (let i = 0; i < pontos.length - 1; i += 1) {
    const a = pontos[i];
    const b = pontos[i + 1];
    out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
    out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  out.push(pontos[pontos.length - 1]);
  return out;
}

function jitterDeterministico(semente) {
  const x = Math.sin(semente * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function gerarContornoDuplo(pontos, largura = 0.095) {
  if (pontos.length < 2) return pontos;
  const topo = [];
  const base = [];
  for (let i = 0; i < pontos.length; i += 1) {
    const ant = pontos[Math.max(0, i - 1)];
    const prox = pontos[Math.min(pontos.length - 1, i + 1)];
    const dx = prox[0] - ant[0];
    const dy = prox[1] - ant[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * largura;
    const ny = (dx / len) * largura;
    topo.push([pontos[i][0] + nx, pontos[i][1] + ny]);
    base.push([pontos[i][0] - nx, pontos[i][1] - ny]);
  }
  return topo.concat(base.reverse(), [topo[0]]);
}

function ortogonalizarSegmentos(pontos) {
  if (pontos.length < 2) return pontos;
  const out = [pontos[0]];
  for (let i = 1; i < pontos.length; i += 1) {
    const ant = out[out.length - 1];
    const cur = pontos[i];
    if (Math.abs(cur[0] - ant[0]) > 0.05 && Math.abs(cur[1] - ant[1]) > 0.05) {
      out.push([cur[0], ant[1]]);
    }
    out.push(cur);
  }
  return out;
}

/**
 * Converte um texto curto (ex.: `"2026"`, `"AMOR"`) em um objeto de forma
 * compatível com `map/shapes.js` (pontos normalizados em `[0, 1]`).
 * @param {string} texto
 * @param {{estilo?:'sans'|'script'|'hand'|'outline'|'block'|'grid', espacamento?:number}} [opcoes]
 * @returns {{id:string, name:string, type:'polyline', closed:false, tension:number, aspectRatio:number, points:Array<[number, number]>}|null}
 */
export function criarFormaTexto(texto, { estilo = 'sans', espacamento = 0.35 } = {}) {
  const limpo = String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\-! ]/g, '')
    .trim()
    .slice(0, 16);

  if (!limpo) return null;

  const estiloValido = ESTILOS_TEXTO.some((e) => e.id === estilo) ? estilo : 'sans';
  const espaco = Math.max(0.05, Math.min(0.9, Number(espacamento) || 0.35));

  if (estiloValido === 'grid') {
    const gap = Math.max(0.5, Math.min(2, espaco * 3));
    let ox = 0;
    const ptsGrid = [];
    for (let i = 0; i < limpo.length; i += 1) {
      const ch = limpo[i];
      if (ch === ' ') {
        ox += 2;
        continue;
      }
      const g = GLIFOS_GRADE_RG[ch];
      if (!g) continue;
      if (ptsGrid.length > 0) {
        const ant = ptsGrid[ptsGrid.length - 1];
        if (Math.abs(ant[1] - 5) > 1e-6) ptsGrid.push([ant[0], 5]);
        ptsGrid.push([ox + g.pts[0][0], 5]);
      }
      for (const [gx, gy] of g.pts) ptsGrid.push([ox + gx, gy]);
      ptsGrid.push([ox + g.ex[0], g.ex[1]]);
      ox += g.w + gap;
    }
    if (ptsGrid.length < 2) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of ptsGrid) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const wTot = Math.max(1e-6, maxX - minX);
    const hTot = Math.max(1e-6, maxY - minY);
    const pontos = ptsGrid.map(([x, y]) => [
      Math.round(((x - minX) / wTot) * 1000) / 1000,
      Math.round(((y - minY) / hTot) * 1000) / 1000,
    ]);
    return {
      id: `texto-grid-${limpo.toLowerCase().replaceAll(' ', '-')}`,
      name: `${limpo} (grid)`,
      type: 'polyline',
      closed: false,
      tension: 0,
      aspectRatio: Math.max(1, Math.min(8, wTot / Math.max(1, hTot))),
      points: pontos,
    };
  }

  const larguraGlifo = 1;
  const pontosBrutos = [];
  let offsetX = 0;

  for (let idx = 0; idx < limpo.length; idx += 1) {
    const char = limpo[idx];
    if (char === ' ') {
      offsetX += 0.65;
      continue;
    }

    const glifoBase = GLIFOS[char];
    if (!glifoBase) continue;

    let glifo = glifoBase.map(([gx, gy], pIdx) => {
      if (estiloValido === 'script') {
        return [gx + (1 - gy) * 0.28, gy];
      }
      if (estiloValido === 'hand') {
        const jx = jitterDeterministico(idx * 31 + pIdx * 7) * 0.055;
        const jy = jitterDeterministico(idx * 17 + pIdx * 13) * 0.055;
        return [gx + jx, gy + jy];
      }
      return [gx, gy];
    });

    if (estiloValido === 'script') {
      glifo = suavizarChaikin(glifo);
    } else if (estiloValido === 'outline') {
      glifo = gerarContornoDuplo(glifo, 0.095);
    } else if (estiloValido === 'block') {
      glifo = ortogonalizarSegmentos(gerarContornoDuplo(glifo, 0.14));
    }

    // Conecta letras vizinhas usando o ponto mais baixo apenas na transição
    // externa (sem criar hastes verticais dentro de `O` ou transformar `V` em `M`).
    const espacoEfetivo =
      estiloValido === 'grid'
        ? Math.min(espaco, 0.25)
        : estiloValido === 'block'
          ? Math.max(espaco, 0.35)
          : espaco;
    if (pontosBrutos.length > 0) {
      const primeiro = glifo[0];
      const baseAnterior = pontosBrutos[pontosBrutos.length - 1];
      const yCon = Math.max(baseAnterior[1], primeiro[1], estiloValido === 'grid' ? 1 : 0.92);
      if (
        estiloValido === 'grid' ||
        (Math.abs(baseAnterior[1] - yCon) > 0.15 && Math.abs(primeiro[1] - yCon) > 0.15)
      ) {
        if (estiloValido === 'grid') {
          pontosBrutos.push([baseAnterior[0], 1]);
          pontosBrutos.push([offsetX + primeiro[0] * larguraGlifo, 1]);
        } else {
          pontosBrutos.push([offsetX - espacoEfetivo * 0.5, yCon]);
        }
      } else {
        const inicioX = offsetX + primeiro[0] * larguraGlifo;
        if (Math.abs(baseAnterior[1] - 1) <= 0.08 && Math.abs(primeiro[1] - 1) <= 0.08) {
          pontosBrutos.push([inicioX, 1]);
        }
      }
    }

    for (const [gx, gy] of glifo) {
      pontosBrutos.push([offsetX + gx * larguraGlifo, gy]);
    }

    offsetX += larguraGlifo + (estiloValido === 'script' ? espacoEfetivo * 0.5 : espacoEfetivo);
  }

  if (pontosBrutos.length < 2) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pontosBrutos) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const larguraTotal = Math.max(1e-6, maxX - minX);
  const alturaTotal = Math.max(1e-6, maxY - minY);
  const pontos = pontosBrutos.map(([x, y]) => [
    Math.round(((x - minX) / larguraTotal) * 1000) / 1000,
    Math.round(((y - minY) / alturaTotal) * 1000) / 1000,
  ]);

  return {
    id: `texto-${estiloValido}-${limpo.toLowerCase().replaceAll(' ', '-')}`,
    name: estiloValido === 'sans' ? limpo : `${limpo} (${estiloValido})`,
    type: 'polyline',
    closed: false,
    tension: estiloValido === 'script' ? 0.45 : 0.2,
    aspectRatio: Math.max(1, Math.min(6, larguraTotal / Math.max(0.5, alturaTotal))),
    points: pontos,
  };
}
