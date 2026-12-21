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
});
