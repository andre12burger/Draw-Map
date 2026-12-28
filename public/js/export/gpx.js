/**
 * @file export/gpx.js
 * @description Geração e download de GPX 1.1. A função `gerarGPX` é pura e
 * testável; elevação, metadados XML e escape de caracteres são tratados.
 */

import { atualizarEstado, getCampo, getEstado } from '../core/state.js';
import { NOME_ROTA_PADRAO } from '../core/persistence.js';
import { distanciaMetros } from '../map/distance.js';
import { mostrarToast } from '../ui/toast.js';

const ANGULO_CURVA_WATCH_GRAUS = 25;
const ANCORAS_CURVA_WATCH_M = Object.freeze([5, 12]);
const ESPACO_MAX_RETA_WATCH_M = 55;
const TETO_PONTOS_WATCH = 2000;

function paraRadianos(graus) {
  return (graus * Math.PI) / 180;
}

function rumoGraus(a, b) {
  const lat1 = paraRadianos(a[0]);
  const lat2 = paraRadianos(b[0]);
  const dLng = paraRadianos(b[1] - a[1]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function anguloVirada(a, b, c) {
  let diff = Math.abs(rumoGraus(b, c) - rumoGraus(a, b));
  if (diff > 180) diff = 360 - diff;
  return diff;
}

function interpolarPonto(a, b, t) {
  const lat = a[0] + (b[0] - a[0]) * t;
  const lng = a[1] + (b[1] - a[1]) * t;
  if (a.length > 2 && b.length > 2) {
    return [lat, lng, a[2] + (b[2] - a[2]) * t];
  }
  return [lat, lng];
}

function deduplicarBloco(pontos, limiarM = 0.5) {
  const out = [];
  for (const pt of pontos) {
    const ant = out[out.length - 1];
    if (ant && distanciaMetros(ant, pt) < limiarM) continue;
    out.push(pt);
  }
  return out;
}

function construirBlocoHuawei(pontosOrig, espacoMaxRetaM) {
  const pts = deduplicarBloco(pontosOrig);
  if (pts.length < 2) return pts;

  const comprimentos = new Array(pts.length - 1);
  for (let i = 0; i < pts.length - 1; i += 1) {
    comprimentos[i] = distanciaMetros(pts[i], pts[i + 1]);
  }

  const ehCurva = new Array(pts.length).fill(false);
  for (let i = 1; i < pts.length - 1; i += 1) {
    if (comprimentos[i - 1] < 0.5 || comprimentos[i] < 0.5) continue;
    if (anguloVirada(pts[i - 1], pts[i], pts[i + 1]) >= ANGULO_CURVA_WATCH_GRAUS) {
      ehCurva[i] = true;
    }
  }

  const resultado = [pts[0]];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = comprimentos[i];
    const ts = [];

    if (ehCurva[i] && d >= 4) {
      for (const offsetM of ANCORAS_CURVA_WATCH_M) {
        const t = offsetM / d;
        if (t > 0.01 && t <= 0.35) ts.push(t);
      }
    }

    if (ehCurva[i + 1] && d >= 4) {
      for (const offsetM of ANCORAS_CURVA_WATCH_M) {
        const t = 1 - offsetM / d;
        if (t >= 0.65 && t < 0.99) ts.push(t);
      }
    }

    if (Number.isFinite(espacoMaxRetaM) && d > espacoMaxRetaM) {
      const passos = Math.ceil(d / espacoMaxRetaM);
      for (let s = 1; s < passos; s += 1) {
        ts.push(s / passos);
      }
    }

    ts.sort((x, y) => x - y);
    for (const t of ts) {
      const cand = interpolarPonto(a, b, t);
      if (distanciaMetros(resultado[resultado.length - 1], cand) >= 1) {
        resultado.push(cand);
      }
    }

    if (distanciaMetros(resultado[resultado.length - 1], b) >= 0.5) {
      resultado.push(b);
    }
  }

  return resultado;
}

/**
 * Otimiza blocos `<trkseg>` para o parser/renderizador do Huawei Watch Fit 3:
 * remove duplicatas `< 0,5 m`, injeta âncoras próximas às esquinas (`±5 m`,
 * `±12 m`), subdivide retas longas (`<= 55 m`) e respeita um teto de pontos
 * relaxando primeiro a densidade das retas sem nunca apagar âncoras de curva.
 * @param {Array<Array<number[]>>} blocos
 * @param {{maxPontos?:number, espacoMaxRetaM?:number}} [opcoes]
 * @returns {Array<Array<number[]>>}
 */
export function densificarParaRelogio(
  blocos,
  { maxPontos = TETO_PONTOS_WATCH, espacoMaxRetaM = ESPACO_MAX_RETA_WATCH_M } = {},
) {
  if (!Array.isArray(blocos) || blocos.length === 0) return [];
  const candidatas = [espacoMaxRetaM, 90, 140, 220, 360, Infinity];
  let melhor = blocos;

  for (const espaco of candidatas) {
    const densificados = blocos.map((bloco) => construirBlocoHuawei(bloco, espaco));
    const total = densificados.reduce((acc, b) => acc + b.length, 0);
    melhor = densificados;
    if (total <= maxPontos) break;
  }

  return melhor;
}

/**
 * @param {unknown} valor
 * @returns {string}
 */
export function escaparXml(valor) {
  return String(valor ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * @param {unknown} valor
 * @returns {string}
 */
export function formatarCoordenada(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '0';
  if (numero === 0) return '0';
  return numero.toFixed(7).replace(/0+$/, '').replace(/\.$/, '');
}

function nomeNormalizado(nome) {
  const texto = String(nome ?? '')
    .trim()
    .slice(0, 80);
  return texto.length > 0 ? texto : NOME_ROTA_PADRAO;
}

/**
 * Gera o XML GPX 1.1. Retorna null quando há menos de dois pontos únicos.
 * @param {{segmentosRota?:Array, nomeRota?:string, modosTraco?:Array}} estado
 * @param {{nome?:string, geradoEm?:string, relogioHuawei?:boolean, achatarPausas?:boolean, maxPontos?:number}} [opcoes]
 * @returns {string|null}
 */
export function gerarGPX(
  estado,
  {
    nome,
    geradoEm = new Date().toISOString(),
    relogioHuawei = false,
    achatarPausas = false,
    maxPontos = TETO_PONTOS_WATCH,
  } = {},
) {
  const segmentos = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  let blocos = [];
  let blocoAtual = [];
  let totalPontos = 0;

  for (let s = 0; s < segmentos.length; s += 1) {
    if (modos[s] === 'pausa' && !achatarPausas) {
      if (blocoAtual.length >= 2) blocos.push(blocoAtual);
      blocoAtual = [];
      continue;
    }

    const segmento = segmentos[s];
    if (!Array.isArray(segmento)) continue;
    for (const ponto of segmento) {
      if (!Array.isArray(ponto) || ponto.length < 2) continue;
      const lat = Number(ponto[0]);
      const lng = Number(ponto[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const anterior = blocoAtual[blocoAtual.length - 1];
      if (anterior && anterior[0] === lat && anterior[1] === lng) continue;

      const ele = Number(ponto[2]);
      blocoAtual.push(Number.isFinite(ele) ? [lat, lng, ele] : [lat, lng]);
      totalPontos += 1;
    }
  }
  if (blocoAtual.length >= 2) blocos.push(blocoAtual);
  if (totalPontos < 2 || blocos.length === 0) return null;

  if (relogioHuawei) {
    blocos = densificarParaRelogio(blocos, { maxPontos });
  }

  const titulo = escaparXml(nomeNormalizado(nome ?? estado?.nomeRota));
  const horario = Number.isNaN(Date.parse(geradoEm))
    ? new Date().toISOString()
    : new Date(geradoEm).toISOString();

  const tipoAtividade =
    estado?.perfilRota === 'bike' || estado?.perfilRota === 'bicycle' ? 'cycling' : 'running';

  const linhas = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Strava Art Generator"',
    '     xmlns="http://www.topografix.com/GPX/1/1"',
    '     xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '     xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    '  <metadata>',
    `    <name>${titulo}</name>`,
    '    <desc>Rota de GPS Art gerada pelo Strava Art Generator</desc>',
    `    <time>${horario}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${titulo}</name>`,
    `    <type>${tipoAtividade}</type>`,
  ];

  for (const pontos of blocos) {
    linhas.push('    <trkseg>');
    for (const ponto of pontos) {
      const eleTag = ponto.length > 2 ? `<ele>${Number(ponto[2]).toFixed(1)}</ele>` : '';
      linhas.push(
        `      <trkpt lat="${formatarCoordenada(ponto[0])}" lon="${formatarCoordenada(ponto[1])}">${eleTag}</trkpt>`,
      );
    }
    linhas.push('    </trkseg>');
  }

  linhas.push('  </trk>', '</gpx>');
  return `${linhas.join('\n')}\n`;
}

/**
 * @param {string} nome
 * @returns {string}
 */
export function nomeArquivo(nome) {
  const base = String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

  return `${base || 'strava_art'}.gpx`;
}

/**
 * @param {string} texto
 * @param {string} arquivo
 */
export function baixarGPX(texto, arquivo) {
  const blob = new Blob([texto], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = arquivo;
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function inicializarExportacao() {
  const botao = document.getElementById('btn-exportar');
  const inputNome = document.getElementById('input-nome-rota');
  if (!botao) return;

  if (inputNome) {
    inputNome.value = getCampo('nomeRota') || NOME_ROTA_PADRAO;
    const sincronizarNome = () => {
      const limpo = inputNome.value.trim();
      if (limpo) {
        atualizarEstado({ nomeRota: limpo }, { registrarHistorico: false, notificar: false });
      }
    };
    inputNome.addEventListener('input', sincronizarNome);
    inputNome.addEventListener('change', () => {
      const nome = inputNome.value.trim() || NOME_ROTA_PADRAO;
      inputNome.value = nome;
      atualizarEstado({ nomeRota: nome }, { registrarHistorico: false, notificar: false });
    });
  }

  const chkHuawei = document.getElementById('chk-gpx-huawei');
  const chkSingleSeg = document.getElementById('chk-gpx-single-seg');

  botao.addEventListener('click', () => {
    const estado = getEstado();
    const nome = inputNome?.value.trim() || estado.nomeRota;
    const relogioHuawei = Boolean(chkHuawei?.checked);
    const achatarPausas = Boolean(chkSingleSeg?.checked);
    const gpx = gerarGPX(estado, { nome, relogioHuawei, achatarPausas });

    if (!gpx) {
      mostrarToast('Desenhe pelo menos dois pontos antes de exportar.', {
        tipo: 'aviso',
      });
      return;
    }

    baixarGPX(gpx, nomeArquivo(nome));
    mostrarToast(
      relogioHuawei
        ? 'GPX otimizado para relógio (Huawei Fit 3) gerado!'
        : 'Ficheiro GPX gerado com sucesso.',
      { tipo: 'sucesso' },
    );
  });
}
