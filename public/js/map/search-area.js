/**
 * @file map/search-area.js
 * @description Máscara espacial de área de desenho/busca para o motor `Spots`:
 * grade booleana leve (`cols × rows`) renderizada com faixas horizontais
 * fundidas (run-length) em SVG — permite preencher a cidade (recortando
 * automaticamente água/vazios quando há ruas locais carregadas) e apagar ou
 * repintar bairros, quadras ou ruas com pincel/borracha em 60 fps.
 */

const METROS_POR_GRAU = 111_320;
const MAX_SPAN_DEG = 0.5;

function limitar(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function pontoNoBbox(lat, lng, bbox) {
  return lat >= bbox.minLat && lat <= bbox.maxLat && lng >= bbox.minLng && lng <= bbox.maxLng;
}

/**
 * Cria uma máscara de células para um bbox. Se `ruas` contiver geometrias
 * locais (`{coords: [[lat,lng], ...]}`), ativa automaticamente apenas células
 * alcançáveis pelas ruas (com margem opcional de 1 célula).
 * @param {{minLat:number, maxLat:number, minLng:number, maxLng:number}} bbox
 * @param {{cols?:number, rows?:number, ruas?:Array, margemCelulas?:number}} [opcoes]
 */
export function criarMascaraArea(
  bbox,
  { cols = 24, rows = 16, ruas = null, margemCelulas = 0 } = {},
) {
  const latCentro = (bbox.minLat + bbox.maxLat) / 2;
  const halfCap = MAX_SPAN_DEG / 2;
  const norm = {
    minLat: Math.max(latCentro - halfCap, bbox.minLat),
    maxLat: Math.min(latCentro + halfCap, bbox.maxLat),
    minLng: bbox.minLng,
    maxLng: bbox.maxLng,
  };
  const dLat = Math.max(1e-5, norm.maxLat - norm.minLat);
  const dLng = Math.max(1e-5, norm.maxLng - norm.minLng);
  if (dLng > MAX_SPAN_DEG) {
    const lngC = (norm.minLng + norm.maxLng) / 2;
    norm.minLng = lngC - halfCap;
    norm.maxLng = lngC + halfCap;
  }

  const c = Math.max(4, Math.min(48, Math.round(cols)));
  const r = Math.max(4, Math.min(36, Math.round(rows)));
  const total = c * r;
  const ativas = new Uint8Array(total);
  const temRuas = Array.isArray(ruas) && ruas.length > 0;

  if (!temRuas) {
    ativas.fill(1);
  } else {
    const sLat = (norm.maxLat - norm.minLat) / r;
    const sLng = (norm.maxLng - norm.minLng) / c;
    const bruto = new Uint8Array(total);
    let marcouAlguma = false;
    for (const item of ruas) {
      const coords = Array.isArray(item?.coords) ? item.coords : item;
      if (!Array.isArray(coords)) continue;
      for (const pt of coords) {
        const lat = Number(pt?.[0]);
        const lng = Number(pt?.[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (!pontoNoBbox(lat, lng, norm)) continue;
        const row = limitar(Math.floor((lat - norm.minLat) / sLat), 0, r - 1);
        const col = limitar(Math.floor((lng - norm.minLng) / sLng), 0, c - 1);
        bruto[row * c + col] = 1;
        marcouAlguma = true;
      }
    }
    if (!marcouAlguma) {
      ativas.fill(1);
    } else if (margemCelulas > 0) {
      for (let row = 0; row < r; row += 1) {
        for (let col = 0; col < c; col += 1) {
          if (!bruto[row * c + col]) continue;
          for (let dr = -margemCelulas; dr <= margemCelulas; dr += 1) {
            for (let dc = -margemCelulas; dc <= margemCelulas; dc += 1) {
              const nr = row + dr;
              const nc = col + dc;
              if (nr >= 0 && nr < r && nc >= 0 && nc < c) ativas[nr * c + nc] = 1;
            }
          }
        }
      }
    } else {
      ativas.set(bruto);
    }
  }

  return {
    bbox: norm,
    cols: c,
    rows: r,
    ativas,
    recortadaPorRuas: temRuas,
    padraoKm: dLat,
  };
}

/**
 * Conta células ativas na máscara.
 */
export function contarCelulasAtivas(mascara) {
  if (!mascara?.ativas) return 0;
  let total = 0;
  for (let i = 0; i < mascara.ativas.length; i += 1) total += mascara.ativas[i];
  return total;
}

/**
 * Pinta (`ativo = true`) ou apaga (`ativo = false`) células cujo centro cai
 * dentro de `raioM` de `{lat, lng}`. Retorna quantas células mudaram.
 */
export function aplicarPincelMascara(mascara, centro, raioM = 350, ativo = false) {
  if (!mascara?.ativas || !centro) return 0;
  const { bbox, cols, rows, ativas } = mascara;
  const sLat = (bbox.maxLat - bbox.minLat) / rows;
  const sLng = (bbox.maxLng - bbox.minLng) / cols;
  const cosLat = Math.max(0.1, Math.cos((Number(centro.lat) * Math.PI) / 180));
  const r2 = Math.max(10, Number(raioM) || 350) ** 2;
  const valor = ativo ? 1 : 0;
  let alteradas = 0;

  for (let row = 0; row < rows; row += 1) {
    const cLat = bbox.minLat + (row + 0.5) * sLat;
    const dy = (cLat - centro.lat) * METROS_POR_GRAU;
    if (dy * dy > r2) continue;
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      if (ativas[idx] === valor) continue;
      const cLng = bbox.minLng + (col + 0.5) * sLng;
      const dx = (cLng - centro.lng) * METROS_POR_GRAU * cosLat;
      if (dx * dx + dy * dy <= r2) {
        ativas[idx] = valor;
        alteradas += 1;
      }
    }
  }
  return alteradas;
}

/**
 * Verifica se um ponto `[lat, lng]` ou `{lat, lng}` cai em célula ativa.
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
 * Converte a máscara em faixas horizontais fundidas (run-length) para desenhar
 * com poucos `<rect>` SVG em qualquer mapa Leaflet.
 */
export function retangulosFundidosMascara(mascara) {
  if (!mascara?.ativas) return [];
  const { bbox, cols, rows, ativas } = mascara;
  const sLat = (bbox.maxLat - bbox.minLat) / rows;
  const sLng = (bbox.maxLng - bbox.minLng) / cols;
  const rects = [];
  for (let row = 0; row < rows; row += 1) {
    let inicio = -1;
    for (let col = 0; col <= cols; col += 1) {
      const ativo = col < cols && ativas[row * cols + col] === 1;
      if (ativo && inicio === -1) {
        inicio = col;
      } else if (!ativo && inicio !== -1) {
        rects.push([
          [bbox.minLat + row * sLat, bbox.minLng + inicio * sLng],
          [bbox.minLat + (row + 1) * sLat, bbox.minLng + col * sLng],
        ]);
        inicio = -1;
      }
    }
  }
  return rects;
}

/**
 * Amostra até `maxPontos` centros espalhados pelas células ativas, dando
 * preferência às células cuja vizinhança também está ativa (longe de bordas/água).
 */
export function amostrarCentrosMascara(mascara, maxPontos = 8) {
  if (!mascara?.ativas) return [];
  const { bbox, cols, rows, ativas } = mascara;
  const sLat = (bbox.maxLat - bbox.minLat) / rows;
  const sLng = (bbox.maxLng - bbox.minLng) / cols;
  const candidatos = [];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (ativas[row * cols + col] !== 1) continue;
      let vizinhos = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const nr = row + dr;
          const nc = col + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && ativas[nr * cols + nc] === 1) {
            vizinhos += 1;
          }
        }
      }
      candidatos.push({
        lat: bbox.minLat + (row + 0.5) * sLat,
        lng: bbox.minLng + (col + 0.5) * sLng,
        vizinhos,
      });
    }
  }

  if (candidatos.length === 0) return [];
  // Prioriza células bem internas (evita encostar em água/bordas apagadas)
  candidatos.sort((a, b) => b.vizinhos - a.vizinhos);
  const escolhidos = [];
  const minDistSq = ((bbox.maxLat - bbox.minLat) / Math.max(2, Math.sqrt(maxPontos))) ** 2 * 0.45;
  for (const c of candidatos) {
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
