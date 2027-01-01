/**
 * @file map/render.js
 * @description Renderização declarativa: recebe o estado e reconstrói as camadas
 * (marcadores, trechos e marcadores de km). Não conhece a lógica de roteamento,
 * evitando dependências circulares com `draw.js`.
 */

import { getMap, obterEstilosDinamicos } from './map.js';
import { calcularMarcadoresKm, distanciaMetros } from './distance.js';
import { calcularMetricasRota, detectarVerticesSaltoIsolados } from '../core/metrics.js';
import { t } from '../core/i18n.js';
import { getSettings } from '../core/settings.js';
import { obterPerfilRotaApi } from '../services/api.js';
import { rotearLocalSeCoberto } from './layers.js';
import { atualizarEstatisticas } from '../ui/stats.js';

const SVG_INICIO =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7,5 20,12 7,19"></polygon></svg>';
const SVG_FIM =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"></rect></svg>';
const SVG_SETA =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10 8 5l4 5"></path></svg>';

let camadasLinhas = [];
let camadasHit = [];
let camadasSobreposicao = [];
let camadasMarcadores = [];
let marcadoresKm = [];
let marcadoresSetas = [];
let ultimoEstado = null;

let aoArrastarPonto = () => {};
let aoInserirPonto = () => {};
let aoInserirNaLinha = () => {};
let aoMenuMarcador = () => {};
let alcaLinha = null;
let camadaPreviewArrasto = null;
let ultimoPreviewArrastoMs = 0;
let indiceAlcaAtual = null;

/**
 * @param {{arrastarPonto:Function, inserirPonto:Function, inserirNaLinha?:Function, menuMarcador?:Function}} handlers
 */
export function configurarHandlers({ arrastarPonto, inserirPonto, inserirNaLinha, menuMarcador }) {
  aoArrastarPonto = arrastarPonto;
  aoInserirPonto = inserirPonto;
  aoInserirNaLinha = typeof inserirNaLinha === 'function' ? inserirNaLinha : inserirPonto;
  if (typeof menuMarcador === 'function') aoMenuMarcador = menuMarcador;
}

function limparRubber() {
  ultimoPreviewArrastoMs = 0;
  if (camadaPreviewArrasto) {
    getMap().removeLayer(camadaPreviewArrasto);
    camadaPreviewArrasto = null;
  }
}

function trechoPreviewArrasto(origem, destino, modo) {
  if (
    modo === 'rua' &&
    obterPerfilRotaApi() === 'shortest' &&
    ultimoEstado?.perfilRota !== 'bike'
  ) {
    const local = rotearLocalSeCoberto([origem, destino]);
    if (local && local.length >= 2) return local.map(([lat, lng]) => [lat, lng]);
  }
  return [
    [origem.lat, origem.lng],
    [destino.lat, destino.lng],
  ];
}

function atualizarPreviewArrasto(pos, idxAnterior, idxProximo, modoAnterior, modoProximo) {
  const agora = Date.now();
  if (agora - ultimoPreviewArrastoMs < 45) return;
  ultimoPreviewArrastoMs = agora;

  const coords = ultimoEstado?.coordenadasNiveis;
  if (!coords) return;
  const mapa = getMap();
  const corRota = getSettings().colors?.route || '#d9382e';

  if (camadaPreviewArrasto) {
    mapa.removeLayer(camadaPreviewArrasto);
  }
  const grupo = L.layerGroup();

  const desenharPerna = (origem, destino, modo) => {
    const pts = trechoPreviewArrasto(origem, destino, modo);
    L.polyline(pts, {
      color: modo === 'pausa' ? '#6c7774' : corRota,
      weight: 3,
      opacity: 0.78,
      dashArray: modo === 'pausa' ? '3, 7' : '6, 5',
      interactive: false,
      className: 'linha-preview-arrasto',
    }).addTo(grupo);
  };

  if (idxAnterior !== null && idxAnterior >= 0 && idxAnterior < coords.length) {
    desenharPerna(coords[idxAnterior], pos, modoAnterior || 'rua');
  }
  if (idxProximo !== null && idxProximo >= 0 && idxProximo < coords.length) {
    desenharPerna(pos, coords[idxProximo], modoProximo || 'rua');
  }

  camadaPreviewArrasto = grupo.addTo(mapa);
}

function removerAlcaLinha() {
  limparRubber();
  if (alcaLinha) {
    getMap().removeLayer(alcaLinha);
    alcaLinha = null;
  }
  indiceAlcaAtual = null;
}

