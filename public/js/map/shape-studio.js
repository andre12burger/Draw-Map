/**
 * @file map/shape-studio.js
 * @description Coordenador do modo Shape / Auto-Fit. O polígono é apenas um
 * molde: os vértices amostrados são enviados ao motor de rotas e a resposta
 * (linha vermelha) é desenhada sobre a forma, seguindo as ruas reais.
 *
 * Fluxo:
 * 1. `calcularWaypointsDaForma` amostra até 25 pontos ao redor do molde;
 * 2. `rotearPontos` resolve a rota multi-ponto com o perfil ativo;
 * 3. `desenharRota` pinta a linha vermelha; a distância alimenta o painel;
 * 4. `usarRotaAtual` injeta a geometria no desenho oficial e destrói o molde.
 *
 * Qualquer transformação (mover, rodar, redimensionar) agenda um novo ajuste
 * com debounce; cálculos antigos são abortados por versão + AbortController.
 */

import {
  detectarAnguloMalha,
  douglasPeucker,
  haversine,
  projectShape,
  removerDuplicados,
  resample,
  sampleShapeWaypoints,
  totalLength,
} from '../core/geo.js';
import { getCampo } from '../core/state.js';
import { atualizarSettings, getSettings, paramsMixPorPct } from '../core/settings.js';
import { calcularFidelidadeMolde, calcularMetricasRota } from '../core/metrics.js';
import { atualizarImagem, getImagemReferencia } from './image-overlay.js';
import {
  amostrarCentrosMascara,
  aplicarSegmentoPincelMascara,
  carregarMascaraArea,
  coberturaSegmentosNaMascara,
  contarCelulasAtivas,
  criarMascaraArea,
  extrairMascaraTerraDeMapa,
  renderizarMascaraNoCanvas,
  salvarMascaraArea,
} from './search-area.js';
import { buscarRotaLote, obterPerfilRotaApi, rotearPontos } from '../services/api.js';
import { mostrarToast } from '../ui/toast.js';
import {
  atualizarPainelForma,
  definirAlvoKm,
  destacarFormaSelecionada,
  formatarKm,
  inicializarPainelForma,
  mostrarPainelForma,
  obterAlvoKm,
  renderizarListaSpots,
  FORMAS_PAINEL,
} from '../ui/shape-panel.js';
import { importarRota } from './draw.js';
import { getMap } from './map.js';
import {
  carregarRuasSilencioso,
  obterGrafoLocal,
  obterRuasLocais,
  rotearLocalSeCoberto,
} from './layers.js';
import { criarFormaTexto } from '../core/text-shape.js';
import {
  SHAPE_DEFAULT_SIZE_M,
  SHAPE_MIN_SIZE_M,
  atualizarForma,
  carregarCatalogoFormas,
  criarForma,
  getForma,
  obterDefinicaoForma,
  registrarForma,
  removerForma,
} from './shapes.js';

const ID_FORMA = 'forma-ativa';
const N_MIN = 6;
const N_MAX = 25;
const PASSO_ALVO_M = 300;
const ATRASO_AJUSTE_MS = 420;
const ALVO_MIN_KM = 0.2;
const ALVO_MAX_KM = 60;
const TAMANHO_MAX_M = 20_000;
const METROS_POR_GRAU = 111_320;

let formaId = null;
let formaNome = 'estrela';
let alvoKm = 2;
let rota = null;
let camadaRota = null;
let camadaBboxBusca = null;
let camadaMascaraArea = null;
let cursorPincelArea = null;
let mascaraArea = null;
let modoPincelArea = 'off';
let pintandoMascara = false;
let ultimoPontoPincel = null;
let raioPincelAreaM = 40;
let listenersPincelLigados = false;
let versao = 0;
let controlador = null;
let temporizador = null;
let temporizadorSpots = null;
let estadoCalculo = 'idle';
let mensagem = '';
let aoSairDoModo = () => {};
let modoMistoAtivo = false;
let mixLivrePct = 0;
let ratioMisto = 1.2;
let strayMistoM = 35;
let tipoSaltoMisto = 'livre';
let spotsAtuais = [];
let aplicarSpotAtual = () => {};
let corredorAtual = null;

const MAX_BBOX_SPAN_DEG = 0.5;

/**
 * Calcula a caixa delimitadora explícita (`bounded bbox`, máx. `0.50°`/eixo)
 * para impedir que `Spots` disperse candidatos longe do bairro escolhido.
 * @param {{lat:number, lng:number}} centro
 * @param {number} tamanhoM
 * @param {'tight'|'viewport'|'wide'} [modo='tight']
 * @param {{getSouth?:Function, getNorth?:Function, getWest?:Function, getEast?:Function}|null} [mapaBounds=null]
 */
export function calcularBboxBusca(centro, tamanhoM, modo = 'tight', mapaBounds = null) {
  const lat = Number(centro?.lat) || 0;
  const lng = Number(centro?.lng) || 0;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const halfCap = MAX_BBOX_SPAN_DEG / 2;

  if (
    modo === 'viewport' &&
    mapaBounds &&
    typeof mapaBounds.getSouth === 'function' &&
    typeof mapaBounds.getNorth === 'function' &&
    typeof mapaBounds.getWest === 'function' &&
    typeof mapaBounds.getEast === 'function'
  ) {
    return {
      minLat: Math.max(lat - halfCap, Number(mapaBounds.getSouth())),
      maxLat: Math.min(lat + halfCap, Number(mapaBounds.getNorth())),
      minLng: Math.max(lng - halfCap, Number(mapaBounds.getWest())),
      maxLng: Math.min(lng + halfCap, Number(mapaBounds.getEast())),
      modo: 'viewport',
    };
  }

  const basePadM =
    modo === 'wide' ? Math.max(tamanhoM * 1.1, 1000) : Math.max(tamanhoM * 0.45, 450);
  const dLat = Math.min(halfCap, basePadM / METROS_POR_GRAU);
  const dLng = Math.min(halfCap, basePadM / (METROS_POR_GRAU * cosLat));
  return {
    minLat: lat - dLat,
    maxLat: lat + dLat,
    minLng: lng - dLng,
    maxLng: lng + dLng,
    modo: modo === 'wide' ? 'wide' : 'tight',
  };
}

/**
 * Restringe um ponto `{lat, lng}` para dentro de um `bbox`, aplicando margem
 * opcional (meio-tamanho da forma) para manter pontas externas dentro da área.
 * @param {{lat:number, lng:number}} centro
 * @param {{minLat:number, maxLat:number, minLng:number, maxLng:number}|null} bbox
 * @param {number} [margemM=0]
 */
export function restringirCentroAoBbox(centro, bbox, margemM = 0) {
  if (!bbox) return centro;
  const latRef = (bbox.minLat + bbox.maxLat) * 0.5;
  const cosLat = Math.max(0.1, Math.cos((latRef * Math.PI) / 180));
  const mLat = margemM > 0 ? margemM / METROS_POR_GRAU : 0;
  const mLng = margemM > 0 ? margemM / (METROS_POR_GRAU * cosLat) : 0;
  const minLat = Math.min(latRef, bbox.minLat + mLat);
  const maxLat = Math.max(latRef, bbox.maxLat - mLat);
  const lngMid = (bbox.minLng + bbox.maxLng) * 0.5;
  const minLng = Math.min(lngMid, bbox.minLng + mLng);
  const maxLng = Math.max(lngMid, bbox.maxLng - mLng);
  return {
    lat: limitar(Number(centro.lat), minLat, maxLat),
    lng: limitar(Number(centro.lng), minLng, maxLng),
  };
}

/**
 * Mede o pior afastamento (m) entre cada vértice do molde e a rota real pelas
 * ruas — detecta pontas que caíram em água/lagoa ou fora da malha viária.
 * @param {Array<[number, number]>} molde
 * @param {Array<[number, number]>} rotaPts
 */
export function calcularMaxSnapDistM(molde, rotaPts) {
  if (
    !Array.isArray(molde) ||
    molde.length === 0 ||
    !Array.isArray(rotaPts) ||
    rotaPts.length === 0
  ) {
    return 0;
  }
  let pior = 0;
  for (const pm of molde) {
    let menor = Infinity;
    for (const pr of rotaPts) {
      const d = haversine(pm, pr);
      if (d < menor) menor = d;
    }
    if (menor > pior) pior = menor;
  }
  return Math.round(pior);
}

function limparBboxBusca() {
  if (!camadaBboxBusca) return;
  try {
    getMap().removeLayer(camadaBboxBusca);
  } catch {
    // Em testes sem instância de mapa ativa, ignora.
  }
  camadaBboxBusca = null;
}

function limparCursorPincel() {
  if (!cursorPincelArea) return;
  try {
    getMap().removeLayer(cursorPincelArea);
  } catch {
    // Em testes sem mapa ativo, ignora.
  }
  cursorPincelArea = null;
}

