/**
 * @file map/image-overlay.js
 * @description Sobreposição de imagem de referência (mover, redimensionar e
 * opacidade). Os bounds são calculados projetando no zoom 20
 * (`156543.03392 * cos(lat) / 2^20`) e a altura deriva do rácio de aspeto real
 * da imagem (`naturalWidth / naturalHeight`), sem rotação — como no DrawMyLoop
 * (relatório §5).
 *
 * A imagem é desenhada num pane próprio (`reference-image`, zIndex 350) com
 * `pointer-events: none`, `data-clarity-mask` e `data-html2canvas-ignore`
 * (privacidade e exportação).
 */

import { calcularBoundsImagem } from '../core/geo.js';
import { getMap } from './map.js';

export const IMAGEM_MIN_METROS = 10;
export const IMAGEM_MAX_METROS = 20_000;
export const OPACIDADE_PADRAO = 0.5;
export const PANE_IMAGEM = 'reference-image';

const INTERVALO_ATUALIZACAO_MS = 32;
const ATRASO_FIM_TRANSFORMACAO_MS = 50;
const TEMPO_MAXIMO_ASPETO_MS = 3_000;

let estado = null;
let ultimaAtualizacao = 0;
let quadroAnimacao = null;

/**
 * @param {number} valor
 * @returns {number} valor limitado a `[IMAGEM_MIN_METROS, IMAGEM_MAX_METROS]`.
 */
export function limitarTamanhoImagem(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return IMAGEM_MIN_METROS;
  return Math.max(IMAGEM_MIN_METROS, Math.min(IMAGEM_MAX_METROS, numero));
}

/**
 * @param {number} valor
 * @returns {number} opacidade em `[0, 1]`.
 */
export function limitarOpacidade(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return OPACIDADE_PADRAO;
  return Math.max(0, Math.min(1, numero));
}

/**
 * Cria o pane dedicado com zIndex 350 e sem eventos de ponteiro.
 * @param {L.Map} mapa
 * @returns {HTMLElement}
 */
export function garantirPane(mapa) {
  let pane = mapa.getPane(PANE_IMAGEM);
  if (!pane) pane = mapa.createPane(PANE_IMAGEM);

  pane.style.zIndex = '350';
  pane.style.pointerEvents = 'none';
  return pane;
}

/**
 * Lê `naturalWidth / naturalHeight` de forma assíncrona, com fallback `1`
 * (imagem inválida, bloqueada por CORS ou ambiente sem `Image`).
 * @param {string} url
 * @returns {Promise<number>}
 */
export function obterAspectoImagem(url) {
  return new Promise((resolver) => {
    if (typeof Image !== 'function') {
      resolver(1);
      return;
    }

    const imagem = new Image();
    let resolvido = false;
    let temporizador = null;

    const finalizar = (valor) => {
      if (resolvido) return;
      resolvido = true;
      if (temporizador) clearTimeout(temporizador);
      const numero = Number(valor);
      resolver(Number.isFinite(numero) && numero > 0 ? numero : 1);
    };

    imagem.onload = () =>
      finalizar(
        imagem.naturalWidth && imagem.naturalHeight
          ? imagem.naturalWidth / imagem.naturalHeight
          : 1,
      );
    imagem.onerror = () => finalizar(1);
    temporizador = setTimeout(() => finalizar(1), TEMPO_MAXIMO_ASPETO_MS);

    imagem.src = url;
  });
}

function estadoPublico() {
  if (!estado) return null;
  return {
    url: estado.url,
    center: { lat: estado.center[0], lng: estado.center[1] },
    size: estado.size,
    opacity: estado.opacity,
    rotation: estado.rotation ?? 0,
    aspectRatio: estado.aspectRatio,
    interativa: Boolean(estado.interativa),
    visible: Boolean(estado.camada),
  };
}

function boundsAtuais() {
  const bounds = calcularBoundsImagem(estado.center, estado.size, estado.aspectRatio, 20);
  return L.latLngBounds([bounds.south, bounds.west], [bounds.north, bounds.east]);
}

