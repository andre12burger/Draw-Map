import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/services/api.js', () => ({
  buscarRota: vi.fn(),
  buscarRotaLote: vi.fn(),
  obterPerfilRotaApi: vi.fn(() => 'foot'),
  obterPontoRua: vi.fn(),
  rotearPontos: vi.fn(),
}));

vi.mock('../../public/js/ui/toast.js', () => ({
  mostrarToast: vi.fn(),
}));

const mockRuasLocais = vi.fn(() => []);
vi.mock('../../public/js/map/layers.js', () => ({
  obterRuasLocais: () => mockRuasLocais(),
  obterGrafoLocal: () => null,
  rotearLocalSeCoberto: () => null,
  carregarRuasSilencioso: vi.fn(async () => mockRuasLocais()),
}));

import {
  abrirEstudioForma,
  ajustarForma,
  alinharFormaAGrade,
  aplicarFormaPersonalizada,
  aplicarTextoComoForma,
  atualizarAlvo,
  calcularBboxBusca,
  calcularMaxSnapDistM,
  calcularWaypointsDaForma,
  definirMixLivre,
  definirModoMisto,
  extrairSegmentosMistos,
  fecharEstudioForma,
  inicializarEstudioForma,
  limparCacheSpots,
  perimetroDaForma,
  preRanqueadorSpots,
  restringirCentroAoBbox,
  selecionarForma,
  usarRotaAtual,
} from '../../public/js/map/shape-studio.js';
import { getForma, limparFormas } from '../../public/js/map/shapes.js';
import { getMap } from '../../public/js/map/map.js';
import { rotearPontos } from '../../public/js/services/api.js';
import { getEstado, resetarEstado } from '../../public/js/core/state.js';

const CENTRO = { lat: -32.03, lng: -52.1 };

/** Rota fictícia: devolve os próprios waypoints como geometria encaixada. */
function rotaDosWaypoints(pontos) {
  return pontos.map(({ lat, lng }) => [lat, lng, 0]);
}

function painelForma() {
  return document.getElementById('painel-forma');
}

function camadaRota() {
  let encontrada = null;
  getMap().eachLayer((camada) => {
    if (camada.options?.className === 'rota-forma') encontrada = camada;
  });
  return encontrada;
}

function alca(titulo) {
  let encontrada = null;
  getMap().eachLayer((camada) => {
    if (camada.options?.title === titulo) encontrada = camada;
  });
  return encontrada;
}