function atualizarCursorPincel(latlng) {
  if (modoPincelArea === 'off' || !latlng || typeof globalThis.L?.circle !== 'function') {
    limparCursorPincel();
    return;
  }
  const ehBorracha = modoPincelArea === 'erase';
  const cor = ehBorracha ? '#b42318' : '#0f766e';
  try {
    if (!cursorPincelArea) {
      cursorPincelArea = L.circle(latlng, {
        radius: raioPincelAreaM,
        color: cor,
        weight: 1.5,
        dashArray: ehBorracha ? '5, 4' : null,
        fillColor: cor,
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(getMap());
    } else {
      cursorPincelArea.setLatLng(latlng);
      cursorPincelArea.setRadius(raioPincelAreaM);
      cursorPincelArea.setStyle({
        color: cor,
        dashArray: ehBorracha ? '5, 4' : null,
        fillColor: cor,
      });
    }
  } catch {
    cursorPincelArea = null;
  }
}

function limparMascaraVisual() {
  if (!camadaMascaraArea) return;
  try {
    getMap().removeLayer(camadaMascaraArea);
  } catch {
    // Em testes sem mapa ativo, ignora.
  }
  camadaMascaraArea = null;
}

function criarCamadaMascaraCanvas(mascara) {
  const Camada = L.Layer.extend({
    onAdd(mapa) {
      this._mapa = mapa;
      const canvas = document.createElement('canvas');
      canvas.className = 'spots-mask-canvas';
      this._canvas = canvas;
      renderizarMascaraNoCanvas(mascara, canvas);
      mapa.getPanes().overlayPane.appendChild(canvas);
      mapa.on('viewreset zoom zoomend moveend', this._posicionar, this);
      this._posicionar();
    },
    onRemove(mapa) {
      mapa.off('viewreset zoom zoomend moveend', this._posicionar, this);
      this._canvas?.remove();
      this._canvas = null;
      this._mapa = null;
    },
    _posicionar() {
      if (!this._mapa || !this._canvas || !mascara?.bbox) return;
      const nw = this._mapa.latLngToLayerPoint([mascara.bbox.maxLat, mascara.bbox.minLng]);
      const se = this._mapa.latLngToLayerPoint([mascara.bbox.minLat, mascara.bbox.maxLng]);
      L.DomUtil.setPosition(this._canvas, nw);
      this._canvas.style.width = `${Math.max(1, se.x - nw.x)}px`;
      this._canvas.style.height = `${Math.max(1, se.y - nw.y)}px`;
    },
    atualizar(dirty = null) {
      if (!this._canvas) return;
      renderizarMascaraNoCanvas(mascara, this._canvas, dirty);
    },
  });
  return new Camada();
}

function desenharMascaraArea(dirty = null) {
  if (!mascaraArea || typeof globalThis.L?.Layer?.extend !== 'function') {
    limparMascaraVisual();
    return;
  }
  if (dirty && camadaMascaraArea?.atualizar) {
    camadaMascaraArea.atualizar(dirty);
    return;
  }
  limparMascaraVisual();
  try {
    camadaMascaraArea = criarCamadaMascaraCanvas(mascaraArea).addTo(getMap());
  } catch {
    camadaMascaraArea = null;
  }
}

function atualizarUiMascaraArea() {
  const info = document.getElementById('area-mask-info');
  if (info) {
    if (!mascaraArea) {
      info.textContent = '';
    } else {
      const ativas = contarCelulasAtivas(mascaraArea);
      const total = mascaraArea.cols * mascaraArea.rows;
      const pct = total > 0 ? Math.round((ativas / total) * 100) : 0;
      const tag =
        mascaraArea.origem === 'roads'
          ? ' · ruas'
          : mascaraArea.origem === 'osm-land'
            ? ' · costa OSM'
            : '';
      info.textContent = `${pct}% ativa${tag}`;
    }
  }
  const btnErase = document.getElementById('btn-area-erase');
  const btnPaint = document.getElementById('btn-area-paint');
  if (btnErase) {
    btnErase.classList.toggle('ativo', modoPincelArea === 'erase');
    btnErase.setAttribute('aria-pressed', String(modoPincelArea === 'erase'));
  }
  if (btnPaint) {
    btnPaint.classList.toggle('ativo', modoPincelArea === 'paint');
    btnPaint.setAttribute('aria-pressed', String(modoPincelArea === 'paint'));
  }
}

function onMaskMouseDown(evento) {
  if (modoPincelArea === 'off' || !mascaraArea) return;
  if (evento.originalEvent && evento.originalEvent.button !== 0) return;
  pintandoMascara = true;
  ultimoPontoPincel = evento.latlng;
  const res = aplicarSegmentoPincelMascara(
    mascaraArea,
    evento.latlng,
    evento.latlng,
    raioPincelAreaM,
    modoPincelArea === 'paint',
  );
  if (res.alteradas > 0) {
    desenharMascaraArea(res.dirty);
    atualizarUiMascaraArea();
  }
}

function onMaskMouseMove(evento) {
  if (modoPincelArea === 'off') return;
  atualizarCursorPincel(evento.latlng);
  if (!pintandoMascara || !mascaraArea) return;
  const de = ultimoPontoPincel ?? evento.latlng;
  ultimoPontoPincel = evento.latlng;
  const res = aplicarSegmentoPincelMascara(
    mascaraArea,
    de,
    evento.latlng,
    raioPincelAreaM,
    modoPincelArea === 'paint',
  );
  if (res.alteradas > 0) {
    desenharMascaraArea(res.dirty);
    atualizarUiMascaraArea();
  }
}

function onMaskMouseOut() {
  limparCursorPincel();
}

function definirSpotsCarregando(ativo) {
  const el = document.getElementById('spots-loading');
  if (el) el.hidden = !ativo;
  const secao = document.getElementById('secao-spots');
  if (secao) secao.setAttribute('aria-busy', String(Boolean(ativo)));
}

function onMaskMouseUp() {
  const mudou = pintandoMascara;
  pintandoMascara = false;
  ultimoPontoPincel = null;
  if (mudou && mascaraArea) {
    salvarMascaraArea(mascaraArea);
    if (formaId) {
      spotsAtuais = [];
      agendarGerarSpots(450);
    }
  }
}

function garantirListenersPincel() {
  if (listenersPincelLigados) return;
  try {
    const mapa = getMap();
    if (!mapa?.on) return;
    mapa.on('mousedown', onMaskMouseDown);
    mapa.on('mousemove', onMaskMouseMove);
    mapa.on('mouseout', onMaskMouseOut);
    mapa.on('mouseup', onMaskMouseUp);
    window.addEventListener('mouseup', onMaskMouseUp);
    listenersPincelLigados = true;
  } catch {
    // Em testes sem mapa ativo, ignora.
  }
}

export function obterMascaraArea() {
  return mascaraArea;
}

export function definirModoPincelArea(modo) {
  const proximo = modo === 'erase' || modo === 'paint' ? modo : 'off';
  if (proximo !== 'off' && !mascaraArea) {
    preencherAreaBusca();
  }
  modoPincelArea = proximo;
  pintandoMascara = false;
  ultimoPontoPincel = null;
  if (modoPincelArea === 'off') limparCursorPincel();
  try {
    const mapa = getMap();
    if (mapa?.dragging) {
      if (modoPincelArea === 'off') mapa.dragging.enable();
      else mapa.dragging.disable();
    }
    mapa?.getContainer?.()?.classList?.toggle('cursor-lapis', modoPincelArea !== 'off');
  } catch {
    // Ignora em ambiente headless sem mapa.
  }
  if (modoPincelArea !== 'off') garantirListenersPincel();
  atualizarUiMascaraArea();
}

export function preencherAreaBusca() {
  const mapa = getMap();
  const bounds = mapa?.getBounds?.();
  const centro =
    formaId && getForma(formaId)?.center ? getForma(formaId).center : mapa?.getCenter?.();
  if (!centro) return null;
  const tamanho = formaId && getForma(formaId)?.size ? getForma(formaId).size : 1500;
  const bbox = bounds
    ? calcularBboxBusca(centro, tamanho, 'viewport', bounds)
    : calcularBboxBusca(centro, tamanho, 'wide');
  const ruas = obterRuasLocais();
  if (Array.isArray(ruas) && ruas.length > 0) {
    mascaraArea = criarMascaraArea(bbox, { ruas, semente: centro });
  } else {
    mascaraArea =
      extrairMascaraTerraDeMapa(mapa, bbox, { semente: centro }) ??
      criarMascaraArea(bbox, { semente: centro });
  }
  limparBboxBusca();
  desenharMascaraArea();
  atualizarUiMascaraArea();
  garantirListenersPincel();
  const textoToast =
    mascaraArea.origem === 'roads'
      ? 'Contorno preenchido sobre as ruas carregadas. Use a Borracha p/ refinar.'
      : mascaraArea.origem === 'osm-land'
        ? 'Contorno da terra detectado no mapa OSM (água/ilhas excluídas). Use a Borracha p/ refinar.'
        : 'Área preenchida. Use a Borracha suave p/ apagar água/bairros (no estilo OSM o recorte é automático).';
  salvarMascaraArea(mascaraArea);
  mostrarToast(textoToast, { tipo: 'info', duracao: 3400 });
  if (formaId) {
    spotsAtuais = [];
    agendarGerarSpots(300);
  }
  return mascaraArea;
}

export function limparAreaBusca() {
  mascaraArea = null;
  salvarMascaraArea(null);
  limparMascaraVisual();
  limparCursorPincel();
  definirModoPincelArea('off');
  atualizarUiMascaraArea();
  if (formaId) {
    spotsAtuais = [];
    agendarGerarSpots(300);
  }
}

function paramsPorPct(pct) {
  return paramsMixPorPct(pct);
}

export function obterGeometriaForma() {
  const forma = formaId ? getForma(formaId) : null;
  if (!forma) return null;
  return {
    center: { lat: Number(forma.center.lat), lng: Number(forma.center.lng) },
    size: Number(forma.size) || SHAPE_DEFAULT_SIZE_M,
    rotation: Number(forma.rotation) || 0,
  };
}

function opcoesMisto() {
  const chkPause = document.getElementById('chk-mixed-as-pause');
  const tipoSalto = chkPause ? (chkPause.checked ? 'pausa' : 'livre') : tipoSaltoMisto;
  const maxSaltosRatio =
    !modoMistoAtivo || mixLivrePct <= 0 ? 0 : mixLivrePct >= 100 ? 1 : mixLivrePct / 100;
  return {
    minAirM: mixLivrePct >= 95 ? 0 : 40,
    minRatio: ratioMisto,
    maxStrayM: strayMistoM,
    tipoSalto,
    maxSaltosRatio,
  };
}

function atualizarRotuloSliderMisto() {
  const el = document.getElementById('rotulo-mixed-pct');
  if (!el) return;
  if (!modoMistoAtivo || mixLivrePct <= 0) el.textContent = '0% · Ruas';
  else if (mixLivrePct >= 100) el.textContent = '100% · Livre';
  else el.textContent = `${mixLivrePct}% · Misto`;
}

function distanciaPontoCordaM(p, a, b) {
  const latRef = ((a[0] + b[0]) * 0.5 * Math.PI) / 180;
  const ky = METROS_POR_GRAU;
  const kx = METROS_POR_GRAU * Math.max(0.01, Math.cos(latRef));
  const ax = 0;
  const ay = 0;
  const bx = (b[1] - a[1]) * kx;
  const by = (b[0] - a[0]) * ky;
  const px = (p[1] - a[1]) * kx;
  const py = (p[0] - a[0]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-6) return Math.hypot(px, py);
  const u = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
  return Math.hypot(px - u * dx, py - u * dy);
}

function metricasSpot(spot) {
  const wps = Array.isArray(spot.wps) ? spot.wps : [];
  if (modoMistoAtivo && wps.length >= 2 && Array.isArray(spot.rotaOriginal)) {
    const ops = opcoesMisto();
    const misto = extrairSegmentosMistos(wps, spot.rotaOriginal, ops);
    const distKm = misto.distanciaAtivaM / 1000;
    const ov = calcularMetricasRota(
      misto.trechos.map((tr) => tr.pts),
      perfilAtual(),
      misto.trechos.map((tr) => tr.modo),
    ).sobreposicaoPct;
    const fid = calcularFidelidadeMolde(spot.molde, misto.pontos);
    const penExtra = (spot.snapPenalty ?? 0) + (spot.maskPenalty ?? 0);
    const score =
      fid.matchPct -
      fid.averageStrayM * 0.15 -
      ov * 0.35 -
      Math.abs(distKm - alvoKm) * 5 -
      penExtra;
    return {
      distanciaKm: distKm,
      overlapPct: ov,
      matchPct: fid.matchPct,
      score,
      pausas: misto.totalSaltos,
      tipoSalto: ops.tipoSalto,
      rota: misto.pontos,
      trechos: misto.trechos,
      modos: misto.modos,
    };
  }
  const distKm = spot.distanciaTotalKm;
  const ov = spot.overlapBasePct;
  const matchPct = spot.matchBasePct ?? spot.matchPct;
  const desvio = spot.desvioBaseM ?? 0;
  const penExtra = (spot.snapPenalty ?? 0) + (spot.maskPenalty ?? 0);
  return {
    distanciaKm: distKm,
    overlapPct: ov,
    matchPct,
    score: matchPct - desvio * 0.15 - ov * 0.35 - Math.abs(distKm - alvoKm) * 5 - penExtra,
    pausas: 0,
    tipoSalto: 'livre',
    rota: spot.rotaOriginal,
    trechos: null,
    modos: null,
  };
}

function filtrarOutliersSpots(outros, baselineRaw, alvoKmRef) {
  const refKm = Math.max(0.5, Number(alvoKmRef) || baselineRaw?.distanciaKm || 2);
  const maxKm = Math.max(refKm * 3.5, (baselineRaw?.distanciaKm || refKm) * 3);
  const limpos = outros.filter(
    (r) => (r.matchPct ?? 0) >= 10 && (r.distanciaKm ?? 0) <= maxKm && (r.offRoadM ?? 0) <= 250,
  );
  return limpos.length > 0 ? limpos : outros.slice(0, 3);
}

function atualizarSpotsParaModoMisto() {
  if (spotsAtuais.length === 0) return;
  const atualizados = spotsAtuais.map((spot) => {
    const m = metricasSpot(spot);
    return {
      ...spot,
      distanciaKm: m.distanciaKm,
      overlapPct: m.overlapPct,
      matchPct: m.matchPct,
      score: m.score,
      pausas: m.pausas,
      tipoSalto: m.tipoSalto,
      rota: m.rota,
      trechos: m.trechos,
    };
  });
  const baseline = atualizados.find((r) => r.label === 'Where it was') || null;
  const outros = filtrarOutliersSpots(
    atualizados.filter((r) => r.label !== 'Where it was').sort((a, b) => b.score - a.score),
    baseline,
    alvoKm,
  );
  spotsAtuais = baseline ? [baseline, ...outros] : outros;
  renderizarListaSpots(spotsAtuais, aplicarSpotAtual);
}

/**
 * Controla a transição contínua `0% (somente ruas) ↔ 100% (máximo reta livre)`
 * e recalcula preview, métricas e miniaturas de `Spots` em tempo real.
 * @param {number} pct
 * @param {{tipoSalto?:'livre'|'pausa'}} [opcoes]
 */
export function definirMixLivre(pct, opcoes = {}) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  mixLivrePct = clamped;
  modoMistoAtivo = clamped > 0;
  const p = paramsPorPct(clamped);
  ratioMisto = p.minRatio;
  strayMistoM = p.maxStrayM;
  const slider = document.getElementById('input-mixed-slider');
  if (slider) slider.value = String(clamped);
  if (opcoes.tipoSalto === 'pausa' || opcoes.tipoSalto === 'livre') {
    tipoSaltoMisto = opcoes.tipoSalto;
    const chkPause = document.getElementById('chk-mixed-as-pause');
    if (chkPause) chkPause.checked = tipoSaltoMisto === 'pausa';
  }
  if (!opcoes.silenciarSettings) {
    atualizarSettings({
      mixLivrePct: clamped,
      mixedAsPause: tipoSaltoMisto === 'pausa',
    });
  }
  atualizarRotuloSliderMisto();
  if (formaId && rota && rota.length >= 2) {
    mensagem = modoMistoAtivo
      ? 'Route adjusted dynamically. Click “Use route” to keep it.'
      : 'Route fitted to the streets. Click “Use route” to keep it.';
    recalcularModosMistos();
    desenharRota();
    publicar();
  }
  atualizarSpotsParaModoMisto();
}

export function definirModoMisto(ativo, opcoes = {}) {
  modoMistoAtivo = Boolean(ativo);
  if (!modoMistoAtivo) {
    mixLivrePct = 0;
  } else if (mixLivrePct <= 0) {
    mixLivrePct = 65;
  }
  if (Number.isFinite(Number(opcoes.minRatio))) {
    ratioMisto = Math.max(1.0, Math.min(4, Number(opcoes.minRatio)));
  } else if (modoMistoAtivo) {
    ratioMisto = paramsPorPct(mixLivrePct).minRatio;
  }
  if (Number.isFinite(Number(opcoes.maxStrayM))) {
    strayMistoM = Math.max(0, Math.min(200, Number(opcoes.maxStrayM)));
  } else if (modoMistoAtivo) {
    strayMistoM = paramsPorPct(mixLivrePct).maxStrayM;
  }
  if (opcoes.tipoSalto === 'pausa' || opcoes.tipoSalto === 'livre') {
    tipoSaltoMisto = opcoes.tipoSalto;
    const chkPause = document.getElementById('chk-mixed-as-pause');
    if (chkPause) chkPause.checked = tipoSaltoMisto === 'pausa';
  }
  const slider = document.getElementById('input-mixed-slider');
  if (slider) slider.value = String(modoMistoAtivo ? mixLivrePct : 0);
  atualizarRotuloSliderMisto();
  if (formaId && rota && rota.length >= 2) {
    mensagem = modoMistoAtivo
      ? 'Route adjusted dynamically. Click “Use route” to keep it.'
      : 'Route fitted to the streets. Click “Use route” to keep it.';
    recalcularModosMistos();
    desenharRota();
    publicar();
  }
  atualizarSpotsParaModoMisto();
}

export function obterModoMisto() {
  return modoMistoAtivo;
}

/**
 * Avalia cada aresta entre waypoints consecutivos e converte escadinhas/desvios
 * (`dStreet / dAir >= minRatio` OU desvio lateral `>= maxStrayM`) em saltos retos
 * (`livre` ou `pausa`) ancorados em ruas reais (saída do roteador).
 * @param {Array<[number,number]>} waypoints
 * @param {Array<[number,number,number]>} rotaPts
 * @param {{minAirM?:number, minRatio?:number, maxStrayM?:number, tipoSalto?:'livre'|'pausa'}} [opcoes]
 */
export function extrairSegmentosMistos(waypoints, rotaPts, opcoes = {}) {
  const minAirM = Number.isFinite(Number(opcoes.minAirM)) ? Number(opcoes.minAirM) : 50;
  const minRatio = Number.isFinite(Number(opcoes.minRatio)) ? Number(opcoes.minRatio) : 1.2;
  const maxStrayM = Number.isFinite(Number(opcoes.maxStrayM)) ? Number(opcoes.maxStrayM) : 35;
  const tipoSalto = opcoes.tipoSalto === 'livre' ? 'livre' : 'pausa';

  if (
    !Array.isArray(waypoints) ||
    waypoints.length < 2 ||
    !Array.isArray(rotaPts) ||
    rotaPts.length < 2
  ) {
    return {
      pontos: rotaPts || [],
      modos: [],
      trechos: [],
      distanciaAtivaM: Array.isArray(rotaPts) && rotaPts.length >= 2 ? totalLength(rotaPts) : 0,
      totalPausas: 0,
      totalSaltos: 0,
      corridor: { same: 0, widened: 0, skipped: 0 },
    };
  }

  // Encontra índice mais próximo de cada waypoint na rota roteada (monotônico).
  const indices = [0];
  let cursor = 0;
  for (let i = 1; i < waypoints.length - 1; i += 1) {
    let melhorIdx = cursor;
    let melhorD = Infinity;
    for (let j = cursor + 1; j < rotaPts.length; j += 1) {
      const d = haversine(waypoints[i], rotaPts[j]);
      if (d < melhorD) {
        melhorD = d;
        melhorIdx = j;
      }
    }
    if (melhorIdx > cursor) {
      indices.push(melhorIdx);
      cursor = melhorIdx;
    }
  }
  indices.push(rotaPts.length - 1);

  const pontosSaida = [rotaPts[0]];
  const modosSaida = [];
  const trechos = [];
  let distanciaAtivaM = 0;
  let totalSaltos = 0;
  const corridor = { same: 0, widened: 0, skipped: 0 };
  const arestas = [];

  for (let k = 0; k < indices.length - 1; k += 1) {
    const ini = indices[k];
    const fim = indices[k + 1];
    const a = rotaPts[ini];
    const b = rotaPts[fim];
    const dAir = haversine(a, b);
    let dStreet = 0;
    let maiorStray = 0;
    for (let j = ini + 1; j <= fim; j += 1) {
      dStreet += haversine(rotaPts[j - 1], rotaPts[j]);
      if (j < fim) {
        const s = distanciaPontoCordaM(rotaPts[j], a, b);
        if (s > maiorStray) maiorStray = s;
      }
    }
    const razao = dAir > 0 ? dStreet / dAir : 1;
    const elegivel = dAir >= minAirM && (razao >= minRatio || maiorStray >= maxStrayM);
    const severidade = Math.max(0, razao - 1) + maiorStray / Math.max(40, dAir);
    arestas.push({ ini, fim, a, b, dAir, dStreet, maiorStray, razao, elegivel, severidade });
  }

  // Quando `maxSaltosRatio` é informado (slider Equilíbrio), limita a quantidade
  // real de arestas convertidas para retas livres — evita que 20% vire 8/9!
  const saltosSet = new Set();
  if (Number.isFinite(Number(opcoes.maxSaltosRatio))) {
    const ratioCap = Math.max(0, Math.min(1, Number(opcoes.maxSaltosRatio)));
    const cap =
      ratioCap <= 0
        ? 0
        : ratioCap >= 1
          ? arestas.length
          : Math.max(1, Math.round(ratioCap * arestas.length));
    const ranqueadas = arestas
      .map((ar, idx) => ({ idx, elegivel: ar.elegivel, severidade: ar.severidade }))
      .filter((item) => item.elegivel)
      .sort((x, y) => y.severidade - x.severidade)
      .slice(0, cap);
    for (const item of ranqueadas) saltosSet.add(item.idx);
  } else {
    arestas.forEach((ar, idx) => {
      if (ar.elegivel) saltosSet.add(idx);
    });
  }

  for (let k = 0; k < arestas.length; k += 1) {
    const { ini, fim, a, b, dAir, dStreet, maiorStray, razao } = arestas[k];
    if (saltosSet.has(k)) {
      pontosSaida.push(b);
      modosSaida.push(tipoSalto);
      trechos.push({ modo: tipoSalto, pts: [a, b] });
      if (tipoSalto === 'livre') distanciaAtivaM += dAir;
      totalSaltos += 1;
      corridor.skipped += 1;
    } else {
      distanciaAtivaM += dStreet;
      const alargado =
        dAir >= minAirM &&
        (razao >= Math.max(1.12, minRatio * 0.82) || maiorStray >= Math.max(20, maxStrayM * 0.7));
      if (alargado) corridor.widened += 1;
      else corridor.same += 1;
      const ptsTrecho = [];
      for (let j = ini; j <= fim; j += 1) ptsTrecho.push(rotaPts[j]);
      for (let j = ini + 1; j <= fim; j += 1) {
        pontosSaida.push(rotaPts[j]);
        modosSaida.push('rua');
      }
      const ultimo = trechos[trechos.length - 1];
      if (ultimo && ultimo.modo === 'rua') {
        ultimo.pts.push(...ptsTrecho.slice(1));
      } else {
        trechos.push({ modo: 'rua', pts: ptsTrecho });
      }
    }
  }

  return {
    pontos: pontosSaida,
    modos: modosSaida,
    trechos,
    distanciaAtivaM,
    totalPausas: totalSaltos,
    totalSaltos,
    corridor,
  };
}

let trechosMistosAtuais = null;
let pontosMistosAtuais = null;
let distanciaAtivaAtualKm = null;
let totalPausasAtual = 0;

function waypointsArestasOriginais(forma) {
  return wpsArestasDePares(paresDaForma(forma), formaFechada(forma));
}

function recalcularModosMistos() {
  const forma = formaId ? getForma(formaId) : null;
  if (!modoMistoAtivo || !forma || !Array.isArray(rota) || rota.length < 2) {
    trechosMistosAtuais = null;
    pontosMistosAtuais = null;
    distanciaAtivaAtualKm = null;
    totalPausasAtual = 0;
    corredorAtual = null;
    return;
  }
  const wps = waypointsArestasOriginais(forma);
  const misto = extrairSegmentosMistos(wps, rota, opcoesMisto());
  trechosMistosAtuais = misto.totalSaltos > 0 ? misto.trechos : null;
  pontosMistosAtuais = misto.totalSaltos > 0 ? misto.pontos : null;
  distanciaAtivaAtualKm = misto.distanciaAtivaM / 1000;
  totalPausasAtual = misto.totalSaltos;
  corredorAtual = misto.corridor;
}

function limitar(valor, minimo, maximo) {
  return Math.min(maximo, Math.max(minimo, valor));
}

function arredondarKm(valor) {
  return Math.round(valor * 10) / 10;
}

/**
 * Converte `latlngs` públicos da forma em pares `[lat, lng]`.
 * @param {Object|null} forma
 * @returns {Array<[number, number]>}
 */
export function paresDaForma(forma) {
  const lista = Array.isArray(forma?.latlngs) ? forma.latlngs : [];

  return lista
    .map((ponto) => [Number(ponto?.lat), Number(ponto?.lng)])
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
}

function formaFechada(forma) {
  return Boolean(forma?.shape?.closed ?? forma?.shape?.type === 'polygon');
}

/**
 * Perímetro do molde em metros (fecha o anel quando necessário).
 * @param {Object|null} forma
 * @returns {number}
 */
export function perimetroDaForma(forma) {
  const pares = paresDaForma(forma);
  if (pares.length < 2) return 0;

  return totalLength(formaFechada(forma) ? [...pares, pares[0]] : pares);
}

const N_MAX_COMPLEXO = 60;

/**
 * Amostra os waypoints preservando **vértices e cantos reais** do molde
 * (pontas de estrela, curvas de coração, quinas de letras) em vez de espaçar
 * pontos às cegas e "cortar" as pontas.
 * - Formas simples: até 25 waypoints (rápido via `/api/route-points`).
 * - Textos e formas complexas: até 60 waypoints (roteados em lote via `buscarRotaLote`).
 * Formas fechadas devolvem o primeiro ponto também no fim para fechar o laço.
 * @param {Object|null} forma
 * @returns {Array<[number, number]>}
 */
export function calcularWaypointsDaForma(forma) {
  const ehTexto = String(forma?.shape?.id ?? '').startsWith('texto-');
  return calcularWaypointsDePares(paresDaForma(forma), formaFechada(forma), ehTexto);
}

function perfilAtual() {
  return getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
}

function dimensaoFormatada(metros) {
  const valor = Number(metros);
  if (!Number.isFinite(valor) || valor <= 0) return '—';
  return valor >= 1000 ? `${formatarKm(valor / 1000)} km` : `${Math.round(valor)} m`;
}

function resumoDaForma(forma) {
  const nome = FORMAS_PAINEL[formaNome] ?? forma?.shape?.name ?? 'Shape';
  if (!forma) return nome;

  const largura = forma.size * (forma.scaleX ?? 1);
  const altura = forma.size * (forma.scaleY ?? 1);
  const rotacao = Math.round(Number(forma.rotation) || 0);

  return `${nome} · ${dimensaoFormatada(largura)} × ${dimensaoFormatada(altura)} · ${rotacao}°`;
}

function limparCamadaRota() {
  if (!camadaRota) return;
  getMap().removeLayer(camadaRota);
  camadaRota = null;
}

function desenharRota() {
  limparCamadaRota();
  if (!Array.isArray(rota) || rota.length < 2) return;

  if (modoMistoAtivo && Array.isArray(trechosMistosAtuais) && trechosMistosAtuais.length > 0) {
    const grupo = L.layerGroup();
    for (const trecho of trechosMistosAtuais) {
      if (trecho.pts.length < 2) continue;
      L.polyline(
        trecho.pts.map(([lat, lng]) => [lat, lng]),
        trecho.modo === 'pausa'
          ? {
              color: '#64748b',
              weight: 3,
              opacity: 0.85,
              dashArray: '6, 8',
              interactive: false,
              className: 'rota-forma rota-forma--pausa',
            }
          : trecho.modo === 'livre'
            ? {
                color: '#d9382e',
                weight: 4,
                opacity: 0.92,
                dashArray: '8, 7',
                interactive: false,
                className: 'rota-forma rota-forma--livre',
              }
            : {
                color: '#d9382e',
                weight: 5,
                opacity: 0.92,
                lineCap: 'round',
                lineJoin: 'round',
                interactive: false,
                className: 'rota-forma',
              },
      ).addTo(grupo);
    }
    camadaRota = grupo.addTo(getMap());
    return;
  }

  camadaRota = L.polyline(
    rota.map(([lat, lng]) => [lat, lng]),
    {
      color: '#d9382e',
      weight: 5,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
      className: 'rota-forma',
    },
  ).addTo(getMap());
}

function publicar(extra = {}) {
  const forma = formaId ? getForma(formaId) : null;
  const distanciaTotalKm = Array.isArray(rota) ? totalLength(rota) / 1000 : null;
  const distanciaKm =
    modoMistoAtivo && distanciaAtivaAtualKm !== null ? distanciaAtivaAtualKm : distanciaTotalKm;
  const calculando = estadoCalculo === 'calculando';
  const ajustando = estadoCalculo === 'ajustando';
  const waypoints = forma && Array.isArray(rota) && rota.length >= 2 ? paresDaForma(forma) : [];
  const rotaParaMetrica =
    modoMistoAtivo && Array.isArray(pontosMistosAtuais) && pontosMistosAtuais.length >= 2
      ? pontosMistosAtuais
      : rota;
  const fidelidade =
    waypoints.length >= 2 && Array.isArray(rotaParaMetrica) && rotaParaMetrica.length >= 2
      ? calcularFidelidadeMolde(waypoints, rotaParaMetrica)
      : null;

  let statusBase =
    extra.status ??
    (mensagem || 'Move, rotate or resize the shape: the route follows the streets as you go.');
  if (modoMistoAtivo && estadoCalculo === 'pronto') {
    const tipoLabel = opcoesMisto().tipoSalto === 'livre' ? 'straight' : 'Pause';
    const corLabel = corredorAtual
      ? ` · Corridor: ${corredorAtual.same} exact, ${corredorAtual.widened} widened, ${corredorAtual.skipped} ${tipoLabel}`
      : '';
    statusBase =
      totalPausasAtual > 0
        ? `${statusBase} (${totalPausasAtual} ${tipoLabel} jump${totalPausasAtual > 1 ? 's' : ''} shown dashed${corLabel}.)`
        : `${statusBase} (Mixed mode: no detour >= ${opcoesMisto().minRatio.toFixed(2)}× yet${corLabel}.)`;
  }

  atualizarPainelForma({
    resumo: resumoDaForma(forma),
    alvoKm,
    distanciaKm,
    fidelidade,
    status: statusBase,
    podeUsar: Boolean(rota && rota.length >= 2) && estadoCalculo === 'pronto',
    calculando,
    ajustando,
  });
}

function cancelarCalculo() {
  clearTimeout(temporizador);
  temporizador = null;
  clearTimeout(temporizadorSpots);
  temporizadorSpots = null;
  versao += 1;
  controlador?.abort();
  controlador = null;
}

function agendarGerarSpots(atraso = 420) {
  if (!formaId) return;
  clearTimeout(temporizadorSpots);
  temporizadorSpots = setTimeout(() => {
    temporizadorSpots = null;
    if (!formaId || estadoCalculo === 'ajustando') return;
    void gerarSpots({ aplicarMelhor: false });
  }, atraso);
}

function agendarAjuste(atraso = ATRASO_AJUSTE_MS) {
  clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    temporizador = null;
    void ajustarForma();
  }, atraso);
}

