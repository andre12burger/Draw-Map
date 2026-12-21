import { describe, expect, it } from 'vitest';
import { importarFormaSvg } from '../../public/js/core/svg-parser.js';

describe('core/svg-parser', () => {
  it('importa polygon SVG normalizado em [0, 1]', () => {
    const svg = '<svg><polygon points="10,10 90,10 50,90" /></svg>';
    const forma = importarFormaSvg(svg, 'tri.svg');
    expect(forma).not.toBeNull();
    expect(forma.closed).toBe(true);
    expect(forma.points.length).toBeGreaterThanOrEqual(4);
    for (const [x, y] of forma.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it('importa path SVG com M/L/Z', () => {
    const svg = '<svg><path d="M 0 0 L 100 0 L 100 100 L 0 100 Z" /></svg>';
    const forma = importarFormaSvg(svg);
    expect(forma).not.toBeNull();
    expect(forma.type).toBe('polygon');
    expect(forma.closed).toBe(true);
  });

  it('retorna null para SVG vazio ou inválido', () => {
    expect(importarFormaSvg('<svg></svg>')).toBeNull();
    expect(importarFormaSvg('')).toBeNull();
  });
});
