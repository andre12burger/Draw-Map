/**
 * @file core/rpp-solver.js
 * @description Solver do **Rural Postman Problem (RPP)** baseado na heurística
 * de Frederickson (zero dependências, puro ES Module para browser/Worker):
 * 1. Agrupa as arestas obrigatórias ("pintadas") em componentes conexos.
 * 2. Conecta os componentes com uma MST (Prim) sobre menores caminhos no grafo.
 * 3. Identifica vértices de grau ímpar (respeitando `inicioId`/`fimId` se aberto).
 * 4. Emparelha ímpares via MWPM (DP por bitmask EXATO até 16 ímpares; guloso +
 *    refinamento 2-opt acima disso).
 * 5. Extrai a rota contínua mínima com o algoritmo de Hierholzer.
 */

import { dijkstraArvore, reconstruirArestas } from './road-graph.js';

function encontrarComponentes(edgeIds, edges) {
  const parent = new Map();
  const find = (x) => {
    let cur = x;
    while (parent.get(cur) !== cur) cur = parent.get(cur);
    let p = x;
    while (p !== cur) {
      const next = parent.get(p);
      parent.set(p, cur);
      p = next;
    }
    return cur;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  const nosAtivos = new Set();
  for (const eid of edgeIds) {
    const e = edges[eid];
    if (!e) continue;
    if (!parent.has(e.u)) parent.set(e.u, e.u);
    if (!parent.has(e.v)) parent.set(e.v, e.v);
    union(e.u, e.v);
    nosAtivos.add(e.u);
    nosAtivos.add(e.v);
  }

  const comps = new Map();
  for (const id of nosAtivos) {
    const r = find(id);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(id);
  }
  return Array.from(comps.values());
}

function mwpmExatoBitmask(n, distMatriz) {
  const total = 1 << n;
  const dp = new Float64Array(total).fill(Infinity);
  const escolha = new Int32Array(total).fill(-1);
  dp[0] = 0;

  for (let mask = 0; mask < total; mask += 1) {
    if (!Number.isFinite(dp[mask])) continue;
    let primeiro = -1;
    for (let i = 0; i < n; i += 1) {
      if ((mask & (1 << i)) === 0) {
        primeiro = i;
        break;
      }
    }
    if (primeiro === -1) continue;

    for (let j = primeiro + 1; j < n; j += 1) {
      if ((mask & (1 << j)) !== 0) continue;
      const prox = mask | (1 << primeiro) | (1 << j);
      const custo = dp[mask] + distMatriz[primeiro][j];
      if (custo < dp[prox]) {
        dp[prox] = custo;
        escolha[prox] = (primeiro << 8) | j;
      }
    }
  }

  const pares = [];
  let mask = total - 1;
  while (mask > 0 && escolha[mask] !== -1) {
    const cod = escolha[mask];
    const i = cod >> 8;
    const j = cod & 0xff;
    pares.push([i, j]);
    mask ^= (1 << i) | (1 << j);
  }
  return pares;
}

function mwpmGuloso2Opt(n, distMatriz) {
  const cand = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      cand.push([i, j, distMatriz[i][j]]);
    }
  }
  cand.sort((a, b) => a[2] - b[2]);

  const usado = new Uint8Array(n);
  const pares = [];
  for (const [i, j] of cand) {
    if (usado[i] || usado[j]) continue;
    usado[i] = 1;
    usado[j] = 1;
    pares.push([i, j]);
    if (pares.length * 2 === n) break;
  }

  // Refinamento 2-opt em pares para reduzir cruzamentos / retrocessos longos.
  let melhorou = true;
  let iter = 0;
  while (melhorou && iter < 20) {
    melhorou = false;
    iter += 1;
    for (let a = 0; a < pares.length; a += 1) {
      for (let b = a + 1; b < pares.length; b += 1) {
        const [i, j] = pares[a];
        const [k, l] = pares[b];
        const atual = distMatriz[i][j] + distMatriz[k][l];
        const alt1 = distMatriz[i][k] + distMatriz[j][l];
        const alt2 = distMatriz[i][l] + distMatriz[j][k];
        if (alt1 + 1e-6 < atual && alt1 <= alt2) {
          pares[a] = [i, k];
          pares[b] = [j, l];
          melhorou = true;
        } else if (alt2 + 1e-6 < atual) {
          pares[a] = [i, l];
          pares[b] = [j, k];
          melhorou = true;
        }
      }
    }
  }

  return pares;
}

