/**
 * @file map/preview.js
 * @description Cursor fantasma e linha guia ao vivo que antecipam o próximo
 * trecho nos modos Points/Free. Reaproveita `snapGrafoLocal` em 0 ms quando
 * disponível, cancela requisições antigas e guarda o último snap para que o
 * clique em `Points` não dispare outra chamada HTTP duplicada.
 */

import { getCampo } from '../core/state.js';
import { haversine } from '../core/geo.js';
import { obterPerfilRotaApi, obterSnap } from '../services/api.js';
import {
  carregarRuasSilencioso,
  obterGrafoLocal,
  rotearLocalSeCoberto,
  snapGrafoLocal,
} from './layers.js';
import { getMap, obterEstilosDinamicos } from './map.js';

const ATRASO_SNAP_MS = 450;
const MAX_IDADE_SNAP_MS = 3_000;
const MAX_DIST_SNAP_M = 25;

let inicializado = false;
let marcador = null;
let linhaGuia = null;
let temporizador = null;
let controlador = null;
let sequencia = 0;
let ultimoTamanho = 0;
let ultimoModoLivre = null;
let ultimoSnap = null;
let tentouSnapshot = false;

function removerGuia() {
  if (linhaGuia) {
    getMap().removeLayer(linhaGuia);
    linhaGuia = null;
  }
}

function removerMarcador() {
  if (marcador) {
    getMap().removeLayer(marcador);
    marcador = null;
  }
  removerGuia();
}

function cancelarPendente() {
  clearTimeout(temporizador);
  temporizador = null;
  if (controlador) {
    controlador.abort();
    controlador = null;
  }
  sequencia += 1;
}

export function limparPrevia() {
  cancelarPendente();
  removerMarcador();
}

/**
 * Devolve um snap recente (0 ms) para o ponto clicado, priorizando o grafo
 * local carregado em memória e depois o último snap do cursor fantasma.
 * @param {{lat:number,lng:number}} latlng
 * @returns {{lat:number,lng:number}|null}
 */
export function obterSnapRecente(latlng) {
  if (!latlng || !Number.isFinite(Number(latlng.lat)) || !Number.isFinite(Number(latlng.lng))) {
    return null;
  }

  const local = snapGrafoLocal(Number(latlng.lat), Number(latlng.lng));
  if (local) return { lat: local[0], lng: local[1] };

  if (ultimoSnap && Date.now() - ultimoSnap.ts <= MAX_IDADE_SNAP_MS) {
    const dist = haversine(
      [ultimoSnap.clicado.lat, ultimoSnap.clicado.lng],
      [Number(latlng.lat), Number(latlng.lng)],
    );
    if (dist <= MAX_DIST_SNAP_M) return { ...ultimoSnap.snapped };
  }

  return null;
}

function atualizarGuia(destino, livre, pausa = false, rotaRua = null) {
  const mapa = getMap();
  const coordenadas = getCampo('coordenadasNiveis');
  if (!Array.isArray(coordenadas) || coordenadas.length === 0) {
    removerGuia();
    return;
  }

  const ultimo = coordenadas[coordenadas.length - 1];
  const pontos =
    !livre && Array.isArray(rotaRua) && rotaRua.length >= 2
      ? rotaRua.map(([lat, lng]) => [lat, lng])
      : [
          [ultimo.lat, ultimo.lng],
          [destino.lat, destino.lng],
        ];
  const ehRotaReal = !livre && Array.isArray(rotaRua) && rotaRua.length >= 2;
  const estilo = {
    color: pausa ? '#6c7774' : livre ? '#121716' : '#d9382e',
    weight: ehRotaReal ? 3.5 : 2.5,
    opacity: ehRotaReal ? 0.62 : 0.55,
    dashArray: pausa ? '3, 7' : ehRotaReal ? '8, 6' : '6, 6',
    interactive: false,
    className: 'linha-guia-previa',
  };

  if (!linhaGuia) {
    linhaGuia = L.polyline(pontos, estilo).addTo(mapa);
  } else {
    linhaGuia.setLatLngs(pontos);
    linhaGuia.setStyle({
      color: estilo.color,
      weight: estilo.weight,
      opacity: estilo.opacity,
      dashArray: estilo.dashArray,
    });
  }
}

