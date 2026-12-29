import { describe, expect, it } from 'vitest';
import { calcularFidelidadeMolde, calcularMetricasRota } from '../../public/js/core/metrics.js';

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
});
