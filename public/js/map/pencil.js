/**
 * @file map/pencil.js
 * @description Ferramenta de desenho livre (lápis).
 *
 * Regras replicadas do DrawMyLoop (relatório §3):
 * - filtro de 2 px entre pontos e deteção de arrasto real (> 1 px desde o início);
 * - clique simples adiciona um waypoint; arrasto contínuo gera um traço;
 * - simplificação por Douglas-Peucker **métrico** com tolerância adaptativa
 *   (`clamp(L/500, 5, 50)`) em vez de tolerância em pixels;
 * - reconstrução de alças (`reconstruirAlcas`): DP 12 m + viragem ≥ 55° +
 *   espaçamento mínimo de 8 m + limite de 120 alças;
 * - repaint do traço agendado em `requestAnimationFrame` (um por frame);
 * - guarda de 500 ms entre gestos, `Escape` cancela e `Space` devolve o pan;
 * - toque: 1 dedo desenha, 2 dedos cancelam o traço (pinch).
 */

import { getCampo } from '../core/state.js';
import { getSettings, paramsMixPorPct } from '../core/settings.js';
import { getMap, obterEstilosDinamicos } from './map.js';
import { estaOcupado, enfileirarPonto, importarRota, processarLoteLapis } from './draw.js';
import { douglasPeucker, haversine, reconstruirAlcas, resample, totalLength } from '../core/geo.js';
import { buscarRotaLote, obterPerfilRotaApi, rotearPontos } from '../services/api.js';
import { ehCampoEditavel } from '../core/utils.js';
import { mostrarToast } from '../ui/toast.js';
import { carregarRuasSilencioso, rotearLocalSeCoberto, snapGrafoLocal } from './layers.js';
import { extrairSegmentosMistos } from './shape-studio.js';

/** Limiares do gesto (exportados para testes). */
export const CONFIG_LAPIS = Object.freeze({
  distanciaMinimaPixels: 5,
  distanciaArrastoPixels: 4,
  intervaloGestoMs: 250,
  passoMaximoMetros: 650,
  toleranciaMinMetros: 12,
  toleranciaMaxMetros: 45,
  espacamentoMinimoPontosMetros: 25,
  maxPontosEstrategicos: 120,
  maxAlcas: 120,
  espacamentoMinimoAlcasMetros: 8,
  toleranciaAlcasMetros: 12,
  previewAtrasoMs: 120,
  previewMaxWaypoints: 20,
});

const raf =
  typeof globalThis.requestAnimationFrame === 'function'
    ? globalThis.requestAnimationFrame.bind(globalThis)
    : (callback) => setTimeout(() => callback(Date.now()), 16);

let inicializado = false;
let desenhando = false;
let arrastou = false;
let pontosDecalque = [];
let polylineDecalque = null;
let polylinePreview = null;
let timerPreview = null;
let controladorPreview = null;
let previewEmAndamento = false;
let previewPendente = false;
let versaoPreview = 0;
let ultimaPreviewRota = null;
let espacoPressionado = false;
let quadroAgendado = null;
let ultimoFimGestoS = 0;
let pontoInicialContainer = null;
let toqueComMultiplosDedos = false;

function ferramentaLapisAtiva() {
  return getCampo('ferramentaAtiva') === 'lapis';
}

function permiteArrastar() {
  const f = getCampo('ferramentaAtiva');
  if (f === 'selecionar') return false;
  return !ferramentaLapisAtiva() || espacoPressionado;
}

/**
 * Ativa/desativa interações do mapa incompatíveis com o desenho. `Space`
 * devolve temporariamente o pan.
 */
function sincronizarArrasto() {
  const mapa = getMap();
  const emSelecao = getCampo('ferramentaAtiva') === 'selecionar';
  const desenhoAtivo = ferramentaLapisAtiva() && !espacoPressionado;
  const bloquearMapa = desenhoAtivo || emSelecao;

  if (permiteArrastar()) {
    mapa.dragging.enable();
  } else {
    mapa.dragging.disable();
  }

  mapa.getContainer().classList.toggle('cursor-lapis', desenhoAtivo);

  const alternar = (handler, ativo) => {
    if (!handler) return;
    if (ativo) handler.disable();
    else handler.enable();
  };

  alternar(mapa.doubleClickZoom, bloquearMapa);
  alternar(mapa.boxZoom, bloquearMapa);
  alternar(mapa.keyboard, desenhoAtivo);
}

