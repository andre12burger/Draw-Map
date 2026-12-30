/**
 * @file core/image-tracer.js
 * @description Vetorizador client-side puro (zero dependências, compatível com
 * CSP estrita) para converter uma silhueta/logo raster em um molde limpo
 * normalizado `[0, 1]` pronto para `map/shapes.js`.
 *
 * Pipeline (Moore-Neighbor + Douglas-Peucker):
 * 1. Binarização por luminância (respeitando canal alfa);
 * 2. Filtro da maior componente conexa (remove marcas d'água, logos e ruído);
 * 3. Flood-fill do fundo externo para preencher buracos internos e isolar a
 *    silhueta externa contínua;
 * 4. Moore-Neighbor Boundary Tracing (caminhada ordenada pixel a pixel pela
 *    borda externa — zero saltos aleatórios / zero zigue-zague);
 * 5. Simplificação Douglas-Peucker com tolerância adaptativa para preservar
 *    pontas, caudas, patas e orelhas dentro de `maxPontos`.
 */

function pixelAtivo(data, idx, limiar) {
  const r = data[idx];
  const g = data[idx + 1];
  const b = data[idx + 2];
  const a = data[idx + 3];
  if (a < 128) return false;
  const luminancia = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminancia < limiar;
}

/**
 * Mantém apenas a maior componente conexa de pixels ativos (4-vizinhos),
 * descartando marcas d'água pequenas, textos e ruídos isolados.
 */
function manterMaiorComponente(mascara, largura, altura) {
  const total = largura * altura;
  const visitado = new Uint8Array(total);
  const fila = new Int32Array(total);
  let melhor = null;
  let melhorTam = 0;

  for (let i = 0; i < total; i += 1) {
    if (!mascara[i] || visitado[i]) continue;
    let ini = 0;
    let fim = 0;
    visitado[i] = 1;
    fila[fim++] = i;

    while (ini < fim) {
      const idx = fila[ini++];
      const y = (idx / largura) | 0;
      const x = idx - y * largura;
      if (x > 0) {
        const n = idx - 1;
        if (mascara[n] && !visitado[n]) {
          visitado[n] = 1;
          fila[fim++] = n;
        }
      }
      if (x < largura - 1) {
        const n = idx + 1;
        if (mascara[n] && !visitado[n]) {
          visitado[n] = 1;
          fila[fim++] = n;
        }
      }
      if (y > 0) {
        const n = idx - largura;
        if (mascara[n] && !visitado[n]) {
          visitado[n] = 1;
          fila[fim++] = n;
        }
      }
      if (y < altura - 1) {
        const n = idx + largura;
        if (mascara[n] && !visitado[n]) {
          visitado[n] = 1;
          fila[fim++] = n;
        }
      }
    }

    if (fim > melhorTam) {
      melhorTam = fim;
      melhor = fila.slice(0, fim);
    }
  }

  const limpa = new Uint8Array(total);
  if (melhor) {
    for (let k = 0; k < melhor.length; k += 1) limpa[melhor[k]] = 1;
  }
  return { mascara: limpa, pixels: melhorTam };
}

/**
 * Preenche buracos internos (ex.: olhos, janelas) inundando o fundo a partir
 * das bordas de uma imagem com padding de 1 px.
 */
function preencherBuracosInternos(mascara, largura, altura) {
  const pw = largura + 2;
  const ph = altura + 2;
  const pad = new Uint8Array(pw * ph);
  for (let y = 0; y < altura; y += 1) {
    const srcOff = y * largura;
    const dstOff = (y + 1) * pw + 1;
    for (let x = 0; x < largura; x += 1) {
      pad[dstOff + x] = mascara[srcOff + x];
    }
  }

  const ext = new Uint8Array(pw * ph);
  const fila = new Int32Array(pw * ph);
  let ini = 0;
  let fim = 0;
  ext[0] = 1;
  fila[fim++] = 0;

  while (ini < fim) {
    const idx = fila[ini++];
    const y = (idx / pw) | 0;
    const x = idx - y * pw;
    if (x > 0) {
      const n = idx - 1;
      if (!pad[n] && !ext[n]) {
        ext[n] = 1;
        fila[fim++] = n;
      }
    }
    if (x < pw - 1) {
      const n = idx + 1;
      if (!pad[n] && !ext[n]) {
        ext[n] = 1;
        fila[fim++] = n;
      }
    }
    if (y > 0) {
      const n = idx - pw;
      if (!pad[n] && !ext[n]) {
        ext[n] = 1;
        fila[fim++] = n;
      }
    }
    if (y < ph - 1) {
      const n = idx + pw;
      if (!pad[n] && !ext[n]) {
        ext[n] = 1;
        fila[fim++] = n;
      }
    }
  }

  const solida = new Uint8Array(largura * altura);
  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      if (!ext[(y + 1) * pw + (x + 1)]) solida[y * largura + x] = 1;
    }
  }
  return solida;
}

// 8 direções no sentido horário: E, SE, S, SW, W, NW, N, NE
const DIRS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/**
 * Percorre o contorno externo em ordem geométrica exata (Moore-Neighbor Tracing).
 */
