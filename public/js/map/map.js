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

const OSM_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const ESRI_ATTR = 'Tiles &copy; Esri';
const CHAVE_FAVORITOS_MAPA = 'draw-map-map-favorites';
const FAVORITOS_PADRAO = Object.freeze(['osm', 'clean', 'dark', 'satellite']);

export const ESTILOS_MAPA = Object.freeze({
  clean: {
    label: 'Clean',
    swatch: 'linear-gradient(135deg,#f1f3f1 0%,#e2e7e4 60%,#cbd8d1 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  osm: {
    label: 'OSM',
    swatch: 'linear-gradient(135deg,#f3efe7 0%,#d7e7cc 55%,#bcd4e6 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  topo: {
    label: 'Topo',
    swatch: 'linear-gradient(135deg,#eef0df 0%,#cbe0b4 55%,#c5b99b 100%)',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR}, OpenTopoMap`,
    maxZoom: 17,
  },
  cyclosm: {
    label: 'CyclOSM',
    swatch: 'linear-gradient(135deg,#f5f2e6 0%,#cde4b8 55%,#9dc4e4 100%)',
    url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR}, CyclOSM`,
    maxZoom: 20,
  },
  hot: {
    label: 'HOT',
    swatch: 'linear-gradient(135deg,#f4e9df 0%,#dfcfb8 55%,#e8886e 100%)',
    url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attribution: `${OSM_ATTR}, HOT`,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  esri_topo: {
    label: 'Esri Topo',
    swatch: 'linear-gradient(135deg,#f2f2ea 0%,#d5e2c6 55%,#b8cfdd 100%)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: ESRI_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  esri_street: {
    label: 'Esri Street',
    swatch: 'linear-gradient(135deg,#f5f3ec 0%,#e5e0cf 55%,#b9d5e8 100%)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: ESRI_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  esri_gray: {
    label: 'Gray',
    swatch: 'linear-gradient(135deg,#f4f4f4 0%,#e2e2e2 60%,#cfcfcf 100%)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: ESRI_ATTR,
    maxZoom: 16,
  },
  satellite: {
    label: 'Satellite',
    swatch: 'linear-gradient(135deg,#2d4234 0%,#1f3229 55%,#142333 100%)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: ESRI_ATTR,
    maxZoom: 18,
  },
  dark: {
    label: 'Dark',
    swatch: 'linear-gradient(135deg,#1e2427 0%,#15191b 60%,#0f1214 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  midnight: {
    label: 'Midnight',
    swatch: 'linear-gradient(135deg,#10233a 0%,#0b1729 60%,#07101f 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  blueprint: {
    label: 'Blueprint',
    swatch: 'linear-gradient(135deg,#1d5794 0%,#154173 60%,#0e2c52 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  sepia: {
    label: 'Sepia',
    swatch: 'linear-gradient(135deg,#f0e2c4 0%,#dfcca6 60%,#cbb283 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  mono: {
    label: 'Mono',
    swatch: 'linear-gradient(135deg,#ededed 0%,#d2d2d2 60%,#b0b0b0 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  high_contrast: {
    label: 'Ink B&W',
    swatch: 'linear-gradient(135deg,#ffffff 0%,#e5e5e5 55%,#121716 100%)',
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  minimal: {
    label: 'Minimal',
    swatch: 'linear-gradient(135deg,#fafbfa 0%,#eff2f0 60%,#e3e7e5 100%)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: ESRI_ATTR,
    maxZoom: 16,
  },
  blank_white: {
    label: 'White',
    swatch: '#ffffff',
    blank: '#ffffff',
    attribution: '',
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
  blank_black: {
    label: 'Black',
    swatch: '#0e1211',
    blank: '#0e1211',
    attribution: '',
    maxZoom: ZOOM_NATIVO_MAXIMO,
  },
});

export function lerFavoritosMapa() {
  try {
    const bruto = localStorage.getItem(CHAVE_FAVORITOS_MAPA);
    const parsed = bruto ? JSON.parse(bruto) : null;
    if (Array.isArray(parsed)) {
      const validos = parsed.filter((id) => Boolean(ESTILOS_MAPA[id]));
      if (validos.length > 0) return validos;
    }
  } catch {
    // Storage indisponível (modo privado/testes).
  }
  return [...FAVORITOS_PADRAO];
}

export function alternarFavoritoMapa(estilo) {
  if (!ESTILOS_MAPA[estilo]) return lerFavoritosMapa();
  const atual = lerFavoritosMapa();
  const existe = atual.includes(estilo);
  const proximos = existe ? atual.filter((id) => id !== estilo) : [...atual, estilo].slice(-6);
  const listaFinal = proximos.length > 0 ? proximos : [estilo];
  try {
    localStorage.setItem(CHAVE_FAVORITOS_MAPA, JSON.stringify(listaFinal));
  } catch {
    // Ignora falha de escrita no storage.
  }
  return listaFinal;
}

const CHAVE_ESTILO_MAPA = 'draw-map-style-v1';

function lerEstiloInicial() {
  try {
    const salvo = localStorage.getItem(CHAVE_ESTILO_MAPA);
    if (salvo && ESTILOS_MAPA[salvo]) return salvo;
  } catch {
    // Storage indisponível (modo privado/testes).
  }
  return 'osm';
}

let camadaBase = null;
let estiloMapaAtual = lerEstiloInicial();

function criarCamadaBase(estilo) {
  const cfg = ESTILOS_MAPA[estilo] ?? ESTILOS_MAPA.osm;
  if (cfg.blank) return null;
  return L.tileLayer(cfg.url, {
    maxZoom: cfg.maxZoom,
    maxNativeZoom: cfg.maxZoom,
    attribution: cfg.attribution,
    ...(cfg.url === OSM_URL ? { crossOrigin: 'anonymous' } : {}),
  });
}

function aplicarAtributoEstilo(instancia, estilo) {
  const container = instancia?.getContainer?.();
  if (container?.dataset) container.dataset.estiloMapa = estilo;
}

/**
 * Troca o estilo do mapa base em tempo real.
 * @param {string} estilo
 */
export function definirEstiloMapa(estilo) {
  if (!ESTILOS_MAPA[estilo]) return false;
  const instancia = getMap();
  if (camadaBase) {
    instancia.removeLayer(camadaBase);
    camadaBase = null;
  }
  estiloMapaAtual = estilo;
  try {
    localStorage.setItem(CHAVE_ESTILO_MAPA, estilo);
  } catch {
    // Storage indisponível.
  }
  aplicarAtributoEstilo(instancia, estilo);
  const novaCamada = criarCamadaBase(estilo);
  if (novaCamada) {
    camadaBase = novaCamada.addTo(instancia);
    if (camadaBase.bringToBack) camadaBase.bringToBack();
  }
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
  const camadaInicial = criarCamadaBase(estiloMapaAtual);
  if (camadaInicial) camadaBase = camadaInicial.addTo(instancia);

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
