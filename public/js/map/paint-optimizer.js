/**
 * @file map/paint-optimizer.js
 * @description Ferramenta **Paint streets + Optimize (RPP)**:
 * - **Flow A (`Optimize`):** mapeia a rota atual (ou GPX importado) nas arestas
 *   do grafo viário local e executa o solver Rural Postman Problem (RPP) para
 *   reduzir distância e overlap, exibindo antes vs. depois.
 * - **Flow B (`Paint streets`):** permite clicar diretamente nos trechos de rua
 *   carregados para marcá-los como obrigatórios (verde/âmbar) e gerar o menor
 *   caminho contínuo cobrindo todos eles.
 */

import { haversine } from '../core/geo.js';
import { getEstado } from '../core/state.js';
import { calcularMetricasRota } from '../core/metrics.js';
import { mapearRotaParaArestas, snapNoGrafo } from '../core/road-graph.js';
import { resolverRPP } from '../core/rpp-solver.js';
import { getMap } from './map.js';
import { carregarGrafoParaBbox, obterGrafoLocal } from './layers.js';
import { importarRota } from './draw.js';
import { mostrarToast } from '../ui/toast.js';

let modoPintarAtivo = false;
const arestasPintadas = new Set();
let camadaPintadas = null;
let camadaInteracao = null;
let ultimaSolucao = null;

