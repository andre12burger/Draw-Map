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
}) {
  const distancia = elemento('distancia-total');
  const pontos = elemento('contador-pontos');

  if (distancia) distancia.textContent = formatarNumero(distanciaTotal);
  if (pontos) pontos.textContent = String(Number(contadorPontos) || 0);

  const tempo = elemento('tempo-estimado');
  const curvas = elemento('contador-curvas');
  const overlap = elemento('taxa-overlap');
  const listaCues = elemento('lista-cues');

  if (tempo || curvas || overlap || listaCues) {
    const m = calcularMetricasRota(segmentosRota, perfilRota);
    if (tempo) tempo.textContent = m.tempoEstimadoMin > 0 ? `~${m.tempoEstimadoMin} min` : '—';
    if (curvas) curvas.textContent = String(m.curvas);
    if (overlap) overlap.textContent = `${m.sobreposicaoPct}%`;

    if (listaCues) {
      if (m.indicesCurvas.length === 0) {
        listaCues.innerHTML = '<li class="cue-vazio">No turns yet. Draw a route to see cues.</li>';
      } else {
        listaCues.innerHTML = m.indicesCurvas
          .slice(0, 40)
          .map(
            (c) =>
              `<li class="cue-item" data-lat="${c.lat}" data-lng="${c.lng}">
                <span class="cue-km">${(c.distanciaM / 1000).toFixed(2)} km</span>
                <span class="cue-desc">Turn ${c.angulo}°</span>
                ${c.repetida ? '<span class="cue-badge">Repeat</span>' : ''}
              </li>`,
          )
          .join('');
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