async function rotearWaypoints(waypoints, sinal) {
  if (!Array.isArray(waypoints) || waypoints.length < 3) return null;

  const lista = waypoints.map(([lat, lng]) => ({ lat, lng }));
  if (lista.length > N_MAX) {
    return buscarRotaLote(lista, { sinal });
  }

  return rotearPontos(lista, { perfil: obterPerfilRotaApi(), sinal });
}

/**
 * Recalcula a rota da forma atual e redesenha a linha vermelha.
 * @returns {Promise<Array<[number, number, number]>|null>}
 */
export async function ajustarForma() {
  const forma = formaId ? getForma(formaId) : null;
  if (!forma) return null;

  clearTimeout(temporizador);
  temporizador = null;

  const meu = ++versao;
  controlador?.abort();
  controlador = new AbortController();

  const waypoints = calcularWaypointsDaForma(forma);
  if (waypoints.length < 3) {
    estadoCalculo = 'erro';
    mensagem = 'The shape is too small to snap to streets. Increase the target distance.';
    limparCamadaRota();
    rota = null;
    publicar();
    return null;
  }

  estadoCalculo = 'calculando';
  mensagem = 'Fitting the route to the streets…';
  // A linha antiga não deve permanecer visível enquanto a nova é calculada.
  limparCamadaRota();
  rota = null;
  publicar();

  const chaveLocal = chaveCacheSpot(waypoints, perfilAtual());
  const usarLocal = obterPerfilRotaApi() === 'shortest' && perfilAtual() !== 'bike';
  const rotaLocal = usarLocal ? rotearLocalSeCoberto(waypoints) : null;
  const rotaCache = !rotaLocal ? obterCacheSpot(chaveLocal) : null;
  const resultado =
    rotaLocal ?? rotaCache ?? (await rotearWaypoints(waypoints, controlador.signal));
  if (meu !== versao) return null;
  if (!rotaLocal && !rotaCache && resultado) salvarCacheSpot(chaveLocal, resultado);

  if (!resultado) {
    estadoCalculo = 'erro';
    mensagem = 'Could not fit the shape to the streets. Try another location or shape.';
    limparCamadaRota();
    rota = null;
    publicar();
    mostrarToast('Could not fit the shape to the streets.', { tipo: 'erro' });
    return null;
  }

  rota = resultado;
  recalcularModosMistos();
  estadoCalculo = 'pronto';
  const foraMascara =
    mascaraArea &&
    Math.min(
      coberturaSegmentosNaMascara(mascaraArea, paresDaForma(forma), formaFechada(forma)),
      coberturaSegmentosNaMascara(mascaraArea, resultado, false),
    ) < 0.98;
  mensagem = rotaLocal
    ? 'Fitted instantly on local road graph. Click “Use route” to keep it.'
    : 'Route fitted to the streets. Click “Use route” to keep it.';
  if (foraMascara) mensagem += ' · Parte do desenho está fora da área pintada.';
  desenharRota();
  // Sempre mantém `Spots` populado com a posição atual (0 HTTP extra) quando
  // ainda não foram geradas variações adicionais via `Melhor local`.
  if (spotsAtuais.length === 0) {
    const moldeBase = paresDaForma(forma);
    const wpsBase = waypointsArestasOriginais(forma);
    const fidBase = calcularFidelidadeMolde(moldeBase, resultado);
    const ovBase = calcularMetricasRota([resultado], perfilAtual(), ['rua']).sobreposicaoPct;
    const distTotalKm = totalLength(resultado) / 1000;
    const ops = opcoesMisto();
    const baseSpot = {
      label: 'Where it was',
      score: fidBase.matchPct - fidBase.averageStrayM * 0.15 - ovBase * 0.35,
      rotation: forma.rotation ?? 0,
      center: forma.center,
      size: forma.size,
      scaleX: forma.scaleX ?? 1,
      rota: pontosMistosAtuais ?? resultado,
      trechos: trechosMistosAtuais,
      rotaOriginal: resultado,
      wps: wpsBase,
      molde: moldeBase,
      distanciaKm:
        modoMistoAtivo && distanciaAtivaAtualKm !== null ? distanciaAtivaAtualKm : distTotalKm,
      distanciaTotalKm: distTotalKm,
      matchPct: fidBase.matchPct,
      matchBasePct: fidBase.matchPct,
      desvioBaseM: fidBase.averageStrayM,
      overlapPct: ovBase,
      overlapBasePct: ovBase,
      pausas: totalPausasAtual,
      corridor: corredorAtual,
      offRoadM: calcularMaxSnapDistM(moldeBase, resultado),
      maskCovPct: 100,
      snapPenalty: 0,
      maskPenalty: 0,
      tipoSalto: ops.tipoSalto,
    };
    spotsAtuais = [baseSpot];
    aplicarSpotAtual = (spot) => {
      if (!formaId || !spot) return;
      limparBboxBusca();
      atualizarForma(formaId, {
        rotation: spot.rotation,
        center: spot.center,
        size: spot.size,
        scaleX: spot.scaleX,
      });
      sincronizarOverlayComForma(getForma(formaId));
      rota = spot.rotaOriginal ?? spot.rota;
      recalcularModosMistos();
      desenharRota();
      publicar();
    };
    renderizarListaSpots(spotsAtuais, aplicarSpotAtual, 'Where it was');
  }
  publicar();
  return resultado;
}