function bboxDaRota(segmentos, margemGraus = 0.004) {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  let ok = false;
  for (const seg of segmentos || []) {
    if (!Array.isArray(seg)) continue;
    for (const pt of seg) {
      const lat = Number(pt?.[0]);
      const lng = Number(pt?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      ok = true;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
    }
  }
  if (!ok) return null;
  return {
    south: south - margemGraus,
    west: west - margemGraus,
    north: north + margemGraus,
    east: east + margemGraus,
  };
}

function limparCamadasPintura() {
  const mapa = getMap();
  if (camadaPintadas) {
    mapa.removeLayer(camadaPintadas);
    camadaPintadas = null;
  }
  if (camadaInteracao) {
    mapa.removeLayer(camadaInteracao);
    camadaInteracao = null;
  }
}

function redesenharPintadas(grafo) {
  const mapa = getMap();
  if (camadaPintadas) {
    mapa.removeLayer(camadaPintadas);
    camadaPintadas = null;
  }
  if (!grafo || arestasPintadas.size === 0) return;

  const grupo = L.layerGroup();
  for (const eid of arestasPintadas) {
    const e = grafo.edges[eid];
    if (!e) continue;
    L.polyline(e.coords, {
      color: '#d97706',
      weight: 6,
      opacity: 0.85,
      interactive: false,
    }).addTo(grupo);
  }
  camadaPintadas = grupo.addTo(mapa);
}

function atualizarBannerRpp(texto, podeAplicar = false) {
  const banner = document.getElementById('banner-rpp');
  const info = document.getElementById('banner-rpp-info');
  const btnAplicar = document.getElementById('btn-aplicar-rpp');
  if (!banner || !info) return;
  if (!texto) {
    banner.hidden = true;
    return;
  }
  info.textContent = texto;
  if (btnAplicar) btnAplicar.hidden = !podeAplicar;
  banner.hidden = false;
}

/**
 * Alterna o modo interativo de clicar nas ruas para marcá-las como obrigatórias.
 * @returns {Promise<boolean>}
 */
export async function alternarModoPintarRuas() {
  const mapa = getMap();
  if (modoPintarAtivo) {
    modoPintarAtivo = false;
    limparCamadasPintura();
    atualizarBannerRpp('');
    return false;
  }

  let grafo = obterGrafoLocal();
  if (!grafo) {
    const b = mapa.getBounds();
    grafo = await carregarGrafoParaBbox({
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    });
  }
  if (!grafo || grafo.edges.length === 0) {
    mostrarToast('Zoom in and try again to load street segments for Paint mode.', {
      tipo: 'aviso',
    });
    return false;
  }

  modoPintarAtivo = true;
  arestasPintadas.clear();
  ultimaSolucao = null;

  const grupo = L.layerGroup();
  for (const edge of grafo.edges) {
    const linha = L.polyline(edge.coords, {
      color: '#0f766e',
      weight: 8,
      opacity: 0.25,
      interactive: true,
    });
    linha.on('click', (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (arestasPintadas.has(edge.id)) arestasPintadas.delete(edge.id);
      else arestasPintadas.add(edge.id);
      redesenharPintadas(grafo);
      atualizarBannerRpp(
        `${arestasPintadas.size} street segments painted`,
        arestasPintadas.size > 0,
      );
    });
    linha.addTo(grupo);
  }
  camadaInteracao = grupo.addTo(mapa);
  atualizarBannerRpp('Click green street segments to paint mandatory edges.', false);
  return true;
}

/**
 * Reordena e orienta blocos desenhados separados por `pausa` (ou arestas mistas)
 * preservando 100% da silhueta e dos segmentos originais, minimizando a soma
 * dos saltos de conexão entre blocos (vizinho mais próximo + inversão de sentido).
 * @param {Object} estado
 * @returns {{coords:Array<[number,number]>, modosSegmentos:Array<'rua'|'livre'|'pausa'>, antesSaltoM:number, depoisSaltoM:number, tempoMs:number}|null}
 */
export function otimizarBlocosMistos(estado) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const segs = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  if (segs.length < 3) return null;

  // Separa blocos contínuos ativos (rua/livre) delimitados por `pausa`.
  const blocos = [];
  let blocoAtual = null;
  let antesSaltoM = 0;

  for (let i = 1; i < segs.length; i += 1) {
    const modo = modos[i] || 'rua';
    const seg = segs[i];
    if (!Array.isArray(seg) || seg.length < 2) continue;
    if (modo === 'pausa') {
      antesSaltoM += haversine(seg[0], seg[seg.length - 1]);
      if (blocoAtual) {
        blocos.push(blocoAtual);
        blocoAtual = null;
      }
      continue;
    }
    if (!blocoAtual) blocoAtual = [];
    blocoAtual.push({ pts: seg.map((p) => [Number(p[0]), Number(p[1])]), modo });
  }
  if (blocoAtual) blocos.push(blocoAtual);
  if (blocos.length < 2) return null;

  const extremoIni = (bloco) => bloco[0].pts[0];
  const extremoFim = (bloco) => {
    const ult = bloco[bloco.length - 1].pts;
    return ult[ult.length - 1];
  };
  const inverterBloco = (bloco) =>
    bloco
      .slice()
      .reverse()
      .map((item) => ({ pts: item.pts.slice().reverse(), modo: item.modo }));

  // Testa cada bloco inicial em ambos os sentidos e escolhe o tour de menor salto.
  let melhorOrdem = null;
  let melhorSalto = Infinity;

  for (let start = 0; start < blocos.length; start += 1) {
    for (const invStart of [false, true]) {
      const usados = new Uint8Array(blocos.length);
      usados[start] = 1;
      const primeiro = invStart ? inverterBloco(blocos[start]) : blocos[start];
      const ordem = [primeiro];
      let cursor = extremoFim(primeiro);
      let somaSalto = 0;

      while (ordem.length < blocos.length) {
        let bestIdx = -1;
        let bestInv = false;
        let bestD = Infinity;
        for (let j = 0; j < blocos.length; j += 1) {
          if (usados[j]) continue;
          const dIni = haversine(cursor, extremoIni(blocos[j]));
          if (dIni < bestD) {
            bestD = dIni;
            bestIdx = j;
            bestInv = false;
          }
          const dFim = haversine(cursor, extremoFim(blocos[j]));
          if (dFim < bestD) {
            bestD = dFim;
            bestIdx = j;
            bestInv = true;
          }
        }
        if (bestIdx === -1) break;
        usados[bestIdx] = 1;
        const escolhido = bestInv ? inverterBloco(blocos[bestIdx]) : blocos[bestIdx];
        ordem.push(escolhido);
        somaSalto += bestD;
        cursor = extremoFim(escolhido);
      }

      if (somaSalto < melhorSalto) {
        melhorSalto = somaSalto;
        melhorOrdem = ordem;
      }
    }
  }

  if (!melhorOrdem) return null;
  const coords = [];
  const modosSegmentos = [];
  melhorOrdem.forEach((bloco, bi) => {
    if (bi > 0) {
      const destino = extremoIni(bloco);
      coords.push(destino);
      modosSegmentos.push('pausa');
    }
    bloco.forEach((item, ii) => {
      const inicioIdx = bi === 0 && ii === 0 ? 0 : 1;
      for (let k = inicioIdx; k < item.pts.length; k += 1) {
        coords.push(item.pts[k]);
        if (!(bi === 0 && ii === 0 && k === 0)) {
          modosSegmentos.push(item.modo);
        }
      }
    });
  });

  const tempoMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  );
  return {
    coords,
    modosSegmentos,
    antesSaltoM,
    depoisSaltoM: melhorSalto,
    tempoMs,
  };
}