function tracarMooreNeighbor(mascara, largura, altura) {
  const ativo = (x, y) =>
    x >= 0 && y >= 0 && x < largura && y < altura && mascara[y * largura + x] === 1;

  let sx = -1;
  let sy = -1;
  for (let y = 0; y < altura && sy === -1; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      if (ativo(x, y)) {
        sx = x;
        sy = y;
        break;
      }
    }
  }
  if (sx === -1) return [];

  const contorno = [[sx, sy]];
  let cx = sx;
  let cy = sy;
  // Entrada vindo do oeste (sx - 1, sy), garantidamente vazio
  let backDir = 4;
  const limitePassos = largura * altura * 4;

  for (let passo = 0; passo < limitePassos; passo += 1) {
    let achou = false;
    let nextDir = 0;
    for (let k = 1; k <= 8; k += 1) {
      const d = (backDir + k) % 8;
      const nx = cx + DIRS[d][0];
      const ny = cy + DIRS[d][1];
      if (ativo(nx, ny)) {
        nextDir = d;
        cx = nx;
        cy = ny;
        // O vizinho vazio imediatamente anterior à direção encontrada é o novo backtrack
        const prevD = (d + 7) % 8;
        const bx = cx - DIRS[d][0] + DIRS[prevD][0];
        const by = cy - DIRS[d][1] + DIRS[prevD][1];
        const dxB = bx - cx;
        const dyB = by - cy;
        backDir = DIRS.findIndex(([dx, dy]) => dx === dxB && dy === dyB);
        if (backDir === -1) backDir = (d + 4) % 8;
        achou = true;
        break;
      }
    }
    if (!achou) break;
    if (cx === sx && cy === sy && contorno.length > 2) break;
    contorno.push([cx, cy]);
    void nextDir;
  }

  return contorno;
}

function distPerpSq(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const px = p[0] - a[0];
    const py = p[1] - a[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const px = p[0] - (a[0] + t * dx);
  const py = p[1] - (a[1] + t * dy);
  return px * px + py * py;
}

function simplificarDP(pts, eps) {
  if (pts.length <= 3) return pts;
  const epsSq = eps * eps;
  const manter = new Uint8Array(pts.length);
  manter[0] = 1;
  manter[pts.length - 1] = 1;
  const pilha = [[0, pts.length - 1]];

  while (pilha.length > 0) {
    const [ini, fim] = pilha.pop();
    let maxD2 = 0;
    let idxMax = -1;
    for (let i = ini + 1; i < fim; i += 1) {
      const d2 = distPerpSq(pts[i], pts[ini], pts[fim]);
      if (d2 > maxD2) {
        maxD2 = d2;
        idxMax = i;
      }
    }
    if (maxD2 > epsSq && idxMax !== -1) {
      manter[idxMax] = 1;
      if (idxMax - ini > 1) pilha.push([ini, idxMax]);
      if (fim - idxMax > 1) pilha.push([idxMax, fim]);
    }
  }

  const out = [];
  for (let i = 0; i < pts.length; i += 1) {
    if (manter[i]) out.push(pts[i]);
  }
  return out;
}

function reduzirContornoFechado(contorno, maxPontos) {
  const limite = Math.max(6, maxPontos);
  if (contorno.length <= limite) return contorno;

  const fechado = [...contorno, contorno[0]];
  let eps = 0.6;
  let reduzido = simplificarDP(fechado, eps);
  for (let iter = 0; iter < 12 && reduzido.length > limite + 1; iter += 1) {
    eps *= 1.35;
    reduzido = simplificarDP(fechado, eps);
  }
  reduzido.pop();

  if (reduzido.length > limite) {
    const out = [];
    const passo = reduzido.length / limite;
    for (let i = 0; i < limite; i += 1) out.push(reduzido[Math.floor(i * passo)]);
    return out;
  }
  return reduzido.length >= 4 ? reduzido : contorno.slice(0, Math.min(contorno.length, limite));
}

/**
 * Extrai um contorno externo limpo e ordenado em `[0, 1]` a partir de pixels RGBA.
 * @param {Uint8ClampedArray|Array<number>} data - bytes RGBA
 * @param {number} largura
 * @param {number} altura
 * @param {{limiar?:number, maxPontos?:number}} [opcoes]
 * @returns {{id:string, name:string, type:'polygon', closed:true, tension:number, aspectRatio:number, bounds:Object, points:Array<[number, number]>}|null}
 */
export function extrairContornoBinario(
  data,
  largura,
  altura,
  { limiar = 180, maxPontos = 80 } = {},
) {
  if (!data || largura < 3 || altura < 3) return null;

  const bruta = new Uint8Array(largura * altura);
  let ativos = 0;
  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      if (pixelAtivo(data, (y * largura + x) * 4, limiar)) {
        bruta[y * largura + x] = 1;
        ativos += 1;
      }
    }
  }
  if (ativos < 4) return null;

  const { mascara: principal, pixels } = manterMaiorComponente(bruta, largura, altura);
  if (pixels < 4) return null;

  const solida = preencherBuracosInternos(principal, largura, altura);
  const contorno = tracarMooreNeighbor(solida, largura, altura);
  if (contorno.length < 3) return null;

  const reduzidos = reduzirContornoFechado(contorno, maxPontos);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of reduzidos) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const normalizados = reduzidos.map(([x, y]) => [
    Math.round(((x - minX) / w) * 1000) / 1000,
    Math.round(((y - minY) / h) * 1000) / 1000,
  ]);
  normalizados.push([...normalizados[0]]);

  return {
    id: `imagem-traced-${Date.now()}`,
    name: 'Image',
    type: 'polygon',
    closed: true,
    tension: 0.25,
    aspectRatio: Math.max(0.25, Math.min(4, w / h)),
    bounds: { minX, minY, maxX, maxY, largura, altura },
    points: normalizados,
  };
}
