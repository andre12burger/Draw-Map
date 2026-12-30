/**
 * @file map/layers.js
 * @description Camadas de scouting (estilo RouteDoodle):
 * - **Barriers:** destaca rios, ferrovias e rodovias em roxo via `/api/barriers`.
 * - **Roads:** destaca a malha viária local em verde suave via `/api/roads` e
 *   alimenta o grafo em memória para snap rápido no modo Pencil.
 */

import { getMap } from './map.js';
import { mostrarToast } from '../ui/toast.js';
import { construirGrafoViario, rotearMultiPontoLocal } from '../core/road-graph.js';

let camadaBarreiras = null;
let camadaRuas = null;
let camadaCobertura = null;
let barreirasAtivo = false;
let ruasAtivo = false;
let coberturaAtivo = false;
let segmentosGrafoLocal = [];
let grafoViarioLocal = null;
let bboxGrafoLocal = null;
const snapshotsTentados = new Set();

const SNAPSHOTS_ESTATICOS = Object.freeze([
  {
    id: 'rio-grande',
    url: '/data/rio-grande-roads.json',
    bbox: Object.freeze({ south: -32.085, west: -52.195, north: -32.015, east: -52.065 }),
  },
]);

let coresCamadas = {
  coverage: '#3caa3c',
  roads: '#0f766e',
  barriers: '#7c3aed',
};

export function definirCoresCamadas(novas = {}) {
  coresCamadas = { ...coresCamadas, ...novas };
  if (camadaRuas?.eachLayer) {
    camadaRuas.eachLayer((l) => l.setStyle?.({ color: coresCamadas.roads }));
  }
  if (camadaCobertura?.eachLayer) {
    camadaCobertura.eachLayer((l) => l.setStyle?.({ color: coresCamadas.coverage }));
  }
  if (camadaBarreiras?.eachLayer) {
    camadaBarreiras.eachLayer((l) => l.setStyle?.({ color: coresCamadas.barriers }));
  }
}

const COR_BARREIRA = {
  waterway: '#7c3aed',
  railway: '#a21caf',
  motorway: '#9333ea',
  trunk: '#9333ea',
};

function bboxAtual() {
  const b = getMap().getBounds();
  return {
    south: b.getSouth(),
    west: b.getWest(),
    north: b.getNorth(),
    east: b.getEast(),
  };
}

function queryBbox(b) {
  return new URLSearchParams({
    south: b.south.toFixed(4),
    west: b.west.toFixed(4),
    north: b.north.toFixed(4),
    east: b.east.toFixed(4),
  }).toString();
}

const TIMEOUT_CAMADA_MS = 12_000;

function opcoesTimeout(ms = TIMEOUT_CAMADA_MS) {
  return typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(ms) } : {};
}

export function obterRuasLocais() {
  return segmentosGrafoLocal;
}

export function obterGrafoLocal() {
  return grafoViarioLocal;
}

function atualizarGrafoLocal(lista, bbox = null) {
  segmentosGrafoLocal = lista;
  grafoViarioLocal = lista.length > 0 ? construirGrafoViario(lista) : null;
  bboxGrafoLocal = lista.length > 0 ? bbox : null;
}

function bboxCobreCentro(bboxSalvo, bboxNovo) {
  if (!bboxSalvo || !bboxNovo) return false;
  const lat = (bboxNovo.south + bboxNovo.north) * 0.5;
  const lng = (bboxNovo.west + bboxNovo.east) * 0.5;
  return (
    lat >= bboxSalvo.south &&
    lat <= bboxSalvo.north &&
    lng >= bboxSalvo.west &&
    lng <= bboxSalvo.east
  );
}

/**
 * Tenta rotear `pontos` 100% localmente no grafo viário do viewport (0 HTTP).
 * @param {Array<{lat:number,lng:number}|[number,number]>} pontos
 * @returns {Array<[number,number,number]>|null}
 */
export function rotearLocalSeCoberto(pontos) {
  if (!grafoViarioLocal || !Array.isArray(pontos) || pontos.length < 2) return null;
  return rotearMultiPontoLocal(grafoViarioLocal, pontos, { maxSnapM: 90 });
}

/**
 * Carrega as ruas de um bbox justo (usado pelo otimizador RPP em rotas grandes).
 * @param {{south:number,west:number,north:number,east:number}} bbox
 * @returns {Promise<ReturnType<typeof construirGrafoViario>|null>}
 */
function encontrarSnapshotParaBbox(bbox) {
  if (!bbox) return null;
  if (bbox.north - bbox.south > 0.35 || bbox.east - bbox.west > 0.35) return null;
  const lat = (bbox.south + bbox.north) * 0.5;
  const lng = (bbox.west + bbox.east) * 0.5;
  return (
    SNAPSHOTS_ESTATICOS.find(
      (s) => lat >= s.bbox.south && lat <= s.bbox.north && lng >= s.bbox.west && lng <= s.bbox.east,
    ) ?? null
  );
}