/**
 * Otimiza cada trecho contínuo `'rua'` dentro de uma rota mista (`rua` +
 * `livre` / `pausa`) mantendo 100% intactos os traços livres e pausas e
 * ancorando o início/fim de cada bloco de rua na silhueta original.
 * @param {Object} estado
 * @param {Object} grafo
 */
export function otimizarTrechosRuaEmMista(estado, grafo) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const segs = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  if (!grafo || segs.length < 2) return null;

  const runs = [];
  let atual = null;
  for (let i = 1; i < segs.length; i += 1) {
    const modo = modos[i] || 'rua';
    const seg = segs[i];
    if (!Array.isArray(seg) || seg.length < 2) continue;
    if (!atual || atual.modo !== modo) {
      atual = { modo, segs: [] };
      runs.push(atual);
    }
    atual.segs.push(seg.map((p) => [Number(p[0]), Number(p[1])]));
  }
  if (runs.length === 0) return null;

  let melhorouAlgum = false;
  let antesM = 0;
  let depoisM = 0;
  const coords = [];
  const modosSegmentos = [];

  const empurrarPts = (pts, modo) => {
    for (let k = 0; k < pts.length; k += 1) {
      const p = pts[k];
      if (coords.length > 0 && k === 0) {
        const ult = coords[coords.length - 1];
        if (Math.abs(ult[0] - p[0]) < 1e-6 && Math.abs(ult[1] - p[1]) < 1e-6) continue;
      }
      if (coords.length > 0) modosSegmentos.push(modo);
      coords.push([p[0], p[1]]);
    }
  };

  for (const run of runs) {
    let runDistM = 0;
    for (const s of run.segs) {
      for (let k = 1; k < s.length; k += 1) runDistM += haversine(s[k - 1], s[k]);
    }
    antesM += runDistM;

    if (run.modo === 'rua' && runDistM >= 80) {
      const arestas = mapearRotaParaArestas(grafo, [[], ...run.segs], { maxSnapM: 60 });
      if (arestas.size >= 2) {
        const pIni = run.segs[0][0];
        const ultSeg = run.segs[run.segs.length - 1];
        const pFim = ultSeg[ultSeg.length - 1];
        const startId = snapNoGrafo(grafo, pIni[0], pIni[1], 60)?.id ?? null;
        const endId = snapNoGrafo(grafo, pFim[0], pFim[1], 60)?.id ?? null;
        const sol = resolverRPP(grafo, arestas, { inicioId: startId, fimId: endId });
        let compObrig = 0;
        for (const eid of arestas) compObrig += grafo.edges[eid]?.weight ?? 0;
        const cob = compObrig / Math.max(1, runDistM);
        if (sol && sol.coords.length >= 2 && cob >= 0.55 && sol.distanciaM + 20 < runDistM) {
          depoisM += sol.distanciaM;
          melhorouAlgum = true;
          empurrarPts(sol.coords, 'rua');
          continue;
        }
      }
    }

    depoisM += runDistM;
    for (const s of run.segs) empurrarPts(s, run.modo);
  }

  if (!melhorouAlgum || coords.length < 2) return null;
  const tempoMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  );
  return {
    coords,
    modosSegmentos,
    antesM,
    depoisM,
    tempoMs,
  };
}

