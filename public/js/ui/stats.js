/**
 * @file ui/stats.js
 * @description Atualização dos painéis de distância, pontos, requisições e status.
 */

import { formatarNumero } from '../core/utils.js';
import { calcularMetricasRota } from '../core/metrics.js';

function elemento(id) {
  return document.getElementById(id);
}

/**
 * @param {{distanciaTotal:number, contadorPontos:number, segmentosRota?:Array, perfilRota?:string}} estado
 */
export function atualizarEstatisticas({
  distanciaTotal,
  contadorPontos,
  segmentosRota = [],
  perfilRota = 'bike',
  modosTraco = [],
}) {
  const distancia = elemento('distancia-total');
  const pontos = elemento('contador-pontos');

  if (distancia) distancia.textContent = formatarNumero(distanciaTotal);
  if (pontos) pontos.textContent = String(Number(contadorPontos) || 0);

  const tempo = elemento('tempo-estimado');
  const curvas = elemento('contador-curvas');
  const overlap = elemento('taxa-overlap');
  const elevacao = elemento('elevacao-ganho');
  const listaCues = elemento('lista-cues');

  if (tempo || curvas || overlap || elevacao || listaCues) {
    const m = calcularMetricasRota(segmentosRota, perfilRota, modosTraco);
    if (tempo) tempo.textContent = m.tempoEstimadoMin > 0 ? `~${m.tempoEstimadoMin} min` : '—';
    if (curvas) curvas.textContent = String(m.curvas);
    if (overlap) overlap.textContent = `${m.sobreposicaoPct}%`;
    if (elevacao) elevacao.textContent = String(Math.round(m.ganhoElevacaoM || 0));

    if (listaCues) {
      if (m.indicesCurvas.length === 0) {
        const vazio = document.createElement('li');
        vazio.className = 'cue-vazio';
        vazio.textContent = 'No turns yet. Draw a route to see cues.';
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
          km.textContent = `${(c.distanciaM / 1000).toFixed(2)} km`;

          const desc = document.createElement('span');
          desc.className = 'cue-desc';
          desc.textContent = `Turn ${c.angulo}°`;

          item.append(km, desc);

          if (c.repetida) {
            const badge = document.createElement('span');
            badge.className = 'cue-badge';
            badge.textContent = 'Repeat';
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
 * @param {{temTrechosLivres:boolean, calculando:boolean, falhou:boolean, distanciaRealKm:number|null, tempoRealMin:number|null}} metricas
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
    valor.textContent = 'Calculating…';
    return;
  }

  if (metricas.distanciaRealKm !== null && Number.isFinite(metricas.distanciaRealKm)) {
    const sufixo = metricas.falhou ? ' (partial)' : '';
    const minTexto = metricas.tempoRealMin ? ` · ~${metricas.tempoRealMin} min` : '';
    valor.textContent = `~${formatarNumero(metricas.distanciaRealKm)} km${minTexto}${sufixo}`;
    if (tempo && metricas.tempoRealMin) {
      tempo.textContent = `~${metricas.tempoRealMin} min`;
    }
    return;
  }

  valor.textContent = 'Unavailable';
}

/**
 * Mensagem de status acessível (aria-live) e indicador de ocupado.
 * @param {string} texto
 * @param {{ocupado?:boolean}} [opcoes]
 */
export function definirStatus(texto = '', { ocupado = false } = {}) {
  const status = elemento('status');
  if (status) {
    status.textContent = texto;
    status.hidden = texto.length === 0;
  }
  document.body.classList.toggle('ocupado', Boolean(ocupado));
}