function decorarElemento(camada) {
  const elemento = camada.getElement?.();
  if (!elemento) return;

  elemento.setAttribute('data-clarity-mask', 'true');
  elemento.setAttribute('data-html2canvas-ignore', 'true');
  elemento.setAttribute('alt', '');
  elemento.setAttribute('draggable', 'false');
  elemento.style.pointerEvents = 'none';
  elemento.style.transformOrigin = 'center center';
  // `projectShape()` gira no sentido anti-horário (+deg CCW); CSS `rotate()` é horário (+deg CW).
  elemento.style.transform = estado?.rotation ? `rotate(${-estado.rotation}deg)` : '';
  elemento.style.rotate = '';
}

function distanciaEmPontos(a, b) {
  const mapa = getMap();
  return mapa
    .latLngToLayerPoint([a.lat, a.lng])
    .distanceTo(mapa.latLngToLayerPoint([b.lat, b.lng]));
}

function posicoesAlcas() {
  const bounds = boundsAtuais();
  const norte = bounds.getNorth();
  const sul = bounds.getSouth();
  const leste = bounds.getEast();
  const oeste = bounds.getWest();

  return {
    center: { lat: estado.center[0], lng: estado.center[1] },
    nw: { lat: norte, lng: oeste },
    ne: { lat: norte, lng: leste },
    sw: { lat: sul, lng: oeste },
    se: { lat: sul, lng: leste },
  };
}

