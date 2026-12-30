/**
 * @file core/settings.js
 * @description Preferências persistidas do usuário (`localStorage`), validadas
 * e reativas. Nenhuma opção armazena Undo nem dados sensíveis.
 */

import { IDIOMA_PADRAO, normalizarIdioma, setIdioma, t } from './i18n.js';

const CHAVE_STORAGE = 'draw-map-settings-v1';

export const CORES_PADRAO = Object.freeze({
  route: '#d9382e',
  drawing: '#0f766e',
  image: '',
  coverage: '#3caa3c',
  roads: '#0f766e',
  barriers: '#7c3aed',
});

export const SETTINGS_PADRAO = Object.freeze({
  language: IDIOMA_PADRAO,
  followLines: 3, // 1 = Comfort, 2 = Balanced, 3 = Match (shortest path)
  followLinesMigrated: true,
  units: 'km', // 'km' | 'mi'
  cruisingSpeedKmh: 18,
  walkingPaceMinKm: 6.5,
  directionsWording: 'verbose', // 'verbose' | 'brief' | 'terse'
  markRevisits: true,
  routeArrows: true,
  showOverlapOrange: true,
  scaleBar: true,
  coordDisplay: false,
  mixLivrePct: 0,
  mixedAsPause: false,
  statsVisible: Object.freeze({
    distance: true,
    time: true,
    turns: true,
    overlap: true,
    diameter: false,
    climbing: false,
  }),
  colors: CORES_PADRAO,
});

const ouvintes = new Set();
let atual = clonarPadrao();

function clonarPadrao() {
  return {
    ...SETTINGS_PADRAO,
    statsVisible: { ...SETTINGS_PADRAO.statsVisible },
    colors: { ...CORES_PADRAO },
  };
}

function sanitizarCor(valor, fallback) {
  if (typeof valor !== 'string') return fallback;
  const limpo = valor.trim();
  if (limpo === '') return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(limpo) ? limpo.toLowerCase() : fallback;
}

