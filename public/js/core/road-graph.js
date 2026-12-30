/**
 * @file core/road-graph.js
 * @description Grafo viário leve em memória construído a partir de `/api/roads`
 * (zero dependências, compatível com Web Worker e Node/jsdom). Suporta Dijkstra
 * com binary min-heap, snap em vias públicas e roteamento multi-ponto local.
 */

import { haversine } from './geo.js';

class MinHeap {
  constructor() {
    this.itens = [];
  }

  get size() {
    return this.itens.length;
  }

  push(id, dist) {
    const itens = this.itens;
    itens.push([id, dist]);
    let i = itens.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (itens[p][1] <= itens[i][1]) break;
      const tmp = itens[p];
      itens[p] = itens[i];
      itens[i] = tmp;
      i = p;
    }
  }

  pop() {
    const itens = this.itens;
    if (itens.length === 0) return null;
    const topo = itens[0];
    const ultimo = itens.pop();
    if (itens.length > 0) {
      itens[0] = ultimo;
      let i = 0;
      const n = itens.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let menor = i;
        if (l < n && itens[l][1] < itens[menor][1]) menor = l;
        if (r < n && itens[r][1] < itens[menor][1]) menor = r;
        if (menor === i) break;
        const tmp = itens[i];
        itens[i] = itens[menor];
        itens[menor] = tmp;
        i = menor;
      }
    }
    return topo;
  }
}

function chaveCoordenada(lat, lng) {
  return `${Math.round(lat * 50_000)},${Math.round(lng * 50_000)}`;
}

/**
 * Constrói um grafo não direcionado a partir da lista `{ coords, nodes?, tipo? }[]`.
 * Quando o Overpass envia `nodes[]`, usa IDs exatos para preservar topologia em
 * cruzamentos/viadutos; caso contrário, funde vértices próximos (~2 m).
 * @param {Array<{coords:Array<[number,number]>, nodes?:Array<string>, tipo?:string}>} roads
 * @returns {{nodes:Map<string,{lat:number,lng:number}>, adj:Map<string,Array<{to:string,weight:number,edgeId:number}>>, edges:Array<{id:number,u:string,v:string,weight:number,coords:Array<[number,number]>,tipo:string}>, bbox:{south:number,west:number,north:number,east:number}|null}}
 */
export function construirGrafoViario(roads) {
  const nodes = new Map();
  const adj = new Map();
  const edges = [];
  const edgeKeys = new Set();

  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;

  const garantirNo = (id, lat, lng) => {
    if (!nodes.has(id)) {
      nodes.set(id, { lat, lng });
      adj.set(id, []);
    }
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
  };

  if (!Array.isArray(roads)) {
    return { nodes, adj, edges, bbox: null };
  }

  for (const road of roads) {
    const coords = Array.isArray(road?.coords) ? road.coords : [];
    const nodeIds =
      Array.isArray(road?.nodes) && road.nodes.length === coords.length ? road.nodes : null;
    if (coords.length < 2) continue;

    for (let i = 1; i < coords.length; i += 1) {
      const a = coords[i - 1];
      const b = coords[i];
      const latA = Number(a?.[0]);
      const lngA = Number(a?.[1]);
      const latB = Number(b?.[0]);
      const lngB = Number(b?.[1]);
      if (
        !Number.isFinite(latA) ||
        !Number.isFinite(lngA) ||
        !Number.isFinite(latB) ||
        !Number.isFinite(lngB)
      ) {
        continue;
      }

      const u = nodeIds ? String(nodeIds[i - 1]) : chaveCoordenada(latA, lngA);
      const v = nodeIds ? String(nodeIds[i]) : chaveCoordenada(latB, lngB);
      if (u === v) continue;

      const edgeKey = u < v ? `${u}|${v}` : `${v}|${u}`;
      if (edgeKeys.has(edgeKey)) continue;
      edgeKeys.add(edgeKey);

      const weight = haversine([latA, lngA], [latB, lngB]);
      if (weight <= 0.1) continue;

      garantirNo(u, latA, lngA);
      garantirNo(v, latB, lngB);

      const id = edges.length;
      edges.push({
        id,
        u,
        v,
        weight,
        coords: [
          [latA, lngA],
          [latB, lngB],
        ],
        tipo: String(road?.tipo || 'road'),
      });
      adj.get(u).push({ to: v, weight, edgeId: id });
      adj.get(v).push({ to: u, weight, edgeId: id });
    }
  }

  return {
    nodes,
    adj,
    edges,
    bbox: nodes.size > 0 ? { south, west, north, east } : null,
  };
}

