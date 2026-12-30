import { describe, expect, it } from 'vitest';
import { extrairContornoBinario } from '../../public/js/core/image-tracer.js';

describe('core/image-tracer', () => {
  it('extrai contorno normalizado [0, 1] de um quadrado escuro em fundo branco', () => {
    const w = 10;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);

    for (let y = 2; y <= 7; y += 1) {
      for (let x = 2; x <= 7; x += 1) {
        const i = (y * w + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }

    const forma = extrairContornoBinario(data, w, h, { limiar: 128, maxPontos: 24 });
    expect(forma).not.toBeNull();
    expect(forma.type).toBe('polygon');
    expect(forma.closed).toBe(true);
    expect(forma.bounds).toEqual({
      minX: 2,
      minY: 2,
      maxX: 7,
      maxY: 7,
      largura: w,
      altura: h,
    });
    expect(forma.points.length).toBeGreaterThan(4);
    for (const [x, y] of forma.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it('retorna null para imagem vazia/branca', () => {
    const data = new Uint8ClampedArray(6 * 6 * 4).fill(255);
    expect(extrairContornoBinario(data, 6, 6)).toBeNull();
  });
});
