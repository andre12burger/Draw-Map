import { describe, expect, it } from 'vitest';
import {
  caminhoMinimo,
  construirGrafoViario,
  mapearRotaParaArestas,
  rotearMultiPontoLocal,
  snapNoGrafo,
} from '../../public/js/core/road-graph.js';
import { resolverRPP } from '../../public/js/core/rpp-solver.js';

function gradeRuas(linhas = 4, cols = 4, passo = 0.001) {
  const roads = [];
  const lat0 = -32.04;
  const lng0 = -52.12;
  for (let r = 0; r < linhas; r += 1) {
    const coords = [];
    const nodes = [];
    for (let c = 0; c < cols; c += 1) {
      coords.push([lat0 + r * passo, lng0 + c * passo]);
      nodes.push(`n${r}_${c}`);
    }
    roads.push({ tipo: 'residential', coords, nodes });
  }
  for (let c = 0; c < cols; c += 1) {
    const coords = [];
    const nodes = [];
    for (let r = 0; r < linhas; r += 1) {
      coords.push([lat0 + r * passo, lng0 + c * passo]);
      nodes.push(`n${r}_${c}`);
    }
    roads.push({ tipo: 'residential', coords, nodes });
  }
  return roads;
}

describe('core/road-graph', () => {
  it('constrói grafo com node IDs exatos e faz Dijkstra + roteamento local', () => {
    const grafo = construirGrafoViario(gradeRuas(3, 3));
    expect(grafo.nodes.size).toBe(9);
    expect(grafo.edges.length).toBe(12);

    const s = snapNoGrafo(grafo, -32.0401, -52.1199, 50);
    expect(s.id).toBe('n0_0');

    const c = caminhoMinimo(grafo, 'n0_0', 'n2_2');
    expect(c.edgeIds).toHaveLength(4);
    expect(c.dist).toBeGreaterThan(300);

    const rota = rotearMultiPontoLocal(grafo, [
      { lat: -32.04, lng: -52.12 },
      { lat: -32.038, lng: -52.118 },
    ]);
    expect(rota.length).toBe(5);
  });

  it('mapeia uma rota existente nas arestas correspondentes do grafo', () => {
    const grafo = construirGrafoViario(gradeRuas(3, 3));
    const arestas = mapearRotaParaArestas(grafo, [
      [
        [-32.04, -52.12],
        [-32.04, -52.119],
        [-32.039, -52.119],
      ],
    ]);
    expect(arestas.size).toBe(2);
  });

  it('mapearRotaParaArestas ignora trechos livre/pausa e não liga segmentos separados', () => {
    const grafo = construirGrafoViario(gradeRuas(3, 3));
    const arestas = mapearRotaParaArestas(
      grafo,
      [
        [
          [-32.04, -52.12],
          [-32.04, -52.119],
        ],
        [
          [-32.04, -52.119],
          [-32.038, -52.118],
        ],
        [
          [-32.038, -52.118],
          [-32.038, -52.119],
        ],
      ],
      { modos: ['rua', 'livre', 'rua'] },
    );
    // Apenas as 2 arestas 'rua' (não conecta o salto 'livre' no meio)
    expect(arestas.size).toBe(2);
  });
});

describe('core/rpp-solver', () => {
  it('encontra ciclo Euleriano com 0% de overlap em um quarteirão fechado', () => {
    const grafo = construirGrafoViario(gradeRuas(2, 2));
    const sol = resolverRPP(grafo, [0, 1, 2, 3]);
    expect(sol).not.toBeNull();
    expect(sol.edgeIds).toHaveLength(4);
    expect(sol.overlapPct).toBe(0);
    expect(sol.coords[0][0]).toBeCloseTo(sol.coords[sol.coords.length - 1][0], 6);
  });

  it('resolve shape em H (DP bitmask MWPM) cobrindo todas as arestas obrigatórias', () => {
    const grafo = construirGrafoViario(gradeRuas(3, 3));
    const req = grafo.edges
      .filter((e) => {
        const ehHasteEsq = e.u.endsWith('_0') && e.v.endsWith('_0');
        const ehHasteDir = e.u.endsWith('_2') && e.v.endsWith('_2');
        const ehBarra = e.u.startsWith('n1_') && e.v.startsWith('n1_');
        return ehHasteEsq || ehHasteDir || ehBarra;
      })
      .map((e) => e.id);

    const sol = resolverRPP(grafo, req);
    expect(sol).not.toBeNull();
    for (const id of req) {
      expect(sol.edgeIds).toContain(id);
    }
    expect(sol.overlapPct).toBeGreaterThan(0);
    expect(sol.overlapPct).toBeLessThan(60);
  });

  it('conecta componentes desconexos via MST e suporta Open RPP (Start != End)', () => {
    const grafo = construirGrafoViario(gradeRuas(3, 3));
    const req = grafo.edges
      .filter(
        (e) =>
          (e.u.startsWith('n0_') && e.v.startsWith('n0_')) ||
          (e.u.startsWith('n2_') && e.v.startsWith('n2_')),
      )
      .map((e) => e.id);

    const sol = resolverRPP(grafo, req, { inicioId: 'n0_0', fimId: 'n2_2' });
    expect(sol).not.toBeNull();
    for (const id of req) {
      expect(sol.edgeIds).toContain(id);
    }
    expect(sol.coords.length).toBeGreaterThanOrEqual(req.length + 2);
  });
});
