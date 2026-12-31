/**
 * @file map/ghost-route.js
 * @description Calcula e desenha a rota fantasma pelas ruas reais (baixa
 * opacidade) sob trechos desenhados em modo `Free` (linha reta cruzando
 * quarteirões), fornecendo a distância e o tempo **reais** que o usuário
 * percorreria na rua sem alterar o desenho reto original.
 */

import { haversine, totalLength } from '../core/geo.js';
import { rotearPontos } from '../services/api.js';
import { getSettings } from '../core/settings.js';
import { getMap } from './map.js';
import { carregarRuasSilencioso, obterGrafoLocal, rotearLocalSeCoberto } from './layers.js';

const DEBOUNCE_MS = 650;
const MAX_PONTOS_LOTE = 25;
const MAX_CACHE_PERNAS = 300;
const PERFIL_FANTASMA = 'shortest';
const VELOCIDADE_KMH = Object.freeze({ bike: 18, foot: 9 });
const PENALIDADE_CURVA_S = 8;

let visivel = true;
let camadaGrupo = null;
let temporizador = null;
let controlador = null;
let versao = 0;
let ultimaChaveEstado = '';
let metricasAtuais = {
  temTrechosLivres: false,
  calculando: false,
  falhou: false,
  distanciaRealKm: null,
  distanciaRetaKm: 0,
  tempoRealMin: null,
};
let aoAtualizarMetricas = () => {};

const cacheTrechos = new Map();

export function configurarCallbackFantasma(callback) {
  aoAtualizarMetricas = typeof callback === 'function' ? callback : () => {};
}

export function obterMetricasFantasma() {
  return { ...metricasAtuais };
}

export function estaFantasmaVisivel() {
  return visivel;
}

function chavePerna(perfil, a, b) {
  return `${perfil}|${Number(a.lat).toFixed(5)},${Number(a.lng).toFixed(5)}|${Number(b.lat).toFixed(5)},${Number(b.lng).toFixed(5)}`;
}

function salvarCache(chave, coords) {
  if (cacheTrechos.has(chave)) cacheTrechos.delete(chave);
  cacheTrechos.set(chave, coords);
  while (cacheTrechos.size > MAX_CACHE_PERNAS) {
    cacheTrechos.delete(cacheTrechos.keys().next().value);
  }
}

function limparCamada() {
  if (!camadaGrupo) return;
  try {
    getMap().removeLayer(camadaGrupo);
  } catch {
    // Sem instância ativa de mapa (ex.: testes unitários).
  }
  camadaGrupo = null;
}

function desenharTrechos(trechos) {
  limparCamada();
  if (!visivel || !Array.isArray(trechos) || trechos.length === 0) return;
  if (typeof globalThis.L === 'undefined') return;

  try {
    const mapa = getMap();
    const grupo = L.layerGroup();
    for (const coords of trechos) {
      if (!Array.isArray(coords) || coords.length < 2) continue;
      L.polyline(
        coords.map(([lat, lng]) => [lat, lng]),
        {
          color: '#0f766e',
          weight: 3.5,
          opacity: 0.28,
          dashArray: '4, 6',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
          className: 'rota-fantasma-ruas',
        },
      ).addTo(grupo);
    }
    camadaGrupo = grupo.addTo(mapa);
    if (typeof grupo.bringToBack === 'function') grupo.bringToBack();
  } catch {
    // Ignora em ambiente sem mapa Leaflet montado.
  }
}

function publicar(parcial) {
  metricasAtuais = { ...metricasAtuais, ...parcial };
  aoAtualizarMetricas(obterMetricasFantasma());
}

/**
 * Extrai sequências contíguas de índices onde `modosTraco[i] === 'livre'` para
 * agrupar chamadas em lotes de até 25 pontos em `POST /api/route-points`.
 * @param {Object} estado
 * @returns {Array<{inicio:number, fim:number, pontos:Array<{lat:number,lng:number}>}>}
 */
