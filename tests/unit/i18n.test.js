import { beforeEach, describe, expect, it } from 'vitest';
import { PT_BR } from '../../public/js/core/locales/pt-BR.js';
import { EN } from '../../public/js/core/locales/en.js';
import {
  aplicarI18n,
  criarSvgBandeira,
  obterDicionario,
  registrarIdioma,
  setIdioma,
  t,
  tp,
} from '../../public/js/core/i18n.js';

describe('core/i18n modular extensível', () => {
  beforeEach(() => {
    setIdioma('pt-BR');
  });

  it('mantém paridade exata de chaves entre pt-BR (base) e en', () => {
    const chavesBase = Object.keys(PT_BR).sort();
    const chavesEn = Object.keys(EN).sort();
    expect(chavesEn).toEqual(chavesBase);
  });

  it('permite registrar idioma parcial com fallback automático para pt-BR', () => {
    registrarIdioma({
      code: 'es-test',
      label: 'Español (Test)',
      short: 'ES',
      mensagens: {
        'route.title': 'Ruta',
        'test.item.one': '{n} punto',
        'test.item.other': '{n} puntos',
      },
    });
    setIdioma('es-test');
    expect(obterDicionario('es-test')['route.title']).toBe('Ruta');
    expect(t('route.title')).toBe('Ruta');
    // Chave ausente cai em pt-BR automaticamente
    expect(t('dock.walking')).toBe(PT_BR['dock.walking']);
    // Chave inexistente devolve a própria chave
    expect(t('chave.inexistente')).toBe('chave.inexistente');
    // Pluralização via tp()
    expect(tp('test.item', 1)).toBe('1 punto');
    expect(tp('test.item', 4)).toBe('4 puntos');
    // Bandeira neutra de fallback usa código curto
    const flag = criarSvgBandeira('es-test');
    expect(flag.textContent).toContain('ES');
  });

  it('aplica traduções em data-i18n*, placeholders, títulos e aria-label', () => {
    setIdioma('en');
    document.body.innerHTML =
      '<span data-i18n="menu.points"></span><input data-i18n-placeholder="search.placeholder" /><button id="btn-idioma"></button>';
    aplicarI18n(document);
    expect(document.querySelector('span').textContent).toBe('Points');
    expect(document.querySelector('input').getAttribute('placeholder')).toBe(
      'Search a city or street…',
    );
    expect(document.getElementById('btn-idioma').getAttribute('aria-label')).toContain('English');
  });
});