async function carregarSnapshotSeDisponivel(bbox) {
  const snap = encontrarSnapshotParaBbox(bbox);
  if (!snap || snapshotsTentados.has(snap.id)) return null;
  snapshotsTentados.add(snap.id);
  try {
    const resp = await fetch(snap.url, opcoesTimeout(8_000));
    if (!resp.ok) return null;
    const dados = await resp.json();
    const rawRoads = Array.isArray(dados?.roads) ? dados.roads : [];
    if (rawRoads.length === 0) return null;
    const lista = rawRoads
      .map((item) => (Array.isArray(item) ? { coords: item } : item))
      .filter((item) => Array.isArray(item?.coords) && item.coords.length >= 2);
    if (lista.length === 0) return null;
    atualizarGrafoLocal(lista, dados.bbox || snap.bbox);
    return lista;
  } catch {
    return null;
  }
}

export async function carregarGrafoParaBbox(bbox) {
  if (
    !bbox ||
    bbox.north - bbox.south > 0.25 ||
    bbox.east - bbox.west > 0.25 ||
    bbox.south >= bbox.north ||
    bbox.west >= bbox.east
  ) {
    return null;
  }
  if (grafoViarioLocal && bboxCobreCentro(bboxGrafoLocal, bbox)) return grafoViarioLocal;
  const snapLista = await carregarSnapshotSeDisponivel(bbox);
  if (snapLista) return grafoViarioLocal;
  try {
    const resp = await fetch(`/api/roads?${queryBbox(bbox)}`, opcoesTimeout());
    if (!resp.ok) return null;
    const dados = await resp.json();
    const lista = Array.isArray(dados?.roads) ? dados.roads : [];
    if (lista.length === 0) return null;
    atualizarGrafoLocal(lista, bbox);
    return grafoViarioLocal;
  } catch {
    return null;
  }
}

/**
 * Carrega os trechos de rua do viewport atual em memória (sem ativar o overlay
 * visual), usado pelo botão "Align grid", Pencil local e auto-alinhamento de formas.
 * @returns {Promise<Array<{coords:Array<[number, number]>}>>}
 */
export async function carregarRuasSilencioso({ apenasSnapshot = false } = {}) {
  const bbox = bboxAtual();
  if (segmentosGrafoLocal.length > 0 && bboxCobreCentro(bboxGrafoLocal, bbox)) {
    return segmentosGrafoLocal;
  }
  const snapLista = await carregarSnapshotSeDisponivel(bbox);
  if (snapLista) return snapLista;
  if (apenasSnapshot) return [];
  if (bbox.north - bbox.south > 0.25 || bbox.east - bbox.west > 0.25) return [];

  try {
    const resp = await fetch(`/api/roads?${queryBbox(bbox)}`, opcoesTimeout());
    if (!resp.ok) return [];
    const dados = await resp.json();
    const lista = Array.isArray(dados?.roads) ? dados.roads : [];
    if (lista.length > 0) atualizarGrafoLocal(lista, bbox);
    return lista;
  } catch {
    return [];
  }
}

/**
 * Alterna a camada de barreiras (rios, ferrovias, rodovias).
 * @returns {Promise<boolean>} estado ativo após alternar
 */
export async function alternarCamadaBarreiras() {
  const mapa = getMap();
  if (barreirasAtivo) {
    barreirasAtivo = false;
    if (camadaBarreiras) {
      mapa.removeLayer(camadaBarreiras);
      camadaBarreiras = null;
    }
    return false;
  }

  const bbox = bboxAtual();
  if (bbox.north - bbox.south > 0.25 || bbox.east - bbox.west > 0.25) {
    mostrarToast('Aproxime o zoom para carregar as barreiras desta região.', { tipo: 'aviso' });
    return false;
  }

  try {
    const resp = await fetch(`/api/barriers?${queryBbox(bbox)}`, opcoesTimeout());
    const dados = await resp.json();
    if (!resp.ok) {
      mostrarToast(dados?.erro || 'Não foi possível carregar barreiras.', { tipo: 'aviso' });
      return false;
    }

    const lista = Array.isArray(dados?.barriers) ? dados.barriers : [];
    const grupo = L.layerGroup();
    for (const item of lista) {
      if (!Array.isArray(item?.coords) || item.coords.length < 2) continue;
      L.polyline(item.coords, {
        color: coresCamadas.barriers || COR_BARREIRA[item.tipo] || '#7c3aed',
        weight: item.tipo === 'waterway' ? 5 : 3.5,
        opacity: 0.55,
        dashArray: item.tipo === 'railway' ? '6, 5' : null,
        interactive: false,
      }).addTo(grupo);
    }

    camadaBarreiras = grupo.addTo(mapa);
    barreirasAtivo = true;
    mostrarToast(`${lista.length} barreiras carregadas.`, { tipo: 'info', duracao: 2000 });
    return true;
  } catch {
    mostrarToast('Erro ao consultar barreiras.', { tipo: 'erro' });
    return false;
  }
}