/**
 * Agenda um novo Auto-Fit (usado após criar/transformar a forma).
 * @param {number} [atraso]
 */
export function agendarAutoFit(atraso = ATRASO_AJUSTE_MS) {
  if (!formaId) return;
  agendarAjuste(atraso);
}

/**
 * Chamado no `dragstart` das alças: aborta cálculos pendentes e esconde a
 * linha vermelha. Nenhuma requisição é feita enquanto a alça está a ser movida.
 */
function iniciarTransformacao() {
  cancelarCalculo();
  limparCamadaRota();
  rota = null;
  estadoCalculo = 'ajustando';
  mensagem = 'Release the handle to recalculate the route.';
  publicar();
}

/**
 * Chamado após o `dragend` das alças: recalcula imediatamente a rota, já com
 * a geometria final do molde, cancelando qualquer pedido anterior.
 */
function sincronizarOverlayComForma(forma) {
  if (!forma) return;
  const img = getImagemReferencia();
  if (!img || img.interativa !== false) return;
  atualizarImagem({
    center: forma.center,
    size: forma.size,
    rotation: forma.rotation ?? 0,
  });
}

function finalizarTransformacao() {
  if (!formaId) return;
  limparBboxBusca();
  sincronizarOverlayComForma(getForma(formaId));

  cancelarCalculo();
  spotsAtuais = [];
  estadoCalculo = 'calculando';
  mensagem = 'Recalculating the route…';
  publicar();
  void ajustarForma().then(() => agendarGerarSpots(250));
}

