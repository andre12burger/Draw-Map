import { describe, expect, it } from 'vitest';
import { gerarGeoJSON, gerarTCX } from '../../public/js/export/formats.js';

const estadoExemplo = {
  nomeRota: 'Volta no Parque',
  perfilRota: 'bike',
  segmentosRota: [
    [
      [-32.03, -52.1, 5],
      [-32.031, -52.1, 8],
      [-32.031, -52.099, 8],
    ],
  ],
};

describe('export/formats (TCX & GeoJSON)', () => {
  it('gera TCX v2 com Sport correto e CoursePoints de curva', () => {
    const tcx = gerarTCX(estadoExemplo, { geradoEm: '2026-01-01T00:00:00.000Z' });
    expect(tcx).toContain('<TrainingCenterDatabase');
    expect(tcx).toContain('<Sport>Biking</Sport>');
    expect(tcx).toContain('<Name>Volta no Parque</Name>');
    expect(tcx).toContain('<CoursePoint>');
  });

  it('gera GeoJSON FeatureCollection válido com propriedades de métrica', () => {
    const texto = gerarGeoJSON(estadoExemplo);
    const json = JSON.parse(texto);
    expect(json.type).toBe('FeatureCollection');
    expect(json.features).toHaveLength(1);
    expect(json.features[0].geometry.type).toBe('LineString');
    expect(json.features[0].properties.profile).toBe('bike');
    expect(json.features[0].properties.distance_m).toBeGreaterThan(100);
  });

  it('retorna null quando há menos de 2 pontos', () => {
    expect(gerarTCX({ segmentosRota: [] })).toBeNull();
    expect(gerarGeoJSON({ segmentosRota: [] })).toBeNull();
  });

  it('separa Track no TCX e usa MultiLineString no GeoJSON quando há pausa', () => {
    const comPausa = {
      nomeRota: 'Com Pausa',
      perfilRota: 'foot',
      modosTraco: ['rua', 'rua', 'pausa', 'rua'],
      segmentosRota: [
        [[-32.03, -52.1]],
        [
          [-32.03, -52.1],
          [-32.031, -52.1],
        ],
        [
          [-32.031, -52.1],
          [-32.05, -52.12],
        ],
        [
          [-32.05, -52.12],
          [-32.051, -52.12],
        ],
      ],
    };
    const tcx = gerarTCX(comPausa, { geradoEm: '2026-01-01T00:00:00.000Z' });
    expect((tcx.match(/<Track>/g) || []).length).toBe(2);
    expect(tcx).toContain('<Sport>Other</Sport>');

    const geo = JSON.parse(gerarGeoJSON(comPausa));
    expect(geo.features[0].geometry.type).toBe('MultiLineString');
    expect(geo.features[0].geometry.coordinates).toHaveLength(2);
    expect(geo.features[0].properties.distance_m).toBeLessThan(400);
  });
});
