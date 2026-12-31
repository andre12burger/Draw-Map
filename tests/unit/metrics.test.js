import { describe, expect, it } from 'vitest';
import {
  calcularFidelidadeMolde,
  calcularMetricasRota,
  detectarVerticesSaltoIsolados,
  simplificarRuidoSegmentos,
} from '../../public/js/core/metrics.js';

describe('metrics', () => {
  it('calcula distância, curvas, sobreposição, tempo e elevação', () => {
    const segmentos = [
      [
        [-32.03, -52.1, 10],
        [-32.031, -52.1, 15],
        [-32.031, -52.099, 20],
        [-32.031, -52.1, 20],
      ],
    ];
    const m = calcularMetricasRota(segmentos, 'bike');
    expect(m.distanciaM).toBeGreaterThan(250);
    expect(m.curvas).toBeGreaterThanOrEqual(1);
    expect(m.sobreposicaoPct).toBeGreaterThan(0);
    expect(m.tempoEstimadoMin).toBeGreaterThanOrEqual(1);
    expect(m.ganhoElevacaoM).toBe(10);
  });

  it('calcula fidelidade (matchPct, stray e cornersKept)', () => {
    const molde = [
      [-32.03, -52.1],
      [-32.031, -52.1],
      [-32.031, -52.099],
    ];
    const rotaIgual = [...molde];
    const f = calcularFidelidadeMolde(molde, rotaIgual);
    expect(f.matchPct).toBe(100);
    expect(f.recallPct).toBe(100);
    expect(f.precisionPct).toBe(100);
    expect(f.averageStrayM).toBe(0);
    expect(f.worstStrayM).toBe(0);
    expect(f.cornersTotal).toBe(1);
    expect(f.cornersKept).toBe(1);
  });

  it('penaliza rota gigante fora do molde no score simétrico (F1)', () => {
    const molde = [
      [-32.03, -52.1],
      [-32.031, -52.1],
      [-32.031, -52.099],
    ];
    const rotaComRabisco = [
      ...molde,
      [-32.035, -52.099],
      [-32.038, -52.095],
      [-32.04, -52.092],
      [-32.042, -52.09],
      [-32.045, -52.088],
      [-32.048, -52.086],
    ];
    const f = calcularFidelidadeMolde(molde, rotaComRabisco);
    expect(f.recallPct).toBe(100);
    expect(f.precisionPct).toBeLessThan(60);
    expect(f.matchPct).toBeLessThan(75);
  });

  it('retorna zeros para listas vazias', () => {
    const m = calcularMetricasRota([]);
    expect(m.distanciaM).toBe(0);
    expect(m.curvas).toBe(0);
    const f = calcularFidelidadeMolde([], []);
    expect(f.matchPct).toBe(0);
  });

  it('exclui segmentos em pausa das métricas da rota', () => {
    const segmentos = [
      [
        [-32.03, -52.1, 10],
        [-32.031, -52.1, 15],
      ],
      [
        [-32.031, -52.1, 15],
        [-32.04, -52.1, 50],
      ],
    ];
    const comPausa = calcularMetricasRota(segmentos, 'foot', ['rua', 'pausa']);
    const semPausa = calcularMetricasRota([segmentos[0]], 'foot', ['rua']);

    expect(comPausa.distanciaM).toBe(semPausa.distanciaM);
    expect(comPausa.ganhoElevacaoM).toBe(5);
  });

  it('detecta vértices isolados e sequências seguidas entre pausas/retas livres', () => {
    const p = (n) => ({ lat: -32.04 - n * 0.001, lng: -52.12 });
    expect(detectarVerticesSaltoIsolados([p(0), p(1)], ['rua', 'livre'])).toEqual({
      indices: [],
      runs: [],
      total: 0,
      maxRun: 0,
    });

    // Um único vértice isolado (p2) entre dois saltos mistos (livre -> pausa)
    expect(
      detectarVerticesSaltoIsolados([p(0), p(1), p(2), p(3)], ['rua', 'rua', 'livre', 'pausa']),
    ).toEqual({
      indices: [2],
      runs: [{ inicio: 2, fim: 2, count: 1 }],
      total: 1,
      maxRun: 1,
    });

    // Estrela (3 vértices seguidos: 1, 2, 3) + trecho de rua + outro isolado (6)
    const coords = [p(0), p(1), p(2), p(3), p(4), p(5), p(6), p(7)];
    const modos = ['rua', 'livre', 'livre', 'pausa', 'livre', 'rua', 'pausa', 'pausa'];
    expect(detectarVerticesSaltoIsolados(coords, modos)).toEqual({
      indices: [1, 2, 3, 6],
      runs: [
        { inicio: 1, fim: 3, count: 3 },
        { inicio: 6, fim: 6, count: 1 },
      ],
      total: 4,
      maxRun: 3,
    });
  });

  it('remove micro-jitter e pontos colineares preservando pontas e segmentos em pausa', () => {
    const segs = [
      [[-32.04, -52.12]],
      [
        [-32.04, -52.12],
        [-32.040005, -52.12], // ~0.5m duplicado
        [-32.0405, -52.12], // colinear
        [-32.041, -52.12], // colinear
        [-32.0415, -52.12], // extremo final
      ],
      [
        [-32.0415, -52.12],
        [-32.042, -52.12],
        [-32.0425, -52.12],
      ],
    ];
    const res = simplificarRuidoSegmentos(segs, ['rua', 'rua', 'pausa']);
    expect(res.segmentos[1]).toHaveLength(2);
    expect(res.segmentos[1][0]).toEqual([-32.04, -52.12]);
    expect(res.segmentos[1][1]).toEqual([-32.0415, -52.12]);
    // Segmento em pausa permanece intocado
    expect(res.segmentos[2]).toHaveLength(3);
    expect(res.removidos).toBe(3);
  });

  it('calcularMetricasRota não soma distância nem cria curvas/overlap cruzando pausa', () => {
    const segs = [
      [[-32.03, -52.1]],
      [
        [-32.03, -52.1],
        [-32.031, -52.1],
      ],
      [
        [-32.031, -52.1],
        [-32.06, -52.15],
      ],
      [
        [-32.06, -52.15],
        [-32.061, -52.15],
      ],
    ];
    const m = calcularMetricasRota(segs, 'foot', ['rua', 'rua', 'pausa', 'rua']);
    expect(m.distanciaM).toBeLessThan(300);
    expect(m.curvas).toBe(0);
    expect(m.sobreposicaoPct).toBe(0);
  });
});