/**
 * Encontra o nó público mais próximo de `(lat, lng)` dentro de `maxMetros`.
 * @param {ReturnType<typeof construirGrafoViario>} grafo
 * @param {number} lat
 * @param {number} lng
 * @param {number} [maxMetros=80]
 * @returns {{id:string, lat:number, lng:number, distanceM:number}|null}
 */
export function snapNoGrafo(grafo, lat, lng, maxMetros = 80) {
  if (!grafo || !grafo.nodes || grafo.nodes.size === 0) return null;
  let melhorId = null;
  let melhorDist = maxMetros;

  for (const [id, pt] of grafo.nodes.entries()) {
    const d = haversine([lat, lng], [pt.lat, pt.lng]);
    if (d <= melhorDist) {
      melhorDist = d;
      melhorId = id;
    }
  }

  if (melhorId === null) return null;
  const no = grafo.nodes.get(melhorId);
  return { id: melhorId, lat: no.lat, lng: no.lng, distanceM: melhorDist };
}

/**
 * Dijkstra ponto-a-ponto no grafo local.
 * @param {ReturnType<typeof construirGrafoViario>} grafo
 * @param {string} origem
 * @param {string} destino
 * @returns {{dist:number, nodes:string[], edgeIds:number[]}|null}
 */
export function caminhoMinimo(grafo, origem, destino) {
  if (!grafo?.adj?.has(origem) || !grafo?.adj?.has(destino)) return null;
  if (origem === destino) return { dist: 0, nodes: [origem], edgeIds: [] };

  const dist = new Map([[origem, 0]]);
  const prevNode = new Map();
  const prevEdge = new Map();
  const heap = new MinHeap();
  heap.push(origem, 0);

  while (heap.size > 0) {
    const [u, d] = heap.pop();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (u === destino) break;

    for (const aresta of grafo.adj.get(u) || []) {
      const nd = d + aresta.weight;
      if (nd < (dist.get(aresta.to) ?? Infinity)) {
        dist.set(aresta.to, nd);
        prevNode.set(aresta.to, u);
        prevEdge.set(aresta.to, aresta.edgeId);
        heap.push(aresta.to, nd);
      }
    }
  }

  if (!dist.has(destino)) return null;

  const nodes = [destino];
  const edgeIds = [];
  let cur = destino;
  while (cur !== origem) {
    edgeIds.push(prevEdge.get(cur));
    cur = prevNode.get(cur);
    nodes.push(cur);
  }
  nodes.reverse();
  edgeIds.reverse();
  return { dist: dist.get(destino), nodes, edgeIds };
}

/**
 * Executa Dijkstra uma única vez a partir de `origem` até visitar todos os
 * nós em `alvos` (usado pelo RPP para montar matriz de distâncias rápida).
 * @param {ReturnType<typeof construirGrafoViario>} grafo
 * @param {string} origem
 * @param {Set<string>} [alvos]
 * @returns {{dist:Map<string,number>, prevNode:Map<string,string>, prevEdge:Map<string,number>}}
 */
export function dijkstraArvore(grafo, origem, alvos = null) {
  const dist = new Map([[origem, 0]]);
  const prevNode = new Map();
  const prevEdge = new Map();
  const heap = new MinHeap();
  const restantes = alvos ? new Set(alvos) : null;
  if (restantes) restantes.delete(origem);
  heap.push(origem, 0);

  while (heap.size > 0) {
    const [u, d] = heap.pop();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (restantes) {
      restantes.delete(u);
      if (restantes.size === 0) break;
    }

    for (const aresta of grafo.adj.get(u) || []) {
      const nd = d + aresta.weight;
      if (nd < (dist.get(aresta.to) ?? Infinity)) {
        dist.set(aresta.to, nd);
        prevNode.set(aresta.to, u);
        prevEdge.set(aresta.to, aresta.edgeId);
        heap.push(aresta.to, nd);
      }
    }
  }

  return { dist, prevNode, prevEdge };
}