function extrairHierholzer(arestasMultigrafo, inicio) {
  const adj = new Map();
  arestasMultigrafo.forEach((e, idx) => {
    if (!adj.has(e.u)) adj.set(e.u, []);
    if (!adj.has(e.v)) adj.set(e.v, []);
    adj.get(e.u).push({ to: e.v, idx, edgeId: e.edgeId });
    adj.get(e.v).push({ to: e.u, idx, edgeId: e.edgeId });
  });

  const usadas = new Uint8Array(arestasMultigrafo.length);
  const pilha = [inicio];
  const pilhaArestas = [];
  const ordemNos = [];
  const ordemArestas = [];

  while (pilha.length > 0) {
    const u = pilha[pilha.length - 1];
    const lista = adj.get(u) || [];
    while (lista.length > 0 && usadas[lista[lista.length - 1].idx]) {
      lista.pop();
    }
    if (lista.length === 0) {
      ordemNos.push(pilha.pop());
      if (pilhaArestas.length > 0) ordemArestas.push(pilhaArestas.pop());
    } else {
      const proxima = lista.pop();
      usadas[proxima.idx] = 1;
      pilha.push(proxima.to);
      pilhaArestas.push(proxima.edgeId);
    }
  }

  ordemNos.reverse();
  ordemArestas.reverse();
  return { ordemNos, ordemArestas };
}

/**
 * Resolve o Rural Postman Problem (RPP) para percorrer todas as arestas em
 * `arestasObrigatorias` com mínima distância repetida.
 * @param {{nodes:Map, adj:Map, edges:Array}} grafo
 * @param {Iterable<number>} arestasObrigatorias
 * @param {{inicioId?:string|null, fimId?:string|null}} [opcoes]
 * @returns {{coords:Array<[number,number,number]>, edgeIds:number[], distanciaM:number, obrigatoriaM:number, overlapM:number, overlapPct:number, tempoMs:number, aviso?:string}|null}
 */
