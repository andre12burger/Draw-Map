/**
 * @file ui/stats.js
 * @description Atualização dos painéis de distância, pontos, requisições,
 * diâmetro, elevação D+ (Terrarium quando disponível), cues e status.
 */

import { calcularMetricasRota } from '../core/metrics.js';
import { t } from '../core/i18n.js';
import { formatarDistanciaUnidade, formatarElevacao, getSettings } from '../core/settings.js';

let elevacaoTerrariumM = null;

export function definirElevacaoTerrarium(metros) {
  elevacaoTerrariumM = Number.isFinite(Number(metros)) ? Math.round(Number(metros)) : null;
  if (elevacaoTerrariumM !== null) {
    const texto = formatarElevacao(elevacaoTerrariumM, getSettings().units);
    const el = elemento('elevacao-ganho');
    if (el) el.textContent = texto;
    const kpi = elemento('elevacao-kpi');
    if (kpi) kpi.textContent = texto;
  }
}

function elemento(id) {
  return document.getElementById(id);
}

function formatarCueTexto(curva, wording, markRevisits) {
  const ang = curva.angulo;
  const rep =
    markRevisits && curva.totalPassagens > 1
      ? t('cue.pass_suffix', { n: curva.passagemNumero, total: curva.totalPassagens })
      : '';
  if (wording === 'terse') return t('cue.turn_terse', { ang, rep });
  if (wording === 'brief') return t('cue.turn_brief', { ang, rep });
  return t('cue.turn_verbose', { ang, rep });
}

/**
 * @param {{distanciaTotal:number, contadorPontos:number, segmentosRota?:Array, perfilRota?:string, modosTraco?:Array}} estado
 */
export function atualizarEstatisticas({
  distanciaTotal,
  contadorPontos,
  segmentosRota = [],
  perfilRota = 'foot',
  modosTraco = [],
}) {
  const settings = getSettings();
  const units = settings.units;
  const distancia = elemento('distancia-total');
  const unidadeDist = elemento('distancia-unidade');
  const pontos = elemento('contador-pontos');

  const fator = units === 'mi' ? 0.621371 : 1;
  if (distancia) distancia.textContent = (Number(distanciaTotal || 0) * fator).toFixed(2);
  if (unidadeDist) unidadeDist.textContent = units === 'mi' ? 'mi' : 'km';
  if (pontos) pontos.textContent = String(Number(contadorPontos) || 0);

  const tempo = elemento('tempo-estimado');
  const curvas = elemento('contador-curvas');
  const overlap = elemento('taxa-overlap');
  const elevacao = elemento('elevacao-ganho');
  const diametro = elemento('diametro-rota');
  const listaCues = elemento('lista-cues');

  if (tempo || curvas || overlap || elevacao || diametro || listaCues) {
    const m = calcularMetricasRota(segmentosRota, perfilRota, modosTraco, {
      cruisingSpeedKmh: settings.cruisingSpeedKmh,
      walkingPaceMinKm: settings.walkingPaceMinKm,
    });
    if (tempo) tempo.textContent = m.tempoEstimadoMin > 0 ? `~${m.tempoEstimadoMin} min` : '—';
    if (curvas) curvas.textContent = String(m.curvas);
    if (overlap) overlap.textContent = `${m.sobreposicaoPct}%`;
    if (diametro) diametro.textContent = formatarDistanciaUnidade(m.diametroKm, units, 1);

    const dPlus = m.ganhoElevacaoM > 0 ? m.ganhoElevacaoM : (elevacaoTerrariumM ?? 0);
    const textoElev = formatarElevacao(dPlus, units);
    if (elevacao) elevacao.textContent = textoElev;
    const elevacaoKpi = elemento('elevacao-kpi');
    if (elevacaoKpi) elevacaoKpi.textContent = textoElev;

    const toggleKpi = (attr, visivel) => {
      const card = document.querySelector(`[data-kpi="${attr}"]`);
      if (card) card.hidden = !visivel;
    };
    toggleKpi('distance', settings.statsVisible.distance);
    toggleKpi('time', settings.statsVisible.time);
    toggleKpi('turns', settings.statsVisible.turns);
    toggleKpi('overlap', settings.statsVisible.overlap);
    toggleKpi('diameter', settings.statsVisible.diameter);
    toggleKpi('climbing', settings.statsVisible.climbing);

    if (listaCues) {
      if (m.indicesCurvas.length === 0) {
        const vazio = document.createElement('li');
        vazio.className = 'cue-vazio';
        vazio.textContent = t('route.cues_empty');
        listaCues.replaceChildren(vazio);
      } else {
        const fragmento = document.createDocumentFragment();
        for (const c of m.indicesCurvas.slice(0, 40)) {
          const item = document.createElement('li');
          item.className = 'cue-item';
          item.dataset.lat = String(c.lat);
          item.dataset.lng = String(c.lng);

          const km = document.createElement('span');
          km.className = 'cue-km';
          km.textContent = formatarDistanciaUnidade(c.distanciaM / 1000, units, 2);

          const desc = document.createElement('span');
          desc.className = 'cue-desc';
          desc.textContent = formatarCueTexto(c, settings.directionsWording, settings.markRevisits);

          item.append(km, desc);

          if (c.repetida && settings.markRevisits) {
            const badge = document.createElement('span');
            badge.className = 'cue-badge';
            badge.textContent = `${c.passagemNumero}/${c.totalPassagens}`;
            item.append(badge);
          }

          fragmento.append(item);
        }
        listaCues.replaceChildren(fragmento);
      }
    }
  }
}

/**
 * @param {number} total
 */
export function atualizarContadorApi(total) {
  const contador = elemento('contador-api');
  if (contador) contador.textContent = String(Number(total) || 0);
}

/**
 * Atualiza a faixa compacta com a distância e o tempo reais estimados pelas
 * ruas para rotas que contenham trechos `Free` (linha reta).
 */
export function atualizarBannerFantasma(metricas) {
  const banner = elemento('banner-rota-fantasma');
  const valor = elemento('distancia-real');
  const tempo = elemento('tempo-estimado');
  if (!banner || !valor) return;

  if (!metricas?.temTrechosLivres) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;

  if (metricas.calculando) {
    valor.textContent = t('banner.calculating');
    return;
  }

  if (metricas.distanciaRealKm !== null && Number.isFinite(metricas.distanciaRealKm)) {
    const sufixo = metricas.falhou ? t('banner.partial') : '';
    const minTexto = metricas.tempoRealMin ? ` · ~${metricas.tempoRealMin} min` : '';
    valor.textContent = `~${formatarDistanciaUnidade(metricas.distanciaRealKm, getSettings().units, 2)}${minTexto}${sufixo}`;
    if (tempo && metricas.tempoRealMin) {
      tempo.textContent = `~${metricas.tempoRealMin} min`;
    }
    return;
  }

  valor.textContent = t('banner.unavailable');
}

/**
 * Mensagem de status acessível (aria-live) e indicador de ocupado.
 */
export function definirStatus(texto = '', { ocupado = false } = {}) {
  const status = elemento('status');
  if (status) {
    status.textContent = texto;
    status.hidden = texto.length === 0;
  }
  document.body.classList.toggle('ocupado', Boolean(ocupado));
}