function garantirMarcador(latlng, livre, tamanho) {
  const mapa = getMap();
  const classe = livre ? 'marcador-previa marcador-previa-livre' : 'marcador-previa';
  const icone = L.divIcon({
    className: classe,
    iconSize: [tamanho, tamanho],
    iconAnchor: [tamanho / 2, tamanho / 2],
  });

  if (!marcador) {
    marcador = L.marker(latlng, { icon: icone, interactive: false, keyboard: false }).addTo(mapa);
  } else {
    marcador.setLatLng(latlng);
    if (tamanho !== ultimoTamanho || livre !== ultimoModoLivre) {
      marcador.setIcon(icone);
    }
  }

  ultimoTamanho = tamanho;
  ultimoModoLivre = livre;
  marcador.setOpacity(livre ? 1 : 0.45);
}

/**
 * Registra os listeners do cursor fantasma e da linha guia. Idempotente.
 */
export function inicializarPreview() {
  if (inicializado) return;
  inicializado = true;

  const mapa = getMap();
  const container = mapa.getContainer();

  mapa.on('mousemove', (evento) => {
    const ferramenta = getCampo('ferramentaAtiva');
    if (
      ferramenta === 'mao' ||
      ferramenta === 'lapis' ||
      ferramenta === 'forma' ||
      ferramenta === 'selecionar'
    ) {
      limparPrevia();
      return;
    }

    const perfilUi = getCampo('perfilUi');
    const pausa = perfilUi === 'pause';
    const livre =
      pausa ||
      Boolean(evento.originalEvent?.shiftKey) ||
      ferramenta === 'livre' ||
      perfilUi === 'free';
    const { tamanhoMarcador } = obterEstilosDinamicos();
    const posicao = { lat: evento.latlng.lat, lng: evento.latlng.lng };

    if (livre) {
      cancelarPendente();
      garantirMarcador(posicao, true, tamanhoMarcador);
      atualizarGuia(posicao, true, pausa);
      return;
    }

    const coordsAtuais = getCampo('coordenadasNiveis');
    const ultimoPt =
      Array.isArray(coordsAtuais) && coordsAtuais.length > 0
        ? coordsAtuais[coordsAtuais.length - 1]
        : null;

    if (!obterGrafoLocal() && !tentouSnapshot) {
      tentouSnapshot = true;
      void carregarRuasSilencioso({ apenasSnapshot: true });
    }

    const snapLocal = snapGrafoLocal(posicao.lat, posicao.lng);
    if (snapLocal) {
      cancelarPendente();
      const pontoLocal = { lat: snapLocal[0], lng: snapLocal[1] };
      ultimoSnap = { clicado: posicao, snapped: pontoLocal, ts: Date.now() };
      garantirMarcador(pontoLocal, false, tamanhoMarcador);
      marcador?.setOpacity(1);
      const usarRotaLocal =
        obterPerfilRotaApi() === 'shortest' && getCampo('perfilRota') !== 'bike';
      const previaLocal =
        ultimoPt && usarRotaLocal ? rotearLocalSeCoberto([ultimoPt, pontoLocal]) : null;
      if (previaLocal) atualizarGuia(pontoLocal, false, false, previaLocal);
      else removerGuia();
      return;
    }

    // Sem rota viária instantânea: mostra apenas o ponto fantasma (evita linha reta enganosa).
    garantirMarcador(posicao, false, tamanhoMarcador);
    removerGuia();

    cancelarPendente();
    const token = sequencia + 1;
    sequencia = token;

    temporizador = setTimeout(async () => {
      controlador = new AbortController();
      const snap = await obterSnap(posicao, { sinal: controlador.signal });

      if (token !== sequencia || !marcador) return;
      if (snap) {
        ultimoSnap = { clicado: posicao, snapped: snap, ts: Date.now() };
        marcador.setLatLng([snap.lat, snap.lng]);
        marcador.setOpacity(1);
        const usarRotaLocal =
          obterPerfilRotaApi() === 'shortest' && getCampo('perfilRota') !== 'bike';
        const previaSnap =
          ultimoPt && usarRotaLocal ? rotearLocalSeCoberto([ultimoPt, snap]) : null;
        if (previaSnap) atualizarGuia(snap, false, false, previaSnap);
      }
    }, ATRASO_SNAP_MS);
  });

  container.addEventListener('mouseleave', limparPrevia);
}
