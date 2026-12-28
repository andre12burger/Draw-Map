/**
 * @file workers/graph-worker.js
 * @description Web Worker leve para construção do grafo viário local,
 * roteamento Dijkstra 60fps e otimização Rural Postman Problem (RPP) fora
 * da thread principal.
 */

import {
  construirGrafoViario,
  mapearRotaParaArestas,
  rotearMultiPontoLocal,
} from '../core/road-graph.js';
import { resolverRPP } from '../core/rpp-solver.js';

let grafoAtual = null;

self.addEventListener('message', (evento) => {
  const { id, tipo, payload } = evento.data || {};
  try {
    if (tipo === 'build') {
      grafoAtual = construirGrafoViario(payload?.roads || []);
      self.postMessage({
        id,
        ok: true,
        resultado: {
          nodes: grafoAtual.nodes.size,
          edges: grafoAtual.edges.length,
          bbox: grafoAtual.bbox,
        },
      });
      return;
    }

    if (tipo === 'route') {
      const coords = rotearMultiPontoLocal(grafoAtual, payload?.points || [], payload?.opcoes);
      self.postMessage({ id, ok: true, resultado: coords });
      return;
    }

    if (tipo === 'rpp') {
      const reqIds = payload?.requiredEdgeIds
        ? payload.requiredEdgeIds
        : Array.from(mapearRotaParaArestas(grafoAtual, payload?.segmentos || []));
      const sol = resolverRPP(grafoAtual, reqIds, payload?.opcoes || {});
      self.postMessage({ id, ok: true, resultado: sol });
      return;
    }

    self.postMessage({ id, ok: false, erro: 'Comando desconhecido' });
  } catch (erro) {
    self.postMessage({ id, ok: false, erro: erro?.message || String(erro) });
  }
});