function cancelarPreview() {
  versaoPreview += 1;
  previewPendente = false;
  previewEmAndamento = false;
  if (timerPreview !== null) {
    clearTimeout(timerPreview);
    timerPreview = null;
  }
  if (controladorPreview) {
    controladorPreview.abort();
    controladorPreview = null;
  }
  if (polylinePreview) {
    getMap().removeLayer(polylinePreview);
    polylinePreview = null;
  }
}

/**
 * Reduz o traço bruto em até `maxPontos` waypoints igualmente espaçados
 * para o preview em tempo real na API `/api/route-points` (limite de 25).
 * @param {Array<{lat:number,lng:number}|L.LatLng|number[]>} pontosBrutos
 * @param {number} [maxPontos=CONFIG_LAPIS.previewMaxWaypoints]
 * @returns {Array<{lat:number,lng:number}>}
 */
export function amostrarPreviewLapis(pontosBrutos, maxPontos = CONFIG_LAPIS.previewMaxWaypoints) {
  if (!Array.isArray(pontosBrutos) || pontosBrutos.length < 2) return [];

  const normalizados = pontosBrutos
    .map((ponto) => {
      if (Array.isArray(ponto)) return { lat: Number(ponto[0]), lng: Number(ponto[1]) };
      return { lat: Number(ponto?.lat), lng: Number(ponto?.lng) };
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  if (normalizados.length < 2) return [];
  const limite = Math.max(2, Math.min(25, Math.trunc(maxPontos)));
  if (normalizados.length <= limite) return normalizados;

  const amostrados = [];
  const passo = (normalizados.length - 1) / (limite - 1);
  for (let i = 0; i < limite; i += 1) {
    const idx = i === limite - 1 ? normalizados.length - 1 : Math.round(i * passo);
    amostrados.push(normalizados[idx]);
  }
  return amostrados;
}

async function executarPreview() {
  if (!desenhando || !arrastou || getCampo('perfilUi') === 'free') return;

  const waypoints = amostrarPreviewLapis(pontosDecalque);
  if (waypoints.length < 2) return;

  const controlador = new AbortController();
  controladorPreview = controlador;
  previewEmAndamento = true;
  previewPendente = false;
  const versaoAtual = ++versaoPreview;

  try {
    const perfilBase = getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
    const perfilApi = obterPerfilRotaApi();
    const usarLocal = perfilApi === 'shortest' && perfilBase !== 'bike';
    // Tenta primeiro Dijkstra local apenas em shortest/caminhada (60fps, 0 HTTP).
    const rotaLocal = usarLocal ? rotearLocalSeCoberto(waypoints) : null;
    const resultado =
      rotaLocal ??
      (await rotearPontos(waypoints, {
        perfil: perfilBase === 'bike' ? perfilApi : perfilApi,
        timeout: 5000,
        sinal: controlador.signal,
      }));

    if (versaoAtual !== versaoPreview || !desenhando) return;
    // rotearPontos devolve diretamente Array<[lat, lng, 0]> (não { coordinates }).
    const coords = Array.isArray(resultado)
      ? resultado
      : Array.isArray(resultado?.coordinates)
        ? resultado.coordinates
        : [];
    if (coords.length < 2) return;

    ultimaPreviewRota = {
      coords,
      perfil: perfilBase,
      ts: Date.now(),
      ultimoBruto: pontosDecalque[pontosDecalque.length - 1],
    };

    const mapa = getMap();
    const { pesoLinha } = obterEstilosDinamicos();

    if (!polylinePreview) {
      polylinePreview = L.polyline(coords, {
        color: '#d9382e',
        weight: pesoLinha + 1,
        opacity: 0.82,
        className: 'lapis-preview-rua',
        interactive: false,
      }).addTo(mapa);
      if (polylineDecalque?.bringToFront) polylineDecalque.bringToFront();
    } else {
      polylinePreview.setLatLngs(coords);
    }
  } catch {
    // Prévia silenciosa: abortos ou falhas temporárias não atrapalham o desenho.
  } finally {
    if (controladorPreview === controlador) controladorPreview = null;
    previewEmAndamento = false;
    if (previewPendente && desenhando) {
      agendarPreview();
    }
  }
}

function agendarPreview() {
  if (getCampo('perfilUi') === 'free') return;
  if (!arrastou || pontosDecalque.length < 2) return;

  // Caminho local instantâneo apenas em shortest/caminhada (evita contramão em bike).
  const perfilBase = getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
  const usarLocal = obterPerfilRotaApi() === 'shortest' && perfilBase !== 'bike';
  if (usarLocal) {
    const waypointsLocais = amostrarPreviewLapis(pontosDecalque);
    const rotaLocal = rotearLocalSeCoberto(waypointsLocais);
    if (rotaLocal && rotaLocal.length >= 2) {
      ultimaPreviewRota = {
        coords: rotaLocal,
        perfil: perfilBase,
        ts: Date.now(),
        ultimoBruto: pontosDecalque[pontosDecalque.length - 1],
      };
      const mapa = getMap();
      const { pesoLinha } = obterEstilosDinamicos();
      if (!polylinePreview) {
        polylinePreview = L.polyline(rotaLocal, {
          color: '#d9382e',
          weight: pesoLinha + 1,
          opacity: 0.82,
          className: 'lapis-preview-rua',
          interactive: false,
        }).addTo(mapa);
        if (polylineDecalque?.bringToFront) polylineDecalque.bringToFront();
      } else {
        polylinePreview.setLatLngs(rotaLocal);
      }
      return;
    }
  }

  if (previewEmAndamento) {
    previewPendente = true;
    return;
  }

  if (timerPreview !== null) return;

  timerPreview = setTimeout(() => {
    timerPreview = null;
    void executarPreview();
  }, CONFIG_LAPIS.previewAtrasoMs);
}

function removerPolyline() {
  if (quadroAgendado !== null) {
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(quadroAgendado);
    }
    quadroAgendado = null;
  }

  cancelarPreview();

  if (polylineDecalque) {
    getMap().removeLayer(polylineDecalque);
    polylineDecalque = null;
  }
}

function limparEstadoDesenho() {
  desenhando = false;
  arrastou = false;
  pontosDecalque = [];
  pontoInicialContainer = null;
  toqueComMultiplosDedos = false;
  removerPolyline();
}

function cancelarDesenho() {
  limparEstadoDesenho();
  ultimoFimGestoS = Date.now();
}

function agendarAtualizacao() {
  if (quadroAgendado !== null) return;

  quadroAgendado = raf(() => {
    quadroAgendado = null;
    if (polylineDecalque) polylineDecalque.setLatLngs(pontosDecalque);
  });
}

function distanciaContainer(a, b) {
  const mapa = getMap();
  return mapa.latLngToContainerPoint(a).distanceTo(mapa.latLngToContainerPoint(b));
}

/**
 * Regista um ponto do traço respeitando o filtro de 2 px.
 * @param {L.LatLng} latlng
 */
function registarPonto(latlng) {
  const ultimo = pontosDecalque[pontosDecalque.length - 1];

  if (ultimo && distanciaContainer(ultimo, latlng) < CONFIG_LAPIS.distanciaMinimaPixels) {
    return;
  }

  if (
    !arrastou &&
    pontoInicialContainer &&
    distanciaContainer(pontosDecalque[0], latlng) > CONFIG_LAPIS.distanciaArrastoPixels
  ) {
    arrastou = true;
  }

  const pontoFinal =
    getCampo('perfilUi') !== 'free'
      ? (() => {
          const snapped = snapGrafoLocal(latlng.lat, latlng.lng);
          return snapped ? L.latLng(snapped[0], snapped[1]) : latlng;
        })()
      : latlng;

  pontosDecalque.push(pontoFinal);
  agendarAtualizacao();
  agendarPreview();
}

function iniciarDesenho(latlng) {
  const mapa = getMap();
  const { pesoLinha } = obterEstilosDinamicos();

  limparEstadoDesenho();
  desenhando = true;
  pontosDecalque = [latlng];
  pontoInicialContainer = mapa.latLngToContainerPoint(latlng);

  polylineDecalque = L.polyline(pontosDecalque, {
    color: '#607d8b',
    weight: pesoLinha,
    opacity: 0.7,
    dashArray: '5, 5',
    className: 'rabisco-fantasma',
    interactive: false,
  }).addTo(mapa);
}

/**
 * Simplifica o traço em metros mantendo **apenas âncoras geométricas reais**:
 * início, fim, vértices significativos (Douglas-Peucker adaptativo) e esquinas
 * acentuadas. Não cria dezenas de pontos artificiais em linhas retas; só
 * subdivide trechos muito longos (> 650 m) para o roteador não cortar caminho.
 * @param {Array<{lat:number,lng:number}|L.LatLng|number[]>} pontosBrutos
 * @param {{toleranciaMetros?:number, passoMaximoMetros?:number, espacamentoMinimoMetros?:number}} [opcoes]
 * @returns {Array<{lat:number,lng:number}>}
 */
export function prepararPontosEstrategicos(
  pontosBrutos,
  {
    toleranciaMetros,
    passoMaximoMetros = CONFIG_LAPIS.passoMaximoMetros,
    espacamentoMinimoMetros = CONFIG_LAPIS.espacamentoMinimoPontosMetros,
  } = {},
) {
  if (!Array.isArray(pontosBrutos) || pontosBrutos.length < 2) return [];

  const pontos = pontosBrutos
    .map((ponto) => {
      if (Array.isArray(ponto)) return [Number(ponto[0]), Number(ponto[1])];
      return [Number(ponto?.lat), Number(ponto?.lng)];
    })
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));

  if (pontos.length < 2) return [];

  const comprimento = totalLength(pontos);
  const tolerancia =
    Number.isFinite(toleranciaMetros) && toleranciaMetros > 0
      ? toleranciaMetros
      : Math.max(
          CONFIG_LAPIS.toleranciaMinMetros,
          Math.min(CONFIG_LAPIS.toleranciaMaxMetros, comprimento / 220),
        );

  const dp = douglasPeucker(pontos, tolerancia);
  const { handles } = reconstruirAlcas(pontos, {
    maxHandles: CONFIG_LAPIS.maxPontosEstrategicos,
    minSpacingMeters: Math.max(0, espacamentoMinimoMetros),
    toleranceMeters: tolerancia,
  });

  // Prefere o conjunto mais enxuto que preserve as esquinas reais (>= 2 pontos).
  const base = handles.length >= 2 && handles.length <= dp.length + 6 ? handles : dp;

  // Filtra pontos redundantes próximos mantendo início e fim.
  const limpos = [base[0]];
  for (let i = 1; i < base.length - 1; i += 1) {
    if (haversine(limpos[limpos.length - 1], base[i]) >= espacamentoMinimoMetros) {
      limpos.push(base[i]);
    }
  }
  const ultimo = base[base.length - 1];
  if (haversine(limpos[limpos.length - 1], ultimo) >= 2 || limpos.length === 1) {
    limpos.push(ultimo);
  } else {
    limpos[limpos.length - 1] = ultimo;
  }

  // Subdivide apenas arestas muito longas (evita atalhos do roteador em rios/avenidas longas).
  const finais = passoMaximoMetros > 0 ? resample(limpos, passoMaximoMetros) : limpos;
  return finais.map(([lat, lng]) => ({ lat, lng }));
}

