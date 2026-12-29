import { beforeEach, describe, expect, it } from 'vitest';
import { calcularSetasDirecao } from '../../public/js/map/render.js';
import { ESTILOS_MAPA, alternarFavoritoMapa, lerFavoritosMapa } from '../../public/js/map/map.js';

describe('render — setas direcionais', () => {
  it('calcula setas apontando para leste e ignora segmentos em pausa', () => {
    const segmentos = [
      [[-32.04, -52.12]],
      [
        [-32.04, -52.12],
        [-32.04, -52.115],
      ],
      [
        [-32.04, -52.115],
        [-32.04, -52.11],
      ],
    ];
    const setas = calcularSetasDirecao(segmentos, ['rua', 'rua', 'pausa'], {
      espacoMetros: 150,
    });
    expect(setas.length).toBeGreaterThanOrEqual(2);
    expect(setas[0].angulo).toBeGreaterThanOrEqual(85);
    expect(setas[0].angulo).toBeLessThanOrEqual(95);
    expect(setas.every((s) => s.lng < -52.115)).toBe(true);
  });

  it('respeita limite maxSetas e ignora segmentos vazios', () => {
    const setas = calcularSetasDirecao(
      [
        [],
        [
          [-32.04, -52.12],
          [-32.04, -52.1],
        ],
      ],
      ['rua', 'rua'],
      { espacoMetros: 50, maxSetas: 5 },
    );
    expect(setas).toHaveLength(5);
    expect(calcularSetasDirecao([])).toEqual([]);
  });
});

describe('map — estilos e favoritos', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('expõe estilos gratuitos sem API key e canvas em branco', () => {
    expect(Object.keys(ESTILOS_MAPA).length).toBeGreaterThanOrEqual(15);
    expect(ESTILOS_MAPA.topo.url).toContain('opentopomap.org');
    expect(ESTILOS_MAPA.cyclosm.url).toContain('cyclosm');
    expect(ESTILOS_MAPA.blank_white.blank).toBe('#ffffff');
    expect(ESTILOS_MAPA.blank_black.blank).toBe('#0e1211');
  });

  it('persiste e alterna favoritos no localStorage', () => {
    const iniciais = lerFavoritosMapa();
    expect(iniciais[0]).toBe('osm');
    expect(iniciais).toContain('clean');

    const comBlueprint = alternarFavoritoMapa('blueprint');
    expect(comBlueprint).toContain('blueprint');
    expect(lerFavoritosMapa()).toContain('blueprint');

    const semBlueprint = alternarFavoritoMapa('blueprint');
    expect(semBlueprint).not.toContain('blueprint');
  });
});
