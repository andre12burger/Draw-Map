/**
 * @file map/search-area.js
 * @description Máscara espacial raster de alta resolução para a área de desenho
 * do motor `Spots`:
 * - Preenchimento inteligente: (1) segmentos de ruas locais (quando carregados),
 *   (2) detecção terra/água sobre tiles OSM já renderizados na tela (zero CORS
 *   extra e zero chamadas de API) com flood-fill conectado a partir do centro
 *   da forma/mapa para isolar a península/cidade da água e de ilhas vizinhas, ou
 *   (3) fallback para a vista atual.
 * - Pincel e Borracha suaves estilo Paint (cápsulas redondas contínuas em
 *   buffer `Uint8Array`, renderizadas em `<canvas>` único com borda de contorno).
 */

const METROS_POR_GRAU = 111_320;
const MAX_SPAN_DEG = 0.5;
const LARGURA_PADRAO = 512;
const ALTURA_MIN = 160;
const ALTURA_MAX = 384;

function limitar(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function pontoNoBbox(lat, lng, bbox) {
  return lat >= bbox.minLat && lat <= bbox.maxLat && lng >= bbox.minLng && lng <= bbox.maxLng;
}

function normalizarBbox(bbox) {
  const latCentro = (bbox.minLat + bbox.maxLat) / 2;
  const halfCap = MAX_SPAN_DEG / 2;
  const norm = {
    minLat: Math.max(latCentro - halfCap, bbox.minLat),
    maxLat: Math.min(latCentro + halfCap, bbox.maxLat),
    minLng: bbox.minLng,
    maxLng: bbox.maxLng,
  };
  const dLng = Math.max(1e-5, norm.maxLng - norm.minLng);
  if (dLng > MAX_SPAN_DEG) {
    const lngC = (norm.minLng + norm.maxLng) / 2;
    norm.minLng = lngC - halfCap;
    norm.maxLng = lngC + halfCap;
  }
  return norm;
}

function dimensoesPadrao(norm) {
  const latC = (norm.minLat + norm.maxLat) * 0.5;
  const cosLat = Math.max(0.15, Math.cos((latC * Math.PI) / 180));
  const dLat = Math.max(1e-5, norm.maxLat - norm.minLat);
  const dLng = Math.max(1e-5, norm.maxLng - norm.minLng);
  const aspect = dLat / (dLng * cosLat);
  return {
    cols: LARGURA_PADRAO,
    rows: limitar(Math.round(LARGURA_PADRAO * aspect), ALTURA_MIN, ALTURA_MAX),
  };
}

/**
 * Classifica um pixel RGB de tile padrão OpenStreetMap Carto como água
 * (oceanos, lagoas, rios, canais, linhas tracejadas de balsa e rótulos azuis).
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {boolean}
 */
export function ehCorAguaOsm(r, g, b) {
  // Água padrão OSM Carto (#aad3df) e variações de rios/lagos/costa
  if (b >= 180 && b - r >= 22 && b >= g - 4) return true;
  // Canais profundos, rótulos hidrográficos e linhas tracejadas de balsa
  if (b >= 140 && b - r >= 28 && b > g) return true;
  return false;
}

function geoParaGrid(lat, lng, bbox, cols, rows) {
  const x = ((lng - bbox.minLng) / Math.max(1e-9, bbox.maxLng - bbox.minLng)) * cols;
  const y = ((lat - bbox.minLat) / Math.max(1e-9, bbox.maxLat - bbox.minLat)) * rows;
  return { x, y };
}

/**
 * Mantém apenas a componente conexa de terra que contém `semente` (ou o pixel
 * ativo mais próximo dela), removendo ilhas/margens opostas separadas por água.
 */
export function inundarComponenteConectado(mascara, semente) {
  if (!mascara?.ativas || !semente) return 0;
  const { bbox, cols, rows, ativas } = mascara;
  const pt = geoParaGrid(Number(semente.lat), Number(semente.lng), bbox, cols, rows);
  let sx = limitar(Math.floor(pt.x), 0, cols - 1);
  let sy = limitar(Math.floor(pt.y), 0, rows - 1);

  if (ativas[sy * cols + sx] !== 1) {
    // Se a semente cair na água, procura o ponto de terra mais próximo em raio local.
    const maxR = Math.max(8, Math.round(Math.min(cols, rows) * 0.28));
    let achou = false;
    for (let rad = 1; rad <= maxR && !achou; rad += 1) {
      for (let dy = -rad; dy <= rad && !achou; dy += 1) {
        for (let dx = -rad; dx <= rad && !achou; dx += 1) {
          if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
          const nx = sx + dx;
          const ny = sy + dy;
          if (nx >= 0 && nx < cols && ny >= 0 && ny < rows && ativas[ny * cols + nx] === 1) {
            sx = nx;
            sy = ny;
            achou = true;
          }
        }
      }
    }
    if (!achou) return 0;
  }

  const total = cols * rows;
  const visitado = new Uint8Array(total);
  const fila = new Int32Array(total);
  let ini = 0;
  let fim = 0;
  const startIdx = sy * cols + sx;
  visitado[startIdx] = 1;
  fila[fim++] = startIdx;

  while (ini < fim) {
    const idx = fila[ini++];
    const row = (idx / cols) | 0;
    const col = idx - row * cols;

    if (col > 0) {
      const n = idx - 1;
      if (ativas[n] === 1 && !visitado[n]) {
        visitado[n] = 1;
        fila[fim++] = n;
      }
    }
    if (col < cols - 1) {
      const n = idx + 1;
      if (ativas[n] === 1 && !visitado[n]) {
        visitado[n] = 1;
        fila[fim++] = n;
      }
    }
    if (row > 0) {
      const n = idx - cols;
      if (ativas[n] === 1 && !visitado[n]) {
        visitado[n] = 1;
        fila[fim++] = n;
      }
    }
    if (row < rows - 1) {
      const n = idx + cols;
      if (ativas[n] === 1 && !visitado[n]) {
        visitado[n] = 1;
        fila[fim++] = n;
      }
    }
  }

  ativas.set(visitado);
  return fim;
}

/**
 * Remove micro-furos internos (ícones azuis, rótulos ou escudos rodoviários sobre
 * terra) sem fechar canais largos de água.
 */
function selarMicroFuros(mascara, passadas = 2) {
  const { cols, rows, ativas } = mascara;
  const copia = new Uint8Array(ativas.length);
  for (let p = 0; p < passadas; p += 1) {
    copia.set(ativas);
    for (let row = 1; row < rows - 1; row += 1) {
      const base = row * cols;
      for (let col = 1; col < cols - 1; col += 1) {
        const idx = base + col;
        if (copia[idx] === 1) continue;
        const viz = copia[idx - 1] + copia[idx + 1] + copia[idx - cols] + copia[idx + cols];
        if (viz >= 3) ativas[idx] = 1;
      }
    }
  }
}

/**
 * Pinta/apaga uma cápsula arredondada contínua (estilo pincel/borracha do Paint)
 * entre `p1` e `p2` no buffer da máscara. Retorna `{ alteradas, dirty }`.
 */
export function aplicarSegmentoPincelMascara(mascara, p1, p2, raioM = 250, ativo = false) {
  if (!mascara?.ativas || !p1 || !p2) return { alteradas: 0, dirty: null };
  const { bbox, cols, rows, ativas } = mascara;
  const lat1 = Number(Array.isArray(p1) ? p1[0] : p1.lat);
  const lng1 = Number(Array.isArray(p1) ? p1[1] : p1.lng);
  const lat2 = Number(Array.isArray(p2) ? p2[0] : p2.lat);
  const lng2 = Number(Array.isArray(p2) ? p2[1] : p2.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return { alteradas: 0, dirty: null };

  const latRef = (lat1 + lat2) * 0.5;
  const cosLat = Math.max(0.1, Math.cos((latRef * Math.PI) / 180));
  const rM = Math.max(10, Number(raioM) || 250);
  const r2 = rM * rM;
  const sLat = (bbox.maxLat - bbox.minLat) / rows;
  const sLng = (bbox.maxLng - bbox.minLng) / cols;

  const padLat = rM / METROS_POR_GRAU;
  const padLng = rM / (METROS_POR_GRAU * cosLat);
  const minRow = limitar(
    Math.floor((Math.min(lat1, lat2) - padLat - bbox.minLat) / sLat),
    0,
    rows - 1,
  );
  const maxRow = limitar(
    Math.ceil((Math.max(lat1, lat2) + padLat - bbox.minLat) / sLat),
    0,
    rows - 1,
  );
  const minCol = limitar(
    Math.floor((Math.min(lng1, lng2) - padLng - bbox.minLng) / sLng),
    0,
    cols - 1,
  );
  const maxCol = limitar(
    Math.ceil((Math.max(lng1, lng2) + padLng - bbox.minLng) / sLng),
    0,
    cols - 1,
  );

  const ax = 0;
  const ay = 0;
  const bx = (lng2 - lng1) * METROS_POR_GRAU * cosLat;
  const by = (lat2 - lat1) * METROS_POR_GRAU;
  const lenSq = bx * bx + by * by;
  const valor = ativo ? 1 : 0;
  let alteradas = 0;

  for (let row = minRow; row <= maxRow; row += 1) {
    const cLat = bbox.minLat + (row + 0.5) * sLat;
    const py = (cLat - lat1) * METROS_POR_GRAU;
    const base = row * cols;
    for (let col = minCol; col <= maxCol; col += 1) {
      const idx = base + col;
      if (ativas[idx] === valor) continue;
      const cLng = bbox.minLng + (col + 0.5) * sLng;
      const px = (cLng - lng1) * METROS_POR_GRAU * cosLat;
      let dx;
      let dy;
      if (lenSq <= 1e-4) {
        dx = px - ax;
        dy = py - ay;
      } else {
        const t = limitar((px * bx + py * by) / lenSq, 0, 1);
        dx = px - t * bx;
        dy = py - t * by;
      }
      if (dx * dx + dy * dy <= r2) {
        ativas[idx] = valor;
        alteradas += 1;
      }
    }
  }

  return {
    alteradas,
    dirty: alteradas > 0 ? { minRow, maxRow, minCol, maxCol } : null,
  };
}

/**
 * Pinta (`ativo = true`) ou apaga (`ativo = false`) disco redondo em torno de `centro`.
 */
export function aplicarPincelMascara(mascara, centro, raioM = 250, ativo = false) {
  return aplicarSegmentoPincelMascara(mascara, centro, centro, raioM, ativo).alteradas;
}

/**
 * Cria uma máscara raster para um bbox. Prioridade:
 * 1) `ruas` locais → rasteriza segmentos viários em cápsulas orgânicas;
 * 2) `terraMask` (`Uint8Array` `cols×rows`) → contorno terra/água (OSM);
 * 3) Preenchimento completo da vista.
 * @param {{minLat:number, maxLat:number, minLng:number, maxLng:number}} bbox
 * @param {{cols?:number, rows?:number, ruas?:Array, raioRuaM?:number, terraMask?:Uint8Array, semente?:{lat:number,lng:number}}} [opcoes]
 */
export function criarMascaraArea(
  bbox,
  { cols, rows, ruas = null, raioRuaM = 115, terraMask = null, semente = null } = {},
) {
  const norm = normalizarBbox(bbox);
  const auto = dimensoesPadrao(norm);
  const c = cols ? Math.max(4, Math.min(512, Math.round(cols))) : auto.cols;
  const r = rows ? Math.max(4, Math.min(512, Math.round(rows))) : auto.rows;
  const total = c * r;
  const ativas = new Uint8Array(total);
  const mascara = {
    bbox: norm,
    cols: c,
    rows: r,
    ativas,
    recortadaPorRuas: false,
    origem: 'viewport',
    padraoKm: Math.max(1e-5, norm.maxLat - norm.minLat),
  };

  const temRuas = Array.isArray(ruas) && ruas.length > 0;
  if (temRuas) {
    let marcou = false;
    for (const item of ruas) {
      const coords = Array.isArray(item?.coords) ? item.coords : item;
      if (!Array.isArray(coords) || coords.length === 0) continue;
      if (coords.length === 1) {
        const pt = coords[0];
        if (aplicarPincelMascara(mascara, pt, raioRuaM, true) > 0) marcou = true;
        continue;
      }
      for (let i = 0; i < coords.length - 1; i += 1) {
        const a = coords[i];
        const b = coords[i + 1];
        if (!a || !b) continue;
        if (
          !pontoNoBbox(Number(a[0]), Number(a[1]), norm) &&
          !pontoNoBbox(Number(b[0]), Number(b[1]), norm)
        ) {
          continue;
        }
        const res = aplicarSegmentoPincelMascara(mascara, a, b, raioRuaM, true);
        if (res.alteradas > 0) marcou = true;
      }
    }
    if (marcou) {
      mascara.recortadaPorRuas = true;
      mascara.origem = 'roads';
      selarMicroFuros(mascara, 1);
      return mascara;
    }
  }

  if (terraMask instanceof Uint8Array && terraMask.length === total) {
    ativas.set(terraMask);
    if (semente) {
      const mantidas = inundarComponenteConectado(mascara, semente);
      if (mantidas === 0) {
        ativas.set(terraMask);
      }
    }
    selarMicroFuros(mascara, 2);
    const totalAtivas = contarCelulasAtivas(mascara);
    if (totalAtivas > 0) {
      mascara.origem = 'osm-land';
      return mascara;
    }
  }

  ativas.fill(1);
  return mascara;
}

/**
 * Extrai a máscara terra/água diretamente dos tiles OSM já exibidos no mapa
 * (`crossOrigin: 'anonymous'`), com zero requisições extras de rede.
 * Retorna `{ cols, rows, terraMask }` ou `null` se não houver tiles legíveis.
 */
export function extrairMascaraTerraDeMapa(mapa, bbox, { semente = null } = {}) {
  if (!mapa?.getContainer || !mapa?.containerPointToLatLng || typeof document === 'undefined') {
    return null;
  }
  const container = mapa.getContainer();
  const imgs = Array.from(container.querySelectorAll('.leaflet-tile-pane img.leaflet-tile')).filter(
    (img) =>
      img.complete &&
      img.naturalWidth > 0 &&
      typeof img.src === 'string' &&
      img.src.includes('tile.openstreetmap.org'),
  );
  if (imgs.length === 0) return null;

  const norm = normalizarBbox(bbox);
  const { cols, rows } = dimensoesPadrao(norm);
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext?.('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const contRect = container.getBoundingClientRect();
  const dLng = Math.max(1e-6, norm.maxLng - norm.minLng);
  const dLat = Math.max(1e-6, norm.maxLat - norm.minLat);

  try {
    let desenhou = 0;
    for (const img of imgs) {
      const r = img.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const nw = mapa.containerPointToLatLng([r.left - contRect.left, r.top - contRect.top]);
      const se = mapa.containerPointToLatLng([r.right - contRect.left, r.bottom - contRect.top]);
      const dx = ((nw.lng - norm.minLng) / dLng) * cols;
      const dy = ((norm.maxLat - nw.lat) / dLat) * rows;
      const dw = ((se.lng - nw.lng) / dLng) * cols;
      const dh = ((nw.lat - se.lat) / dLat) * rows;
      if (dx + dw < 0 || dx > cols || dy + dh < 0 || dy > rows) continue;
      ctx.drawImage(img, dx, dy, dw, dh);
      desenhou += 1;
    }
    if (desenhou === 0) return null;

    const { data } = ctx.getImageData(0, 0, cols, rows);
    const terraMask = new Uint8Array(cols * rows);
    let terra = 0;
    let agua = 0;
    // O buffer lógico tem row=0 em minLat (sul) e canvas tem y=0 em maxLat (norte).
    for (let cy = 0; cy < rows; cy += 1) {
      const row = rows - 1 - cy;
      const rowOff = row * cols;
      const pixRow = cy * cols * 4;
      for (let col = 0; col < cols; col += 1) {
        const i = pixRow + col * 4;
        const a = data[i + 3];
        if (a < 128) continue;
        if (ehCorAguaOsm(data[i], data[i + 1], data[i + 2])) {
          agua += 1;
        } else {
          terraMask[rowOff + col] = 1;
          terra += 1;
        }
      }
    }
    const carregados = terra + agua;
    if (carregados < cols * rows * 0.1 || terra === 0) return null;
    // Se praticamente não há água (ex.: cidade do interior ou tile stub), retorna mesmo assim
    // como `terraMask` apenas se recortou algo; senão deixa cair no fallback normal.
    if (agua < cols * rows * 0.008) return null;

    return criarMascaraArea(norm, { cols, rows, terraMask, semente });
  } catch {
    // Canvas contaminado por CORS ou indisponível no navegador.
    return null;
  }
}

/**
 * Renderiza o buffer `Uint8Array` em um `<canvas>` com preenchimento translúcido
 * suave e contorno nítido em `--fit` (`#0f766e`). Suporta atualização parcial (`dirty`).
 */
export function renderizarMascaraNoCanvas(mascara, canvas, dirty = null) {
  if (!mascara?.ativas || !canvas) return;
  const { cols, rows, ativas } = mascara;
  if (canvas.width !== cols) canvas.width = cols;
  if (canvas.height !== rows) canvas.height = rows;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;

  const minRow = dirty ? Math.max(0, dirty.minRow - 2) : 0;
  const maxRow = dirty ? Math.min(rows - 1, dirty.maxRow + 2) : rows - 1;
  const minCol = dirty ? Math.max(0, dirty.minCol - 2) : 0;
  const maxCol = dirty ? Math.min(cols - 1, dirty.maxCol + 2) : cols - 1;

  const subW = maxCol - minCol + 1;
  const subH = maxRow - minRow + 1;
  const img = ctx.createImageData(subW, subH);
  const out = img.data;

  for (let row = minRow; row <= maxRow; row += 1) {
    const cy = maxRow - row;
    const base = row * cols;
    for (let col = minCol; col <= maxCol; col += 1) {
      const idx = base + col;
      if (ativas[idx] !== 1) continue;
      const ehBorda =
        row === 0 ||
        row === rows - 1 ||
        col === 0 ||
        col === cols - 1 ||
        ativas[idx - 1] === 0 ||
        ativas[idx + 1] === 0 ||
        ativas[idx - cols] === 0 ||
        ativas[idx + cols] === 0;
      const outIdx = (cy * subW + (col - minCol)) * 4;
      out[outIdx] = 15;
      out[outIdx + 1] = 118;
      out[outIdx + 2] = 110;
      out[outIdx + 3] = ehBorda ? 220 : 54;
    }
  }

  ctx.putImageData(img, minCol, rows - 1 - maxRow);
}

/**
 * Conta pixels ativos na máscara.
 */
export function contarCelulasAtivas(mascara) {
  if (!mascara?.ativas) return 0;
  let total = 0;
  for (let i = 0; i < mascara.ativas.length; i += 1) total += mascara.ativas[i];
  return total;
}

/**
 * Verifica se um ponto `[lat, lng]` ou `{lat, lng}` cai na área permitida.
 */
export function pontoPermitidoNaMascara(mascara, ponto) {
  if (!mascara?.ativas || !ponto) return true;
  const lat = Number(Array.isArray(ponto) ? ponto[0] : ponto.lat);
  const lng = Number(Array.isArray(ponto) ? ponto[1] : ponto.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const { bbox, cols, rows, ativas } = mascara;
  if (!pontoNoBbox(lat, lng, bbox)) return false;
  const row = limitar(
    Math.floor(((lat - bbox.minLat) / (bbox.maxLat - bbox.minLat)) * rows),
    0,
    rows - 1,
  );
  const col = limitar(
    Math.floor(((lng - bbox.minLng) / (bbox.maxLng - bbox.minLng)) * cols),
    0,
    cols - 1,
  );
  return ativas[row * cols + col] === 1;
}

/**
 * Calcula a fração de vértices de `pontos` que estão dentro da área permitida.
 */
export function coberturaNaMascara(mascara, pontos) {
  if (!mascara?.ativas || !Array.isArray(pontos) || pontos.length === 0) return 1;
  let dentro = 0;
  for (const p of pontos) {
    if (pontoPermitidoNaMascara(mascara, p)) dentro += 1;
  }
  return dentro / pontos.length;
}

/**
 * Avalia se **todos os segmentos** (vértices + amostras intermediárias a cada
 * `passoM` metros) permanecem dentro da área pintada — impede que arestas
 * atravessem água ou áreas apagadas entre dois vértices em terra firme.
 */
export function coberturaSegmentosNaMascara(mascara, pontos, fechada = false, passoM = 25) {
  if (!mascara?.ativas || !Array.isArray(pontos) || pontos.length === 0) return 1;
  const norm = pontos
    .map((p) =>
      Array.isArray(p)
        ? { lat: Number(p[0]), lng: Number(p[1]) }
        : { lat: Number(p?.lat), lng: Number(p?.lng) },
    )
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (norm.length === 0) return 1;
  if (norm.length === 1) return pontoPermitidoNaMascara(mascara, norm[0]) ? 1 : 0;

  let total = 0;
  let dentro = 0;
  const limite = fechada ? norm.length : norm.length - 1;
  const passo = Math.max(15, Number(passoM) || 50);

  for (let i = 0; i < limite; i += 1) {
    const a = norm[i];
    const b = norm[(i + 1) % norm.length];
    const cosLat = Math.max(0.1, Math.cos(((a.lat + b.lat) * 0.5 * Math.PI) / 180));
    const distM = Math.hypot(
      (b.lat - a.lat) * METROS_POR_GRAU,
      (b.lng - a.lng) * METROS_POR_GRAU * cosLat,
    );
    const divisoes = Math.max(1, Math.min(20, Math.ceil(distM / passo)));
    for (let s = 0; s < divisoes; s += 1) {
      const t = s / divisoes;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lng = a.lng + (b.lng - a.lng) * t;
      total += 1;
      if (pontoPermitidoNaMascara(mascara, [lat, lng])) dentro += 1;
    }
  }
  const ultimo = norm[fechada ? 0 : norm.length - 1];
  total += 1;
  if (pontoPermitidoNaMascara(mascara, ultimo)) dentro += 1;
  return total > 0 ? dentro / total : 1;
}

/**
 * Mede a fração de um disco de raio `raioM` em torno de `{lat, lng}` que cabe
 * dentro da máscara (centro + 6 pontos internos + 12 pontos na borda).
 */
function folgaDiscoNaMascara(mascara, lat, lng, raioM) {
  if (!pontoPermitidoNaMascara(mascara, [lat, lng])) return 0;
  if (raioM <= 0) return 1;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  let total = 1;
  let dentro = 1;
  for (const [fator, n] of [
    [0.5, 6],
    [1, 12],
  ]) {
    const r = raioM * fator;
    for (let k = 0; k < n; k += 1) {
      const ang = (k / n) * Math.PI * 2;
      const pLat = lat + (Math.sin(ang) * r) / METROS_POR_GRAU;
      const pLng = lng + (Math.cos(ang) * r) / (METROS_POR_GRAU * cosLat);
      total += 1;
      if (pontoPermitidoNaMascara(mascara, [pLat, pLng])) dentro += 1;
    }
  }
  return dentro / total;
}

/**
 * Amostra até `maxPontos` centros espalhados pelas regiões mais internas da
 * máscara. Quando `raioFormaM > 0`, prioriza locais onde o **disco inteiro** da
 * forma cabe dentro da área pintada (evitando água e bordas cortadas).
 */
export function amostrarCentrosMascara(mascara, maxPontos = 8, raioFormaM = 0) {
  if (!mascara?.ativas) return [];
  const { bbox, cols, rows, ativas } = mascara;
  const sLat = (bbox.maxLat - bbox.minLat) / rows;
  const sLng = (bbox.maxLng - bbox.minLng) / cols;
  const passo = Math.max(1, Math.floor(Math.min(cols, rows) / 24));
  const candidatos = [];

  for (let row = 0; row < rows; row += passo) {
    for (let col = 0; col < cols; col += passo) {
      if (ativas[row * cols + col] !== 1) continue;
      const lat = bbox.minLat + (row + 0.5) * sLat;
      const lng = bbox.minLng + (col + 0.5) * sLng;
      let folga;
      if (raioFormaM > 0) {
        folga = folgaDiscoNaMascara(mascara, lat, lng, raioFormaM);
      } else {
        let vizinhos = 0;
        const rViz = Math.max(1, passo);
        for (let dr = -rViz; dr <= rViz; dr += rViz) {
          for (let dc = -rViz; dc <= rViz; dc += rViz) {
            const nr = row + dr;
            const nc = col + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && ativas[nr * cols + nc] === 1) {
              vizinhos += 1;
            }
          }
        }
        folga = vizinhos / 9;
      }
      candidatos.push({ lat, lng, folga });
    }
  }

  if (candidatos.length === 0) return [];
  candidatos.sort((a, b) => b.folga - a.folga);
  const cabem = raioFormaM > 0 ? candidatos.filter((c) => c.folga >= 0.99) : [];
  const pool = cabem.length > 0 ? cabem : candidatos;
  const escolhidos = [];
  const minDistSq = ((bbox.maxLat - bbox.minLat) / Math.max(2, Math.sqrt(maxPontos))) ** 2 * 0.45;
  for (const c of pool) {
    if (escolhidos.length >= maxPontos) break;
    const perto = escolhidos.some((e) => {
      const dl = e.lat - c.lat;
      const dg = e.lng - c.lng;
      return dl * dl + dg * dg < minDistSq;
    });
    if (!perto) escolhidos.push({ lat: c.lat, lng: c.lng });
  }
  return escolhidos;
}

const CHAVE_MASCARA_STORAGE = 'draw-map-area-mask-v1';

/**
 * Serializa a máscara raster via Run-Length Encoding (`Uint8Array` → string compacta).
 */
export function codificarMascaraRle(mascara) {
  if (!mascara?.ativas || !mascara?.bbox) return null;
  const { ativas, cols, rows, bbox, origem } = mascara;
  const runs = [];
  let atual = ativas[0] ? 1 : 0;
  let cont = 1;
  for (let i = 1; i < ativas.length; i += 1) {
    const v = ativas[i] ? 1 : 0;
    if (v === atual) {
      cont += 1;
    } else {
      runs.push(cont);
      atual = v;
      cont = 1;
    }
  }
  runs.push(cont);
  return JSON.stringify({
    v: 1,
    cols,
    rows,
    bbox,
    origem: origem || 'viewport',
    recortadaPorRuas: Boolean(mascara.recortadaPorRuas),
    start: ativas[0] ? 1 : 0,
    runs,
  });
}

/**
 * Reconstrói a máscara a partir do JSON RLE salvo em `localStorage`.
 */
export function decodificarMascaraRle(bruto) {
  if (!bruto || typeof bruto !== 'string') return null;
  try {
    const obj = JSON.parse(bruto);
    if (
      !obj ||
      obj.v !== 1 ||
      !obj.bbox ||
      !Array.isArray(obj.runs) ||
      !Number.isInteger(obj.cols) ||
      !Number.isInteger(obj.rows)
    ) {
      return null;
    }
    const total = obj.cols * obj.rows;
    if (total <= 0 || total > 512 * 512) return null;
    const ativas = new Uint8Array(total);
    let cursor = 0;
    let val = obj.start ? 1 : 0;
    for (const run of obj.runs) {
      const len = Number(run);
      if (!Number.isInteger(len) || len <= 0) return null;
      if (cursor + len > total) return null;
      if (val === 1) ativas.fill(1, cursor, cursor + len);
      cursor += len;
      val = val === 1 ? 0 : 1;
    }
    if (cursor !== total) return null;
    return {
      bbox: obj.bbox,
      cols: obj.cols,
      rows: obj.rows,
      ativas,
      recortadaPorRuas: Boolean(obj.recortadaPorRuas),
      origem: obj.origem || 'viewport',
      padraoKm: Math.max(1e-5, obj.bbox.maxLat - obj.bbox.minLat),
    };
  } catch {
    return null;
  }
}

export function salvarMascaraArea(mascara) {
  try {
    if (!mascara) {
      localStorage.removeItem(CHAVE_MASCARA_STORAGE);
      return;
    }
    const encoded = codificarMascaraRle(mascara);
    if (encoded && encoded.length < 350_000) {
      localStorage.setItem(CHAVE_MASCARA_STORAGE, encoded);
    }
  } catch {
    // Storage indisponível ou cheio.
  }
}

export function carregarMascaraArea() {
  try {
    return decodificarMascaraRle(localStorage.getItem(CHAVE_MASCARA_STORAGE));
  } catch {
    return null;
  }
}
