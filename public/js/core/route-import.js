/**
 * @file core/route-import.js
 * @description Parser 100% client-side (zero dependências externas) para importar
 * rotas `.gpx`, `.tcx` e `.geojson` no Draw Map. Preserva a geometria original
 * em `segmentosRota`, simplifica apenas as alças editáveis (`coordenadasNiveis`)
 * e detecta trechos retos que atravessam quarteirões para ativar a rota
 * fantasma pelas ruas reais.
 */

import { douglasPeucker, haversine, totalLength } from './geo.js';
import { NOME_ROTA_PADRAO } from './persistence.js';

const MAX_ALCAS_EDITAVEIS = 60;
const LIMIAR_MEDIA_RETA_M = 75;
const LIMIAR_SALTO_RETO_M = 180;

function limparNomeArquivo(nomeArquivo) {
  return String(nomeArquivo ?? '')
    .replace(/\.(gpx|tcx|geojson|json)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 80);
}

function pontoValido(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function deduplicarPontos(pontos) {
  const resultado = [];
  for (const p of pontos) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const lat = Number(p[0]);
    const lng = Number(p[1]);
    if (!pontoValido(lat, lng)) continue;
    const anterior = resultado[resultado.length - 1];
    if (anterior && anterior[0] === lat && anterior[1] === lng) continue;
    const ele = p.length > 2 ? Number(p[2]) : NaN;
    resultado.push(Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng]);
  }
  return resultado;
}

function parseXmlSeguro(texto) {
  if (typeof DOMParser !== 'function') return null;
  const doc = new DOMParser().parseFromString(texto, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  return doc;
}

function textoPrimeiro(doc, seletores) {
  for (const sel of seletores) {
    const el = doc.querySelector(sel);
    const val = el?.textContent?.trim();
    if (val) return val;
  }
  return '';
}

function detectarPerfil(textoAtividade) {
  const normalizado = String(textoAtividade ?? '')
    .trim()
    .toLowerCase();
  if (normalizado.includes('cycl') || normalizado.includes('bik') || normalizado.includes('ride')) {
    return 'bike';
  }
  return 'foot';
}

/**
 * Faz parse de XML GPX 1.0/1.1 (`<trkpt>` ou `<rtept>`).
 * @param {string} texto
 * @returns {{nome:string, perfil:'foot'|'bike', pontos:Array<[number,number,number?]>}|null}
 */
export function parseGPX(texto) {
  const doc = parseXmlSeguro(texto);
  if (!doc) return null;

  const trksegs = Array.from(doc.getElementsByTagName('trkseg'));
  let pontos = [];
  let modosSegmentos = null;

  if (trksegs.length >= 2) {
    const segsLimpos = [];
    for (const seg of trksegs) {
      const nos = Array.from(seg.getElementsByTagName('trkpt'));
      const brutos = nos.map((no) => {
        const lat = Number(no.getAttribute('lat'));
        const lng = Number(no.getAttribute('lon'));
        const eleTexto = no.getElementsByTagName('ele')[0]?.textContent;
        const ele = eleTexto !== undefined ? Number(eleTexto) : NaN;
        return Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng];
      });
      const limpo = deduplicarPontos(brutos);
      if (limpo.length > 0) segsLimpos.push(limpo);
    }
    if (segsLimpos.length >= 2) {
      modosSegmentos = [];
      for (let s = 0; s < segsLimpos.length; s += 1) {
        const atual = segsLimpos[s];
        if (s > 0) {
          modosSegmentos.push('pausa');
        }
        for (let i = 0; i < atual.length; i += 1) {
          if (i > 0) modosSegmentos.push('rua');
          pontos.push(atual[i]);
        }
      }
    }
  }

  if (pontos.length < 2) {
    let nos = Array.from(doc.getElementsByTagName('trkpt'));
    if (nos.length < 2) nos = Array.from(doc.getElementsByTagName('rtept'));
    if (nos.length < 2) return null;

    const brutos = nos.map((no) => {
      const lat = Number(no.getAttribute('lat'));
      const lng = Number(no.getAttribute('lon'));
      const eleTexto = no.getElementsByTagName('ele')[0]?.textContent;
      const ele = eleTexto !== undefined ? Number(eleTexto) : NaN;
      return Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng];
    });
    pontos = deduplicarPontos(brutos);
    modosSegmentos = null;
  }

  if (pontos.length < 2) return null;

  const nome = textoPrimeiro(doc, ['trk > name', 'metadata > name', 'rte > name']);
  const tipo = textoPrimeiro(doc, ['trk > type', 'type']);
  return modosSegmentos
    ? { nome, perfil: detectarPerfil(tipo), pontos, modosSegmentos }
    : { nome, perfil: detectarPerfil(tipo), pontos };
}