export function resolverRPP(grafo, arestasObrigatorias, { inicioId = null, fimId = null } = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const reqIds = Array.from(new Set(arestasObrigatorias)).filter(
    (id) => Number.isInteger(id) && Boolean(grafo?.edges?.[id]),
  );
  if (reqIds.length === 0) return null;

  const edges = grafo.edges;
  const obrigatoriaM = reqIds.reduce((soma, id) => soma + edges[id].weight, 0);
  const working = reqIds.map((edgeId) => ({
    edgeId,
    u: edges[edgeId].u,
    v: edges[edgeId].v,
    weight: edges[edgeId].weight,
  }));

  const arvoresCache = new Map();
  const getArvore = (origem) => {
    if (!arvoresCache.has(origem)) {
      arvoresCache.set(origem, dijkstraArvore(grafo, origem));
    }
    return arvoresCache.get(origem);
  };

  // 1) Conecta componentes desconexos das arestas obrigatórias via MST (Prim).
  let componentes = encontrarComponentes(reqIds, edges);
  if (inicioId && grafo.nodes.has(inicioId)) {
    const presente = componentes.some((c) => c.includes(inicioId));
    if (!presente) componentes.push([inicioId]);
  }
  if (fimId && fimId !== inicioId && grafo.nodes.has(fimId)) {
    const presente = componentes.some((c) => c.includes(fimId));
    if (!presente) componentes.push([fimId]);
  }

  let desconexo = false;
  if (componentes.length > 1) {
    const conectados = new Set([0]);
    const pendentes = new Set(Array.from({ length: componentes.length - 1 }, (_, i) => i + 1));

    while (pendentes.size > 0) {
      let melhorCusto = Infinity;
      let melhorComp = -1;
      let melhorOrigem = null;
      let melhorDestino = null;

      for (const idxC of conectados) {
        const nosC = componentes[idxC];
        // Limita amostras por componente em desenhos muito grandes para manter < 50 ms.
        const passoC = Math.max(1, Math.floor(nosC.length / 8));
        for (let i = 0; i < nosC.length; i += passoC) {
          const u = nosC[i];
          const arvore = getArvore(u);
          for (const idxP of pendentes) {
            const nosP = componentes[idxP];
            for (const v of nosP) {
              const d = arvore.dist.get(v);
              if (d !== undefined && d < melhorCusto) {
                melhorCusto = d;
                melhorComp = idxP;
                melhorOrigem = u;
                melhorDestino = v;
              }
            }
          }
        }
      }

      if (melhorComp === -1 || !Number.isFinite(melhorCusto)) {
        desconexo = true;
        break;
      }

      const ponte = reconstruirArestas(getArvore(melhorOrigem), melhorOrigem, melhorDestino) || [];
      for (const eid of ponte) {
        working.push({ edgeId: eid, u: edges[eid].u, v: edges[eid].v, weight: edges[eid].weight });
      }
      conectados.add(melhorComp);
      pendentes.delete(melhorComp);
    }
  }

  // 2) Calcula graus e lista vértices ímpares (mantendo início/fim ímpares se aberto).
  const graus = new Map();
  const inc = (id) => graus.set(id, (graus.get(id) ?? 0) + 1);
  for (const e of working) {
    inc(e.u);
    inc(e.v);
  }

  const aberto = Boolean(inicioId && fimId && inicioId !== fimId);
  const impares = [];
  for (const [id, g] of graus.entries()) {
    const imparReal = g % 2 === 1;
    const deveFlipar = aberto && (id === inicioId || id === fimId) ? !imparReal : imparReal;
    if (deveFlipar) impares.push(id);
  }

  // 3) Matching de peso mínimo entre ímpares.
  if (impares.length >= 2) {
    const n = impares.length;
    const matriz = Array.from({ length: n }, () => new Array(n).fill(Infinity));
    for (let i = 0; i < n; i += 1) {
      const arvore = getArvore(impares[i]);
      matriz[i][i] = 0;
      for (let j = i + 1; j < n; j += 1) {
        const d = arvore.dist.get(impares[j]);
        if (d !== undefined) {
          matriz[i][j] = d;
          matriz[j][i] = d;
        }
      }
    }

    const pares = n <= 16 ? mwpmExatoBitmask(n, matriz) : mwpmGuloso2Opt(n, matriz);
    for (const [i, j] of pares) {
      const u = impares[i];
      const v = impares[j];
      const caminho = reconstruirArestas(getArvore(u), u, v);
      if (!caminho) {
        desconexo = true;
        continue;
      }
      for (const eid of caminho) {
        working.push({ edgeId: eid, u: edges[eid].u, v: edges[eid].v, weight: edges[eid].weight });
      }
    }
  }

  // 4) Extrai trilha/ciclo Euleriano com Hierholzer.
  const startNode =
    (inicioId && graus.has(inicioId) && inicioId) ||
    (aberto && graus.has(inicioId) && inicioId) ||
    working[0].u;

  const { ordemNos, ordemArestas } = extrairHierholzer(working, startNode);
  const coords = ordemNos
    .map((id) => grafo.nodes.get(id))
    .filter(Boolean)
    .map((p) => [p.lat, p.lng, 0]);

  const distanciaM = ordemArestas.reduce((soma, id) => soma + edges[id].weight, 0);
  const overlapM = Math.max(0, distanciaM - obrigatoriaM);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    coords,
    edgeIds: ordemArestas,
    distanciaM: Math.round(distanciaM),
    obrigatoriaM: Math.round(obrigatoriaM),
    overlapM: Math.round(overlapM),
    overlapPct: distanciaM > 0 ? Math.round((overlapM / distanciaM) * 100) : 0,
    tempoMs: Math.round((t1 - t0) * 10) / 10,
    ...(desconexo ? { aviso: 'Partes da malha estão desconexas neste zoom.' } : {}),
  };
}