function criarFormaNoMapa({ centro, tamanho, rotacao = 0 } = {}) {
  const mapa = getMap();
  const base = centro ?? mapa.getCenter();
  let rotacaoInicial = rotacao;
  if (rotacaoInicial === 0) {
    const ruas = obterRuasLocais();
    if (ruas.length > 0) {
      const ang = detectarAnguloMalha(ruas.map((item) => item?.coords).filter(Array.isArray));
      if (ang !== null) rotacaoInicial = ang;
    }
  }

  const forma = criarForma({
    id: ID_FORMA,
    shape: formaNome,
    center: { lat: Number(base.lat), lng: Number(base.lng) },
    size: tamanho ?? SHAPE_DEFAULT_SIZE_M,
    rotation: rotacaoInicial,
    interativa: true,
    callbacks: {
      onMoveLive: (f) => sincronizarOverlayComForma(f),
      onTransformStart: iniciarTransformacao,
      onTransformEnd: finalizarTransformacao,
      onSizeChange: () => {
        sincronizarOverlayComForma(getForma(formaId));
        publicar();
      },
      onRotationChange: () => {
        sincronizarOverlayComForma(getForma(formaId));
        publicar();
      },
      onScaleChange: () => {
        sincronizarOverlayComForma(getForma(formaId));
        publicar();
      },
    },
  });

  formaId = forma?.id ?? null;
  rota = null;
  estadoCalculo = 'idle';
  mensagem = '';
  limparCamadaRota();

  const perimetro = perimetroDaForma(getForma(formaId));
  if (perimetro > 0) {
    alvoKm = limitar(arredondarKm(perimetro / 1000), ALVO_MIN_KM, ALVO_MAX_KM);
    definirAlvoKm(alvoKm);
  }

  publicar();
  return forma;
}

/**
 * Entra no modo Shape: abre o painel e cria o molde se ainda não existir.
 */
export function abrirEstudioForma() {
  destacarFormaSelecionada(formaNome);
  mostrarPainelForma(true);

  if (!mascaraArea) {
    mascaraArea = carregarMascaraArea();
  }
  if (mascaraArea) {
    desenharMascaraArea();
    atualizarUiMascaraArea();
    garantirListenersPincel();
  }

  if (!formaId || !getForma(formaId)) {
    criarFormaNoMapa();
    void carregarRuasSilencioso().then(() => {
      if (!formaId) return;
      if (obterGrafoLocal()) void gerarSpots({ aplicarMelhor: false });
      else agendarGerarSpots(450);
    });
    agendarAjuste(120);
  } else {
    publicar();
    agendarAjuste(0);
    if (spotsAtuais.length <= 1) agendarGerarSpots(350);
  }
}

/**
 * Sai do modo Shape e destrói molde, alças e rota de encaixe.
 * A máscara de área (`mascaraArea`) é preservada em cache até clicar em `Limpar`.
 */
export function fecharEstudioForma() {
  cancelarCalculo();
  limparCamadaRota();
  limparBboxBusca();
  definirModoPincelArea('off');
  limparMascaraVisual();
  definirSpotsCarregando(false);
  if (formaId) removerForma(formaId);

  formaId = null;
  rota = null;
  corredorAtual = null;
  spotsAtuais = [];
  renderizarListaSpots([], () => {});
  estadoCalculo = 'idle';
  mensagem = '';
  mostrarPainelForma(false);
  document.body.classList.remove('modo-forma');
}

/**
 * Recalcula imediatamente (ex.: troca de perfil Cycling/Walking).
 */
export function reajustarEstudioForma() {
  if (!formaId) return;
  spotsAtuais = [];
  limparBboxBusca();
  publicar();
  agendarAjuste(0);
  agendarGerarSpots(400);
}

/**
 * Troca o tipo de forma mantendo centro, tamanho e rotação.
 * @param {string} nome
 */
export function selecionarForma(nome) {
  if (!FORMAS_PAINEL[nome] || nome === formaNome) return;

  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const tamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = nome;
  spotsAtuais = [];
  limparBboxBusca();
  destacarFormaSelecionada(nome);
  criarFormaNoMapa({ centro, tamanho, rotacao });
  if (obterGrafoLocal()) {
    void gerarSpots({ aplicarMelhor: false });
  } else {
    agendarAjuste(120);
    agendarGerarSpots(520);
  }
}

/**
 * Redimensiona o molde para que o perímetro se aproxime da distância alvo.
 * @param {number} valorKm
 */
export function atualizarAlvo(valorKm) {
  const forma = formaId ? getForma(formaId) : null;
  if (!forma) return;

  const alvo = limitar(Number(valorKm), ALVO_MIN_KM, ALVO_MAX_KM);
  if (!Number.isFinite(alvo)) return;

  const perimetro = perimetroDaForma(forma);
  if (perimetro <= 1) return;

  cancelarCalculo();
  limparCamadaRota();
  rota = null;

  const tamanho = limitar(
    forma.size * ((alvo * 1000) / perimetro),
    SHAPE_MIN_SIZE_M,
    TAMANHO_MAX_M,
  );

  alvoKm = arredondarKm(alvo);
  definirAlvoKm(alvoKm);
  limparBboxBusca();
  atualizarForma(formaId, { size: tamanho });
  sincronizarOverlayComForma(getForma(formaId));
  spotsAtuais = [];
  estadoCalculo = 'calculando';
  mensagem = 'Resizing the shape…';
  publicar();
  agendarAjuste(120);
  agendarGerarSpots(550);
}

const MAX_CACHE_SPOT = 120;
const CONCORRENCIA_SPOT_HTTP = 2;
const MAX_HTTP_SPOT_NOVOS = 10;
const MAX_SPOTS_LOCAL = 24;
const cacheRotasSpot = new Map();

function chaveCacheSpot(waypoints, perfil) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return '';
  return `${perfil}|${waypoints.map(([lat, lng]) => `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`).join(';')}`;
}

function obterCacheSpot(chave) {
  return chave ? (cacheRotasSpot.get(chave) ?? null) : null;
}

function salvarCacheSpot(chave, res) {
  if (!chave || !Array.isArray(res) || res.length < 2) return;
  if (cacheRotasSpot.size >= MAX_CACHE_SPOT) {
    const primeira = cacheRotasSpot.keys().next().value;
    if (primeira !== undefined) cacheRotasSpot.delete(primeira);
  }
  cacheRotasSpot.set(chave, res);
}

/** Limpa o cache em memória de rotas de `Spots` (útil em testes). */
export function limparCacheSpots() {
  cacheRotasSpot.clear();
}

function diferencaAnguloGrade(a, b) {
  let d = Math.abs((Number(a) || 0) - (Number(b) || 0)) % 90;
  if (d > 45) d = 90 - d;
  return d;
}