/**
 * Faz parse de XML Garmin TCX v2 (`<Trackpoint>`).
 * @param {string} texto
 * @returns {{nome:string, perfil:'foot'|'bike', pontos:Array<[number,number,number?]>}|null}
 */
export function parseTCX(texto) {
  const doc = parseXmlSeguro(texto);
  if (!doc) return null;

  const tracks = Array.from(doc.getElementsByTagName('Track'));
  const grupos = tracks.length > 0 ? tracks : [doc];
  const pontos = [];
  const modosSegmentos = [];
  let teveMultiplos = false;

  for (const track of grupos) {
    const nos = Array.from(track.getElementsByTagName('Trackpoint'));
    const brutos = [];
    for (const no of nos) {
      const latTexto = no.getElementsByTagName('LatitudeDegrees')[0]?.textContent;
      const lngTexto = no.getElementsByTagName('LongitudeDegrees')[0]?.textContent;
      if (latTexto == null || lngTexto == null) continue;
      const eleTexto = no.getElementsByTagName('AltitudeMeters')[0]?.textContent;
      const ele = eleTexto !== undefined ? Number(eleTexto) : NaN;
      brutos.push(
        Number.isFinite(ele)
          ? [Number(latTexto), Number(lngTexto), ele]
          : [Number(latTexto), Number(lngTexto)],
      );
    }
    const dedup = deduplicarPontos(brutos);
    if (dedup.length === 0) continue;
    if (pontos.length > 0) {
      modosSegmentos.push('pausa');
      teveMultiplos = true;
    }
    for (let i = 0; i < dedup.length; i += 1) {
      if (i > 0) modosSegmentos.push('rua');
      pontos.push(dedup[i]);
    }
  }

  if (pontos.length < 2) return null;
  const nome = textoPrimeiro(doc, ['Course > Name', 'Name']);
  const esporte = doc.getElementsByTagName('Sport')[0]?.textContent || '';
  return teveMultiplos
    ? { nome, perfil: detectarPerfil(esporte), pontos, modosSegmentos }
    : { nome, perfil: detectarPerfil(esporte), pontos };
}

/**
 * Faz parse de GeoJSON (`FeatureCollection`, `Feature`, `LineString` ou `MultiLineString`).
 * @param {string} texto
 * @returns {{nome:string, perfil:'foot'|'bike', pontos:Array<[number,number,number?]>}|null}
 */
export function parseGeoJSON(texto) {
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    return null;
  }

  const feature =
    dados?.type === 'FeatureCollection'
      ? dados.features?.find(
          (f) => f?.geometry?.type === 'LineString' || f?.geometry?.type === 'MultiLineString',
        )
      : dados?.type === 'Feature'
        ? dados
        : { geometry: dados, properties: {} };

  const geom = feature?.geometry;
  if (!geom) return null;

  const linhasRaw =
    geom.type === 'LineString' && Array.isArray(geom.coordinates)
      ? [geom.coordinates]
      : geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)
        ? geom.coordinates
        : null;
  if (!linhasRaw) return null;

  const pontos = [];
  const modosSegmentos = [];
  let teveMultiplos = false;
  for (const linha of linhasRaw) {
    if (!Array.isArray(linha)) continue;
    const brutos = linha.map((c) => {
      const lng = Number(c?.[0]);
      const lat = Number(c?.[1]);
      const ele = c?.[2] !== undefined ? Number(c[2]) : NaN;
      return Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng];
    });
    const dedup = deduplicarPontos(brutos);
    if (dedup.length === 0) continue;
    if (pontos.length > 0) {
      modosSegmentos.push('pausa');
      teveMultiplos = true;
    }
    for (let i = 0; i < dedup.length; i += 1) {
      if (i > 0) modosSegmentos.push('rua');
      pontos.push(dedup[i]);
    }
  }

  if (pontos.length < 2) return null;

  const props = feature?.properties ?? {};
  const nome = typeof props.name === 'string' ? props.name.trim() : '';
  return teveMultiplos
    ? { nome, perfil: detectarPerfil(props.profile), pontos, modosSegmentos }
    : { nome, perfil: detectarPerfil(props.profile), pontos };
}

/**
 * Indica se o segmento entre `a` e `b` parece uma linha reta atravessando
 * quarteirões em vez de pontos densos seguindo ruas reais.
 * @param {[number,number]} a
 * @param {[number,number]} b
 * @param {number} mediaM
 */
function segmentoPareceReto(a, b, mediaM) {
  const dist = haversine(a, b);
  return dist >= LIMIAR_SALTO_RETO_M || (mediaM >= LIMIAR_MEDIA_RETA_M && dist >= 45);
}