/**
 * Reconstrói alças editáveis (equivalente ao `ek` do DrawMyLoop).
 * @param {Array<{lat:number,lng:number}|L.LatLng|number[]>} pontosBrutos
 * @param {{maxHandles?:number, minSpacingMeters?:number, toleranceMeters?:number}} [opcoes]
 * @returns {Array<{lat:number,lng:number}>}
 */
export function prepararAlcas(pontosBrutos, opcoes = {}) {
  if (!Array.isArray(pontosBrutos) || pontosBrutos.length === 0) return [];

  const pontos = pontosBrutos
    .map((ponto) => {
      if (Array.isArray(ponto)) return [Number(ponto[0]), Number(ponto[1])];
      return [Number(ponto?.lat), Number(ponto?.lng)];
    })
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));

  const { handles } = reconstruirAlcas(pontos, {
    maxHandles: opcoes.maxHandles ?? CONFIG_LAPIS.maxAlcas,
    minSpacingMeters: opcoes.minSpacingMeters ?? CONFIG_LAPIS.espacamentoMinimoAlcasMetros,
    toleranceMeters: opcoes.toleranceMeters ?? CONFIG_LAPIS.toleranciaAlcasMetros,
  });

  return handles.map(([lat, lng]) => ({ lat, lng }));
}

