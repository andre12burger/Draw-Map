import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cliparSegmentosNoPoligono,
  indicesNoPoligono,
  indicesQuebrasRota,
  indicesTocandoPoligono,
  pontoEmPoligono,
  transformarCoord,
} from '../../public/js/core/selection.js';
import { construirGrafoViario, rotearMultiPontoLocal } from '../../public/js/core/road-graph.js';
import { otimizarBlocosMistos } from '../../public/js/map/paint-optimizer.js';

describe('core/selection (Laço & Quebras)', () => {
  it('pontoEmPoligono e indicesNoPoligono selecionam pontos internos ao laço', () => {
    const poly = [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
    ];
    expect(pontoEmPoligono([5, 5], poly)).toBe(true);
    expect(pontoEmPoligono([15, 5], poly)).toBe(false);

    const coords = [
      { lat: -1, lng: 5 },
      { lat: 2, lng: 2 },
      { lat: 8, lng: 7 },
      { lat: 12, lng: 12 },
    ];
    expect(indicesNoPoligono(coords, poly)).toEqual([1, 2]);
  });

  it('indicesQuebrasRota identifica apenas trechos em pausa', () => {
    expect(indicesQuebrasRota(['rua', 'rua', 'pausa', 'livre', 'pausa'])).toEqual([2, 4]);
    expect(indicesQuebrasRota(['rua', 'livre'])).toEqual([]);
  });

  it('indicesTocandoPoligono seleciona trecho mesmo sem waypoints dentro da caixa', () => {
    const coords = [
      { lat: -32.04, lng: -52.12 },
      { lat: -32.04, lng: -52.1 },
      { lat: -32.05, lng: -52.1 },
    ];
    const segs = [
      [[-32.04, -52.12]],
      [
        [-32.04, -52.12],
        [-32.04, -52.1],
      ],
      [
        [-32.04, -52.1],
        [-32.05, -52.1],
      ],
    ];
    const caixaMeio = [
      [-32.042, -52.112],
      [-32.042, -52.108],
      [-32.038, -52.108],
      [-32.038, -52.112],
    ];
    expect(indicesTocandoPoligono(coords, segs, caixaMeio)).toEqual([0, 1]);
  });

  it('cliparSegmentosNoPoligono recorta exatamente a parte interna e transforma coordenadas', () => {
    const coords = [
      { lat: -32.04, lng: -52.12 },
      { lat: -32.04, lng: -52.1 },
    ];
    const segs = [
      [[-32.04, -52.12]],
      [
        [-32.04, -52.12],
        [-32.04, -52.1],
      ],
    ];
    const caixa = [
      [-32.042, -52.114],
      [-32.042, -52.106],
      [-32.038, -52.106],
      [-32.038, -52.114],
    ];
    const rec = cliparSegmentosNoPoligono(coords, segs, caixa, { modosTraco: ['rua', 'rua'] });
    expect(rec.pedacos).toHaveLength(1);
    expect(rec.pedacos[0].entraNaBorda).toBe(true);
    expect(rec.pedacos[0].saiNaBorda).toBe(true);
    expect(rec.pedacos[0].inicio.pt[1]).toBeCloseTo(-52.114, 5);
    expect(rec.pedacos[0].fim.pt[1]).toBeCloseTo(-52.106, 5);
    expect(rec.pontosCorte).toHaveLength(2);

    const [nLat, nLng] = transformarCoord(
      -32.04,
      -52.11,
      { lat: -32.04, lng: -52.11 },
      { dLat: 0.001, scale: 2, rotRad: 0 },
    );
    expect(nLat).toBeCloseTo(-32.039, 6);
    expect(nLng).toBeCloseTo(-52.11, 6);
  });
});

describe('snapshot estático Rio Grande/RS', () => {
  it('preserva cruzamentos e roteia entre pontos centrais localmente (0 HTTP)', () => {
    const bruto = fs.readFileSync(path.resolve('public/data/rio-grande-roads.json'), 'utf8');
    const dados = JSON.parse(bruto);
    expect(dados.roads.length).toBeGreaterThan(1500);
    const grafo = construirGrafoViario(dados.roads.map((coords) => ({ coords })));
    expect(grafo.nodes.size).toBeGreaterThan(2000);
    expect(grafo.edges.length).toBeGreaterThan(2000);

    const rota = rotearMultiPontoLocal(
      grafo,
      [
        [-32.035, -52.105],
        [-32.042, -52.118],
        [-32.038, -52.095],
      ],
      { maxSnapM: 120 },
    );
    expect(Array.isArray(rota)).toBe(true);
    expect(rota.length).toBeGreaterThan(5);
  });

  it('otimizarBlocosMistos reduz saltos entre blocos mantendo todos os traços', () => {
    const estado = {
      modosTraco: ['rua', 'rua', 'pausa', 'rua', 'pausa', 'rua'],
      segmentosRota: [
        [[-32.04, -52.12]],
        [
          [-32.04, -52.12],
          [-32.04, -52.118],
        ],
        [
          [-32.04, -52.118],
          [-32.04, -52.1], // salto longo para o bloco distante primeiro
        ],
        [
          [-32.04, -52.1],
          [-32.04, -52.098],
        ],
        [
          [-32.04, -52.098],
          [-32.04, -52.117], // volta quase ao início
        ],
        [
          [-32.04, -52.117],
          [-32.04, -52.115],
        ],
      ],
    };
    const res = otimizarBlocosMistos(estado);
    expect(res).not.toBeNull();
    expect(res.depoisSaltoM).toBeLessThan(res.antesSaltoM);
    expect(res.modosSegmentos).toHaveLength(res.coords.length - 1);
    expect(res.modosSegmentos.filter((m) => m === 'pausa')).toHaveLength(2);
  });
});
