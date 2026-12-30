/**
 * @file core/image-tracer.js
 * @description Vetorizador client-side puro (sem CDN externa, compatível com
 * CSP estrita) para converter uma silhueta ou logo simples em um molde
 * normalizado `[0, 1]` pronto para o `map/shapes.js`.
 *
 * Pipeline:
 * 1. Binarização por luminância (ou alfa quando a imagem tem transparência);
 * 2. Extração de pixels de borda;
 * 3. Ordenação gulosa por vizinho mais próximo;
 * 4. Simplificação leve de polilinha e normalização em `[0, 1]`.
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
 * Extrai um contorno simplificado normalizado em `[0, 1]` a partir de pixels RGBA.
 * @param {Uint8ClampedArray|Array<number>} data - bytes RGBA
 * @param {number} largura
 * @param {number} altura
 * @param {{limiar?:number, maxPontos?:number}} [opcoes]
 * @returns {{id:string, name:string, type:'polygon', closed:true, tension:number, aspectRatio:number, points:Array<[number, number]>}|null}
 */
export function extrairContornoBinario(
  data,
  largura,
  altura,
  { limiar = 180, maxPontos = 80 } = {},
) {
  if (!data || largura < 3 || altura < 3) return null;

  const mascara = new Uint8Array(largura * altura);
  let ativos = 0;

  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      const ativo = pixelAtivo(data, (y * largura + x) * 4, limiar);
      if (ativo) {
        mascara[y * largura + x] = 1;
        ativos += 1;
      }
    }
  }

  if (ativos < 4) return null;

  const borda = [];
  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      const pos = y * largura + x;
      if (!mascara[pos]) continue;

      const ehBorda =
        x === 0 ||
        y === 0 ||
        x === largura - 1 ||
        y === altura - 1 ||
        !mascara[pos - 1] ||
        !mascara[pos + 1] ||
        !mascara[pos - largura] ||
        !mascara[pos + largura];

      if (ehBorda) borda.push([x, y]);
    }
  }

  if (borda.length < 3) return null;

  // Subamostra se houver muitos pixels de borda para manter ordenação rápida.
  const passoSub = Math.max(1, Math.floor(borda.length / 400));
  const candidatos = borda.filter((_, idx) => idx % passoSub === 0);

  const ordenados = [candidatos[0]];
  const usados = new Uint8Array(candidatos.length);
  usados[0] = 1;

  for (let iter = 1; iter < candidatos.length; iter += 1) {
    const ultimo = ordenados[ordenados.length - 1];
    let melhorIdx = -1;
    let melhorDist = Infinity;

    for (let j = 0; j < candidatos.length; j += 1) {
      if (usados[j]) continue;
      const dx = candidatos[j][0] - ultimo[0];
      const dy = candidatos[j][1] - ultimo[1];
      const d2 = dx * dx + dy * dy;
      if (d2 < melhorDist) {
        melhorDist = d2;
        melhorIdx = j;
      }
    }

    if (melhorIdx === -1) break;
    usados[melhorIdx] = 1;
    ordenados.push(candidatos[melhorIdx]);
  }

  // Reduz para no máximo maxPontos preservando forma geral.
  const limite = Math.max(6, maxPontos);
  const passoFinal = Math.max(1, ordenados.length / limite);
  const reduzidos = [];
  for (let i = 0; i < ordenados.length; i += passoFinal) {
    reduzidos.push(ordenados[Math.floor(i)]);
  }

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
    tension: 0.35,
    aspectRatio: Math.max(0.25, Math.min(4, w / h)),
    bounds: { minX, minY, maxX, maxY, largura, altura },
    points: normalizados,
  };
}
