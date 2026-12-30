import { describe, expect, it } from 'vitest';
import {
  importarArquivoRota,
  parseGPX,
  parseGeoJSON,
  parseTCX,
} from '../../public/js/core/route-import.js';

const GPX_RETO = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk>
    <name>Heart Rio Grande</name>
    <type>running</type>
    <trkseg>
      <trkpt lat="-32.045" lon="-52.123"><ele>4.2</ele></trkpt>
      <trkpt lat="-32.040" lon="-52.120"><ele>5.0</ele></trkpt>
      <trkpt lat="-32.043" lon="-52.115"><ele>3.5</ele></trkpt>
      <trkpt lat="-32.048" lon="-52.118"><ele>4.0</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const TCX_BIKE = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Courses>
    <Course>
      <Name>Volta Pedal</Name>
      <Sport>Biking</Sport>
      <Track>
        <Trackpoint>
          <Position><LatitudeDegrees>-32.045</LatitudeDegrees><LongitudeDegrees>-52.123</LongitudeDegrees></Position>
          <AltitudeMeters>6</AltitudeMeters>
        </Trackpoint>
        <Trackpoint>
          <Position><LatitudeDegrees>-32.0451</LatitudeDegrees><LongitudeDegrees>-52.1231</LongitudeDegrees></Position>
          <AltitudeMeters>6.5</AltitudeMeters>
        </Trackpoint>
      </Track>
    </Course>
  </Courses>
</TrainingCenterDatabase>`;

const GEOJSON_LINE = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Linha Teste', profile: 'foot' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-52.123, -32.045, 3],
          [-52.1228, -32.0449, 3.2],
        ],
      },
    },
  ],
});

describe('core/route-import', () => {
  it('faz parse de GPX 1.1 com nome, perfil e elevação', () => {
    const res = parseGPX(GPX_RETO);
    expect(res.nome).toBe('Heart Rio Grande');
    expect(res.perfil).toBe('foot');
    expect(res.pontos).toHaveLength(4);
    expect(res.pontos[0]).toEqual([-32.045, -52.123, 4.2]);
  });

  it('faz parse de TCX v2 detectando cycling', () => {
    const res = parseTCX(TCX_BIKE);
    expect(res.nome).toBe('Volta Pedal');
    expect(res.perfil).toBe('bike');
    expect(res.pontos).toHaveLength(2);
    expect(res.pontos[1]).toEqual([-32.0451, -52.1231, 6.5]);
  });

  it('faz parse de GeoJSON FeatureCollection', () => {
    const res = parseGeoJSON(GEOJSON_LINE);
    expect(res.nome).toBe('Linha Teste');
    expect(res.perfil).toBe('foot');
    expect(res.pontos).toHaveLength(2);
    expect(res.pontos[0]).toEqual([-32.045, -52.123, 3]);
  });

  it('detecta trechos retos longos cruzando quarteirões como livre', () => {
    const importada = importarArquivoRota(GPX_RETO, 'heart.gpx');
    expect(importada).not.toBeNull();
    expect(importada.nomeRota).toBe('Heart Rio Grande');
    expect(importada.retaDetectada).toBe(true);
    expect(importada.modosTraco.slice(1).every((m) => m === 'livre')).toBe(true);
    expect(importada.distanciaTotal).toBeGreaterThan(1);
    expect(importada.coordenadasNiveis).toHaveLength(4);
  });

  it('mantém trilhas curtas densas como rua sem acionar rota fantasma', () => {
    const importada = importarArquivoRota(TCX_BIKE, 'pedal.tcx');
    expect(importada.perfilRota).toBe('bike');
    expect(importada.retaDetectada).toBe(false);
    expect(importada.modosTraco).toEqual(['rua', 'rua']);
  });

  it('rejeita conteúdo inválido ou com menos de 2 pontos', () => {
    expect(importarArquivoRota('<gpx></gpx>', 'vazio.gpx')).toBeNull();
    expect(importarArquivoRota('{nao-e-json', 'bad.geojson')).toBeNull();
    expect(importarArquivoRota('', 'nada.gpx')).toBeNull();
  });

  it('preserva fronteiras <trkseg> como salto de pausa no parseGPX', () => {
    const gpxMulti = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1"><trk><name>Multi</name>
  <trkseg>
    <trkpt lat="-32.040" lon="-52.120"/>
    <trkpt lat="-32.041" lon="-52.120"/>
  </trkseg>
  <trkseg>
    <trkpt lat="-32.045" lon="-52.115"/>
    <trkpt lat="-32.046" lon="-52.115"/>
  </trkseg>
</trk></gpx>`;
    const res = parseGPX(gpxMulti);
    expect(res.pontos).toHaveLength(4);
    expect(res.modosSegmentos).toEqual(['rua', 'pausa', 'rua']);
  });
});