describe('map/shape-studio — Auto-Fit e “Use this route”', () => {
  beforeAll(async () => {
    const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    const corpo = html.match(/<body>([\s\S]*)<\/body>/i)?.[1] ?? '';
    document.body.innerHTML = corpo.replace(/<script[\s\S]*?<\/script>/gi, '');

    const leaflet = await import('leaflet');
    globalThis.L = leaflet.default ?? leaflet;
    globalThis.L.Browser.svg = true;
    getMap().setView([CENTRO.lat, CENTRO.lng], 15);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    resetarEstado();
    limparFormas();
    limparCacheSpots();
    mockRuasLocais.mockReset();
    mockRuasLocais.mockReturnValue([]);
    rotearPontos.mockReset();
    rotearPontos.mockImplementation(async (pontos) => rotaDosWaypoints(pontos));
    inicializarEstudioForma();
  });

  afterEach(() => {
    fecharEstudioForma();
    vi.useRealTimers();
  });

  it('amostra no máximo 25 waypoints e fecha o laço da forma', () => {
    abrirEstudioForma();
    const forma = getForma('forma-ativa');

    expect(forma).not.toBeNull();

    const waypoints = calcularWaypointsDaForma(forma);

    expect(waypoints.length).toBeGreaterThanOrEqual(6);
    expect(waypoints.length).toBeLessThanOrEqual(25);
    expect(waypoints[0]).toEqual(waypoints[waypoints.length - 1]);
    expect(perimetroDaForma(forma)).toBeGreaterThan(0);
    expect(painelForma().hidden).toBe(false);
    expect(document.getElementById('painel-rota').hidden).toBe(true);
  });

  it('envia os waypoints ao motor de rotas e habilita “Use this route”', async () => {
    abrirEstudioForma();

    const rota = await ajustarForma();

    expect(rota).not.toBeNull();
    expect(rotearPontos).toHaveBeenCalledTimes(1);

    const [pontos, opcoes] = rotearPontos.mock.calls[0];
    expect(pontos.length).toBeLessThanOrEqual(25);
    expect(pontos.length).toBeGreaterThanOrEqual(6);
    expect(opcoes.perfil).toBe('foot');

    expect(document.getElementById('btn-usar-rota').disabled).toBe(false);
    expect(document.getElementById('forma-distancia').textContent).toMatch(/km$/);
    expect(painelForma().dataset.estado).toBe('pronto');
  });

  it('usa o perfil configurado no estado (Walking → foot)', async () => {
    abrirEstudioForma();
    const { atualizarEstado } = await import('../../public/js/core/state.js');
    atualizarEstado({ perfilUi: 'foot', perfilRota: 'foot' }, { registrarHistorico: false });

    await ajustarForma();

    expect(rotearPontos.mock.calls.at(-1)[1].perfil).toBe('foot');
  });

  it('redimensiona o molde quando a distância alvo muda', () => {
    abrirEstudioForma();
    const antes = getForma('forma-ativa');
    const alvoMetade = perimetroDaForma(antes) / 1000 / 2;

    atualizarAlvo(alvoMetade);

    const depois = getForma('forma-ativa');
    expect(depois.size).toBeLessThan(antes.size);
    expect(depois.size).toBeGreaterThan(antes.size * 0.4);
    expect(depois.size).toBeLessThan(antes.size * 0.6);
  });

  it('troca a forma mantendo o centro', () => {
    abrirEstudioForma();
    const antes = getForma('forma-ativa');

    selecionarForma('hexagono');

    const depois = getForma('forma-ativa');
    expect(depois.shape.id).toBe('poligono');
    expect(depois.center.lat).toBeCloseTo(antes.center.lat, 6);
    expect(depois.center.lng).toBeCloseTo(antes.center.lng, 6);
  });

  it('esconde a rota durante o arrasto e só recalcula no dragend', async () => {
    abrirEstudioForma();
    await ajustarForma();
    expect(camadaRota()).not.toBeNull();

    const chamadas = rotearPontos.mock.calls.length;
    const marcador = alca('Mover forma');
    const inicial = marcador.getLatLng();

    marcador.fire('dragstart');
    expect(camadaRota()).toBeNull();
    expect(painelForma().dataset.estado).toBe('ajustando');
    expect(painelForma().classList.contains('calculando')).toBe(true);
    expect(painelForma().getAttribute('aria-busy')).toBe('true');
    expect(document.getElementById('btn-usar-rota').disabled).toBe(true);
    expect(rotearPontos).toHaveBeenCalledTimes(chamadas);

    marcador.setLatLng([inicial.lat + 0.001, inicial.lng + 0.001]);
    marcador.fire('drag');
    expect(rotearPontos).toHaveBeenCalledTimes(chamadas);

    marcador.fire('dragend');
    vi.advanceTimersByTime(60);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    expect(rotearPontos).toHaveBeenCalledTimes(chamadas + 1);
    expect(camadaRota()).not.toBeNull();
    expect(painelForma().dataset.estado).toBe('pronto');
    expect(painelForma().getAttribute('aria-busy')).toBe('false');
    expect(document.getElementById('btn-usar-rota').disabled).toBe(false);
  });

  it('“Use this route” injeta a rota no desenho e destrói o molde', async () => {
    const aoSair = vi.fn();
    inicializarEstudioForma({ aoSairDoModo: aoSair });
    abrirEstudioForma();
    const rota = await ajustarForma();

    const incorporada = await usarRotaAtual();

    expect(incorporada).toBe(true);
    expect(aoSair).toHaveBeenCalledTimes(1);

    const estado = getEstado();
    expect(estado.coordenadasNiveis.length).toBeGreaterThanOrEqual(6);
    const totalVertices =
      estado.segmentosRota[0].length +
      estado.segmentosRota.slice(1).reduce((soma, seg) => soma + seg.length - 1, 0);
    expect(totalVertices).toBe(rota.length);
    expect(estado.modosTraco.every((m) => m === 'rua')).toBe(true);
    expect(estado.distanciaTotal).toBeGreaterThan(0);

    expect(getForma('forma-ativa')).toBeNull();
    expect(painelForma().hidden).toBe(true);
    expect(document.getElementById('painel-rota').hidden).toBe(false);
  });

  it('preserva mais de 25 vértices em texto multi-letra para não deformar as letras', () => {
    abrirEstudioForma();
    const ok = aplicarTextoComoForma('2026');
    expect(ok).toBe(true);

    const forma = getForma('forma-ativa');
    const waypoints = calcularWaypointsDaForma(forma);
    expect(waypoints.length).toBeGreaterThan(25);
    expect(waypoints.length).toBeLessThanOrEqual(60);
  });

  it('alinha automaticamente na criação e via alinharFormaAGrade à grade viária (~26°–27°)', async () => {
    const lat0 = -32.0413;
    const lng0 = -52.1145;
    const rad = (26.5 * Math.PI) / 180;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    mockRuasLocais.mockReturnValue([
      {
        coords: [
          [lat0, lng0],
          [lat0 + (Math.sin(rad) * 250) / 111320, lng0 + (Math.cos(rad) * 250) / kx],
        ],
      },
    ]);

    abrirEstudioForma();
    const criada = getForma('forma-ativa');
    expect(criada.rotation).toBeGreaterThanOrEqual(25);
    expect(criada.rotation).toBeLessThanOrEqual(28);

    const angulo = await alinharFormaAGrade();
    expect(angulo).toBeGreaterThanOrEqual(25);
    expect(angulo).toBeLessThanOrEqual(28);
    expect(getForma('forma-ativa').rotation).toBe(angulo);
  });

  it('aplicarFormaPersonalizada ativa a forma enviada em vez da estrela padrão', () => {
    const formaCustom = {
      id: 'svg-custom-triangulo',
      name: 'Custom Triangle',
      type: 'polygon',
      closed: true,
      aspectRatio: 1,
      points: [
        [0.5, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
        [0.5, 0.1],
      ],
    };

    const ok = aplicarFormaPersonalizada(formaCustom, 'Custom imported');
    expect(ok).toBe(true);
    abrirEstudioForma();

    const ativa = getForma('forma-ativa');
    expect(ativa).not.toBeNull();
    expect(ativa.shape.id).toBe('svg-custom-triangulo');
    expect(document.getElementById('forma-resumo').textContent).toContain('Custom Triangle');
  });

  it('extrairSegmentosMistos converte desvios longos (>=2.2x) em saltos pausa ancorados em ruas', () => {
    const wps = [
      [-32.04, -52.12],
      [-32.04, -52.118],
    ];
    const rotaDesvio = [
      [-32.04, -52.12, 0],
      [-32.038, -52.12, 0],
      [-32.038, -52.118, 0],
      [-32.04, -52.118, 0],
    ];
    const misto = extrairSegmentosMistos(wps, rotaDesvio);
    expect(misto.modos).toEqual(['pausa']);
    expect(misto.pontos).toHaveLength(2);
    expect(misto.pontos[0]).toEqual(rotaDesvio[0]);
    expect(misto.pontos[1]).toEqual(rotaDesvio[3]);
    expect(misto.totalPausas).toBe(1);
  });

  it('definirModoMisto redesenha preview tracejado em pausa e atualiza distância ativa', async () => {
    abrirEstudioForma();
    rotearPontos.mockImplementationOnce(async (pontos) => {
      const saida = [];
      for (let i = 0; i < pontos.length - 1; i += 1) {
        const a = pontos[i];
        const b = pontos[i + 1];
        saida.push([a.lat, a.lng, 0]);
        if (i === 0) {
          // Desvio longo >= 1.55x na primeira perna
          saida.push([a.lat + 0.004, a.lng, 0]);
          saida.push([b.lat + 0.004, b.lng, 0]);
        }
      }
      const ult = pontos[pontos.length - 1];
      saida.push([ult.lat, ult.lng, 0]);
      return saida;
    });

    await ajustarForma();
    const distAntes = document.getElementById('forma-distancia').textContent;

    definirModoMisto(true, { minRatio: 1.2, tipoSalto: 'pausa' });
    const distDepois = document.getElementById('forma-distancia').textContent;
    const statusTexto = document.getElementById('forma-status').textContent;

    expect(distDepois).not.toBe(distAntes);
    expect(statusTexto).toContain('Pause jump');
    let achouPausa = false;
    getMap().eachLayer((l) => {
      if (l.options?.className?.includes('rota-forma--pausa')) achouPausa = true;
    });
    expect(achouPausa).toBe(true);

    // Padrão 'livre' desenha salto reto vermelho tracejado e mantém distância reta ativa
    definirModoMisto(true, { minRatio: 1.2, tipoSalto: 'livre' });
    let achouLivre = false;
    getMap().eachLayer((l) => {
      if (l.options?.className?.includes('rota-forma--livre')) achouLivre = true;
    });
    expect(achouLivre).toBe(true);

    // Slider contínuo 0% (Ruas) <-> 100% (Livre)
    definirMixLivre(100, { tipoSalto: 'livre' });
    expect(document.getElementById('rotulo-mixed-pct').textContent).toBe('100% · Livre');
    expect(document.getElementById('input-mixed-slider').value).toBe('100');
    definirMixLivre(0);
    expect(document.getElementById('rotulo-mixed-pct').textContent).toBe('0% · Ruas');
    expect(document.getElementById('input-mixed-slider').value).toBe('0');
  });

  it('calcularBboxBusca limita área em 0.50° e restringirCentroAoBbox contém candidatos', () => {
    const centro = { lat: -32.04, lng: -52.12 };
    const tight = calcularBboxBusca(centro, 1000, 'tight');
    const wide = calcularBboxBusca(centro, 1000, 'wide');
    expect(wide.maxLat - wide.minLat).toBeGreaterThan(tight.maxLat - tight.minLat);

    // Viewport gigante é limitado defensivamente em 0.50° por eixo
    const huge = {
      getSouth: () => -35,
      getNorth: () => -29,
      getWest: () => -56,
      getEast: () => -48,
    };
    const vp = calcularBboxBusca(centro, 1000, 'viewport', huge);
    expect(vp.maxLat - vp.minLat).toBeCloseTo(0.5, 4);
    expect(vp.maxLng - vp.minLng).toBeCloseTo(0.5, 4);

    const clamped = restringirCentroAoBbox({ lat: -31, lng: -53 }, tight);
    expect(clamped.lat).toBeCloseTo(tight.maxLat, 6);
    expect(clamped.lng).toBeCloseTo(tight.minLng, 6);
  });

  it('extrairSegmentosMistos classifica corridor same/widened/skipped', () => {
    const wps = [
      [-32.04, -52.12],
      [-32.04, -52.118],
      [-32.04, -52.116],
      [-32.04, -52.114],
    ];
    const rota = [
      [-32.04, -52.12, 0],
      [-32.04, -52.118, 0], // aresta 0: reta exata -> same
      [-32.04027, -52.117, 0], // aresta 1: leve desvio ~30m -> widened
      [-32.04, -52.116, 0],
      [-32.0412, -52.115, 0], // aresta 2: desvio grande >35m -> skipped
      [-32.04, -52.114, 0],
    ];
    const res = extrairSegmentosMistos(wps, rota, {
      minAirM: 40,
      minRatio: 1.25,
      maxStrayM: 35,
      tipoSalto: 'livre',
    });
    expect(res.corridor).toEqual({ same: 1, widened: 1, skipped: 1 });
  });

  it('maxSaltosRatio limita arestas convertidas para retas livres (20% não vira 8/9)', () => {
    const wps = Array.from({ length: 10 }, (_, i) => [-32.04, -52.12 + i * 0.002]);
    const rota = [];
    for (let i = 0; i < wps.length - 1; i += 1) {
      rota.push([wps[i][0], wps[i][1], 0]);
      // Todas as 9 arestas têm desvio grande (ex.: contornando água)
      rota.push([wps[i][0] + 0.0012 + i * 0.0001, (wps[i][1] + wps[i + 1][1]) / 2, 0]);
    }
    rota.push([wps[wps.length - 1][0], wps[wps.length - 1][1], 0]);

    const r20 = extrairSegmentosMistos(wps, rota, {
      minAirM: 40,
      minRatio: 1.2,
      maxStrayM: 35,
      maxSaltosRatio: 0.2,
      tipoSalto: 'livre',
    });
    expect(r20.totalSaltos).toBe(2); // ~20% de 9 arestas, não 9!

    const r100 = extrairSegmentosMistos(wps, rota, {
      minAirM: 40,
      minRatio: 1.2,
      maxStrayM: 35,
      maxSaltosRatio: 1,
      tipoSalto: 'livre',
    });
    expect(r100.totalSaltos).toBe(9);
  });

  it('calcularMaxSnapDistM detecta vértice distante da malha (ex.: água)', () => {
    const molde = [
      [-32.04, -52.12],
      [-32.035, -52.12], // ~556 m afastado da rota
    ];
    const rota = [
      [-32.04, -52.12],
      [-32.04, -52.118],
    ];
    expect(calcularMaxSnapDistM(molde, rota)).toBeGreaterThan(500);
  });

  it('preRanqueadorSpots limita orçamento HTTP em 10 e permite até 24 no grafo local', () => {
    limparCacheSpots();
    abrirEstudioForma();
    const base = getForma('forma-ativa');
    const cands = [
      { label: 'Where it was', size: base.size, rotation: 0, scaleX: 1, center: base.center },
      ...Array.from({ length: 22 }, (_, i) => ({
        label: `Spot ${i + 1}`,
        size: base.size,
        rotation: i * 3,
        scaleX: 1,
        center: {
          lat: base.center.lat + (i % 5) * 0.002,
          lng: base.center.lng + Math.floor(i / 5) * 0.002,
        },
      })),
    ];
    const httpBatch = preRanqueadorSpots(cands, base, {
      alvoKm: 2,
      perfil: 'foot',
      local: false,
    });
    const localBatch = preRanqueadorSpots(cands, base, {
      alvoKm: 2,
      perfil: 'foot',
      local: true,
    });
    expect(httpBatch.length).toBeLessThanOrEqual(10);
    expect(httpBatch[0].cand.label).toBe('Where it was');
    expect(localBatch.length).toBe(23);
  });
});
