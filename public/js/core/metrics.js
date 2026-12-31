/**
 * @file core/metrics.js
 * @description Métricas avançadas de qualidade para GPS Art / Strava Art:
 * distância, número de curvas, sobreposição (Overlap %), tempo estimado com
 * penalidade por curvas, ganho de elevação (D+), Match %, Stray e Corners Kept.
 */

import { douglasPeucker, haversine } from './geo.js';

const VELOCIDADE_KMH = Object.freeze({
  bike: 18,
  bicycle: 18,
  foot: 9,
  running: 9,
});

const PENALIDADE_CURVA_S = 8;
const LIMIAR_CURVA_GRAUS = 45;
const LIMIAR_OVERLAP_M = 20;
const LIMIAR_MATCH_M = 40;

function agruparSegmentosAtivos(segmentos, modosTraco = []) {
  const runs = [];
  let atual = [];
  const arr = Array.isArray(segmentos) ? segmentos : [];
  for (let s = 0; s < arr.length; s += 1) {
    if (modosTraco[s] === 'pausa') {
      if (atual.length > 0) {
        runs.push(atual);
        atual = [];
      }
      continue;
    }
    const seg = arr[s];
    if (!Array.isArray(seg)) continue;
    for (const pt of seg) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lat = Number(pt[0]);
      const lng = Number(pt[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const ant = atual[atual.length - 1];
      if (ant && ant[0] === lat && ant[1] === lng) continue;
      const ele = Number(pt[2]);
      atual.push(Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng]);
    }
  }
  if (atual.length > 0) runs.push(atual);
  return runs;
}