function mostrarAlcaLinha(latlng, indice) {
  const mapa = getMap();
  indiceAlcaAtual = indice;

  if (!alcaLinha) {
    alcaLinha = L.marker(latlng, {
      draggable: true,
      icon: L.divIcon({
        className: 'alca-linha',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      }),
      zIndexOffset: 200,
    }).addTo(mapa);

    alcaLinha.on('dragstart', () => {
      mapa.dragging.disable();
    });

    alcaLinha.on('drag', () => {
      const idx = indiceAlcaAtual;
      const coords = ultimoEstado?.coordenadasNiveis;
      const modos = ultimoEstado?.modosTraco || [];
      if (!coords || idx === null || idx < 1 || idx >= coords.length) return;
      const pos = alcaLinha.getLatLng();
      const modo = modos[idx] || 'rua';
      atualizarPreviewArrasto({ lat: pos.lat, lng: pos.lng }, idx - 1, idx, modo, modo);
    });

    alcaLinha.on('dragend', () => {
      mapa.dragging.enable();
      const idx = indiceAlcaAtual;
      const pos = alcaLinha?.getLatLng();
      limparRubber();
      if (pos && idx !== null) {
        aoInserirPonto(idx, { lat: pos.lat, lng: pos.lng });
      }
    });
  } else {
    alcaLinha.setLatLng(latlng);
  }
}

