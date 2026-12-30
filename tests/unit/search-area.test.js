import { describe, expect, it } from 'vitest';
import {
  amostrarCentrosMascara,
  aplicarPincelMascara,
  aplicarSegmentoPincelMascara,
  coberturaNaMascara,
  coberturaSegmentosNaMascara,
  codificarMascaraRle,
  contarCelulasAtivas,
  criarMascaraArea,
  decodificarMascaraRle,
  ehCorAguaOsm,
  inundarComponenteConectado,
  pontoPermitidoNaMascara,
} from '../../public/js/map/search-area.js';

describe('map/search-area (raster suave)', () => {
  const bbox = { minLat: -32.06, maxLat: -32.02, minLng: -52.16, maxLng: -52.1 };

  it('preenche em alta resolução e recorta segmentos de ruas em cápsula suave', () => {
    const cheia = criarMascaraArea(bbox);
    expect(cheia.cols).toBe(512);
    expect(cheia.rows).toBeGreaterThanOrEqual(160);
    expect(contarCelulasAtivas(cheia)).toBe(cheia.cols * cheia.rows);
    expect(cheia.origem).toBe('viewport');

    const ruas = [
      {
        coords: [
          [-32.05, -52.15],
          [-32.04, -52.12],
        ],
      },
    ];
    const recortada = criarMascaraArea(bbox, { cols: 60, rows: 40, ruas, raioRuaM: 180 });
    expect(recortada.recortadaPorRuas).toBe(true);
    expect(recortada.origem).toBe('roads');
    // Ponto intermediário do segmento (não apenas vértices) também fica ativo
    expect(pontoPermitidoNaMascara(recortada, [-32.045, -52.135])).toBe(true);
    // Ponto distante (água/vazio) fica excluído
    expect(pontoPermitidoNaMascara(recortada, [-32.022, -52.102])).toBe(false);
  });

  it('classifica água OSM Carto e isola a península conectada via flood-fill', () => {
    expect(ehCorAguaOsm(170, 211, 223)).toBe(true); // #aad3df
    expect(ehCorAguaOsm(108, 155, 199)).toBe(true); // balsa tracejada
    expect(ehCorAguaOsm(242, 239, 233)).toBe(false); // terra urbana #f2efe9
    expect(ehCorAguaOsm(205, 235, 176)).toBe(false); // parque #cdebb0
    expect(ehCorAguaOsm(255, 255, 255)).toBe(false); // rua

    const mascara = criarMascaraArea(bbox, { cols: 20, rows: 10 });
    // Separa uma ilha à direita por um canal vertical de água
    for (let r = 0; r < 10; r += 1) {
      mascara.ativas[r * 20 + 12] = 0;
      mascara.ativas[r * 20 + 13] = 0;
    }
    inundarComponenteConectado(mascara, { lat: -32.04, lng: -52.145 });
    expect(pontoPermitidoNaMascara(mascara, [-32.04, -52.145])).toBe(true);
    expect(pontoPermitidoNaMascara(mascara, [-32.04, -52.105])).toBe(false);
  });

  it('traço contínuo de borracha/pincel apaga e repinta sem furos', () => {
    const mascara = criarMascaraArea(bbox, { cols: 40, rows: 30 });
    const antes = contarCelulasAtivas(mascara);
    const a = { lat: -32.04, lng: -52.15 };
    const b = { lat: -32.04, lng: -52.11 };
    const meio = { lat: -32.04, lng: -52.13 };

    const resErase = aplicarSegmentoPincelMascara(mascara, a, b, 300, false);
    expect(resErase.alteradas).toBeGreaterThan(0);
    expect(resErase.dirty).not.toBeNull();
    expect(pontoPermitidoNaMascara(mascara, meio)).toBe(false);
    expect(coberturaNaMascara(mascara, [meio, [-32.058, -52.158]])).toBeCloseTo(0.5, 2);

    const resPaint = aplicarSegmentoPincelMascara(mascara, a, b, 300, true);
    expect(resPaint.alteradas).toBe(resErase.alteradas);
    expect(contarCelulasAtivas(mascara)).toBe(antes);
  });

  it('amostra centros internos respeitando a área ativa', () => {
    const mascara = criarMascaraArea(bbox, { cols: 40, rows: 40 });
    aplicarPincelMascara(mascara, { lat: -32.04, lng: -52.155 }, 2500, false);
    const centros = amostrarCentrosMascara(mascara, 5);
    expect(centros.length).toBeGreaterThan(0);
    for (const c of centros) {
      expect(pontoPermitidoNaMascara(mascara, c)).toBe(true);
    }
  });

  it('coberturaSegmentosNaMascara detecta aresta cruzando água e raioFormaM evita faixas estreitas', () => {
    const mascara = criarMascaraArea(bbox, { cols: 40, rows: 30 });
    // Canal vertical de água no meio
    for (let r = 0; r < 30; r += 1) {
      for (let c = 18; c <= 22; c += 1) mascara.ativas[r * 40 + c] = 0;
    }
    // Ambos os vértices estão em terra, mas a aresta cruza o canal
    const cov = coberturaSegmentosNaMascara(mascara, [
      [-32.04, -52.145],
      [-32.04, -52.115],
    ]);
    expect(cov).toBeLessThan(0.95);

    // Apaga lado direito deixando apenas uma faixa estreita; lado esquerdo cabe o disco inteiro
    for (let r = 0; r < 30; r += 1) {
      for (let c = 25; c < 40; c += 1) mascara.ativas[r * 40 + c] = 0;
    }
    const centros = amostrarCentrosMascara(mascara, 3, 450);
    expect(centros.length).toBeGreaterThan(0);
    expect(centros[0].lng).toBeLessThan(-52.133);
  });

  it('codificarMascaraRle / decodificarMascaraRle preservam a máscara exatamente', () => {
    const mascara = criarMascaraArea(bbox, { cols: 24, rows: 16 });
    aplicarPincelMascara(mascara, { lat: -32.04, lng: -52.13 }, 700, false);
    const rle = codificarMascaraRle(mascara);
    expect(typeof rle).toBe('string');
    const restaurada = decodificarMascaraRle(rle);
    expect(restaurada).not.toBeNull();
    expect(restaurada.cols).toBe(24);
    expect(restaurada.rows).toBe(16);
    expect(Array.from(restaurada.ativas)).toEqual(Array.from(mascara.ativas));
  });
});