function rumoGraus(a, b) {
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function diferencaAngular(a, b) {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function chaveCelula(ponto, precisaoLat = 0.0002, precisaoLng = precisaoLat) {
  return `${Math.round(ponto[0] / precisaoLat)}:${Math.round(ponto[1] / precisaoLng)}`;
}

/**
 * Calcula estatísticas completas de uma rota segmentada sem cruzar saltos `pausa`.
 * @param {Array<Array<[number, number, number?]>>} segmentosRota
 * @param {string} [perfilRota='bike']
 * @returns {{distanciaM:number, distanciaKm:number, curvas:number, sobreposicaoPct:number, tempoEstimadoMin:number, ganhoElevacaoM:number, indicesCurvas:Array<{indice:number, lat:number, lng:number, distanciaM:number, angulo:number, repetida:boolean}>}}
 */
export function calcularMetricasRota(
  segmentosRota,
  perfilRota = 'bike',
  modosTraco = [],
  opcoes = {},
) {
  const runs = agruparSegmentosAtivos(segmentosRota, modosTraco);
  const totalPts = runs.reduce((s, r) => s + r.length, 0);
  if (totalPts < 2) {
    return {
      distanciaM: 0,
      distanciaKm: 0,
      diametroKm: 0,
      curvas: 0,
      sobreposicaoPct: 0,
      tempoEstimadoMin: 0,
      ganhoElevacaoM: 0,
      indicesCurvas: [],
      trechosSobrepostos: [],
    };
  }

  let distanciaM = 0;
  let distanciaSobrepostaM = 0;
  let ganhoElevacaoM = 0;
  let minLat = runs[0][0][0];
  let maxLat = runs[0][0][0];
  let minLng = runs[0][0][1];
  let maxLng = runs[0][0][1];
  const visitadas = new Set();
  const contagemCelulaCurva = new Map();
  const indicesCurvas = [];
  const trechosSobrepostos = [];

  const cosLatRef = Math.max(0.15, Math.cos((runs[0][0][0] * Math.PI) / 180));
  const precisaoLat = LIMIAR_OVERLAP_M / 111_320;
  const precisaoLng = precisaoLat / cosLatRef;
  let idxGlobal = 0;

  for (const pontos of runs) {
    if (pontos.length === 0) continue;
    const p0 = pontos[0];
    if (p0[0] < minLat) minLat = p0[0];
    if (p0[0] > maxLat) maxLat = p0[0];
    if (p0[1] < minLng) minLng = p0[1];
    if (p0[1] > maxLng) maxLng = p0[1];
    visitadas.add(chaveCelula(p0, precisaoLat, precisaoLng));

    for (let i = 1; i < pontos.length; i += 1) {
      const anterior = pontos[i - 1];
      const atual = pontos[i];
      if (atual[0] < minLat) minLat = atual[0];
      if (atual[0] > maxLat) maxLat = atual[0];
      if (atual[1] < minLng) minLng = atual[1];
      if (atual[1] > maxLng) maxLng = atual[1];
      const dist = haversine(anterior, atual);
      distanciaM += dist;

      if (anterior.length > 2 && atual.length > 2) {
        const ganho = atual[2] - anterior[2];
        if (ganho > 0) ganhoElevacaoM += ganho;
      }

      const chave = chaveCelula(atual, precisaoLat, precisaoLng);
      if (visitadas.has(chave)) {
        distanciaSobrepostaM += dist;
        const ultimoTrecho = trechosSobrepostos[trechosSobrepostos.length - 1];
        if (
          ultimoTrecho &&
          ultimoTrecho[ultimoTrecho.length - 1][0] === anterior[0] &&
          ultimoTrecho[ultimoTrecho.length - 1][1] === anterior[1]
        ) {
          ultimoTrecho.push([atual[0], atual[1]]);
        } else {
          trechosSobrepostos.push([
            [anterior[0], anterior[1]],
            [atual[0], atual[1]],
          ]);
        }
      } else {
        visitadas.add(chave);
      }

      if (i < pontos.length - 1) {
        const proximo = pontos[i + 1];
        const d1 = haversine(anterior, atual);
        const d2 = haversine(atual, proximo);
        if (d1 >= 5 && d2 >= 5) {
          const ang = diferencaAngular(rumoGraus(anterior, atual), rumoGraus(atual, proximo));
          if (ang >= LIMIAR_CURVA_GRAUS) {
            const chaveCurva = chaveCelula(atual, precisaoLat, precisaoLng);
            const passadaAtual = (contagemCelulaCurva.get(chaveCurva) ?? 0) + 1;
            contagemCelulaCurva.set(chaveCurva, passadaAtual);
            indicesCurvas.push({
              indice: idxGlobal + i,
              lat: atual[0],
              lng: atual[1],
              distanciaM,
              angulo: Math.round(ang),
              chaveCurva,
              passagemNumero: passadaAtual,
              totalPassagens: passadaAtual,
              repetida: passadaAtual > 1,
            });
          }
        }
      }
    }
    idxGlobal += pontos.length;
  }

  for (const c of indicesCurvas) {
    const total = contagemCelulaCurva.get(c.chaveCurva) ?? 1;
    c.totalPassagens = total;
    c.repetida = total > 1;
  }

  const diametroKm = haversine([minLat, minLng], [maxLat, maxLng]) / 1000;
  const velocidadePadrao = VELOCIDADE_KMH[perfilRota] ?? VELOCIDADE_KMH.bike;
  const velocidadeKmh =
    perfilRota === 'foot' || perfilRota === 'running'
      ? Number(opcoes.walkingPaceMinKm) > 0
        ? 60 / Number(opcoes.walkingPaceMinKm)
        : velocidadePadrao
      : Number(opcoes.cruisingSpeedKmh) > 0
        ? Number(opcoes.cruisingSpeedKmh)
        : velocidadePadrao;
  const distanciaKm = distanciaM / 1000;
  const tempoBaseS = (distanciaKm / velocidadeKmh) * 3600;
  const tempoTotalS = tempoBaseS + indicesCurvas.length * PENALIDADE_CURVA_S;

  return {
    distanciaM: Math.round(distanciaM),
    distanciaKm,
    diametroKm,
    curvas: indicesCurvas.length,
    sobreposicaoPct: distanciaM > 0 ? Math.round((distanciaSobrepostaM / distanciaM) * 100) : 0,
    tempoEstimadoMin: Math.max(1, Math.round(tempoTotalS / 60)),
    ganhoElevacaoM: Math.round(ganhoElevacaoM),
    indicesCurvas,
    trechosSobrepostos,
  };
}

/**
 * Avalia simetricamente o quão fielmente a rota encaixada acompanha o molde desenhado.
 * Combina Recall (`molde → rota`) e Precision (`rota → molde`) em um F1-score honesto
 * para impedir que rotas gigantes e rabiscadas ganhem 99%.
 * @param {Array<[number, number]>} molde - pares `[lat, lng]`
 * @param {Array<[number, number]>} rota - pares `[lat, lng]`
 * @param {number} [limiarMatchM=40]
 * @returns {{matchPct:number, recallPct:number, precisionPct:number, averageStrayM:number, worstStrayM:number, cornersKept:number, cornersTotal:number}}
 */
export function calcularFidelidadeMolde(molde, rota, limiarMatchM = LIMIAR_MATCH_M) {
  if (!Array.isArray(molde) || molde.length < 2 || !Array.isArray(rota) || rota.length < 2) {
    return {
      matchPct: 0,
      recallPct: 0,
      precisionPct: 0,
      averageStrayM: 0,
      worstStrayM: 0,
      cornersKept: 0,
      cornersTotal: 0,
    };
  }

  let somaDesvio = 0;
  let piorDesvio = 0;
  let dentroRecall = 0;

  for (const pm of molde) {
    let menor = Infinity;
    for (const pr of rota) {
      const d = haversine(pm, pr);
      if (d < menor) menor = d;
    }
    somaDesvio += menor;
    if (menor > piorDesvio) piorDesvio = menor;
    if (menor <= limiarMatchM) dentroRecall += 1;
  }

  // Precision (rota → molde): amostra até 180 pontos da rota para desempenho O(N·M)
  const passoRota = Math.max(1, Math.floor(rota.length / 180));
  let totalAmostrasRota = 0;
  let dentroPrecision = 0;
  let somaDesvioRota = 0;
  for (let i = 0; i < rota.length; i += passoRota) {
    const pr = rota[i];
    let menor = Infinity;
    for (const pm of molde) {
      const d = haversine(pr, pm);
      if (d < menor) menor = d;
    }
    somaDesvioRota += menor;
    if (menor <= limiarMatchM * 1.25) dentroPrecision += 1;
    totalAmostrasRota += 1;
  }

  const recall = dentroRecall / molde.length;
  const precision = totalAmostrasRota > 0 ? dentroPrecision / totalAmostrasRota : 0;
  const f1 = recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0;

  // Detecta cantos angulosos do molde (>= 35°) e verifica se há pontos distintos da rota próximos
  let cornersTotal = 0;
  let cornersKept = 0;
  for (let i = 1; i < molde.length - 1; i += 1) {
    const ang = diferencaAngular(
      rumoGraus(molde[i - 1], molde[i]),
      rumoGraus(molde[i], molde[i + 1]),
    );
    if (ang >= 35) {
      cornersTotal += 1;
      const temProximo = rota.some((pr) => haversine(molde[i], pr) <= limiarMatchM * 1.25);
      if (temProximo) cornersKept += 1;
    }
  }

  const mediaMolde = somaDesvio / molde.length;
  const mediaRota = totalAmostrasRota > 0 ? somaDesvioRota / totalAmostrasRota : mediaMolde;

  return {
    matchPct: Math.round(f1 * 100),
    recallPct: Math.round(recall * 100),
    precisionPct: Math.round(precision * 100),
    averageStrayM: Math.round((mediaMolde + mediaRota) / 2),
    worstStrayM: Math.round(piorDesvio),
    cornersKept,
    cornersTotal,
  };
}

function ehModoSalto(modo) {
  return modo === 'livre' || modo === 'pausa';
}

/**
 * Detecta vértices intermediários isolados entre duas retas livres/pausas
 * consecutivas (`salto → vértice → salto`), padrão suscetível a gravar `0`
 * pontos GNSS no relógio (ex.: pontas da estrela que viram triângulo).
 * @param {Array<*>} coordenadasNiveis
 * @param {Array<string>} [modosTraco=[]]
 * @returns {{indices:number[], runs:Array<{inicio:number, fim:number, count:number}>, total:number, maxRun:number}}
 */
export function detectarVerticesSaltoIsolados(coordenadasNiveis, modosTraco = []) {
  const n = Array.isArray(coordenadasNiveis) ? coordenadasNiveis.length : 0;
  const modos = Array.isArray(modosTraco) ? modosTraco : [];
  if (n < 3) return { indices: [], runs: [], total: 0, maxRun: 0 };

  const indices = [];
  for (let i = 1; i <= n - 2; i += 1) {
    if (ehModoSalto(modos[i]) && ehModoSalto(modos[i + 1])) {
      indices.push(i);
    }
  }

  const runs = [];
  let maxRun = 0;
  for (const idx of indices) {
    const ultimo = runs[runs.length - 1];
    if (ultimo && idx === ultimo.fim + 1) {
      ultimo.fim = idx;
      ultimo.count += 1;
    } else {
      runs.push({ inicio: idx, fim: idx, count: 1 });
    }
  }
  for (const r of runs) {
    if (r.count > maxRun) maxRun = r.count;
  }

  return { indices, runs, total: indices.length, maxRun };
}

/**
 * Remove pontos duplicados/jitter (`< minDistM`) e pontos quase colineares
 * (`douglasPeucker` com `tolColinearM`) dentro dos segmentos ativos, sem
 * alterar extremidades, waypoints de usuário nem segmentos `pausa`.
 * @param {Array<Array<[number, number, number?]>>} segmentosRota
 * @param {Array<string>} [modosTraco=[]]
 * @param {{minDistM?:number, tolColinearM?:number}} [opcoes]
 * @returns {{segmentos:Array<Array<number[]>>, removidos:number, totalAntes:number, totalDepois:number}}
 */
export function simplificarRuidoSegmentos(
  segmentosRota,
  modosTraco = [],
  { minDistM = 1.5, tolColinearM = 2.0 } = {},
) {
  const arr = Array.isArray(segmentosRota) ? segmentosRota : [];
  const modos = Array.isArray(modosTraco) ? modosTraco : [];
  let totalAntes = 0;
  let totalDepois = 0;

  const segmentos = arr.map((seg, idx) => {
    if (!Array.isArray(seg)) return [];
    totalAntes += seg.length;
    if (idx === 0 || modos[idx] === 'pausa' || seg.length < 3) {
      totalDepois += seg.length;
      return seg.slice();
    }

    const dedup = [seg[0]];
    for (let i = 1; i < seg.length - 1; i += 1) {
      if (haversine(dedup[dedup.length - 1], seg[i]) >= minDistM) {
        dedup.push(seg[i]);
      }
    }
    dedup.push(seg[seg.length - 1]);

    const limpo = dedup.length >= 3 ? douglasPeucker(dedup, tolColinearM) : dedup;
    totalDepois += limpo.length;
    return limpo;
  });

  return {
    segmentos,
    removidos: Math.max(0, totalAntes - totalDepois),
    totalAntes,
    totalDepois,
  };
}
