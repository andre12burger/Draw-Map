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
import { aplicarI18n, criarSvgBandeira, setIdioma, t } from '../../public/js/core/i18n.js';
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
    expect(descreverFollowLines(3)).toContain('Segue o desenho');
    atualizarSettings({ language: 'en' });
    expect(descreverFollowLines(3)).toContain('tightly');

    resetarSettings();
    expect(getSettings().units).toBe('km');
    expect(getSettings().language).toBe('pt-BR');
    expect(getSettings().followLines).toBe(3);
  });

  it('migra followLines legado 2 -> 3 uma única vez sem travar escolha manual depois', () => {
    localStorage.setItem('draw-map-settings-v1', JSON.stringify({ followLines: 2 }));
    inicializarSettings();
    expect(getSettings().followLines).toBe(3);
    expect(getSettings().followLinesMigrated).toBe(true);

    atualizarSettings({ followLines: 2 });
    inicializarSettings();
    expect(getSettings().followLines).toBe(2);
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

describe('core/i18n', () => {
  it('usa pt-BR por padrão, alterna para en e gera bandeiras SVG circulares', () => {
    setIdioma('pt-BR');
    expect(t('route.title')).toBe('Rota');
    expect(t('omni.icons_of', { q: 'heart' })).toBe('Ícones de "heart"');
    const br = criarSvgBandeira('pt-BR');
    expect(br.tagName.toLowerCase()).toBe('svg');
    expect(br.innerHTML).toContain('#009b3a');

    setIdioma('en');
    expect(t('route.title')).toBe('Route');
    const us = criarSvgBandeira('en');
    expect(us.innerHTML).toContain('#b22234');

    document.body.innerHTML = '<h2 data-i18n="route.title"></h2><button id="btn-idioma"></button>';
    aplicarI18n(document);
    expect(document.documentElement.lang).toBe('en');
    expect(document.querySelector('h2').textContent).toBe('Route');
    expect(document.getElementById('btn-idioma').title).toBe('English (US)');
    setIdioma('pt-BR');
  });
});