function limitarNumero(valor, min, max, fallback) {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function mesclar(parcial) {
  const base = clonarPadrao();
  if (!parcial || typeof parcial !== 'object') return base;
  base.language = normalizarIdioma(parcial.language);
  const follow = Math.round(limitarNumero(parcial.followLines, 1, 3, base.followLines));
  base.followLines = follow;
  base.followLinesMigrated =
    typeof parcial.followLinesMigrated === 'boolean' ? parcial.followLinesMigrated : true;
  base.units = parcial.units === 'mi' ? 'mi' : 'km';
  base.cruisingSpeedKmh = limitarNumero(parcial.cruisingSpeedKmh, 5, 60, base.cruisingSpeedKmh);
  base.walkingPaceMinKm = limitarNumero(parcial.walkingPaceMinKm, 3, 20, base.walkingPaceMinKm);
  base.directionsWording = ['verbose', 'brief', 'terse'].includes(parcial.directionsWording)
    ? parcial.directionsWording
    : 'verbose';
  base.markRevisits = parcial.markRevisits !== false;
  base.routeArrows = parcial.routeArrows !== false;
  base.showOverlapOrange = parcial.showOverlapOrange !== false;
  base.scaleBar = parcial.scaleBar !== false;
  base.coordDisplay = Boolean(parcial.coordDisplay);
  base.mixLivrePct = Math.round(limitarNumero(parcial.mixLivrePct, 0, 100, base.mixLivrePct));
  base.mixedAsPause = Boolean(parcial.mixedAsPause);

  if (parcial.statsVisible && typeof parcial.statsVisible === 'object') {
    for (const k of Object.keys(base.statsVisible)) {
      if (typeof parcial.statsVisible[k] === 'boolean') {
        base.statsVisible[k] = parcial.statsVisible[k];
      }
    }
  }
  if (parcial.colors && typeof parcial.colors === 'object') {
    for (const k of Object.keys(base.colors)) {
      base.colors[k] = sanitizarCor(parcial.colors[k], k === 'image' ? '' : CORES_PADRAO[k]);
    }
    if (parcial.colors.image === '') base.colors.image = '';
  }
  return base;
}

function persistir() {
  try {
    localStorage.setItem(CHAVE_STORAGE, JSON.stringify(atual));
  } catch {
    // Storage indisponível ou cheio.
  }
}

function notificar() {
  const snap = getSettings();
  for (const fn of ouvintes) fn(snap);
}

export function inicializarSettings() {
  let migrou = false;
  try {
    const bruto = localStorage.getItem(CHAVE_STORAGE);
    if (bruto) {
      const parsed = JSON.parse(bruto);
      if (parsed && typeof parsed === 'object' && parsed.followLinesMigrated !== true) {
        if (Number(parsed.followLines) === 2) {
          parsed.followLines = 3;
          migrou = true;
        }
        parsed.followLinesMigrated = true;
      }
      atual = mesclar(parsed);
    } else {
      atual = clonarPadrao();
    }
  } catch {
    atual = clonarPadrao();
  }
  if (migrou) persistir();
  setIdioma(atual.language);
  return getSettings();
}

export function getSettings() {
  return {
    ...atual,
    statsVisible: { ...atual.statsVisible },
    colors: { ...atual.colors },
  };
}

export function atualizarSettings(parcial) {
  const combinado = {
    ...atual,
    ...parcial,
    statsVisible: {
      ...atual.statsVisible,
      ...(parcial?.statsVisible || {}),
    },
    colors: {
      ...atual.colors,
      ...(parcial?.colors || {}),
    },
  };
  atual = mesclar(combinado);
  setIdioma(atual.language);
  persistir();
  notificar();
  return getSettings();
}

export function resetarSettings() {
  atual = clonarPadrao();
  setIdioma(atual.language);
  persistir();
  notificar();
  return getSettings();
}

export function inscreverSettings(fn) {
  if (typeof fn !== 'function') return () => {};
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

export function descreverFollowLines(nivel) {
  const n = Math.round(limitarNumero(nivel, 1, 3, 2));
  return t(`follow.desc${n}`);
}

/**
 * Converte a porcentagem unificada `Equilíbrio (Ruas ↔ Livre)` em parâmetros
 * geométricos para `Forma` e `Lápis`.
 * @param {number} pct
 */
export function paramsMixPorPct(pct) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  if (clamped <= 0) {
    return { minAirM: 40, minRatio: Infinity, maxStrayM: Infinity, maxSaltosRatio: 0 };
  }
  if (clamped >= 100) {
    return { minAirM: 0, minRatio: 1.0, maxStrayM: 0, maxSaltosRatio: 1 };
  }
  const f = clamped / 100;
  return {
    minAirM: clamped >= 95 ? 0 : 40,
    minRatio: Math.round((2.4 - f * 1.38) * 100) / 100,
    maxStrayM: Math.round(120 - f * 115),
    maxSaltosRatio: f,
  };
}

export function formatarDistanciaUnidade(km, units = atual.units, casas = 2) {
  const n = Number(km);
  if (!Number.isFinite(n)) return units === 'mi' ? '0.00 mi' : '0.00 km';
  if (units === 'mi') return `${(n * 0.621371).toFixed(casas)} mi`;
  return `${n.toFixed(casas)} km`;
}

export function formatarDistanciaCurta(metros, units = atual.units) {
  const m = Number(metros);
  if (!Number.isFinite(m) || m <= 0) return units === 'mi' ? '0 ft' : '0 m';
  if (units === 'mi') {
    const mi = m / 1609.344;
    return mi >= 0.2 ? `${mi.toFixed(mi >= 100 ? 0 : 1)} mi` : `${Math.round(m * 3.28084)} ft`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 100_000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

export function formatarElevacao(metros, units = atual.units) {
  const m = Math.round(Number(metros) || 0);
  if (units === 'mi') return `${Math.round(m * 3.28084)} ft`;
  return `${m} m`;
}

export function rumoCardinal(a, b) {
  const rad = Math.PI / 180;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const dLng = (b.lng - a.lng) * rad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const nomes = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(deg / 45) % 8;
  return { deg: Math.round(deg), cardinal: nomes[idx] };
}
