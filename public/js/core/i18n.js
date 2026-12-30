/**
 * @file core/i18n.js
 * @description Motor leve e extensível de internacionalização zero-build.
 * - `locales/pt-BR.js` é a única base canônica de chaves.
 * - Novos idiomas são adicionados registrando um arquivo `locales/<code>.js`
 *   (mesmo parcial!): qualquer chave ausente cai automaticamente em `pt-BR`.
 * - Bandeiras circulares inline em SVG (zero emojis, zero CDN, 100% CSP).
 */

import { PT_BR } from './locales/pt-BR.js';
import { EN } from './locales/en.js';

export const IDIOMA_PADRAO = 'pt-BR';

const REGISTRO = new Map();

/**
 * Registra um novo idioma no motor sem alterar componentes da UI.
 * @param {{code:string, label:string, short:string, mensagens:Record<string,string>}} def
 */
export function registrarIdioma({ code, label, short, mensagens }) {
  if (!code || !mensagens || typeof mensagens !== 'object') return;
  REGISTRO.set(code, {
    code,
    label: label || code,
    short: short || code.slice(0, 2).toUpperCase(),
    mensagens: Object.freeze({ ...mensagens }),
  });
}

registrarIdioma({
  code: 'pt-BR',
  label: 'Português (Brasil)',
  short: 'PT',
  mensagens: PT_BR,
});

registrarIdioma({
  code: 'en',
  label: 'English (US)',
  short: 'EN',
  mensagens: EN,
});

export function listarIdiomas() {
  return Array.from(REGISTRO.values()).map(({ code, label, short }) =>
    Object.freeze({ code, label, short }),
  );
}

// Export estático preservado para compatibilidade com consumers atuais.
export const IDIOMAS = Object.freeze(listarIdiomas());

export function obterDicionario(code = IDIOMA_PADRAO) {
  return REGISTRO.get(code)?.mensagens ?? PT_BR;
}

let idiomaAtual = IDIOMA_PADRAO;

export function normalizarIdioma(code) {
  return REGISTRO.has(code) ? code : IDIOMA_PADRAO;
}

export function getIdioma() {
  return idiomaAtual;
}

export function setIdioma(code) {
  idiomaAtual = normalizarIdioma(code);
  return idiomaAtual;
}

export function obterInfoIdioma(code = idiomaAtual) {
  const norm = normalizarIdioma(code);
  const item = REGISTRO.get(norm) ?? REGISTRO.get(IDIOMA_PADRAO);
  return { code: item.code, label: item.label, short: item.short };
}

/**
 * Traduz uma chave com interpolação `{var}` e fallback `atual → pt-BR → chave`.
 * @param {string} chave
 * @param {Record<string, string|number>|null} [vars]
 * @param {string} [lang]
 * @returns {string}
 */
export function t(chave, vars = null, lang = idiomaAtual) {
  const dic = obterDicionario(normalizarIdioma(lang));
  let texto = dic[chave] ?? PT_BR[chave] ?? chave;
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      texto = texto.replaceAll(`{${k}}`, String(v));
    }
  }
  return texto;
}

/**
 * Auxiliar simples de pluralização (`chaveBase.one` vs `chaveBase.other`).
 */
export function tp(chaveBase, count, vars = {}, lang = idiomaAtual) {
  const sufixo = Number(count) === 1 ? 'one' : 'other';
  return t(`${chaveBase}.${sufixo}`, { n: count, ...vars }, lang);
}

function elSvg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/**
 * Gera uma bandeira circular vetorial inline (zero emojis, zero imagem externa).
 * @param {string} code
 * @param {string} [cls='bandeira-svg']
 * @returns {SVGSVGElement}
 */
export function criarSvgBandeira(code, cls = 'bandeira-svg') {
  const norm = normalizarIdioma(code);
  const clipId = `clip-flag-${norm.replace(/[^a-z0-9]/gi, '')}-${Math.random().toString(36).slice(2, 7)}`;
  const svg = elSvg('svg', { viewBox: '0 0 24 24', class: cls, 'aria-hidden': 'true' });
  const defs = elSvg('defs');
  const clip = elSvg('clipPath', { id: clipId });
  clip.appendChild(elSvg('circle', { cx: 12, cy: 12, r: 11.5 }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  const g = elSvg('g', { 'clip-path': `url(#${clipId})` });
  if (norm === 'pt-BR') {
    g.appendChild(elSvg('rect', { width: 24, height: 24, fill: '#009b3a' }));
    g.appendChild(elSvg('polygon', { points: '12,3.5 21.5,12 12,20.5 2.5,12', fill: '#fedf00' }));
    g.appendChild(elSvg('circle', { cx: 12, cy: 12, r: 4.7, fill: '#002776' }));
    g.appendChild(
      elSvg('path', {
        d: 'M7.5 11.2 Q12 9.8 16.5 12.6',
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 1.25,
      }),
    );
  } else if (norm === 'en') {
    g.appendChild(elSvg('rect', { width: 24, height: 24, fill: '#ffffff' }));
    for (let i = 0; i < 7; i += 1) {
      g.appendChild(elSvg('rect', { x: 0, y: i * 3.43, width: 24, height: 1.72, fill: '#b22234' }));
    }
    g.appendChild(elSvg('rect', { x: 0, y: 0, width: 12, height: 12, fill: '#3c3b6e' }));
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        g.appendChild(
          elSvg('circle', { cx: 2.2 + c * 3.6, cy: 2.4 + r * 3.6, r: 0.75, fill: '#ffffff' }),
        );
      }
    }
  } else {
    // Fallback neutro com código do idioma para futuros pacotes registrados dinamicamente.
    g.appendChild(elSvg('rect', { width: 24, height: 24, fill: '#121716' }));
    const txt = elSvg('text', {
      x: 12,
      y: 15.5,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-size': 9,
      'font-weight': 700,
    });
    txt.textContent = obterInfoIdioma(norm).short;
    g.appendChild(txt);
  }
  svg.appendChild(g);
  svg.appendChild(
    elSvg('circle', {
      cx: 12,
      cy: 12,
      r: 11.5,
      fill: 'none',
      stroke: 'rgba(18,23,22,0.16)',
      'stroke-width': 0.8,
    }),
  );
  return svg;
}

/**
 * Aplica o idioma ativo em todos os nós anotados com `data-i18n*`.
 * @param {ParentNode} [root=document]
 */
export function aplicarI18n(root = document) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = idiomaAtual;
  }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = t(el.dataset.i18n);
    if (val) el.textContent = val;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.dataset.i18nTitle));
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  });

  const btnIdioma = root.getElementById?.('btn-idioma') ?? document.getElementById('btn-idioma');
  if (btnIdioma) {
    const info = obterInfoIdioma(idiomaAtual);
    btnIdioma.replaceChildren(criarSvgBandeira(info.code, 'bandeira-svg'));
    btnIdioma.title = info.label;
    btnIdioma.setAttribute('aria-label', `${t('top.lang_aria')}: ${info.label}`);
  }
}