function rumoSegmento(a, b) {
  const rad = Math.PI / 180;
  const lat1 = a[0] * rad;
  const lat2 = b[0] * rad;
  const dLng = (b[1] - a[1]) * rad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Calcula posições e ângulos (graus a partir do Norte) para setas direcionais
 * ao longo dos trechos ativos (ignora `pausa`).
 * @param {Array<Array<[number, number]>>} segmentos
 * @param {Array<string>} [modosTraco=[]]
 * @param {{espacoMetros?:number, maxSetas?:number}} [opcoes]
 * @returns {Array<{lat:number, lng:number, angulo:number}>}
 */
export function calcularSetasDirecao(
  segmentos,
  modosTraco = [],
  { espacoMetros = 220, maxSetas = 180 } = {},
) {
  if (!Array.isArray(segmentos) || espacoMetros <= 0) return [];
  const setas = [];
  let acumulado = espacoMetros * 0.45;

  for (let s = 1; s < segmentos.length; s += 1) {
    if (modosTraco[s] === 'pausa') continue;
    const seg = segmentos[s];
    if (!Array.isArray(seg) || seg.length < 2) continue;

    for (let i = 1; i < seg.length; i += 1) {
      const a = seg[i - 1];
      const b = seg[i];
      const d = distanciaMetros(a, b);
      if (d < 1) continue;

      const angulo = Math.round(rumoSegmento(a, b));
      let cursor = acumulado;
      while (cursor + espacoMetros <= d && setas.length < maxSetas) {
        cursor += espacoMetros;
        const t = cursor / d;
        setas.push({
          lat: a[0] + (b[0] - a[0]) * t,
          lng: a[1] + (b[1] - a[1]) * t,
          angulo,
        });
      }
      if (setas.length >= maxSetas) return setas;
      acumulado = cursor - d;
    }
  }
  return setas;
}

function ehLoopFechado(coordenadas) {
  if (!Array.isArray(coordenadas) || coordenadas.length < 3) return false;
  const first = coordenadas[0];
  const last = coordenadas[coordenadas.length - 1];
  return distanciaMetros([first.lat, first.lng], [last.lat, last.lng]) <= 35;
}

function papelMarcador(indice, total, loopFechado) {
  if (total >= 2 && loopFechado && (indice === 0 || indice === total - 1)) return 'loop';
  if (indice === 0) return 'inicio';
  if (total >= 2 && indice === total - 1) return 'fim';
  return 'meio';
}

function classePonto(modo, papel = 'meio', saltoIsolado = false) {
  if (papel === 'inicio') return 'marcador-custom marcador-inicio';
  if (papel === 'fim') return 'marcador-custom marcador-fim';
  if (papel === 'loop') return 'marcador-custom marcador-loop';
  const base =
    modo === 'pausa'
      ? 'marcador-custom marcador-pausa'
      : modo === 'livre'
        ? 'marcador-custom marcador-livre'
        : 'marcador-custom';
  return saltoIsolado ? `${base} marcador-salto-isolado` : base;
}

function criarIconePonto(modo, tamanho, papel = 'meio', saltoIsolado = false) {
  if (papel === 'inicio' || papel === 'fim' || papel === 'loop') {
    const dim = Math.max(20, Math.round(tamanho * 1.65));
    const html = papel === 'fim' ? SVG_FIM : SVG_INICIO;
    return L.divIcon({
      className: classePonto(modo, papel, false),
      html,
      iconSize: [dim, dim],
      iconAnchor: [dim / 2, dim / 2],
    });
  }
  return L.divIcon({
    className: classePonto(modo, papel, saltoIsolado),
    iconSize: [tamanho, tamanho],
    iconAnchor: [tamanho / 2, tamanho / 2],
  });
}

function criarIconeSeta(angulo) {
  return L.divIcon({
    className: 'marcador-seta',
    html: `<span class="marcador-seta__inner" style="transform: rotate(${angulo}deg);">${SVG_SETA}</span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
}

function criarIconeKm(numero, tamanho, tamanhoFonte) {
  return L.divIcon({
    className: 'marcador-km',
    html: `<span style="font-size: ${tamanhoFonte}px;">${numero}</span>`,
    iconSize: [tamanho * 1.8, tamanho * 1.8],
    iconAnchor: [tamanho * 0.9, tamanho * 0.9],
  });
}

function estiloLinha(modo, pesoLinha) {
  const corRota = getSettings().colors?.route || '#d9382e';
  if (modo === 'pausa') {
    return {
      color: '#6c7774',
      weight: Math.max(2, pesoLinha - 1),
      opacity: 0.65,
      dashArray: '3, 7',
    };
  }
  const estilo = { color: corRota, weight: pesoLinha, opacity: 0.88 };
  if (modo === 'livre') {
    estilo.dashArray = `${pesoLinha * 2}, ${pesoLinha * 2}`;
  }
  return estilo;
}

function tituloMarcador(indice, papel = 'meio', saltoIsolado = false) {
  if (papel === 'loop') return t('marker.start_end', { n: indice + 1 });
  if (papel === 'inicio') return t('marker.start');
  if (papel === 'fim') return t('marker.end');
  if (saltoIsolado) return t('marker.isolated_jump', { n: indice + 1 });
  return t('marker.point', { n: indice + 1 });
}

function criarMarcador(coordenada, modo, indice, tamanho, papel = 'meio', saltoIsolado = false) {
  const titulo = tituloMarcador(indice, papel, saltoIsolado);
  const marcador = L.marker([coordenada.lat, coordenada.lng], {
    icon: criarIconePonto(modo, tamanho, papel, saltoIsolado),
    draggable: true,
    keyboard: true,
    title: titulo,
    alt: titulo,
    riseOnHover: true,
    zIndexOffset: papel !== 'meio' ? 120 : saltoIsolado ? 60 : 0,
  }).addTo(getMap());

  marcador.on('dragstart', () => {
    getMap().dragging.disable();
    removerAlcaLinha();
  });

  marcador.on('drag', () => {
    const coords = ultimoEstado?.coordenadasNiveis;
    const modos = ultimoEstado?.modosTraco || [];
    if (!coords) return;
    const pos = marcador.getLatLng();
    const idxAnt = indice > 0 ? indice - 1 : null;
    const idxProx = indice < coords.length - 1 ? indice + 1 : null;
    atualizarPreviewArrasto(
      { lat: pos.lat, lng: pos.lng },
      idxAnt,
      idxProx,
      modos[indice] || 'rua',
      idxProx !== null ? modos[idxProx] || 'rua' : 'rua',
    );
  });

  marcador.on('dragend', () => {
    getMap().dragging.enable();
    limparRubber();
    const posicao = marcador.getLatLng();
    aoArrastarPonto(indice, { lat: posicao.lat, lng: posicao.lng });
  });

  marcador.on('contextmenu', (evento) => {
    L.DomEvent.stopPropagation(evento);
    aoMenuMarcador(indice, evento.originalEvent, coordenada);
  });

  return marcador;
}

function criarLinha(segmento, modo, indice, pesoLinha) {
  const mapa = getMap();
  const hit = L.polyline(segmento, {
    color: '#000000',
    weight: 22,
    opacity: 0,
    interactive: true,
    bubblingMouseEvents: false,
    className: 'rota-art-hit',
  }).addTo(mapa);

  const linha = L.polyline(segmento, {
    ...estiloLinha(modo, pesoLinha),
    className: 'rota-art',
  }).addTo(mapa);

  const aoMover = (evento) => {
    mostrarAlcaLinha(evento.latlng, indice);
  };
  const aoInserir = (evento) => {
    L.DomEvent.stopPropagation(evento);
    aoInserirNaLinha(indice, { lat: evento.latlng.lat, lng: evento.latlng.lng });
  };

  hit.on('mousemove', aoMover);
  hit.on('contextmenu', aoInserir);
  linha.on('mousemove', aoMover);
  linha.on('contextmenu', aoInserir);

  camadasHit[indice] = hit;
  return linha;
}

function removerCamadas() {
  const mapa = getMap();
  removerAlcaLinha();
  camadasMarcadores.forEach((marcador) => marcador && mapa.removeLayer(marcador));
  camadasLinhas.forEach((linha) => linha && mapa.removeLayer(linha));
  camadasHit.forEach((hit) => hit && mapa.removeLayer(hit));
  camadasSobreposicao.forEach((linha) => linha && mapa.removeLayer(linha));
  marcadoresKm.forEach((marcador) => mapa.removeLayer(marcador));
  marcadoresSetas.forEach((marcador) => mapa.removeLayer(marcador));

  camadasMarcadores = [];
  camadasLinhas = [];
  camadasHit = [];
  camadasSobreposicao = [];
  marcadoresKm = [];
  marcadoresSetas = [];
}

function atualizarSobreposicao(segmentos, modosTraco, pesoLinha) {
  const mapa = getMap();
  camadasSobreposicao.forEach((l) => mapa.removeLayer(l));
  camadasSobreposicao = [];
  if (!getSettings().showOverlapOrange) return;

  const { trechosSobrepostos } = calcularMetricasRota(segmentos, 'foot', modosTraco);
  for (const trecho of trechosSobrepostos) {
    if (!Array.isArray(trecho) || trecho.length < 2) continue;
    const linha = L.polyline(trecho, {
      color: '#f97316',
      weight: Math.max(3, pesoLinha + 1),
      opacity: 0.82,
      interactive: false,
      className: 'rota-overlap',
    }).addTo(mapa);
    camadasSobreposicao.push(linha);
  }
}

function atualizarSetasDirecao(segmentos, modosTraco = []) {
  const mapa = getMap();
  marcadoresSetas.forEach((marcador) => mapa.removeLayer(marcador));
  marcadoresSetas = [];
  if (!getSettings().routeArrows) return;

  const zoom = mapa.getZoom() || 14;
  const espacoMetros = Math.max(55, Math.round(220 * 2 ** (15 - zoom)));
  for (const seta of calcularSetasDirecao(segmentos, modosTraco, { espacoMetros })) {
    const camada = L.marker([seta.lat, seta.lng], {
      icon: criarIconeSeta(seta.angulo),
      interactive: false,
      keyboard: false,
      zIndexOffset: 50,
    }).addTo(mapa);
    marcadoresSetas.push(camada);
  }
}

function ehAppendPuro(anterior, atual) {
  if (!anterior || !atual) return false;
  const coordsAnt = Array.isArray(anterior.coordenadasNiveis) ? anterior.coordenadasNiveis : [];
  const coordsAtu = Array.isArray(atual.coordenadasNiveis) ? atual.coordenadasNiveis : [];
  if (coordsAtu.length !== coordsAnt.length + 1) return false;
  if (camadasMarcadores.length !== coordsAnt.length) return false;

  const modosAnt = Array.isArray(anterior.modosTraco) ? anterior.modosTraco : [];
  const modosAtu = Array.isArray(atual.modosTraco) ? atual.modosTraco : [];

  for (let i = 0; i < coordsAnt.length; i += 1) {
    if (
      coordsAnt[i].lat !== coordsAtu[i].lat ||
      coordsAnt[i].lng !== coordsAtu[i].lng ||
      (modosAnt[i] || 'rua') !== (modosAtu[i] || 'rua')
    ) {
      return false;
    }
  }
  return true;
}

function atualizarMarcadoresKm(segmentos, tamanhoMarcador, tamanhoFonteKm, modosTraco = []) {
  const mapa = getMap();
  marcadoresKm.forEach((marcador) => mapa.removeLayer(marcador));
  marcadoresKm = [];

  for (const marcador of calcularMarcadoresKm(segmentos, { modosTraco })) {
    const icone = criarIconeKm(marcador.km, tamanhoMarcador, tamanhoFonteKm);
    const camada = L.marker([marcador.lat, marcador.lng], {
      icon: icone,
      interactive: false,
      keyboard: false,
    }).addTo(mapa);
    camada._km = marcador.km;
    marcadoresKm.push(camada);
  }
}

/**
 * Atualiza as camadas do mapa a partir do estado. Quando detecta um append
 * simples de 1 ponto, adiciona apenas o novo marcador e trecho (O(1)) em vez
 * de destruir e recriar todo o DOM.
 * @param {Object} estado
 */
export function redesenhar(estado) {
  if (!estado) return;

  const { pesoLinha, tamanhoMarcador, tamanhoFonteKm } = obterEstilosDinamicos();
  const coordenadas = Array.isArray(estado.coordenadasNiveis) ? estado.coordenadasNiveis : [];
  const segmentos = Array.isArray(estado.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado.modosTraco) ? estado.modosTraco : [];

  const loopFechado = ehLoopFechado(coordenadas);
  const criticos = new Set(detectarVerticesSaltoIsolados(coordenadas, modos).indices);

  if (ehAppendPuro(ultimoEstado, estado)) {
    const indice = coordenadas.length - 1;
    const total = coordenadas.length;
    if (indice > 0 && camadasMarcadores[0]) {
      camadasMarcadores[0].setIcon(
        criarIconePonto(modos[0] || 'rua', tamanhoMarcador, papelMarcador(0, total, loopFechado)),
      );
    }
    if (indice >= 2 && camadasMarcadores[indice - 1]) {
      const ehCriticoAnt = criticos.has(indice - 1);
      const novoTitulo = tituloMarcador(indice - 1, 'meio', ehCriticoAnt);
      camadasMarcadores[indice - 1].options.title = novoTitulo;
      camadasMarcadores[indice - 1].options.alt = novoTitulo;
      camadasMarcadores[indice - 1].setIcon(
        criarIconePonto(modos[indice - 1] || 'rua', tamanhoMarcador, 'meio', ehCriticoAnt),
      );
    }
    camadasMarcadores.push(
      criarMarcador(
        coordenadas[indice],
        modos[indice] || 'rua',
        indice,
        tamanhoMarcador,
        papelMarcador(indice, total, loopFechado),
        criticos.has(indice),
      ),
    );
    const segmento = segmentos[indice];
    if (indice > 0 && Array.isArray(segmento) && segmento.length >= 2) {
      camadasLinhas[indice] = criarLinha(segmento, modos[indice] || 'rua', indice, pesoLinha);
    } else {
      camadasLinhas[indice] = null;
    }
    atualizarMarcadoresKm(segmentos, tamanhoMarcador, tamanhoFonteKm, modos);
    atualizarSobreposicao(segmentos, modos, pesoLinha);
    atualizarSetasDirecao(segmentos, modos);
    ultimoEstado = estado;
    atualizarEstatisticas(estado);
    return;
  }

  ultimoEstado = estado;
  removerCamadas();

  camadasLinhas = new Array(coordenadas.length).fill(null);
  camadasHit = new Array(coordenadas.length).fill(null);

  coordenadas.forEach((coordenada, indice) => {
    camadasMarcadores.push(
      criarMarcador(
        coordenada,
        modos[indice] || 'rua',
        indice,
        tamanhoMarcador,
        papelMarcador(indice, coordenadas.length, loopFechado),
        criticos.has(indice),
      ),
    );

    if (indice === 0) return;

    const segmento = segmentos[indice];
    if (!Array.isArray(segmento) || segmento.length < 2) return;

    camadasLinhas[indice] = criarLinha(segmento, modos[indice] || 'rua', indice, pesoLinha);
  });

  atualizarMarcadoresKm(segmentos, tamanhoMarcador, tamanhoFonteKm, modos);
  atualizarSobreposicao(segmentos, modos, pesoLinha);
  atualizarSetasDirecao(segmentos, modos);
  atualizarEstatisticas(estado);
}

/**
 * Atualiza apenas espessuras/tamanhos no zoom, sem recriar as camadas.
 */
export function atualizarEstilos() {
  if (!ultimoEstado) return;

  const { pesoLinha, tamanhoMarcador, tamanhoFonteKm } = obterEstilosDinamicos();
  const modos = ultimoEstado.modosTraco || [];
  const coords = ultimoEstado.coordenadasNiveis || [];
  const loopFechado = ehLoopFechado(coords);
  const criticos = new Set(detectarVerticesSaltoIsolados(coords, modos).indices);

  camadasLinhas.forEach((linha, indice) => {
    if (!linha) return;
    linha.setStyle(estiloLinha(modos[indice] || 'rua', pesoLinha));
  });

  camadasMarcadores.forEach((marcador, indice) => {
    if (!marcador) return;
    marcador.setIcon(
      criarIconePonto(
        modos[indice] || 'rua',
        tamanhoMarcador,
        papelMarcador(indice, coords.length, loopFechado),
        criticos.has(indice),
      ),
    );
  });

  for (const marcador of marcadoresKm) {
    marcador.setIcon(criarIconeKm(marcador._km, tamanhoMarcador, tamanhoFonteKm));
  }

  atualizarSobreposicao(ultimoEstado.segmentosRota || [], modos, pesoLinha);
  atualizarSetasDirecao(ultimoEstado.segmentosRota || [], modos);
}