/**
 * Converte uma trilha em estado compatível com o editor Draw Map, preservando
 * os pontos exatos em `segmentosRota` e detectando arestas retas esparsas.
 * @param {string} texto
 * @param {string} [nomeArquivo='']
 * @returns {Object|null}
 */
export function importarArquivoRota(texto, nomeArquivo = '') {
  if (typeof texto !== 'string' || texto.trim().length < 10) return null;

  const ext = String(nomeArquivo).toLowerCase();
  const inicio = texto.trimStart();

  let parsed;
  if (ext.endsWith('.geojson') || ext.endsWith('.json') || inicio.startsWith('{')) {
    parsed = parseGeoJSON(texto);
  } else if (ext.endsWith('.tcx') || texto.includes('TrainingCenterDatabase')) {
    parsed = parseTCX(texto);
  } else {
    parsed = parseGPX(texto);
    if (!parsed && texto.includes('Trackpoint')) parsed = parseTCX(texto);
    if (!parsed && inicio.startsWith('{')) parsed = parseGeoJSON(texto);
  }

  if (!parsed || parsed.pontos.length < 2) return null;

  const { pontos, perfil } = parsed;
  const comprimentoM = totalLength(pontos);
  const mediaM = comprimentoM / Math.max(1, pontos.length - 1);

  const coordenadasNiveis = [];
  const segmentosRota = [];
  const modosTraco = [];

  if (pontos.length <= MAX_ALCAS_EDITAVEIS) {
    // Trilha enxuta (comum em desenhos GPS Art feitos em pontos/Free): 1:1.
    for (let i = 0; i < pontos.length; i += 1) {
      coordenadasNiveis.push({ lat: pontos[i][0], lng: pontos[i][1] });
      if (i === 0) {
        segmentosRota.push([[pontos[0][0], pontos[0][1]]]);
        modosTraco.push(mediaM >= LIMIAR_MEDIA_RETA_M ? 'livre' : 'rua');
      } else {
        const modoExplicito = parsed.modosSegmentos?.[i - 1];
        const ehReto = segmentoPareceReto(pontos[i - 1], pontos[i], mediaM);
        segmentosRota.push([pontos[i - 1], pontos[i]]);
        modosTraco.push(modoExplicito === 'pausa' ? 'pausa' : ehReto ? 'livre' : 'rua');
      }
    }
  } else {
    // Trilha densa (ex.: GPX gravado no Strava): mantém geometria 100% fiel e
    // simplifica apenas as alças editáveis com Douglas-Peucker.
    const tolerancia = Math.max(12, Math.min(80, comprimentoM / 250));
    const handles = douglasPeucker(pontos, tolerancia);

    const indices = [0];
    let cursor = 0;
    for (let i = 1; i < handles.length - 1; i += 1) {
      const alvo = handles[i];
      let melhorIdx = cursor;
      let melhorDist = Infinity;
      for (let j = cursor + 1; j < pontos.length - 1; j += 1) {
        const d = haversine(alvo, pontos[j]);
        if (d < melhorDist) {
          melhorDist = d;
          melhorIdx = j;
          if (d < 1) break;
        }
      }
      if (melhorIdx > cursor) {
        indices.push(melhorIdx);
        cursor = melhorIdx;
        if (indices.length >= MAX_ALCAS_EDITAVEIS - 1) break;
      }
    }
    indices.push(pontos.length - 1);

    for (let i = 0; i < indices.length; i += 1) {
      const pt = pontos[indices[i]];
      coordenadasNiveis.push({ lat: pt[0], lng: pt[1] });
      if (i === 0) {
        segmentosRota.push([[pt[0], pt[1]]]);
        modosTraco.push('rua');
      } else {
        const seg = pontos.slice(indices[i - 1], indices[i] + 1);
        const temPausa =
          Array.isArray(parsed.modosSegmentos) &&
          parsed.modosSegmentos.slice(indices[i - 1], indices[i]).includes('pausa');
        const ehReto = seg.length === 2 && segmentoPareceReto(seg[0], seg[1], mediaM);
        segmentosRota.push(seg);
        modosTraco.push(temPausa ? 'pausa' : ehReto ? 'livre' : 'rua');
      }
    }
  }

  const retaDetectada = modosTraco.slice(1).some((m) => m === 'livre');
  const nomeRota = parsed.nome || limparNomeArquivo(nomeArquivo) || NOME_ROTA_PADRAO;

  return {
    nomeRota: nomeRota.slice(0, 80),
    perfilRota: perfil,
    coordenadasNiveis,
    segmentosRota,
    modosTraco,
    distanciaTotal: comprimentoM / 1000,
    contadorPontos: coordenadasNiveis.length,
    retaDetectada,
  };
}