/**
 * Alterna a camada de ruas (visualização limpa para encontrar desenhos).
 * @returns {Promise<boolean>}
 */
export async function alternarCamadaRuas() {
  const mapa = getMap();
  if (ruasAtivo) {
    ruasAtivo = false;
    if (camadaRuas) {
      mapa.removeLayer(camadaRuas);
      camadaRuas = null;
    }
    return false;
  }

  const bbox = bboxAtual();
  if (bbox.north - bbox.south > 0.25 || bbox.east - bbox.west > 0.25) {
    mostrarToast('Aproxime o zoom para carregar a malha de ruas.', { tipo: 'aviso' });
    return false;
  }

  try {
    let lista =
      segmentosGrafoLocal.length > 0 && bboxCobreCentro(bboxGrafoLocal, bbox)
        ? segmentosGrafoLocal
        : await carregarSnapshotSeDisponivel(bbox);
    if (!lista) {
      const resp = await fetch(`/api/roads?${queryBbox(bbox)}`, opcoesTimeout());
      const dados = await resp.json();
      if (!resp.ok) {
        mostrarToast(dados?.erro || 'Não foi possível carregar ruas.', { tipo: 'aviso' });
        return false;
      }
      lista = Array.isArray(dados?.roads) ? dados.roads : [];
      atualizarGrafoLocal(lista, bbox);
    }
    const grupo = L.layerGroup();
    for (const item of lista) {
      if (!Array.isArray(item?.coords) || item.coords.length < 2) continue;
      L.polyline(item.coords, {
        color: coresCamadas.roads || '#0f766e',
        weight: 2,
        opacity: 0.45,
        interactive: false,
      }).addTo(grupo);
    }

    camadaRuas = grupo.addTo(mapa);
    ruasAtivo = true;
    mostrarToast(`${lista.length} street segments highlighted.`, { tipo: 'info', duracao: 2000 });
    return true;
  } catch {
    mostrarToast('Failed to query street network.', { tipo: 'erro' });
    return false;
  }
}

/**
 * Alterna a camada `Coverage` (C): sombreia a região coberta por ruas
 * navegáveis usando o grafo local (halo translúcido em torno das vias).
 * @returns {Promise<boolean>}
 */
export async function alternarCamadaCobertura() {
  const mapa = getMap();
  if (coberturaAtivo) {
    coberturaAtivo = false;
    if (camadaCobertura) {
      mapa.removeLayer(camadaCobertura);
      camadaCobertura = null;
    }
    return false;
  }

  let lista = segmentosGrafoLocal;
  if (lista.length === 0) {
    const bbox = bboxAtual();
    if (bbox.north - bbox.south > 0.25 || bbox.east - bbox.west > 0.25) {
      mostrarToast('Zoom in to compute street coverage.', { tipo: 'aviso' });
      return false;
    }
    lista = await carregarRuasSilencioso();
  }

  if (lista.length === 0) {
    mostrarToast('No road data available for coverage in this area.', { tipo: 'aviso' });
    return false;
  }

  const grupo = L.layerGroup();
  for (const item of lista) {
    if (!Array.isArray(item?.coords) || item.coords.length < 2) continue;
    L.polyline(item.coords, {
      color: coresCamadas.coverage || '#3caa3c',
      weight: 24,
      opacity: 0.14,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
    }).addTo(grupo);
  }
  camadaCobertura = grupo.addTo(mapa);
  if (camadaCobertura.bringToBack) camadaCobertura.bringToBack();
  coberturaAtivo = true;
  mostrarToast(`Coverage shown across ${lista.length} segments.`, { tipo: 'info', duracao: 2000 });
  return true;
}

/**
 * Projeta um ponto `[lat, lng]` no vértice de rua mais próximo no grafo local
 * em memória (usado para snap instantâneo no modo Pencil sem latência HTTP).
 * Raio curto (~24 m) evita saltos para ruas paralelas em outro quarteirão.
 * @param {number} lat
 * @param {number} lng
 * @param {number} [raioGraus=0.00022]
 * @returns {[number, number]|null}
 */
export function snapGrafoLocal(lat, lng, raioGraus = 0.00022) {
  if (!segmentosGrafoLocal.length) return null;
  let melhor = null;
  let melhorD2 = raioGraus * raioGraus;

  for (const seg of segmentosGrafoLocal) {
    for (const pt of seg.coords) {
      const dLat = pt[0] - lat;
      const dLng = pt[1] - lng;
      const d2 = dLat * dLat + dLng * dLng;
      if (d2 < melhorD2) {
        melhorD2 = d2;
        melhor = [pt[0], pt[1]];
      }
    }
  }
  return melhor;
}
