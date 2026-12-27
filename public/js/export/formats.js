/**
 * @file export/formats.js
 * @description Exportação em TCX v2 (Garmin/Komoot/Wahoo/Karoo) com cues
 * conscientes de sobreposição e em GeoJSON FeatureCollection.
 */

import { haversine } from '../core/geo.js';
import { calcularMetricasRota } from '../core/metrics.js';
import { escaparXml, formatarCoordenada } from './gpx.js';

function achatarPontos(estado) {
  const segmentos = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  const pontos = [];
  for (let s = 0; s < segmentos.length; s += 1) {
    if (modos[s] === 'pausa') continue;
    const seg = segmentos[s];
    if (!Array.isArray(seg)) continue;
    for (const pt of seg) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lat = Number(pt[0]);
      const lng = Number(pt[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const anterior = pontos[pontos.length - 1];
      if (anterior && anterior[0] === lat && anterior[1] === lng) continue;
      const ele = Number(pt[2]);
      pontos.push(Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng]);
    }
  }
  return pontos;
}

function sanitizarNomeArquivo(nome, extensao) {
  const limpo = String(nome ?? 'strava_art')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return `${limpo || 'strava_art'}.${extensao}`;
}

/**
 * Gera um arquivo Garmin TCX v2 com CoursePoints para curvas e avisos de sobreposição.
 * @param {Object} estado
 * @param {{nome?:string, geradoEm?:string}} [opcoes]
 * @returns {string|null}
 */
export function gerarTCX(estado, { nome, geradoEm = new Date().toISOString() } = {}) {
  const pontos = achatarPontos(estado);
  if (pontos.length < 2) return null;

  const metricas = calcularMetricasRota(
    estado?.segmentosRota,
    estado?.perfilRota,
    estado?.modosTraco,
  );
  const titulo = escaparXml(String(nome ?? estado?.nomeRota ?? 'Strava Art Route').slice(0, 80));
  const esporte =
    estado?.perfilRota === 'bike' || estado?.perfilRota === 'bicycle' ? 'Biking' : 'Running';
  const inicio = Number.isNaN(Date.parse(geradoEm)) ? new Date() : new Date(geradoEm);

  const linhas = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    '  <Courses>',
    '    <Course>',
    `      <Name>${titulo}</Name>`,
    '      <Lap>',
    `        <TotalTimeSeconds>${metricas.tempoEstimadoMin * 60}</TotalTimeSeconds>`,
    `        <DistanceMeters>${metricas.distanciaM}</DistanceMeters>`,
    `        <Intensity>Active</Intensity>`,
    '      </Lap>',
    `      <Sport>${esporte}</Sport>`,
    '      <Track>',
  ];

  let acumulada = 0;
  for (let i = 0; i < pontos.length; i += 1) {
    if (i > 0) acumulada += haversine(pontos[i - 1], pontos[i]);
    const tempoPonto = new Date(inicio.getTime() + i * 1000).toISOString();
    const eleTag =
      pontos[i].length > 2
        ? `\n          <AltitudeMeters>${pontos[i][2].toFixed(1)}</AltitudeMeters>`
        : '';
    linhas.push(
      '        <Trackpoint>',
      `          <Time>${tempoPonto}</Time>`,
      '          <Position>',
      `            <LatitudeDegrees>${formatarCoordenada(pontos[i][0])}</LatitudeDegrees>`,
      `            <LongitudeDegrees>${formatarCoordenada(pontos[i][1])}</LongitudeDegrees>`,
      `          </Position>${eleTag}`,
      `          <DistanceMeters>${acumulada.toFixed(1)}</DistanceMeters>`,
      '        </Trackpoint>',
    );
  }

  linhas.push('      </Track>');

  for (const curva of metricas.indicesCurvas) {
    const nota = curva.repetida ? 'Overlap: voce ja passou aqui' : `Curva ${curva.angulo}°`;
    const nomeCue = curva.repetida ? 'Repetição' : 'Curva';
    linhas.push(
      '      <CoursePoint>',
      `        <Name>${escaparXml(nomeCue)}</Name>`,
      `        <Time>${new Date(inicio.getTime() + curva.indice * 1000).toISOString()}</Time>`,
      '        <Position>',
      `          <LatitudeDegrees>${formatarCoordenada(curva.lat)}</LatitudeDegrees>`,
      `          <LongitudeDegrees>${formatarCoordenada(curva.lng)}</LongitudeDegrees>`,
      '        </Position>',
      '        <PointType>Generic</PointType>',
      `        <Notes>${escaparXml(nota)}</Notes>`,
      '      </CoursePoint>',
    );
  }

  linhas.push('    </Course>', '  </Courses>', '</TrainingCenterDatabase>');
  return `${linhas.join('\n')}\n`;
}

/**
 * Gera um GeoJSON FeatureCollection com LineString e métricas de GPS Art.
 * @param {Object} estado
 * @param {{nome?:string}} [opcoes]
 * @returns {string|null}
 */
export function gerarGeoJSON(estado, { nome } = {}) {
  const pontos = achatarPontos(estado);
  if (pontos.length < 2) return null;

  const metricas = calcularMetricasRota(
    estado?.segmentosRota,
    estado?.perfilRota,
    estado?.modosTraco,
  );
  const collection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          name: String(nome ?? estado?.nomeRota ?? 'Strava Art Route').slice(0, 80),
          profile: estado?.perfilRota === 'foot' ? 'foot' : 'bike',
          distance_m: metricas.distanciaM,
          turns: metricas.curvas,
          overlap_pct: metricas.sobreposicaoPct,
          estimated_minutes: metricas.tempoEstimadoMin,
          elevation_gain_m: metricas.ganhoElevacaoM,
        },
        geometry: {
          type: 'LineString',
          coordinates: pontos.map((p) => (p.length > 2 ? [p[1], p[0], p[2]] : [p[1], p[0]])),
        },
      },
    ],
  };

  return JSON.stringify(collection, null, 2);
}

function dispararDownload(conteudo, nomeArquivo, mime) {
  const blob = new Blob([conteudo], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function baixarTCX(estado) {
  const conteudo = gerarTCX(estado);
  if (!conteudo) return false;
  dispararDownload(
    conteudo,
    sanitizarNomeArquivo(estado?.nomeRota, 'tcx'),
    'application/vnd.garmin.tcx+xml',
  );
  return true;
}

export function baixarGeoJSON(estado) {
  const conteudo = gerarGeoJSON(estado);
  if (!conteudo) return false;
  dispararDownload(
    conteudo,
    sanitizarNomeArquivo(estado?.nomeRota, 'geojson'),
    'application/geo+json',
  );
  return true;
}
