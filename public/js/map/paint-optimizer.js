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
 * Otimiza a rota atual (ou as arestas pintadas) usando o solver RPP.
 * @returns {Promise<boolean>}
 */
export async function otimizarRotaAtual() {
  const estado = getEstado();
  const usandoPintura = modoPintarAtivo && arestasPintadas.size > 0;
  let grafo = obterGrafoLocal();

  if (!usandoPintura) {
    if (estado.coordenadasNiveis.length < 2) {
      mostrarToast('Draw or import a route first, or use Paint streets.', { tipo: 'aviso' });
      return false;
    }
    const temSaltos =
      Array.isArray(estado.modosTraco) &&
      estado.modosTraco.some((m) => m === 'livre' || m === 'pausa');
    if (temSaltos) {
      atualizarBannerRpp(
        'Rota mista (com trechos Livres/Pausa): RPP só otimiza ruas puras para não distorcer os saltos. Use "Pintar" para escolher as ruas.',
        false,
      );
      mostrarToast(
        'Rota contém retas Livres/Pausa — use "Pintar" para otimizar apenas trechos de rua.',
        { tipo: 'aviso', duracao: 4000 },
      );
      return false;
    }
    const bbox = bboxDaRota(estado.segmentosRota);
    if (!bbox) return false;
    mostrarToast('Loading local street graph for RPP optimization…', {
      tipo: 'info',
      duracao: 2000,
    });
    grafo = await carregarGrafoParaBbox(bbox);
    if (!grafo || grafo.edges.length === 0) {
      mostrarToast('Could not load road graph for this area. Try zooming in.', { tipo: 'erro' });
      return false;
    }
  }

  const obrigatorias = usandoPintura
    ? arestasPintadas
    : mapearRotaParaArestas(grafo, estado.segmentosRota, { modos: estado.modosTraco });

  if (obrigatorias.size === 0) {
    mostrarToast('No matching street edges found to optimize.', { tipo: 'aviso' });
    return false;
  }

  const antes = calcularMetricasRota(estado.segmentosRota, estado.perfilRota, estado.modosTraco);
  if (!usandoPintura && antes.distanciaKm > 0.2) {
    let compObrigatorioM = 0;
    for (const eid of obrigatorias) compObrigatorioM += grafo.edges[eid]?.weight ?? 0;
    const cobertura = compObrigatorioM / (antes.distanciaKm * 1000);
    if (cobertura < 0.7) {
      ultimaSolucao = null;
      atualizarBannerRpp(
        `Grafo local cobriu apenas ${Math.round(cobertura * 100)}% das ruas da rota — aproxime o zoom ou ative "Ruas" antes de otimizar.`,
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
    mostrarToast('Could not compute an optimized tour.', { tipo: 'erro' });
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
  const ok = await importarRota(ultimaSolucao.coords, { substituir: true });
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