async function finalizarDesenho() {
  if (!desenhando) return;

  const pontos = pontosDecalque.slice();
  const foiArrasto = arrastou && pontos.length > 2;
  const previewReutilizavel = ultimaPreviewRota;
  ultimaPreviewRota = null;

  desenhando = false;
  arrastou = false;
  pontosDecalque = [];
  pontoInicialContainer = null;
  removerPolyline();
  sincronizarArrasto();
  ultimoFimGestoS = Date.now();

  if (estaOcupado()) {
    mostrarToast('Aguarde o cálculo anterior terminar.', { tipo: 'aviso', duracao: 2000 });
    return;
  }

  if (!foiArrasto) {
    const ponto = pontos[pontos.length - 1];
    if (!ponto) return;
    // Clique simples = um waypoint (com snap para a via), não um traço.
    const perfilUi = getCampo('perfilUi');
    const modoTraco = perfilUi === 'pause' ? 'pausa' : perfilUi === 'free' ? 'livre' : 'rua';
    await enfileirarPonto({ lat: ponto.lat, lng: ponto.lng }, modoTraco !== 'rua', { modoTraco });
    return;
  }

  const perfilAtual = getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
  const prefs = getSettings();
  const mixPct = Number(prefs.mixLivrePct) || 0;
  const tipoSalto = prefs.mixedAsPause ? 'pausa' : 'livre';
  const ehLivre = getCampo('perfilUi') === 'free' || mixPct >= 100;

  if (
    !ehLivre &&
    mixPct === 0 &&
    previewReutilizavel &&
    previewReutilizavel.perfil === perfilAtual
  ) {
    const ultimoAtual = pontos[pontos.length - 1];
    const fresco = Date.now() - previewReutilizavel.ts <= 4_000;
    const perto =
      previewReutilizavel.ultimoBruto &&
      ultimoAtual &&
      haversine(
        [previewReutilizavel.ultimoBruto.lat, previewReutilizavel.ultimoBruto.lng],
        [ultimoAtual.lat, ultimoAtual.lng],
      ) <= 35;
    if (fresco && perto && previewReutilizavel.coords.length >= 2) {
      await importarRota(previewReutilizavel.coords);
      return;
    }
  }

  const estrategicos = prepararPontosEstrategicos(pontos);

  if (estrategicos.length < 2) return;

  if (estrategicos.length > CONFIG_LAPIS.maxPontosEstrategicos) {
    mostrarToast('Desenho muito grande. Divida o traço em partes menores.', {
      tipo: 'aviso',
    });
    return;
  }

  if (ehLivre) {
    if (tipoSalto === 'pausa' && mixPct >= 100) {
      const pares = estrategicos.map((p) => [p.lat, p.lng]);
      const modos = new Array(pares.length - 1).fill('pausa');
      await importarRota(pares, { modosSegmentos: modos });
      return;
    }
    await processarLoteLapis(estrategicos, true);
    return;
  }

  if (mixPct > 0) {
    const ultimoAtual = pontos[pontos.length - 1];
    const previewValida =
      previewReutilizavel &&
      previewReutilizavel.perfil === perfilAtual &&
      Date.now() - previewReutilizavel.ts <= 4_000 &&
      previewReutilizavel.ultimoBruto &&
      ultimoAtual &&
      haversine(
        [previewReutilizavel.ultimoBruto.lat, previewReutilizavel.ultimoBruto.lng],
        [ultimoAtual.lat, ultimoAtual.lng],
      ) <= 35;
    const rotaRua =
      (previewValida ? previewReutilizavel.coords : null) ?? (await buscarRotaLote(estrategicos));
    if (Array.isArray(rotaRua) && rotaRua.length >= 2) {
      const pMix = paramsMixPorPct(mixPct);
      const misto = extrairSegmentosMistos(
        estrategicos.map((p) => [p.lat, p.lng]),
        rotaRua,
        { ...pMix, tipoSalto },
      );
      if (misto.totalSaltos > 0) {
        await importarRota(misto.pontos, { modosSegmentos: misto.modos });
        return;
      }
      await importarRota(rotaRua);
      return;
    }
  }

  await processarLoteLapis(estrategicos, false);
}

