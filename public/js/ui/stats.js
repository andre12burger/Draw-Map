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
