import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/services/api.js', () => ({
  rotearPontos: vi.fn(),
}));

vi.mock('../../public/js/map/layers.js', () => ({
  carregarRuasSilencioso: vi.fn(async () => []),
  obterGrafoLocal: vi.fn(() => null),
  rotearLocalSeCoberto: vi.fn(() => null),
}));

import { rotearPontos } from '../../public/js/services/api.js';
import {
  carregarRuasSilencioso,
  obterGrafoLocal,
  rotearLocalSeCoberto,
} from '../../public/js/map/layers.js';
import {
  agendarRotaFantasma,
  agruparBlocosLivres,
  alternarVisibilidadeFantasma,
  configurarCallbackFantasma,
  obterMetricasFantasma,
  resetarCacheFantasma,
} from '../../public/js/map/ghost-route.js';

describe('map/ghost-route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetarCacheFantasma();
    obterGrafoLocal.mockReturnValue(null);
    carregarRuasSilencioso.mockResolvedValue([]);
    rotearLocalSeCoberto.mockReturnValue(null);
  });

  afterEach(() => {
    configurarCallbackFantasma(null);
  });

  it('agrupa apenas sequências contíguas de trechos livre', () => {
    const estado = {
      coordenadasNiveis: [
        { lat: -32.04, lng: -52.12 },
        { lat: -32.041, lng: -52.121 },
        { lat: -32.042, lng: -52.122 },
        { lat: -32.043, lng: -52.123 },
        { lat: -32.044, lng: -52.124 },
      ],
      modosTraco: ['rua', 'livre', 'livre', 'rua', 'livre'],
    };

    const blocos = agruparBlocosLivres(estado);
    expect(blocos).toHaveLength(2);
    expect(blocos[0].pontos).toHaveLength(3);
    expect(blocos[1].pontos).toHaveLength(2);
  });

  it('divide blocos com mais de 25 pontos com sobreposição de 1 vértice', () => {
    const coordenadasNiveis = Array.from({ length: 28 }, (_, i) => ({
      lat: -32.04 - i * 0.0005,
      lng: -52.12,
    }));
    const modosTraco = Array.from({ length: 28 }, () => 'livre');

    const blocos = agruparBlocosLivres({ coordenadasNiveis, modosTraco });
    expect(blocos).toHaveLength(2);
    expect(blocos[0].pontos).toHaveLength(25);
    expect(blocos[1].pontos).toHaveLength(4);
    expect(blocos[1].pontos[0]).toEqual(blocos[0].pontos[24]);
  });

  it('soma distância de trechos rua + rota fantasma para trechos livre', async () => {
    globalThis.fetch = globalThis.fetch ?? vi.fn();
    rotearPontos.mockResolvedValueOnce([
      [-32.041, -52.121, 0],
      [-32.0415, -52.121, 0],
      [-32.042, -52.122, 0],
    ]);

    const eventos = [];
    configurarCallbackFantasma((m) => eventos.push(m));

    agendarRotaFantasma(
      {
        perfilRota: 'foot',
        distanciaTotal: 0.25,
        coordenadasNiveis: [
          { lat: -32.04, lng: -52.12 },
          { lat: -32.041, lng: -52.121 },
          { lat: -32.042, lng: -52.122 },
        ],
        segmentosRota: [
          [[-32.04, -52.12]],
          [
            [-32.04, -52.12],
            [-32.041, -52.121],
          ],
          [
            [-32.041, -52.121],
            [-32.042, -52.122],
          ],
        ],
        modosTraco: ['rua', 'rua', 'livre'],
      },
      { imediato: true },
    );

    await vi.waitFor(() => expect(obterMetricasFantasma().calculando).toBe(false));
    const metricas = obterMetricasFantasma();
    expect(metricas.temTrechosLivres).toBe(true);
    expect(metricas.distanciaRealKm).toBeGreaterThan(0.25);
    expect(metricas.tempoRealMin).toBeGreaterThanOrEqual(1);
    expect(rotearPontos).toHaveBeenCalledTimes(1);
    expect(rotearPontos).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ perfil: 'shortest' }),
    );
    expect(eventos.length).toBeGreaterThanOrEqual(2);
  });

  it('prefere caminho mínimo local no grafo de ruas sem chamar rotearPontos', async () => {
    obterGrafoLocal.mockReturnValue({});
    rotearLocalSeCoberto.mockReturnValueOnce([
      [-32.041, -52.121, 0],
      [-32.0415, -52.1215, 0],
      [-32.042, -52.122, 0],
    ]);

    agendarRotaFantasma(
      {
        perfilRota: 'foot',
        distanciaTotal: 0.25,
        coordenadasNiveis: [
          { lat: -32.04, lng: -52.12 },
          { lat: -32.041, lng: -52.121 },
          { lat: -32.042, lng: -52.122 },
        ],
        segmentosRota: [
          [[-32.04, -52.12]],
          [
            [-32.04, -52.12],
            [-32.041, -52.121],
          ],
          [
            [-32.041, -52.121],
            [-32.042, -52.122],
          ],
        ],
        modosTraco: ['rua', 'rua', 'livre'],
      },
      { imediato: true },
    );

    await vi.waitFor(() => expect(obterMetricasFantasma().calculando).toBe(false));
    const metricas = obterMetricasFantasma();
    expect(metricas.temTrechosLivres).toBe(true);
    expect(metricas.distanciaRealKm).toBeGreaterThan(0.25);
    expect(rotearPontos).not.toHaveBeenCalled();
    expect(carregarRuasSilencioso).not.toHaveBeenCalled();
  });

  it('alterna visibilidade da camada fantasma sem quebrar o estado', () => {
    expect(alternarVisibilidadeFantasma()).toBe(false);
    expect(alternarVisibilidadeFantasma()).toBe(true);
  });
});
