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

  it("descarta marca d'água isolada e mantém contorno externo limpo sem buracos", () => {
    const w = 24;
    const h = 24;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);

    const pintar = (x, y) => {
      const i = (y * w + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    };

    // Silhueta principal 10x10 (x: 2..11, y: 2..11) com buraco interno (6..7, 6..7)
    for (let y = 2; y <= 11; y += 1) {
      for (let x = 2; x <= 11; x += 1) {
        if (x >= 6 && x <= 7 && y >= 6 && y <= 7) continue;
        pintar(x, y);
      }
    }
    // Marca d'água isolada 2x2 no canto inferior direito (x: 20..21, y: 20..21)
    for (let y = 20; y <= 21; y += 1) {
      for (let x = 20; x <= 21; x += 1) pintar(x, y);
    }

    const forma = extrairContornoBinario(data, w, h, { limiar: 128, maxPontos: 24 });
    expect(forma).not.toBeNull();
    // Bounds devem cobrir somente o corpo principal (2..11), ignorando a marca d'água (20..21)
    expect(forma.bounds.maxX).toBeLessThanOrEqual(11);
    expect(forma.bounds.maxY).toBeLessThanOrEqual(11);
    expect(forma.bounds.minX).toBe(2);
    expect(forma.bounds.minY).toBe(2);
    // Deve fechar no mesmo vértice inicial sem pontos soltos do buraco interno
    expect(forma.points[0]).toEqual(forma.points[forma.points.length - 1]);
  });
});