/**
 * Otimiza a rota atual (Pontos, Lápis, Forma, GPX ou mista) ou as arestas
 * pintadas, preservando a silhueta desenhada.
 * @returns {Promise<boolean>}
 */
export async function otimizarRotaAtual() {
  const btnOtim = document.getElementById('btn-otimizar-rpp');
  if (btnOtim) {
    btnOtim.disabled = true;
    btnOtim.setAttribute('aria-busy', 'true');
  }
  try {
    return await executarOtimizacaoRota();
  } finally {
    if (btnOtim) {
      btnOtim.disabled = false;
      btnOtim.setAttribute('aria-busy', 'false');
    }
  }
}

async function executarOtimizacaoRota() {
  const estado = getEstado();
  const usandoPintura = modoPintarAtivo && arestasPintadas.size > 0;
  let grafo = obterGrafoLocal();

  if (!usandoPintura) {
    if (estado.coordenadasNiveis.length < 2) {
      mostrarToast('Desenhe ou importe uma rota primeiro, ou use Pintar.', { tipo: 'aviso' });
      return false;
    }
    const temPausa = Array.isArray(estado.modosTraco) && estado.modosTraco.includes('pausa');
    const temLivre = Array.isArray(estado.modosTraco) && estado.modosTraco.includes('livre');
    if (temPausa) {
      const mista = otimizarBlocosMistos(estado);
      if (mista && mista.depoisSaltoM + 20 < mista.antesSaltoM) {
        ultimaSolucao = {
          coords: mista.coords,
          modosSegmentos: mista.modosSegmentos,
          tempoMs: mista.tempoMs,
        };
        atualizarBannerRpp(
          `Silhueta mantida · saltos: ${(mista.antesSaltoM / 1000).toFixed(2)} → ${(mista.depoisSaltoM / 1000).toFixed(2)} km (${mista.tempoMs} ms)`,
          true,
        );
        return true;
      }
    }
    if (temLivre || temPausa) {
      const bboxMista = bboxDaRota(estado.segmentosRota);
      const grafoMisto = bboxMista ? await carregarGrafoParaBbox(bboxMista) : null;
      if (grafoMisto && grafoMisto.edges.length > 0) {
        const resMista = otimizarTrechosRuaEmMista(estado, grafoMisto);
        if (resMista) {
          ultimaSolucao = {
            coords: resMista.coords,
            modosSegmentos: resMista.modosSegmentos,
            tempoMs: resMista.tempoMs,
          };
          atualizarBannerRpp(
            `Rota mista otimizada (livres preservadas): ${(resMista.antesM / 1000).toFixed(2)} → ${(resMista.depoisM / 1000).toFixed(2)} km (${resMista.tempoMs} ms)`,
            true,
          );
          return true;
        }
      }
      atualizarBannerRpp(
        'Trechos de rua já otimizados nesta rota mista (retas livres preservadas).',
        false,
      );
      return false;
    }
    const bbox = bboxDaRota(estado.segmentosRota);
    if (!bbox) return false;
    atualizarBannerRpp('Carregando malha viária e otimizando…', false);
    grafo = await carregarGrafoParaBbox(bbox);
    if (!grafo || grafo.edges.length === 0) {
      mostrarToast('Não foi possível carregar o grafo viário desta área.', { tipo: 'erro' });
      atualizarBannerRpp('');
      return false;
    }
  }

  const obrigatorias = usandoPintura
    ? arestasPintadas
    : mapearRotaParaArestas(grafo, estado.segmentosRota, {
        maxSnapM: 60,
        modos: estado.modosTraco,
      });

  if (obrigatorias.size === 0) {
    mostrarToast('Nenhuma rua correspondente encontrada para otimizar.', { tipo: 'aviso' });
    atualizarBannerRpp('');
    return false;
  }

  const antes = calcularMetricasRota(estado.segmentosRota, estado.perfilRota, estado.modosTraco);
  if (!usandoPintura && antes.distanciaKm > 0.2) {
    let compObrigatorioM = 0;
    for (const eid of obrigatorias) compObrigatorioM += grafo.edges[eid]?.weight ?? 0;
    const cobertura = compObrigatorioM / (antes.distanciaKm * 1000);
    if (cobertura < 0.55) {
      ultimaSolucao = null;
      atualizarBannerRpp(
        `Grafo local cobriu apenas ${Math.round(cobertura * 100)}% da rota — aproxime o zoom ou ative "Ruas" antes de otimizar.`,
        false,
      );
      mostrarToast('Cobertura viária insuficiente para otimizar sem perder parte do desenho.', {
        tipo: 'aviso',
        duracao: 3800,
      });
      return false;
    }
  }

  const startCoord = estado.coordenadasNiveis[0];
  const endCoord = estado.coordenadasNiveis[estado.coordenadasNiveis.length - 1];
  const startNode =
    !usandoPintura && startCoord
      ? (snapNoGrafo(grafo, startCoord.lat, startCoord.lng, 60)?.id ?? null)
      : null;
  const endNode =
    !usandoPintura && endCoord
      ? (snapNoGrafo(grafo, endCoord.lat, endCoord.lng, 60)?.id ?? null)
      : null;

  const sol = resolverRPP(grafo, obrigatorias, { inicioId: startNode, fimId: endNode });
  if (!sol || sol.coords.length < 2) {
    mostrarToast('Não foi possível calcular uma ordem otimizada.', { tipo: 'erro' });
    return false;
  }

  const depoisKmNum = sol.distanciaM / 1000;
  const depoisKm = depoisKmNum.toFixed(2);
  if (!usandoPintura && depoisKmNum >= antes.distanciaKm - 0.02) {
    ultimaSolucao = null;
    atualizarBannerRpp(
      `Rota já otimizada (${antes.distanciaKm.toFixed(2)} km → ${depoisKm} km · ${sol.overlapPct}% overlap).`,
      false,
    );
    mostrarToast('Nenhuma redução encontrada — rota original mantida.', { tipo: 'info' });
    return false;
  }

  ultimaSolucao = sol;
  const texto = usandoPintura
    ? `RPP: ${depoisKm} km · ${sol.overlapPct}% overlap (${sol.tempoMs} ms)`
    : `${antes.distanciaKm.toFixed(2)} -> ${depoisKm} km · ${antes.sobreposicaoPct}% -> ${sol.overlapPct}% overlap (${sol.tempoMs} ms)`;

  atualizarBannerRpp(texto, true);
  if (sol.aviso) mostrarToast(sol.aviso, { tipo: 'aviso' });
  return true;
}

export async function aplicarSolucaoRpp() {
  if (!ultimaSolucao?.coords?.length) return false;
  const ok = await importarRota(ultimaSolucao.coords, {
    substituir: true,
    modosSegmentos: ultimaSolucao.modosSegmentos ?? null,
  });
  if (ok) {
    mostrarToast('Optimized RPP route applied! (Ctrl+Z to undo)', {
      tipo: 'sucesso',
      duracao: 2500,
    });
    modoPintarAtivo = false;
    arestasPintadas.clear();
    ultimaSolucao = null;
    limparCamadasPintura();
    atualizarBannerRpp('');
  }
  return ok;
}

export function descartarSolucaoRpp() {
  ultimaSolucao = null;
  if (!modoPintarAtivo) atualizarBannerRpp('');
}