function criarMarcador(tipo, html, titulo) {
  return L.marker([0, 0], {
    icon: L.divIcon({
      className: `image-handle image-handle--${tipo}`,
      html: `<span aria-hidden="true">${html}</span>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    }),
    draggable: true,
    keyboard: false,
    title: titulo,
    alt: titulo,
    zIndexOffset: 900,
  }).addTo(getMap());
}

function agendarRender() {
  if (quadroAnimacao !== null) return;

  quadroAnimacao = requestAnimationFrame((agora) => {
    quadroAnimacao = null;
    if (Number.isFinite(agora) && agora - ultimaAtualizacao < INTERVALO_ATUALIZACAO_MS) {
      agendarRender();
      return;
    }
    ultimaAtualizacao = Number.isFinite(agora) ? agora : Date.now();
    renderizar();
  });
}

function atualizarAlcas() {
  if (!estado) return;

  if (estado.alcas.size === 0) {
    const definicoes = [
      [
        'center',
        'center',
        '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>',
        'Mover imagem',
      ],
      ['nw', 'corner', '', 'Redimensionar imagem (NW)'],
      ['ne', 'corner', '', 'Redimensionar imagem (NE)'],
      ['sw', 'corner', '', 'Redimensionar imagem (SW)'],
      ['se', 'corner', '', 'Redimensionar imagem (SE)'],
    ];

    for (const [chave, tipo, html, titulo] of definicoes) {
      const marcador = criarMarcador(tipo, html, titulo);
      ligarAlca(chave, marcador);
      estado.alcas.set(chave, marcador);
    }
  }

  const posicoes = posicoesAlcas();
  for (const [chave, marcador] of estado.alcas) {
    const posicao = posicoes[chave];
    if (posicao) marcador.setLatLng([posicao.lat, posicao.lng]);
  }
}

function ligarAlca(chave, marcador) {
  const mapa = getMap();
  let inicial = null;

  marcador.on('dragstart', () => {
    mapa.dragging.disable();
    inicial =
      chave === 'center'
        ? { tipo: 'center' }
        : {
            tipo: 'corner',
            size: estado.size,
            distance: distanciaEmPontos(
              { lat: estado.center[0], lng: estado.center[1] },
              marcador.getLatLng(),
            ),
          };
  });

  marcador.on('drag', () => {
    if (!inicial || !estado) return;
    const latlng = marcador.getLatLng();

    if (inicial.tipo === 'center') {
      estado.center = [latlng.lat, latlng.lng];
      estado.callbacks.onMoveLive?.(estadoPublico());
    } else {
      const distancia = distanciaEmPontos({ lat: estado.center[0], lng: estado.center[1] }, latlng);
      estado.size = limitarTamanhoImagem(
        inicial.distance > 0 ? (inicial.size * distancia) / inicial.distance : inicial.size,
      );
      estado.callbacks.onSizeChange?.(estado.size);
    }

    agendarRender();
  });

  marcador.on('dragend', () => {
    mapa.dragging.enable();
    renderizar();

    if (inicial?.tipo === 'center') estado.callbacks.onMove?.(estadoPublico());

    setTimeout(
      () => estado?.callbacks.onTransformEnd?.(estadoPublico()),
      ATRASO_FIM_TRANSFORMACAO_MS,
    );
    inicial = null;
  });
}

function criarCamadaImagem(url, bounds, opacidade, rotacao) {
  if (typeof globalThis.L?.Layer?.extend === 'function') {
    const Camada = L.Layer.extend({
      initialize(src, b, opts = {}) {
        this._url = src;
        this._bounds = L.latLngBounds(b);
        this.options = { pane: PANE_IMAGEM, opacity: OPACIDADE_PADRAO, rotation: 0, ...opts };
      },
      onAdd(mapa) {
        this._mapa = mapa;
        const pane = garantirPane(mapa);
        const wrap = document.createElement('div');
        wrap.className = 'reference-image-wrap ph-no-capture';
        const img = document.createElement('img');
        img.src = this._url;
        img.className = 'reference-image-layer ph-no-capture';
        img.style.opacity = String(this.options.opacity);
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.display = 'block';
        img.style.pointerEvents = 'none';
        img.style.transformOrigin = 'center center';
        img.style.transform = this.options.rotation ? `rotate(${-this.options.rotation}deg)` : '';
        wrap.appendChild(img);
        this._wrap = wrap;
        this._img = img;
        pane.appendChild(wrap);
        mapa.on('viewreset zoom zoomend moveend', this._posicionar, this);
        this._posicionar();
        this.fire('add');
      },
      onRemove(mapa) {
        mapa.off('viewreset zoom zoomend moveend', this._posicionar, this);
        this._wrap?.remove();
        this._wrap = null;
        this._img = null;
        this._mapa = null;
      },
      _posicionar() {
        if (!this._mapa || !this._wrap || !this._bounds) return;
        const nw = this._mapa.latLngToLayerPoint(this._bounds.getNorthWest());
        const se = this._mapa.latLngToLayerPoint(this._bounds.getSouthEast());
        // O Leaflet posiciona apenas o wrapper (sem rotação), evitando o bug de
        // transladar um elemento já rotacionado em torno da origem do pane.
        L.DomUtil.setPosition(this._wrap, nw);
        this._wrap.style.width = `${Math.max(1, se.x - nw.x)}px`;
        this._wrap.style.height = `${Math.max(1, se.y - nw.y)}px`;
      },
      getBounds() {
        return this._bounds;
      },
      setBounds(novosBounds) {
        this._bounds = L.latLngBounds(novosBounds);
        this._posicionar();
        return this;
      },
      setOpacity(val) {
        this.options.opacity = val;
        if (this._img) this._img.style.opacity = String(val);
        return this;
      },
      setRotation(deg) {
        this.options.rotation = deg;
        if (this._img) this._img.style.transform = deg ? `rotate(${-deg}deg)` : '';
        return this;
      },
      getElement() {
        return this._img;
      },
    });
    return new Camada(url, bounds, {
      pane: PANE_IMAGEM,
      opacity: opacidade,
      rotation: rotacao,
    });
  }
  return L.imageOverlay(url, bounds, {
    opacity: opacidade,
    interactive: false,
    pane: PANE_IMAGEM,
    className: 'ph-no-capture reference-image-layer',
    alt: '',
  });
}

function renderizar() {
  if (!estado) return;

  const mapa = getMap();
  garantirPane(mapa);
  const bounds = boundsAtuais();

  if (!estado.camada) {
    estado.camada = criarCamadaImagem(estado.url, bounds, estado.opacity, estado.rotation).addTo(
      mapa,
    );
    estado.camada.on('add', () => decorarElemento(estado.camada));
  } else {
    estado.camada.setBounds(bounds);
    estado.camada.setOpacity(estado.opacity);
    estado.camada.setRotation?.(estado.rotation);
  }

  decorarElemento(estado.camada);
  if (estado.interativa !== false) atualizarAlcas();
}

/**
 * Mostra uma imagem de referência (substitui a anterior, se existir).
 * @param {{url:string, center?:{lat:number,lng:number}, size?:number, opacity?:number, aspectRatio?:number, interativa?:boolean, callbacks?:Object}} opcoes
 * @returns {Promise<Object|null>} estado público.
 */
export async function mostrarImagem({
  url,
  center,
  size = 2000,
  opacity = OPACIDADE_PADRAO,
  rotation = 0,
  aspectRatio,
  interativa = true,
  callbacks = {},
} = {}) {
  if (typeof url !== 'string' || url.trim() === '') return null;

  const mapa = getMap();
  const centro = center ?? mapa.getCenter();
  const aspectoInformado = Number(aspectRatio);
  const aspecto =
    Number.isFinite(aspectoInformado) && aspectoInformado > 0
      ? aspectoInformado
      : await obterAspectoImagem(url);

  removerImagem();

  estado = {
    url,
    center: [Number(centro.lat), Number(centro.lng)],
    size: limitarTamanhoImagem(size),
    opacity: limitarOpacidade(opacity),
    rotation: Number.isFinite(Number(rotation)) ? Number(rotation) : 0,
    aspectRatio: aspecto,
    interativa: Boolean(interativa),
    camada: null,
    alcas: new Map(),
    callbacks: callbacks ?? {},
  };

  renderizar();
  return estadoPublico();
}

/**
 * Atualiza centro, tamanho, rotação e/ou opacidade.
 * @param {{center?:{lat:number,lng:number}, size?:number, opacity?:number, rotation?:number}} [alteracoes]
 * @returns {Object|null}
 */
export function atualizarImagem({ center, size, opacity, rotation } = {}) {
  if (!estado) return null;

  if (center) estado.center = [Number(center.lat), Number(center.lng)];
  if (Number.isFinite(Number(size))) estado.size = limitarTamanhoImagem(size);
  if (Number.isFinite(Number(opacity))) estado.opacity = limitarOpacidade(opacity);
  if (Number.isFinite(Number(rotation))) estado.rotation = Number(rotation);

  renderizar();
  return estadoPublico();
}

/**
 * @param {{lat:number,lng:number}} center
 * @returns {Object|null}
 */
export function moverImagem(center) {
  return center ? atualizarImagem({ center }) : null;
}

/**
 * @param {number} size - largura em metros (10–20 000).
 * @returns {Object|null}
 */
export function redimensionarImagem(size) {
  return Number.isFinite(Number(size)) ? atualizarImagem({ size }) : null;
}

/**
 * @param {number} valor - 0 a 1.
 * @returns {Object|null}
 */
export function definirOpacidade(valor) {
  if (!estado) return null;
  estado.opacity = limitarOpacidade(valor);
  estado.camada?.setOpacity(estado.opacity);
  return estadoPublico();
}

/**
 * Remove a imagem e as alças.
 * @returns {boolean}
 */
export function removerImagem() {
  if (!estado) return false;

  const mapa = getMap();
  if (estado.camada) mapa.removeLayer(estado.camada);
  for (const marcador of estado.alcas.values()) mapa.removeLayer(marcador);

  estado = null;
  return true;
}

/**
 * @returns {Object|null}
 */
export function getImagemReferencia() {
  return estadoPublico();
}

/**
 * Garante o pane dedicado (idempotente).
 * @returns {L.Map}
 */
export function inicializarImagemReferencia() {
  const mapa = getMap();
  garantirPane(mapa);
  return mapa;
}