export function agruparBlocosLivres(estado) {
  const coords = Array.isArray(estado?.coordenadasNiveis) ? estado.coordenadasNiveis : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  const blocos = [];

  let i = 1;
  while (i < coords.length) {
    if (modos[i] !== 'livre') {
      i += 1;
      continue;
    }

    const inicio = i - 1;
    const pontos = [coords[inicio]];
    while (i < coords.length && modos[i] === 'livre' && pontos.length < MAX_PONTOS_LOTE) {
      pontos.push(coords[i]);
      i += 1;
    }
    if (pontos.length >= 2) {
      blocos.push({ inicio: inicio + 1, fim: i - 1, pontos });
    }
    // Sobrepõe o último ponto se o bloco tiver mais de 25 vértices.
    if (i < coords.length && modos[i] === 'livre' && pontos.length === MAX_PONTOS_LOTE) {
      continue;
    }
  }

  return blocos;
}

function distanciaTrechosRua(estado) {
  const segmentos = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  let somaM = 0;

  for (let i = 1; i < segmentos.length; i += 1) {
    if (
      modos[i] !== 'livre' &&
      modos[i] !== 'pausa' &&
      Array.isArray(segmentos[i]) &&
      segmentos[i].length >= 2
    ) {
      somaM += totalLength(segmentos[i]);
    }
  }
  return somaM;
}

function estimarMinutos(distanciaKm, numPontosEstimados, perfil) {
  const s = getSettings();
  const vel =
    perfil === 'bike'
      ? Math.max(4, Number(s?.cruisingSpeedKmh) || VELOCIDADE_KMH.bike)
      : Math.max(
          2,
          Number(s?.walkingPaceMinKm) > 0 ? 60 / Number(s.walkingPaceMinKm) : VELOCIDADE_KMH.foot,
        );
  const tempoBaseS = (distanciaKm / vel) * 3600;
  const curvasEst = Math.max(0, Math.round(numPontosEstimados / 4));
  return Math.max(1, Math.round((tempoBaseS + curvasEst * PENALIDADE_CURVA_S) / 60));
}