function calcularWaypointsDePares(pares, fechada, ehTexto = false) {
  if (!Array.isArray(pares) || pares.length < 2) return [];
  const maxPontos = ehTexto || pares.length > 22 ? N_MAX_COMPLEXO : N_MAX;
  let abertos = removerDuplicados(pares, 0.5);

  if (fechada && abertos.length > 3) {
    const primeiro = abertos[0];
    const ultimo = abertos[abertos.length - 1];
    if (haversine(primeiro, ultimo) <= 1) abertos = abertos.slice(0, -1);
  }
  if (abertos.length < 2) return [];

  const anel = fechada ? [...abertos, [abertos[0][0], abertos[0][1]]] : abertos;
  const perimetro = totalLength(anel);
  const orcamento = fechada ? maxPontos - 1 : maxPontos;

  let base = abertos;
  if (base.length > orcamento) {
    const simpl = douglasPeucker(anel, Math.max(8, perimetro / (orcamento * 8)));
    base = fechada ? simpl.slice(0, -1) : simpl;
    if (base.length > orcamento) {
      base = sampleShapeWaypoints(abertos, Math.max(2, orcamento));
    }
  }

  const traco = fechada ? [...base, [base[0][0], base[0][1]]] : base;
  let waypoints = traco;
  if (!ehTexto && traco.length < maxPontos && perimetro > 0) {
    const passo = Math.max(PASSO_ALVO_M, perimetro / Math.max(N_MIN, maxPontos - 1));
    const subdividido = resample(traco, passo);
    if (subdividido.length <= maxPontos) waypoints = subdividido;
  }

  if (fechada && waypoints.length >= 2) {
    const primeiro = waypoints[0];
    const ultimo = waypoints[waypoints.length - 1];
    if (haversine(primeiro, ultimo) > 1) {
      waypoints = [...waypoints, [primeiro[0], primeiro[1]]];
    }
  }
  return removerDuplicados(waypoints, 0.5);
}

function wpsArestasDePares(pares, fechada) {
  if (!Array.isArray(pares) || pares.length < 2) return [];
  let abertos = removerDuplicados(pares, 0.5);
  if (fechada && abertos.length > 3 && haversine(abertos[0], abertos[abertos.length - 1]) <= 1) {
    abertos = abertos.slice(0, -1);
  }
  return fechada ? [...abertos, [abertos[0][0], abertos[0][1]]] : abertos;
}

function gerarCandidatosSpot(
  base,
  { mascara, anguloMalha, minKm, maxKm, rotMax, stretchMax, escalaParaKm, local },
) {
  const midKm = (minKm + maxKm) / 2;
  const rotRef = anguloMalha ?? base.rotation;
  const brutos = [
    {
      label: 'Where it was',
      size: base.size,
      rotation: base.rotation,
      scaleX: base.scaleX ?? 1,
      center: base.center,
    },
  ];
  const vistos = new Set();
  const adicionar = (size, rotation, scaleX, center) => {
    const sx = Math.round(Math.max(0.65, Math.min(1.45, scaleX)) * 100) / 100;
    const rot = Math.round(rotation);
    const sz = Math.round(size);
    const chave = `${Number(center.lat).toFixed(4)}|${Number(center.lng).toFixed(4)}|${sz}|${rot}|${sx}`;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    brutos.push({
      label: `Spot ${brutos.length}`,
      size: sz,
      rotation: rot,
      scaleX: sx,
      center,
    });
  };

  if (mascara) {
    const centros = amostrarCentrosMascara(
      mascara,
      local ? 12 : 10,
      Math.max(base.size * 0.48, 80),
    );
    centros.forEach((c, idx) => {
      const tam =
        idx % 3 === 0 ? escalaParaKm(midKm) : idx % 3 === 1 ? base.size : escalaParaKm(minKm);
      adicionar(tam, rotRef, 1, c);
      if (brutos.length < (local ? MAX_SPOTS_LOCAL : 18)) {
        const tamAlt = idx % 2 === 0 ? escalaParaKm(maxKm) : escalaParaKm(midKm);
        const rotAlt =
          idx % 2 === 0 ? rotRef + Math.round(rotMax * 0.5) : rotRef - Math.round(rotMax * 0.5);
        adicionar(tamAlt, rotAlt, 1, c);
      }
    });
  } else {
    adicionar(escalaParaKm(minKm), rotRef, 1, base.center);
    adicionar(escalaParaKm(midKm), rotRef, 1, base.center);
    adicionar(escalaParaKm(maxKm), rotRef, 1, base.center);
    adicionar(
      base.size,
      rotRef + rotMax,
      1 + stretchMax,
      deslocarCentro(base.center, base.size * 0.14, 45),
    );
    adicionar(
      base.size,
      rotRef - rotMax,
      Math.max(0.7, 1 - stretchMax),
      deslocarCentro(base.center, base.size * 0.14, 225),
    );
    adicionar(
      escalaParaKm(midKm),
      rotRef + Math.round(rotMax * 0.5),
      1,
      deslocarCentro(base.center, base.size * 0.18, 135),
    );
    adicionar(
      escalaParaKm(midKm),
      rotRef - Math.round(rotMax * 0.5),
      1,
      deslocarCentro(base.center, base.size * 0.18, 315),
    );
    // Anéis externos e rotações extras para ampliar diversidade antes do pré-ranking
    const azimutes = [0, 90, 180, 270, 30, 120, 210, 300];
    azimutes.forEach((az, i) => {
      const raio = base.size * (i < 4 ? 0.22 : 0.36);
      const tam =
        i % 3 === 0 ? escalaParaKm(maxKm) : i % 3 === 1 ? escalaParaKm(minKm) : escalaParaKm(midKm);
      const rot = rotRef + (i % 2 === 0 ? 1 : -1) * Math.round(rotMax * (i < 4 ? 1 : 0.5));
      adicionar(tam, rot, 1, deslocarCentro(base.center, raio, az));
    });
    // Mais variações no próprio centro com rotação/escala distintos
    adicionar(escalaParaKm(minKm), rotRef + rotMax, 1, base.center);
    adicionar(escalaParaKm(maxKm), rotRef - rotMax, 1, base.center);
    adicionar(base.size, rotRef + rotMax, 1, deslocarCentro(base.center, base.size * 0.28, 60));
    adicionar(base.size, rotRef - rotMax, 1, deslocarCentro(base.center, base.size * 0.28, 240));
    adicionar(
      escalaParaKm(midKm),
      rotRef,
      1 + stretchMax,
      deslocarCentro(base.center, base.size * 0.3, 150),
    );
    adicionar(
      escalaParaKm(midKm),
      rotRef,
      Math.max(0.7, 1 - stretchMax),
      deslocarCentro(base.center, base.size * 0.3, 330),
    );
  }

  return brutos.slice(0, MAX_SPOTS_LOCAL);
}

/**
 * Pré-rankeador geométrico puro (0 HTTP): projeta cada candidato em memória,
 * verifica contenção na máscara, alinhamento à grade e distância alvo, e
 * seleciona um conjunto diverso antes de chamar o roteador externo.
 * @param {Array<Object>} candidatos
 * @param {Object} base
 * @param {{mascara?:Object|null, anguloMalha?:number|null, alvoKm:number, bboxBusca?:Object|null, perfil:string, local:boolean}} ctx
 */
export function preRanqueadorSpots(candidatos, base, ctx) {
  const { mascara = null, anguloMalha = null, alvoKm: alvo, bboxBusca = null, perfil, local } = ctx;
  const fechada = formaFechada(base);
  const ehTexto = String(base?.shape?.id ?? '').startsWith('texto-');

  const preparados = candidatos
    .map((cand) => {
      const margemFormaM = cand.label === 'Where it was' ? 0 : cand.size * 0.45;
      const centroLimitado = restringirCentroAoBbox(cand.center, bboxBusca, margemFormaM);
      const molde = projectShape(
        base.shape,
        [centroLimitado.lat, centroLimitado.lng],
        cand.size,
        cand.rotation,
        { scaleX: cand.scaleX, scaleY: base.scaleY ?? 1 },
      );
      const waypoints = calcularWaypointsDePares(molde, fechada, ehTexto);
      if (waypoints.length < 3) return null;
      const wpsArestas = wpsArestasDePares(molde, fechada);
      const chaveCache = chaveCacheSpot(waypoints, perfil);
      const emCache = cacheRotasSpot.has(chaveCache);
      const perimKm = totalLength(fechada ? [...molde, molde[0]] : molde) / 1000;
      const maskCovGeo = mascara ? coberturaSegmentosNaMascara(mascara, molde, fechada, 60) : 1;
      const maskPen = mascara && maskCovGeo < 0.98 ? (1 - maskCovGeo) * 220 : 0;
      const gridBonus =
        anguloMalha !== null
          ? Math.max(0, 10 - diferencaAnguloGrade(cand.rotation, anguloMalha) * 0.3)
          : 0;
      const distPen = Math.abs(perimKm - alvo) * 4;
      const preScore = 100 + gridBonus - distPen - maskPen;
      return { cand, centroLimitado, molde, waypoints, wpsArestas, chaveCache, emCache, preScore };
    })
    .filter(Boolean);

  const baseline = preparados.find((p) => p.cand.label === 'Where it was') ?? null;
  const outros = preparados
    .filter((p) => p.cand.label !== 'Where it was')
    .sort((a, b) => Number(b.emCache) - Number(a.emCache) || b.preScore - a.preScore);

  if (local) {
    return (baseline ? [baseline, ...outros] : outros).slice(0, MAX_SPOTS_LOCAL);
  }

  // Sem grafo local: candidatos já cacheados entram grátis (0 HTTP);
  // novos pedidos HTTP ficam limitados a `MAX_HTTP_SPOT_NOVOS` (incluindo baseline se não cacheado).
  const escolhidos = baseline ? [baseline] : [];
  let httpOrcamento = MAX_HTTP_SPOT_NOVOS - (baseline && !baseline.emCache ? 1 : 0);
  const minSepM = Math.max(80, base.size * 0.14);

  const pegarDiversos = (exigirSpread) => {
    for (const item of outros) {
      if (escolhidos.includes(item)) continue;
      if (!item.emCache && httpOrcamento <= 0) continue;
      if (exigirSpread) {
        const muitoPerto = escolhidos.some(
          (e) =>
            haversine(
              [e.centroLimitado.lat, e.centroLimitado.lng],
              [item.centroLimitado.lat, item.centroLimitado.lng],
            ) < minSepM && Math.abs(e.cand.size - item.cand.size) < base.size * 0.15,
        );
        if (muitoPerto) continue;
      }
      escolhidos.push(item);
      if (!item.emCache) httpOrcamento -= 1;
    }
  };
  pegarDiversos(true);
  pegarDiversos(false);
  return escolhidos;
}

function deslocarCentro(centro, metros, azimuteGraus) {
  const rad = (azimuteGraus * Math.PI) / 180;
  const dLat = (metros * Math.cos(rad)) / METROS_POR_GRAU;
  const dLng =
    (metros * Math.sin(rad)) /
    (METROS_POR_GRAU * Math.max(0.01, Math.cos((centro.lat * Math.PI) / 180)));

  return { lat: centro.lat + dLat, lng: centro.lng + dLng };
}

/**
 * Gera automaticamente a lista de variações de `Spots` para a forma atual.
 * Quando `aplicarMelhor` é `false`, mantém a forma na posição atual do usuário
 * e apenas popula os cards laterais para comparação.
 * @param {{aplicarMelhor?:boolean}} [opcoes]
 * @returns {Promise<boolean>}
 */
