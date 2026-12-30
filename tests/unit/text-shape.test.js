import { describe, expect, it } from 'vitest';
import { criarFormaTexto } from '../../public/js/core/text-shape.js';

describe('text-shape (Hershey single-stroke)', () => {
  it('gera polilinha normalizada em [0, 1] para texto válido', () => {
    const forma = criarFormaTexto('2026');
    expect(forma).not.toBeNull();
    expect(forma.name).toBe('2026');
    expect(forma.type).toBe('polyline');
    expect(forma.closed).toBe(false);
    expect(forma.points.length).toBeGreaterThan(8);
    for (const [x, y] of forma.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it('normaliza acentos e caracteres inválidos', () => {
    const forma = criarFormaTexto('olá!');
    expect(forma).not.toBeNull();
    expect(forma.name).toBe('OLA!');
  });

  it('retorna null para texto vazio ou apenas símbolos não suportados', () => {
    expect(criarFormaTexto('')).toBeNull();
    expect(criarFormaTexto('   ')).toBeNull();
    expect(criarFormaTexto('@@@')).toBeNull();
  });

  it('gera estilos script, hand e outline com espaçamento configurável', () => {
    const script = criarFormaTexto('LOVE', { estilo: 'script', espacamento: 0.1 });
    const hand = criarFormaTexto('LOVE', { estilo: 'hand', espacamento: 0.4 });
    const outline = criarFormaTexto('HI', { estilo: 'outline', espacamento: 0.2 });

    expect(script.id).toBe('texto-script-love');
    expect(script.points.length).toBeGreaterThan(criarFormaTexto('LOVE').points.length);
    expect(hand.id).toBe('texto-hand-love');
    expect(outline.id).toBe('texto-outline-hi');
    expect(outline.points.length).toBeGreaterThan(criarFormaTexto('HI').points.length);

    const block = criarFormaTexto('2026', { estilo: 'block' });
    const grid = criarFormaTexto('2025', { estilo: 'grid' });
    expect(block.id).toBe('texto-block-2026');
    expect(block.points.length).toBeGreaterThan(criarFormaTexto('2026').points.length);
    expect(grid.id).toBe('texto-grid-2025');
    expect(grid.tension).toBe(0);
    expect(grid.points.length).toBeGreaterThanOrEqual(50);
    expect(grid.points.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)).toBe(true);
  });
});