export function reconstruirArestas(arvore, origem, destino) {
  if (origem === destino) return [];
  if (!arvore.dist.has(destino)) return null;
  const edgeIds = [];
  let cur = destino;
  while (cur !== origem) {
    const eid = arvore.prevEdge.get(cur);
    if (eid === undefined) return null;
    edgeIds.push(eid);
    cur = arvore.prevNode.get(cur);
  }
  edgeIds.reverse();
  return edgeIds;
}

/**
 * Roteia uma sequência de waypoints `[lat, lng]` ou `{lat, lng}` localmente
 * sobre o grafo em memória (0 requisições HTTP).
 * @param {ReturnType<typeof construirGrafoViario>} grafo
 * @param {Array<[number,number]|{lat:number,lng:number}>} pontos
 * @param {{maxSnapM?:number}} [opcoes]
 * @returns {Array<[number,number,number]>|null}
 */
export function rotearMultiPontoLocal(grafo, pontos, { maxSnapM = 90 } = {}) {
  if (!grafo || !Array.isArray(pontos) || pontos.length < 2) return null;
  const snaps = [];
  for (const p of pontos) {
    const lat = Array.isArray(p) ? Number(p[0]) : Number(p?.lat);
    const lng = Array.isArray(p) ? Number(p[1]) : Number(p?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const s = snapNoGrafo(grafo, lat, lng, maxSnapM);
    if (!s) return null;
    snaps.push(s);
  }

  const coords = [];
  for (let i = 1; i < snaps.length; i += 1) {
    const caminho = caminhoMinimo(grafo, snaps[i - 1].id, snaps[i].id);
    if (!caminho) return null;
    const inicioIdx = i === 1 ? 0 : 1;
    for (let k = inicioIdx; k < caminho.nodes.length; k += 1) {
      const no = grafo.nodes.get(caminho.nodes[k]);
      coords.push([no.lat, no.lng, 0]);
    }
  }
  return coords.length >= 2 ? coords : null;
}

/**
 * Mapeia os segmentos de uma rota existente para os IDs de arestas do grafo
 * viário local (usado para "Optimize existing route" no RPP).
 * Ignora trechos `'livre'`/`'pausa'` e reinicia o nó anterior a cada segmento
 * para nunca ligar pulos retos sobre quadras a ruas aleatórias.
 * @param {ReturnType<typeof construirGrafoViario>} grafo
 * @param {Array<Array<[number,number]>>} segmentos
 * @param {{maxSnapM?:number, maxBridgeM?:number, modos?:Array<string>|null}} [opcoes]
 * @returns {Set<number>}
 */
export function mapearRotaParaArestas(
  grafo,
  segmentos,
  { maxSnapM = 45, maxBridgeM = 450, modos = null } = {},
) {
  const obrigatorias = new Set();
  if (!grafo || !Array.isArray(segmentos)) return obrigatorias;

  for (let s = 0; s < segmentos.length; s += 1) {
    const seg = segmentos[s];
    const modo = Array.isArray(modos) ? modos[s] : 'rua';
    if (modo === 'livre' || modo === 'pausa') continue;
    if (!Array.isArray(seg)) continue;
    let noAnterior = null;
    for (const pt of seg) {
      const lat = Number(pt?.[0]);
      const lng = Number(pt?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const snap = snapNoGrafo(grafo, lat, lng, maxSnapM);
      if (!snap) continue;
      if (noAnterior && noAnterior !== snap.id) {
        const res = caminhoMinimo(grafo, noAnterior, snap.id);
        if (res && res.dist <= maxBridgeM) {
          for (const eid of res.edgeIds) obrigatorias.add(eid);
        }
      }
      noAnterior = snap.id;
    }
  }
  return obrigatorias;
}
