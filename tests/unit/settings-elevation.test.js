import { beforeEach, describe, expect, it } from 'vitest';
import {
  atualizarSettings,
  descreverFollowLines,
  formatarDistanciaCurta,
  formatarDistanciaUnidade,
  formatarElevacao,
  getSettings,
  inicializarSettings,
  resetarSettings,
  rumoCardinal,
} from '../../public/js/core/settings.js';
import { decodificarPixelTerrarium, latLngParaTilePixel } from '../../public/js/core/elevation.js';
import { calcularMetricasRota } from '../../public/js/core/metrics.js';
import { criarFormaTexto } from '../../public/js/core/text-shape.js';

describe('core/settings', () => {
  beforeEach(() => {
    localStorage.clear();
    inicializarSettings();
  });

  it('persiste preferências válidas e sanitiza valores fora de faixa', () => {
    atualizarSettings({
      units: 'mi',
      followLines: 99,
      cruisingSpeedKmh: 2,
      colors: { route: '#ff5500', drawing: 'invalido' },
      statsVisible: { diameter: true },
    });
    const s = getSettings();
    expect(s.units).toBe('mi');
    expect(s.followLines).toBe(3);
    expect(s.cruisingSpeedKmh).toBe(5);
    expect(s.colors.route).toBe('#ff5500');
    expect(s.colors.drawing).toBe('#0f766e');
    expect(s.statsVisible.diameter).toBe(true);
    expect(descreverFollowLines(3)).toContain('tightly');

    resetarSettings();
    expect(getSettings().units).toBe('km');
  });

  it('formata unidades km/mi, elevação e rumo cardinal', () => {
    expect(formatarDistanciaUnidade(10, 'km', 1)).toBe('10.0 km');
    expect(formatarDistanciaUnidade(10, 'mi', 1)).toBe('6.2 mi');
    expect(formatarDistanciaCurta(500, 'km')).toBe('500 m');
    expect(formatarDistanciaCurta(5000, 'mi')).toBe('3.1 mi');
    expect(formatarElevacao(100, 'mi')).toBe('328 ft');
    const rumo = rumoCardinal({ lat: -32, lng: -52 }, { lat: -31, lng: -52 });
    expect(rumo.cardinal).toBe('N');
  });
});

describe('core/elevation (Terrarium)', () => {
  it('converte lat/lng para tile e decodifica RGB Terrarium', () => {
    const t = latLngParaTilePixel(-32.0413, -52.1145, 12);
    expect(t.zoom).toBe(12);
    expect(t.tx).toBeGreaterThan(1000);
    expect(t.ty).toBeGreaterThan(2000);
    expect(decodificarPixelTerrarium(128, 0, 0)).toBe(0);
    expect(decodificarPixelTerrarium(128, 100, 0)).toBe(100);
  });
});

describe('core/metrics & text-shape', () => {
  it('calcula diâmetro, trechos sobrepostos e contagem de passagens', () => {
    const ida = [
      [-32.04, -52.12],
      [-32.04, -52.118],
      [-32.042, -52.118],
      [-32.042, -52.12],
      [-32.04, -52.12],
      [-32.04, -52.118],
      [-32.042, -52.118],
    ];
    const m = calcularMetricasRota([null, ida], 'foot');
    expect(m.diametroKm).toBeGreaterThan(0.2);
    expect(m.trechosSobrepostos.length).toBeGreaterThan(0);
    const repetidas = m.indicesCurvas.filter((c) => c.repetida);
    expect(repetidas.length).toBeGreaterThan(0);
    expect(repetidas[0].totalPassagens).toBeGreaterThan(1);
  });

  it('LOVE em sans não adiciona barras verticais extras dentro de O/V', () => {
    const def = criarFormaTexto('LOVE', { estilo: 'sans' });
    expect(def).not.toBeNull();
    expect(def.aspectRatio).toBeGreaterThan(2);
    // Verifica que o número de pontos permanece enxuto sem pares extras de y=1 forçados para V
    expect(def.points.length).toBeLessThan(35);
  });
});