export function cancelarLapis() {
  cancelarDesenho();
  sincronizarArrasto();
}

/**
 * Registra os listeners do lápis. Idempotente.
 */
export function inicializarPencil() {
  if (inicializado) return;
  inicializado = true;

  const mapa = getMap();

  mapa.on('mousedown', (evento) => {
    if (!ferramentaLapisAtiva()) return;

    const original = evento.originalEvent;
    if (original?.button !== 0) return;
    if (espacoPressionado) return;
    if (
      original?.target?.closest?.(
        '.leaflet-marker-icon, .leaflet-control, .leaflet-popup-content-wrapper, .leaflet-interactive',
      )
    ) {
      return;
    }
    if (Date.now() - ultimoFimGestoS < CONFIG_LAPIS.intervaloGestoMs) return;

    if (estaOcupado()) {
      mostrarToast('Aguarde o cálculo anterior terminar.', { tipo: 'aviso', duracao: 2000 });
      return;
    }

    void carregarRuasSilencioso();
    iniciarDesenho(evento.latlng);
  });

  mapa.on('mousemove', (evento) => {
    if (!desenhando || !ferramentaLapisAtiva()) return;
    registarPonto(evento.latlng);
  });

  // Finaliza mesmo se o botão for solto fora do mapa.
  document.addEventListener('mouseup', () => {
    if (!desenhando) return;
    void finalizarDesenho();
  });

  const contentor = mapa.getContainer();

  contentor.addEventListener(
    'touchstart',
    (evento) => {
      if (!ferramentaLapisAtiva() || espacoPressionado) return;

      if (evento.touches.length >= 2) {
        toqueComMultiplosDedos = true;
        if (desenhando) cancelarDesenho();
        return;
      }
      if (estaOcupado()) return;

      evento.preventDefault();
      iniciarDesenho(mapa.mouseEventToLatLng(evento.touches[0]));
    },
    { passive: false },
  );

  contentor.addEventListener(
    'touchmove',
    (evento) => {
      if (!desenhando) return;

      if (evento.touches.length >= 2) {
        toqueComMultiplosDedos = true;
        cancelarDesenho();
        return;
      }

      evento.preventDefault();
      registarPonto(mapa.mouseEventToLatLng(evento.touches[0]));
    },
    { passive: false },
  );

  contentor.addEventListener(
    'touchend',
    (evento) => {
      if (!desenhando) return;
      if (toqueComMultiplosDedos || evento.touches.length > 0) return;

      evento.preventDefault();
      void finalizarDesenho();
    },
    { passive: false },
  );

  contentor.addEventListener('touchcancel', () => {
    if (desenhando) cancelarDesenho();
  });

  window.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && desenhando) {
      evento.preventDefault();
      cancelarDesenho();
      mostrarToast('Traço cancelado.', { tipo: 'info', duracao: 1500 });
      return;
    }

    if (evento.code !== 'Space' || evento.repeat) return;
    if (!ferramentaLapisAtiva()) return;
    if (ehCampoEditavel(evento.target)) return;
    if (evento.target?.closest?.('button, a, [role="button"]')) return;

    evento.preventDefault();
    espacoPressionado = true;
    sincronizarArrasto();
  });

  window.addEventListener('keyup', (evento) => {
    if (evento.code !== 'Space') return;
    espacoPressionado = false;
    sincronizarArrasto();
  });

  window.addEventListener('blur', () => {
    espacoPressionado = false;
    if (desenhando) cancelarDesenho();
    sincronizarArrasto();
  });

  sincronizarArrasto();
}

export { sincronizarArrasto };
