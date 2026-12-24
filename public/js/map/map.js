/**
 * @file map/map.js
 * @description Inicialização do mapa Leaflet, tiles e estilos responsivos.
 * O mapa é criado sob demanda para que o estado persistido já esteja carregado.
 */

import { atualizarEstado, getCampo } from '../core/state.js';

const CENTRO_PADRAO = { lat: -32.0413, lng: -52.1145, zoom: 14 };
const ZOOM_NATIVO_MAXIMO = 19;
const ATRASO_SALVAR_VIEW = 250;

let mapa = null;
let temporizadorView = null;

function viewInicial() {
  const salva = getCampo('mapa');
  if (
    salva &&
    Number.isFinite(Number(salva.lat)) &&
    Number.isFinite(Number(salva.lng)) &&
    Number.isFinite(Number(salva.zoom))
  ) {
    return {
      lat: Number(salva.lat),
      lng: Number(salva.lng),
      zoom: Math.min(ZOOM_NATIVO_MAXIMO, Math.max(1, Number(salva.zoom))),
    };
  }
  return CENTRO_PADRAO;
}

function salvarView(instancia) {
  clearTimeout(temporizadorView);
  temporizadorView = setTimeout(() => {
    const centro = instancia.getCenter();
    atualizarEstado(
      { mapa: { lat: centro.lat, lng: centro.lng, zoom: instancia.getZoom() } },
      { registrarHistorico: false, notificar: false },
    );
  }, ATRASO_SALVAR_VIEW);
}

export const ESTILOS_MAPA = Object.freeze({
  clean: {
    label: 'Clean',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  osm: {
    label: 'OSM',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
});

let camadaBase = null;
let estiloMapaAtual = 'clean';

function criarCamadaBase(estilo) {
  const cfg = ESTILOS_MAPA[estilo] ?? ESTILOS_MAPA.clean;
  return L.tileLayer(cfg.url, {
    maxZoom: cfg.maxZoom,
    maxNativeZoom: cfg.maxZoom,
    attribution: cfg.attribution,
  });
}

function aplicarAtributoEstilo(instancia, estilo) {
  const container = instancia?.getContainer?.();
  if (container?.dataset) container.dataset.estiloMapa = estilo;
}

/**
 * Troca o estilo do mapa base em tempo real (`clean` | `osm` | `satellite`).
 * @param {'clean'|'osm'|'satellite'} estilo
 */
export function definirEstiloMapa(estilo) {
  if (!ESTILOS_MAPA[estilo]) return false;
  const instancia = getMap();
  if (camadaBase) instancia.removeLayer(camadaBase);
  estiloMapaAtual = estilo;
  aplicarAtributoEstilo(instancia, estilo);
  camadaBase = criarCamadaBase(estilo).addTo(instancia);
  if (camadaBase.bringToBack) camadaBase.bringToBack();
  return true;
}

export function getEstiloMapa() {
  return estiloMapaAtual;
}

function criarMapa() {
  const view = viewInicial();
  const instancia = L.map('map', {
    doubleClickZoom: false,
    boxZoom: false,
    zoomControl: false,
  }).setView([view.lat, view.lng], view.zoom);

  // A barra superior ocupa o canto superior esquerdo; o zoom vai para o canto
  // inferior direito para não colidir com a marca nem com a busca.
  L.control.zoom({ position: 'bottomright' }).addTo(instancia);

  aplicarAtributoEstilo(instancia, estiloMapaAtual);
  camadaBase = criarCamadaBase(estiloMapaAtual).addTo(instancia);

  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(instancia);

  instancia.on('moveend zoomend', () => salvarView(instancia));

  // Permite arrastar o mapa com o clique do scroll (botão do meio) em qualquer ferramenta.
  const container = instancia.getContainer();
  let panScroll = null;

  container.addEventListener(
    'mousedown',
    (evento) => {
      if (evento.button !== 1) return;
      evento.preventDefault();
      evento.stopPropagation();
      panScroll = { x: evento.clientX, y: evento.clientY };
      container.classList.add('cursor-pan-scroll');
    },
    { capture: true },
  );

  container.addEventListener(
    'auxclick',
    (evento) => {
      if (evento.button === 1) evento.preventDefault();
    },
    { capture: true },
  );

  window.addEventListener('mousemove', (evento) => {
    if (!panScroll) return;
    evento.preventDefault();
    const dx = panScroll.x - evento.clientX;
    const dy = panScroll.y - evento.clientY;
    panScroll = { x: evento.clientX, y: evento.clientY };
    instancia.panBy([dx, dy], { animate: false });
  });

  window.addEventListener('mouseup', (evento) => {
    if (!panScroll || evento.button !== 1) return;
    panScroll = null;
    container.classList.remove('cursor-pan-scroll');
  });

  window.addEventListener('blur', () => {
    if (!panScroll) return;
    panScroll = null;
    container.classList.remove('cursor-pan-scroll');
  });

  return instancia;
}

/**
 * @returns {L.Map} instância única do mapa.
 */
export function getMap() {
  if (!mapa) mapa = criarMapa();
  return mapa;
}

/**
 * @param {{lat:number,lng:number}} ponto
 * @param {number} [zoom=16]
 */
export function irPara(ponto, zoom = 16) {
  getMap().flyTo([ponto.lat, ponto.lng], zoom, { animate: true, duration: 1.2 });
}

/**
 * Calcula espessuras/tamanhos conforme o zoom, mantendo a rota legível.
 * @returns {{pesoLinha:number, tamanhoMarcador:number, tamanhoFonteKm:number}}
 */
export function obterEstilosDinamicos() {
  const zoom = getMap().getZoom();
  let pesoLinha = 4;
  let tamanhoMarcador = 12;
  let tamanhoFonteKm = 11;

  if (zoom > 14) {
    pesoLinha = 4 + (zoom - 14) * 1.5;
    tamanhoMarcador = 12 + (zoom - 14) * 2.5;
    tamanhoFonteKm = 11 + (zoom - 14) * 1.2;
  } else if (zoom < 14) {
    pesoLinha = Math.max(2, 4 - (14 - zoom));
    tamanhoMarcador = Math.max(6, 12 - (14 - zoom) * 1.5);
    tamanhoFonteKm = Math.max(8, 11 - (14 - zoom));
  }

  return {
    pesoLinha: Math.round(pesoLinha),
    tamanhoMarcador: Math.round(tamanhoMarcador),
    tamanhoFonteKm: Math.round(tamanhoFonteKm),
  };
}
