import { describe, expect, it } from 'vitest';
import {
  densificarParaRelogio,
  escaparXml,
  formatarCoordenada,
  gerarGPX,
  nomeArquivo,
} from '../../public/js/export/gpx.js';

const estadoBase = {
  nomeRota: 'Corrida & Arte',
  segmentosRota: [
    [
      [-32.0332, -52.0986, 5],
      [-32.034, -52.099, 6],
    ],
    [
      [-32.034, -52.099, 6],
      [-32.035, -52.1, 7],
    ],
  ],
};

describe('GPX', () => {
  it('gera GPX 1.1 com metadados, elevação e track points', () => {
    const gpx = gerarGPX(estadoBase, {
      nome: 'Minha Rota',
      geradoEm: '2026-01-02T03:04:05.000Z',
    });

    expect(gpx).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('<metadata>');
    expect(gpx).toContain('<name>Minha Rota</name>');
    expect(gpx).toContain('<time>2026-01-02T03:04:05.000Z</time>');
    expect(gpx).toContain('<ele>5.0</ele>');
    expect(gpx.match(/<trkpt /g)).toHaveLength(3);
  });

  it('define <type> de acordo com perfilRota', () => {
    const gpxBike = gerarGPX(
      { ...estadoBase, perfilRota: 'bike' },
      { geradoEm: '2026-01-01T00:00:00.000Z' },
    );
    const gpxFoot = gerarGPX(
      { ...estadoBase, perfilRota: 'foot' },
      { geradoEm: '2026-01-01T00:00:00.000Z' },
    );

    expect(gpxBike).toContain('<type>cycling</type>');
    expect(gpxFoot).toContain('<type>running</type>');
  });

  it('remove pontos duplicados consecutivos', () => {
    const estado = {
      segmentosRota: [
        [
          [1, 2],
          [1, 2],
          [3, 4],
        ],
      ],
    };
    const gpx = gerarGPX(estado, { geradoEm: '2026-01-01T00:00:00.000Z' });
    expect(gpx.match(/<trkpt /g)).toHaveLength(2);
  });

  it('escapa caracteres especiais no nome', () => {
    const gpx = gerarGPX(
      {
        segmentosRota: [
          [
            [1, 2],
            [3, 4],
          ],
        ],
      },
      { nome: 'A & B <x> "y"', geradoEm: '2026-01-01T00:00:00.000Z' },
    );
    expect(gpx).toContain('A &amp; B &lt;x&gt; &quot;y&quot;');
    expect(gpx).not.toContain('<x>');
  });

  it('retorna null com menos de dois pontos', () => {
    expect(gerarGPX({ segmentosRota: [] })).toBeNull();
    expect(gerarGPX({ segmentosRota: [[[1, 2]]] })).toBeNull();
  });

  it('formata coordenadas sem ruído de ponto flutuante', () => {
    expect(formatarCoordenada(-32.0332)).toBe('-32.0332');
    expect(formatarCoordenada(0)).toBe('0');
    expect(formatarCoordenada(Number.NaN)).toBe('0');
  });

  it('sanitiza o nome do arquivo', () => {
    expect(nomeArquivo('Rota Ação & Cia')).toBe('Rota_Acao_Cia.gpx');
    expect(nomeArquivo('')).toBe('strava_art.gpx');
  });

  it('escapa os cinco caracteres XML', () => {
    expect(escaparXml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&apos;');
  });

  it('separa trechos em múltiplos <trkseg> quando há pausa', () => {
    const gpx = gerarGPX(
      {
        modosTraco: ['rua', 'pausa', 'rua'],
        segmentosRota: [
          [
            [-32.03, -52.1],
            [-32.031, -52.101],
          ],
          [
            [-32.031, -52.101],
            [-32.04, -52.12],
          ],
          [
            [-32.04, -52.12],
            [-32.041, -52.121],
          ],
        ],
      },
      { geradoEm: '2026-01-01T00:00:00.000Z' },
    );

    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<trkpt /g)).toHaveLength(4);
  });

  it('achata pausas em <trkseg> único quando achatarPausas=true', () => {
    const gpx = gerarGPX(
      {
        modosTraco: ['rua', 'pausa', 'rua'],
        segmentosRota: [
          [
            [-32.03, -52.1],
            [-32.031, -52.101],
          ],
          [
            [-32.031, -52.101],
            [-32.04, -52.12],
          ],
          [
            [-32.04, -52.12],
            [-32.041, -52.121],
          ],
        ],
      },
      { geradoEm: '2026-01-01T00:00:00.000Z', achatarPausas: true },
    );

    expect(gpx.match(/<trkseg>/g)).toHaveLength(1);
    expect(gpx.match(/<trkpt /g)).toHaveLength(4);
  });

  it('densificarParaRelogio deduplica, ancora curvas de 90° e subdivide retas', () => {
    const cantoEsparso = [
      [
        [-32.04, -52.12],
        [-32.04, -52.12],
        [-32.04, -52.118],
        [-32.038, -52.118],
      ],
    ];
    const densificado = densificarParaRelogio(cantoEsparso);
    expect(densificado).toHaveLength(1);
    expect(densificado[0].length).toBeGreaterThan(8);

    const gpxWatch = gerarGPX(
      { segmentosRota: cantoEsparso },
      { geradoEm: '2026-01-01T00:00:00.000Z', relogioHuawei: true },
    );
    expect(gpxWatch.match(/<trkpt /g).length).toBe(densificado[0].length);
  });

  it('densificarParaRelogio respeita teto maxPontos', () => {
    const retaLonga = [
      [
        [-32.04, -52.12],
        [-32.04, -52.1],
      ],
    ];
    const densificado = densificarParaRelogio(retaLonga, { maxPontos: 10 });
    expect(densificado[0].length).toBeLessThanOrEqual(10);
  });
});