export async function gerarSpots({ aplicarMelhor = false } = {}) {
  const base = formaId ? getForma(formaId) : null;
  if (!base) return false;
  if (estadoCalculo === 'ajustando') return false;
  if (estadoCalculo === 'calculando' && aplicarMelhor) return false;

  clearTimeout(temporizador);
  temporizador = null;
  clearTimeout(temporizadorSpots);
  temporizadorSpots = null;
  const rotaAnterior = Array.isArray(rota) ? rota : null;
  if (aplicarMelhor) {
    limparCamadaRota();
    rota = null;
  }

  const meu = ++versao;
  controlador?.abort();
  controlador = new AbortController();
  definirSpotsCarregando(true);
  if (aplicarMelhor) {
    estadoCalculo = 'calculando';
    mensagem = 'Looking for a better fit…';
    publicar();
  }

  if (!obterGrafoLocal()) {
    await carregarRuasSilencioso();
    if (meu !== versao) return false;
  }

  const ruasLocais = obterRuasLocais();
  const fontesAngulo =
    ruasLocais.length > 0
      ? ruasLocais.map((item) => item?.coords).filter(Array.isArray)
      : Array.isArray(rotaAnterior) && rotaAnterior.length >= 2
        ? [rotaAnterior]
        : [];
  const anguloMalha = detectarAnguloMalha(fontesAngulo);

  const local = obterGrafoLocal();
  const minKmRaw = Number(document.getElementById('input-spot-min-km')?.value);
  const maxKmRaw = Number(document.getElementById('input-spot-max-km')?.value);
  const rotMaxRaw = Number(document.getElementById('input-spot-rot')?.value);
  const stretchMaxRaw = Number(document.getElementById('input-spot-stretch')?.value);

  const minKm =
    Number.isFinite(minKmRaw) && minKmRaw >= 0.2 ? minKmRaw : Math.max(0.4, alvoKm * 0.75);
  const maxKm =
    Number.isFinite(maxKmRaw) && maxKmRaw >= minKm ? maxKmRaw : Math.max(minKm, alvoKm * 1.25);
  const rotMax = Number.isFinite(rotMaxRaw) ? rotMaxRaw : 20;
  const stretchMax = Number.isFinite(stretchMaxRaw) ? stretchMaxRaw / 100 : 0.1;
  const bboxBusca = mascaraArea
    ? mascaraArea.bbox
    : calcularBboxBusca(base.center, base.size, 'tight');
  limparBboxBusca();
  if (mascaraArea) desenharMascaraArea();

  const perimetroBase = Math.max(100, perimetroDaForma(base));
  const escalaParaKm = (km) =>
    limitar(base.size * ((km * 1000) / perimetroBase), SHAPE_MIN_SIZE_M, TAMANHO_MAX_M);
  const perfil = perfilAtual();

  const offsets = gerarCandidatosSpot(base, {
    mascara: mascaraArea,
    anguloMalha,
    minKm,
    maxKm,
    rotMax,
    stretchMax,
    escalaParaKm,
    local: Boolean(local),
  });
  const lote = preRanqueadorSpots(offsets, base, {
    mascara: mascaraArea,
    anguloMalha,
    alvoKm,
    bboxBusca,
    perfil,
    local: Boolean(local),
  });

  const resultados = [];

  try {
    const avaliarPreparado = async (item) => {
      if (meu !== versao) return null;
      const { cand, centroLimitado, molde, waypoints, wpsArestas, chaveCache } = item;
      const usarLocal = obterPerfilRotaApi() === 'shortest' && perfil !== 'bike';
      const rotaLocalCand = usarLocal ? rotearLocalSeCoberto(waypoints) : null;
      const rotaCacheCand = !rotaLocalCand ? obterCacheSpot(chaveCache) : null;
      let res = rotaLocalCand ?? rotaCacheCand;
      const usouHttp = !res;
      if (!res) {
        res = await rotearWaypoints(waypoints, controlador.signal);
        if (res && res.length >= 2) salvarCacheSpot(chaveCache, res);
      }
      if (!res || res.length < 2) return { ok: false, usouHttp };

      const distanciaTotalKm = totalLength(res) / 1000;
      const fidBase = calcularFidelidadeMolde(molde, res);
      const overlapBasePct = calcularMetricasRota([res], perfil, ['rua']).sobreposicaoPct;

      const ops = opcoesMisto();
      let distanciaKm = distanciaTotalKm;
      let overlapPct = overlapBasePct;
      let matchPct = fidBase.matchPct;
      let desvio = fidBase.averageStrayM;
      let pausas = 0;
      let rotaCard = res;
      let trechosCard = null;
      let corridor = extrairSegmentosMistos(wpsArestas, res, {
        minAirM: 40,
        minRatio: Infinity,
        maxStrayM: Infinity,
        tipoSalto: ops.tipoSalto,
      }).corridor;
      if (modoMistoAtivo) {
        const misto = extrairSegmentosMistos(wpsArestas, res, ops);
        distanciaKm = misto.distanciaAtivaM / 1000;
        pausas = misto.totalSaltos;
        overlapPct = calcularMetricasRota(
          misto.trechos.map((tr) => tr.pts),
          perfil,
          misto.trechos.map((tr) => tr.modo),
        ).sobreposicaoPct;
        const fidMisto = calcularFidelidadeMolde(molde, misto.pontos);
        matchPct = fidMisto.matchPct;
        desvio = fidMisto.averageStrayM;
        rotaCard = misto.pontos;
        trechosCard = misto.trechos;
        corridor = misto.corridor;
      }

      // Penaliza pontas que caíram em água/fora da malha viária ou fora da máscara ativa.
      // Quando há máscara ativa, mede tanto o molde (arestas+vértices) quanto a rota real.
      const offRoadM = calcularMaxSnapDistM(molde, res);
      const snapPenalty = offRoadM > 70 ? (offRoadM - 70) * 0.25 : 0;
      const maskCov = mascaraArea
        ? Math.min(
            coberturaSegmentosNaMascara(mascaraArea, molde, formaFechada(base)),
            coberturaSegmentosNaMascara(mascaraArea, res, false),
          )
        : 1;
      const maskPenalty = mascaraArea ? (1 - maskCov) * 160 : 0;
      const score =
        matchPct -
        desvio * 0.15 -
        overlapPct * 0.35 -
        Math.abs(distanciaKm - alvoKm) * 5 -
        snapPenalty -
        maskPenalty;
      return {
        ok: true,
        usouHttp,
        spot: {
          label: cand.label,
          score,
          rotation: cand.rotation,
          center: centroLimitado,
          size: cand.size,
          scaleX: cand.scaleX,
          rota: rotaCard,
          trechos: trechosCard,
          rotaOriginal: res,
          wps: wpsArestas,
          molde,
          distanciaKm,
          distanciaTotalKm,
          matchPct,
          matchBasePct: fidBase.matchPct,
          desvioBaseM: fidBase.averageStrayM,
          overlapPct,
          overlapBasePct,
          pausas,
          corridor,
          offRoadM,
          maskCovPct: Math.round(maskCov * 100),
          snapPenalty,
          maskPenalty,
          tipoSalto: ops.tipoSalto,
        },
      };
    };

    if (local) {
      for (const item of lote) {
        if (meu !== versao) return false;
        const av = await avaliarPreparado(item);
        if (av?.ok) resultados.push(av.spot);
      }
    } else {
      let cursor = 0;
      let falhasHttpSeguidas = 0;
      let abortarHttp = false;
      const trabalhador = async () => {
        while (cursor < lote.length && meu === versao && !abortarHttp) {
          const idx = cursor;
          cursor += 1;
          const av = await avaliarPreparado(lote[idx]);
          if (!av) return;
          if (av.ok) {
            if (av.usouHttp) falhasHttpSeguidas = 0;
            resultados.push(av.spot);
          } else if (av.usouHttp) {
            falhasHttpSeguidas += 1;
            if (falhasHttpSeguidas >= 2) abortarHttp = true;
          }
        }
      };
      const nWorkers = Math.min(CONCORRENCIA_SPOT_HTTP, lote.length);
      await Promise.all(Array.from({ length: nWorkers }, () => trabalhador()));
    }
  } finally {
    if (meu === versao) {
      controlador = null;
      definirSpotsCarregando(false);
    }
  }

  if (meu !== versao) return false;

  const baselineRaw = resultados.find((r) => r.label === 'Where it was') || null;
  let outros = resultados
    .filter((r) => r.label !== 'Where it was')
    .sort((a, b) => b.score - a.score);
  let avisoMascara = '';
  let baseline = baselineRaw;
  if (mascaraArea) {
    const estritos = outros.filter((r) => (r.maskCovPct ?? 0) >= 98);
    if (estritos.length > 0) {
      outros = estritos;
      // Quando o usuário apagou ruas sob a forma original e existem alternativas
      // 100% dentro da máscara, exclui o baseline bloqueado para não sugerir área proibida.
      if (baseline && (baseline.maskCovPct ?? 0) < 98) {
        baseline = null;
      }
    } else if (!baseline || (baseline.maskCovPct ?? 0) < 98) {
      avisoMascara =
        'Nenhum local coube 100% na área pintada — reduza a distância alvo ou amplie a máscara.';
    }
  }
  outros = filtrarOutliersSpots(outros, baselineRaw, alvoKm);
  const ordenados = (baseline ? [baseline, ...outros] : outros).map((s) => ({
    ...s,
    deltaF1: baselineRaw && s !== baselineRaw ? s.matchPct - baselineRaw.matchPct : 0,
    deltaKm:
      baselineRaw && s !== baselineRaw
        ? Number((s.distanciaKm - baselineRaw.distanciaKm).toFixed(1))
        : 0,
  }));
  const melhor = ordenados.find((r) => r.label !== 'Where it was') ?? ordenados[0];

  if (avisoMascara) {
    mostrarToast(avisoMascara, { tipo: 'aviso', duracao: 4200 });
  }

  if (!melhor) {
    limparBboxBusca();
    atualizarForma(formaId, {
      rotation: base.rotation,
      center: base.center,
      size: base.size,
      scaleX: base.scaleX ?? 1,
    });
    estadoCalculo = 'erro';
    mensagem = 'No better fit found nearby. Try moving the shape.';
    spotsAtuais = [];
    renderizarListaSpots([], () => {});
    publicar();
    mostrarToast('No better fit found nearby.', { tipo: 'aviso' });
    return false;
  }

  spotsAtuais = ordenados;
  aplicarSpotAtual = (spot) => {
    if (!formaId || !spot) return;
    limparBboxBusca();
    atualizarForma(formaId, {
      rotation: spot.rotation,
      center: spot.center,
      size: spot.size,
      scaleX: spot.scaleX,
    });
    sincronizarOverlayComForma(getForma(formaId));
    rota = spot.rotaOriginal ?? spot.rota;
    recalcularModosMistos();
    estadoCalculo = 'pronto';
    const dShow =
      modoMistoAtivo && distanciaAtivaAtualKm !== null ? distanciaAtivaAtualKm : spot.distanciaKm;
    const vsTxt =
      spot.label !== 'Where it was' && Number.isFinite(spot.deltaF1)
        ? ` (${spot.deltaF1 >= 0 ? '+' : ''}${spot.deltaF1}% F1 vs original)`
        : '';
    const offRoadTxt = spot.offRoadM > 70 ? ` · ${spot.offRoadM} m off-road` : '';
    mensagem = `Spot selected — ${spot.label}: ${spot.matchPct}% F1 · ${spot.overlapPct}% overlap · ${dShow.toFixed(1)} km${vsTxt}${offRoadTxt}`;
    desenharRota();
    publicar();
  };

  const ativoLabel = aplicarMelhor ? melhor.label : (baseline?.label ?? melhor.label);
  renderizarListaSpots(spotsAtuais, aplicarSpotAtual, ativoLabel);
  if (aplicarMelhor) {
    aplicarSpotAtual(melhor);
    mostrarToast(`Selected best spot: ${melhor.label} (${melhor.matchPct}% F1).`, {
      tipo: 'sucesso',
      duracao: 2000,
    });
  } else if (!rota || rota.length < 2) {
    aplicarSpotAtual(baseline ?? melhor);
  } else {
    publicar();
  }
  return true;
}

