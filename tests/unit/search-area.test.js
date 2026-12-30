import { describe, expect, it } from 'vitest';
import {
  amostrarCentrosMascara,
  aplicarPincelMascara,
  coberturaNaMascara,
  contarCelulasAtivas,
  criarMascaraArea,
  pontoPermitidoNaMascara,
  retangulosFundidosMascara,
} from '../../public/js/map/search-area.js';

describe('map/search-area', () => {
  const bbox = { minLat: -32.06, maxLat: -32.02, minLng: -52.16, maxLng: -52.1 };

  it('preenche bbox inteiro quando não há ruas e recorta por ruas quando disponíveis', () => {
    const cheia = criarMascaraArea(bbox, { cols: 10, rows: 10 });
    expect(contarCelulasAtivas(cheia)).toBe(100);
    expect(cheia.recortadaPorRuas).toBe(false);

    const ruas = [
      {
        coords: [
          [-32.05, -52.15],
          [-32.049, -52.148],
        ],
      },
    ];
    const recortada = criarMascaraArea(bbox, { cols: 10, rows: 10, ruas });
    expect(recortada.recortadaPorRuas).toBe(true);
    expect(contarCelulasAtivas(recortada)).toBeLessThan(10);
    expect(pontoPermitidoNaMascara(recortada, [-32.05, -52.15])).toBe(true);
    // Ponto distante (água/vazio) fica excluído
    expect(pontoPermitidoNaMascara(recortada, [-32.022, -52.102])).toBe(false);
  });

  it('borracha apaga células e pincel restaura, atualizando cobertura e run-length', () => {
    const mascara = criarMascaraArea(bbox, { cols: 12, rows: 8 });
    const antes = contarCelulasAtivas(mascara);
    const centro = { lat: -32.04, lng: -52.13 };

    const apagadas = aplicarPincelMascara(mascara, centro, 800, false);
    expect(apagadas).toBeGreaterThan(0);
    expect(contarCelulasAtivas(mascara)).toBe(antes - apagadas);
    expect(pontoPermitidoNaMascara(mascara, centro)).toBe(false);
    expect(coberturaNaMascara(mascara, [centro, [-32.059, -52.159]])).toBeCloseTo(0.5, 2);

    const restauradas = aplicarPincelMascara(mascara, centro, 800, true);
    expect(restauradas).toBe(apagadas);
    expect(contarCelulasAtivas(mascara)).toBe(antes);

    // Run-length funde todas as colunas de cada linha em 1 retângulo por linha
    expect(retangulosFundidosMascara(mascara)).toHaveLength(8);
  });

  it('amostra centros internos respeitando a área ativa', () => {
    const mascara = criarMascaraArea(bbox, { cols: 10, rows: 10 });
    // Apaga metade esquerda (água simulada)
    aplicarPincelMascara(mascara, { lat: -32.04, lng: -52.155 }, 2500, false);
    const centros = amostrarCentrosMascara(mascara, 5);
    expect(centros.length).toBeGreaterThan(0);
    for (const c of centros) {
      expect(pontoPermitidoNaMascara(mascara, c)).toBe(true);
    }
  });
});