function chaveEstadoLivres(blocos, perfil) {
  return `${perfil}|${blocos
    .map((b) =>
      b.pontos.map((p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`).join(','),
    )
    .join('|')}`;
}

export function limparRotaFantasma() {
  clearTimeout(temporizador);
  temporizador = null;
  controlador?.abort();
  controlador = null;
  versao += 1;
  ultimaChaveEstado = '';
  limparCamada();
  publicar({
    temTrechosLivres: false,
    calculando: false,
    falhou: false,
    distanciaRealKm: null,
    distanciaRetaKm: 0,
    tempoRealMin: null,
  });
}

export function alternarVisibilidadeFantasma() {
  visivel = !visivel;
  if (!visivel) {
    limparCamada();
  } else {
    ultimaChaveEstado = '';
  }
  return visivel;
}

/**
 * Calcula a rota fantasma para os trechos `livre` do estado atual com debounce.
 * @param {Object} estado
 * @param {{imediato?:boolean}} [opcoes]
 */
export function agendarRotaFantasma(estado, { imediato = false } = {}) {
  const blocos = agruparBlocosLivres(estado);
  const distanciaRetaKm = Number(estado?.distanciaTotal) || 0;

  if (blocos.length === 0) {
    if (metricasAtuais.temTrechosLivres || camadaGrupo) limparRotaFantasma();
    return;
  }

  const perfil = estado?.perfilRota === 'bike' ? 'bike' : 'foot';
  const chave = `${visivel ? '1' : '0'}|${chaveEstadoLivres(blocos, perfil)}|${distanciaRetaKm.toFixed(4)}`;
  if (chave === ultimaChaveEstado) return;
  ultimaChaveEstado = chave;

  clearTimeout(temporizador);
  controlador?.abort();
  const meu = ++versao;

  publicar({
    temTrechosLivres: true,
    calculando: true,
    falhou: false,
    distanciaRetaKm,
  });

  const executar = async () => {
    temporizador = null;
    if (typeof fetch !== 'function' && !obterGrafoLocal()) {
      publicar({ calculando: false, falhou: true });
      return;
    }

    controlador = new AbortController();
    const sinal = controlador.signal;
    const trechosCalculados = [];
    let somaLivreRealM = 0;
    let totalVertices = 0;
    let algumFalhou = false;
    let tentouSnapshot = false;
    const perfilFantasma = perfil === 'bike' ? 'bike' : PERFIL_FANTASMA;
    const usarLocal = perfil !== 'bike';

    for (const bloco of blocos) {
      if (meu !== versao) return;

      if (usarLocal && !obterGrafoLocal() && !tentouSnapshot && typeof fetch === 'function') {
        tentouSnapshot = true;
        await carregarRuasSilencioso({ apenasSnapshot: true });
        if (meu !== versao) return;
      }

      // Prefere caminho mínimo no grafo local apenas em caminhada (evita contramão em bike).
      const local = usarLocal ? rotearLocalSeCoberto(bloco.pontos) : null;
      if (Array.isArray(local) && local.length >= 2) {
        trechosCalculados.push(local);
        somaLivreRealM += totalLength(local);
        totalVertices += local.length;
        continue;
      }

      // Se todos os pares do bloco já estiverem no cache local, evita rede.
      let blocoCompleto = true;
      const trechosDoCache = [];
      for (let i = 1; i < bloco.pontos.length; i += 1) {
        const c = cacheTrechos.get(
          chavePerna(perfilFantasma, bloco.pontos[i - 1], bloco.pontos[i]),
        );
        if (c) trechosDoCache.push(c);
        else {
          blocoCompleto = false;
          break;
        }
      }

      if (blocoCompleto) {
        for (const c of trechosDoCache) {
          trechosCalculados.push(c);
          somaLivreRealM += totalLength(c);
          totalVertices += c.length;
        }
        continue;
      }

      // Garante que nenhuma perna exceda 8000 m no endpoint /api/route-points.
      const dentroLimite = bloco.pontos.every(
        (pt, idx) =>
          idx === 0 ||
          haversine([bloco.pontos[idx - 1].lat, bloco.pontos[idx - 1].lng], [pt.lat, pt.lng]) <=
            8_000,
      );

      if (!dentroLimite) {
        algumFalhou = true;
        continue;
      }

      const resultado = await rotearPontos(bloco.pontos, {
        perfil: perfilFantasma,
        sinal,
        timeout: 12_000,
      });
      if (meu !== versao) return;

      if (!Array.isArray(resultado) || resultado.length < 2) {
        algumFalhou = true;
        continue;
      }

      trechosCalculados.push(resultado);
      somaLivreRealM += totalLength(resultado);
      totalVertices += resultado.length;

      // Guarda no cache quando o bloco é uma única perna (2 pontos).
      if (bloco.pontos.length === 2) {
        salvarCache(chavePerna(perfilFantasma, bloco.pontos[0], bloco.pontos[1]), resultado);
      }
    }

    if (meu !== versao) return;

    if (trechosCalculados.length === 0) {
      limparCamada();
      publicar({
        temTrechosLivres: true,
        calculando: false,
        falhou: true,
        distanciaRealKm: null,
        distanciaRetaKm,
        tempoRealMin: null,
      });
      return;
    }

    desenharTrechos(trechosCalculados);
    const distanciaRealKm = (distanciaTrechosRua(estado) + somaLivreRealM) / 1000;
    const tempoRealMin = estimarMinutos(distanciaRealKm, totalVertices, perfil);

    publicar({
      temTrechosLivres: true,
      calculando: false,
      falhou: algumFalhou,
      distanciaRealKm,
      distanciaRetaKm,
      tempoRealMin,
    });
  };

  if (imediato) {
    void executar();
  } else {
    temporizador = setTimeout(() => {
      void executar();
    }, DEBOUNCE_MS);
  }
}

export function resetarCacheFantasma() {
  cacheTrechos.clear();
  limparRotaFantasma();
}