/**
 * Seleciona e aplica imediatamente o `Spot` com maior pontuação já listado.
 * Caso a lista ainda esteja vazia ou só tenha o baseline, gera os candidatos
 * uma única vez antes de escolher o vencedor.
 * @returns {Promise<boolean>}
 */
export async function procurarMelhorEncaixe() {
  if (!formaId) return false;
  if (spotsAtuais.length > 1) {
    const melhor = spotsAtuais.reduce((acc, cur) => (cur.score > acc.score ? cur : acc));
    aplicarSpotAtual(melhor);
    renderizarListaSpots(spotsAtuais, aplicarSpotAtual, melhor.label);
    mostrarToast(`Selected best spot: ${melhor.label} (${melhor.matchPct}% F1).`, {
      tipo: 'sucesso',
      duracao: 2000,
    });
    return true;
  }
  return gerarSpots({ aplicarMelhor: true });
}

/**
 * Incorpora a rota do Auto-Fit ao desenho oficial e destrói o molde.
 * @returns {Promise<boolean>}
 */
export async function usarRotaAtual() {
  if (!Array.isArray(rota) || rota.length < 2) {
    mostrarToast('Calculate the shape route before using it.', { tipo: 'aviso' });
    return false;
  }
  if (estadoCalculo === 'calculando' || estadoCalculo === 'ajustando') return false;

  const nome = FORMAS_PAINEL[formaNome] ?? 'shape';
  const forma = formaId ? getForma(formaId) : null;
  const ancoras = forma ? waypointsArestasOriginais(forma) : null;
  let incorporada;

  if (modoMistoAtivo && forma) {
    const { pontos, modos } = extrairSegmentosMistos(ancoras, rota, opcoesMisto());
    incorporada = await importarRota(pontos, { modosSegmentos: modos, ancoras });
  } else {
    incorporada = await importarRota(rota, { ancoras });
  }
  if (!incorporada) return false;

  fecharEstudioForma();
  mostrarToast(`${nome} route added to the drawing.`, {
    tipo: 'sucesso',
    duracao: 2500,
  });
  aoSairDoModo();
  return true;
}

/**
 * Remove o molde atual e volta para o modo de pontos.
 */
export function removerFormaAtual() {
  fecharEstudioForma();
  mostrarToast('Shape removed.', { tipo: 'info', duracao: 1800 });
  aoSairDoModo();
}

/**
 * Aplica um texto curto em traço único (estilo Hershey) como molde ativo.
 * @param {string} texto
 */
export function aplicarTextoComoForma(texto) {
  const formaTexto = criarFormaTexto(texto);
  if (!formaTexto) {
    mostrarToast('Digite letras ou números válidos (A–Z, 0–9).', { tipo: 'aviso' });
    return false;
  }

  registrarForma(formaTexto.id, formaTexto);
  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const baseTamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const aspecto = Math.max(1, Number(formaTexto.aspectRatio) || 1);
  // Evita que palavras longas fiquem com 8+ km de largura atravessando rios/rodovias.
  const tamanho = limitar(
    Math.round(Math.min(baseTamanho, 2200 / aspecto)),
    SHAPE_MIN_SIZE_M,
    2000,
  );
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = formaTexto.id;
  destacarFormaSelecionada('');
  criarFormaNoMapa({ centro, tamanho, rotacao });
  agendarAjuste(120);
  mostrarToast(`Texto "${formaTexto.name}" aplicado como molde.`, {
    tipo: 'sucesso',
    duracao: 2200,
  });
  return true;
}

/**
 * Registra e ativa imediatamente uma forma personalizada (SVG importado ou
 * silhueta vetorizada) no estúdio de formas, sem cair no molde padrão `estrela`.
 * @param {Object} definicao
 * @param {string} [mensagemSucesso]
 * @returns {boolean}
 */
export function aplicarFormaPersonalizada(definicao, mensagemSucesso = '') {
  if (!definicao?.id || !Array.isArray(definicao.points) || definicao.points.length < 2) {
    return false;
  }

  registrarForma(definicao.id, definicao);
  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const tamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = definicao.id;
  spotsAtuais = [];
  limparBboxBusca();
  destacarFormaSelecionada('');
  criarFormaNoMapa({ centro, tamanho, rotacao });
  if (obterGrafoLocal()) {
    void gerarSpots({ aplicarMelhor: false });
  } else {
    agendarAjuste(120);
    agendarGerarSpots(520);
  }

  if (mensagemSucesso) {
    mostrarToast(mensagemSucesso, { tipo: 'sucesso', duracao: 2500 });
  }
  return true;
}

/**
 * Espelha horizontalmente o molde ativo.
 */
export function espelharFormaAtual() {
  const atual = formaId ? getForma(formaId) : null;
  const definicao = atual?.shape ?? obterDefinicaoForma(formaNome);
  if (!atual || !definicao || !Array.isArray(definicao.points)) return false;

  const espelhada = {
    ...definicao,
    id: `${definicao.id}-flip`,
    points: definicao.points.map(([x, y]) => [Math.round((1 - x) * 1000) / 1000, y]),
  };

  registrarForma(espelhada.id, espelhada);
  const { center, size, rotation } = atual;

  cancelarCalculo();
  removerForma(formaId);
  formaNome = espelhada.id;
  criarFormaNoMapa({ centro: center, tamanho: size, rotacao: rotation });
  agendarAjuste(120);
  mostrarToast('Forma espelhada horizontalmente.', { tipo: 'info', duracao: 1800 });
  return true;
}

/**
 * Alinha o molde ativo ao ângulo dominante da malha viária local em 1 clique.
 * Usa as ruas já carregadas, busca `/api/roads` silenciosamente se preciso,
 * ou infere o ângulo diretamente do traçado roteado atual.
 * @returns {Promise<number|null>} ângulo aplicado em graus, ou null se indisponível.
 */
export async function alinharFormaAGrade() {
  const atual = formaId ? getForma(formaId) : null;
  if (!atual) return null;
  if (estadoCalculo === 'calculando' || estadoCalculo === 'ajustando') return null;

  let angulo = null;
  const ruas = obterRuasLocais();
  if (ruas.length > 0) {
    angulo = detectarAnguloMalha(ruas.map((item) => item?.coords).filter(Array.isArray));
  }

  if (angulo === null && Array.isArray(rota) && rota.length >= 2) {
    angulo = detectarAnguloMalha([rota]);
  }

  if (angulo === null) {
    const carregadas = await carregarRuasSilencioso();
    if (carregadas.length > 0) {
      angulo = detectarAnguloMalha(carregadas.map((item) => item?.coords).filter(Array.isArray));
    }
  }

  if (angulo === null) {
    mostrarToast('Could not detect street grid angle here.', { tipo: 'aviso', duracao: 2200 });
    return null;
  }

  atualizarForma(formaId, { rotation: angulo });
  estadoCalculo = 'calculando';
  mensagem = `Aligned to street grid (${angulo}°). Recalculating…`;
  publicar();
  mostrarToast(`Aligned to street grid (${angulo}°).`, { tipo: 'sucesso', duracao: 2000 });
  void ajustarForma();
  return angulo;
}

/**
 * Liga o painel e as ações do estúdio de formas.
 * @param {{aoSairDoModo?:()=>void}} [opcoes]
 */
export function inicializarEstudioForma({ aoSairDoModo: aoSair } = {}) {
  if (typeof aoSair === 'function') aoSairDoModo = aoSair;

  void carregarCatalogoFormas();

  inicializarPainelForma({
    onSelecionarForma: selecionarForma,
    onAlvoChange: atualizarAlvo,
    onMelhorLocal: () => void procurarMelhorEncaixe(),
    onAlinharGrade: () => void alinharFormaAGrade(),
    onUsarRota: () => void usarRotaAtual(),
    onRemover: removerFormaAtual,
    onFechar: removerFormaAtual,
    onAplicarTexto: aplicarTextoComoForma,
    onEspelhar: espelharFormaAtual,
  });

  definirAlvoKm(obterAlvoKm());
  const s = getSettings();
  if (Number(s.mixLivrePct) > 0 || s.mixedAsPause) {
    definirMixLivre(s.mixLivrePct, {
      tipoSalto: s.mixedAsPause ? 'pausa' : 'livre',
      silenciarSettings: true,
    });
  }

  document.getElementById('btn-area-fill')?.addEventListener('click', () => preencherAreaBusca());
  document.getElementById('btn-area-erase')?.addEventListener('click', () => {
    definirModoPincelArea(modoPincelArea === 'erase' ? 'off' : 'erase');
  });
  document.getElementById('btn-area-paint')?.addEventListener('click', () => {
    definirModoPincelArea(modoPincelArea === 'paint' ? 'off' : 'paint');
  });
  document.getElementById('btn-area-clear')?.addEventListener('click', () => limparAreaBusca());
  const definirRaio = (valor) => {
    raioPincelAreaM = Math.max(12, Math.min(500, Number(valor) || 40));
    const inputRaio = document.getElementById('input-area-radius');
    if (inputRaio) inputRaio.value = String(raioPincelAreaM);
    if (cursorPincelArea?.setRadius) cursorPincelArea.setRadius(raioPincelAreaM);
    const lbl = document.getElementById('rotulo-area-radius');
    if (lbl) lbl.textContent = `${raioPincelAreaM} m`;
  };
  document.getElementById('input-area-radius')?.addEventListener('input', (evento) => {
    definirRaio(evento.target.value);
  });
  document.querySelectorAll('[data-area-radius]').forEach((btn) => {
    btn.addEventListener('click', () => definirRaio(btn.dataset.areaRadius));
  });
  ['input-spot-min-km', 'input-spot-max-km', 'input-spot-rot', 'input-spot-stretch'].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        if (!formaId) return;
        spotsAtuais = [];
        agendarGerarSpots(320);
      });
    },
  );
}
