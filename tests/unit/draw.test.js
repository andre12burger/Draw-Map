import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../public/js/services/api.js', () => ({
  buscarRota: vi.fn(),
  buscarRotaLote: vi.fn(),
  obterPerfilRotaApi: vi.fn(() => 'shortest'),
  obterPontoRua: vi.fn(),
}));

vi.mock('../../public/js/map/render.js', () => ({
  redesenhar: vi.fn(),
}));

vi.mock('../../public/js/ui/toast.js', () => ({
  mostrarToast: vi.fn(),
}));

import {
  adicionarPonto,
  alternarModoSegmento,
  aoArrastarPonto,
  aoInserirPonto,
  aplicarAcaoRecorte,
  inserirPontoNaLinha,
  apararAntes,
  apararDepois,
  definirInicio,
  desfazer,
  dividirNoPonto,
  enfileirarPonto,
  estaOcupado,
  idaEVolta,
  importarRota,
  inverterIntervalo,
  limparTudo,
  processarLoteLapis,
  religarQuebra,
  removerIntervalo,
  removerPonto,
} from '../../public/js/map/draw.js';
import { buscarRota, buscarRotaLote, obterPontoRua } from '../../public/js/services/api.js';
import { cliparSegmentosNoPoligono } from '../../public/js/core/selection.js';
import { calcularDistanciaTotal } from '../../public/js/map/distance.js';
import { redesenhar } from '../../public/js/map/render.js';
import { commitEstado, getEstado, resetarEstado } from '../../public/js/core/state.js';
import { tamanho as tamanhoHistorico } from '../../public/js/core/history.js';

const p1 = { lat: -32.03, lng: -52.1 };
const p2 = { lat: -32.04, lng: -52.2 };

function rota(a, b) {
  return [
    [a.lat, a.lng, 0],
    [b.lat, b.lng, 0],
  ];
}

function estadoComDoisPontos() {
  commitEstado({
    coordenadasNiveis: [p1, p2],
    segmentosRota: [[[p1.lat, p1.lng]], rota(p1, p2)],
    modosTraco: ['rua', 'rua'],
    distanciaTotal: 0,
    contadorPontos: 2,
  });
}

describe('draw', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetarEstado();
    obterPontoRua.mockResolvedValue(p1);
  });

  it('adiciona o primeiro ponto com snap', async () => {
    const ok = await adicionarPonto({ lat: -32.0, lng: -52.0 }, false);

    expect(ok).toBe(true);
    const estado = getEstado();
    expect(estado.coordenadasNiveis).toEqual([p1]);
    expect(estado.segmentosRota[0]).toEqual([[p1.lat, p1.lng]]);
    expect(estado.modosTraco).toEqual(['rua']);
    expect(estaOcupado()).toBe(false);
  });

  it('adiciona o segundo ponto roteado e calcula a distância', async () => {
    await adicionarPonto(p1, false);
    buscarRota.mockResolvedValueOnce(rota(p1, p2));

    const ok = await adicionarPonto(p2, false);
    expect(ok).toBe(true);

    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(2);
    expect(estado.segmentosRota[1][0]).toEqual([p1.lat, p1.lng]);
    expect(estado.distanciaTotal).toBeGreaterThan(0);
    expect(tamanhoHistorico()).toBe(2);
  });

  it('não deixa o app travado quando o roteamento falha', async () => {
    await adicionarPonto(p1, false);
    buscarRota.mockResolvedValueOnce(null);

    const ok = await adicionarPonto(p2, false);
    expect(ok).toBe(false);
    expect(estaOcupado()).toBe(false);
    expect(getEstado().coordenadasNiveis).toHaveLength(1);
  });

  it('insere ponto no último trecho sem quebrar (regressão)', async () => {
    estadoComDoisPontos();
    const meio = { lat: -32.035, lng: -52.15 };

    buscarRota.mockResolvedValueOnce(rota(p1, meio)).mockResolvedValueOnce(rota(meio, p2));

    const ok = await aoInserirPonto(1, { lat: -32.035, lng: -52.15 });

    expect(ok).toBe(true);
    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(3);
    expect(estado.segmentosRota).toHaveLength(3);
    expect(estado.modosTraco).toEqual(['rua', 'rua', 'rua']);
    expect(estado.coordenadasNiveis[1].lat).toBeCloseTo(meio.lat, 6);
    expect(estado.segmentosRota[2][0]).toEqual([
      estado.coordenadasNiveis[1].lat,
      estado.coordenadasNiveis[1].lng,
    ]);
  });

  it('divide o trecho existente in-place sem re-rotear nem alterar a distância', () => {
    const seg = [
      [-32.04, -52.12, 10],
      [-32.04, -52.115, 20],
      [-32.04, -52.11, 30],
    ];
    const distAntes = calcularDistanciaTotal([[], seg], ['rua', 'rua']) / 1000;
    commitEstado({
      coordenadasNiveis: [
        { lat: -32.04, lng: -52.12 },
        { lat: -32.04, lng: -52.11 },
      ],
      segmentosRota: [[[-32.04, -52.12]], seg],
      modosTraco: ['rua', 'rua'],
      distanciaTotal: distAntes,
      contadorPontos: 2,
    });

    const ok = inserirPontoNaLinha(1, { lat: -32.0402, lng: -52.1175 });

    expect(ok).toBe(true);
    expect(buscarRota).not.toHaveBeenCalled();
    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(3);
    expect(estado.segmentosRota).toHaveLength(3);
    expect(estado.modosTraco).toEqual(['rua', 'rua', 'rua']);
    expect(estado.coordenadasNiveis[1].lat).toBeCloseTo(-32.04, 6);
    expect(estado.coordenadasNiveis[1].lng).toBeCloseTo(-52.1175, 6);
    expect(estado.segmentosRota[1][estado.segmentosRota[1].length - 1][2]).toBeCloseTo(15, 3);
    expect(estado.segmentosRota[2][0]).toEqual(
      estado.segmentosRota[1][estado.segmentosRota[1].length - 1],
    );
    expect(estado.distanciaTotal).toBeCloseTo(distAntes, 6);
  });

  it('não muta o estado se a segunda metade da inserção falhar', async () => {
    estadoComDoisPontos();
    buscarRota.mockResolvedValueOnce(rota(p1, p2)).mockResolvedValueOnce(null);

    const ok = await aoInserirPonto(1, { lat: -32.035, lng: -52.15 });

    expect(ok).toBe(false);
    expect(getEstado().coordenadasNiveis).toHaveLength(2);
    expect(getEstado().segmentosRota).toHaveLength(2);
    expect(estaOcupado()).toBe(false);
  });
});

describe('draw — arrasto, lote e limpeza', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetarEstado();
    obterPontoRua.mockResolvedValue(p1);
  });

  it('arrasta um ponto re-roteando o trecho', async () => {
    estadoComDoisPontos();
    const snap = { lat: -32.05, lng: -52.25 };
    const novo = { lat: -32.055, lng: -52.26 };
    obterPontoRua.mockResolvedValue(snap);
    buscarRota.mockResolvedValueOnce(rota(p1, novo));

    const ok = await aoArrastarPonto(1, novo);

    expect(ok).toBe(true);
    expect(getEstado().coordenadasNiveis[1]).toEqual(snap);
    expect(getEstado().segmentosRota[1][0]).toEqual([p1.lat, p1.lng]);
  });

  it('restaura o desenho quando o arrasto falha', async () => {
    estadoComDoisPontos();
    obterPontoRua.mockResolvedValue({ lat: -32.05, lng: -52.25 });
    buscarRota.mockResolvedValueOnce(null);

    const ok = await aoArrastarPonto(1, { lat: -32.05, lng: -52.25 });

    expect(ok).toBe(false);
    expect(getEstado().coordenadasNiveis[1]).toEqual(p2);
    expect(redesenhar).toHaveBeenCalled();
  });

  it('processa lote livre acrescentando segmentos retos', async () => {
    const ok = await processarLoteLapis(
      [
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
        { lat: 3, lng: 3 },
      ],
      true,
    );

    expect(ok).toBe(true);
    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(3);
    expect(estado.segmentosRota).toHaveLength(3);
    expect(estado.modosTraco).toEqual(['livre', 'livre', 'livre']);
  });

  it('processa lote roteado e divide a geometria', async () => {
    const estrategicos = [p1, { lat: -32.035, lng: -52.15 }, p2];
    buscarRotaLote.mockResolvedValueOnce([
      [p1.lat, p1.lng, 0],
      [-32.035, -52.15, 0],
      [p2.lat, p2.lng, 0],
    ]);

    const ok = await processarLoteLapis(estrategicos, false);

    expect(ok).toBe(true);
    const estado = getEstado();
    expect(estado.coordenadasNiveis.length).toBeGreaterThanOrEqual(2);
    expect(estado.segmentosRota.length).toBe(estado.coordenadasNiveis.length);
    expect(estado.modosTraco.every((modo) => modo === 'rua')).toBe(true);
  });

  it('limpa e desfaz a limpeza', async () => {
    estadoComDoisPontos();
    expect(limparTudo()).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(0);

    const restaurado = desfazer();
    expect(restaurado.coordenadasNiveis).toHaveLength(2);
  });

  it('enfileira cliques rápidos em fila FIFO sem descartar pontos', async () => {
    const p3 = { lat: -32.05, lng: -52.25 };
    let resolverPrimeira;
    buscarRota
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolverPrimeira = resolve;
        }),
      )
      .mockResolvedValueOnce(rota(p2, p3));

    await adicionarPonto(p1, false);
    const primeira = enfileirarPonto(p2, false);
    const segunda = enfileirarPonto(p3, false);

    resolverPrimeira(rota(p1, p2));
    await Promise.all([primeira, segunda]);

    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(3);
    expect(estado.segmentosRota).toHaveLength(3);
    expect(estaOcupado()).toBe(false);
  });

  it('bloqueia operações concorrentes', async () => {
    let resolver;
    buscarRota.mockReturnValueOnce(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );

    await adicionarPonto(p1, false);
    const primeira = adicionarPonto(p2, false);
    const segunda = await adicionarPonto({ lat: 0, lng: 0 }, false);

    expect(segunda).toBe(false);
    resolver(rota(p1, p2));
    expect(await primeira).toBe(true);
  });

  it('incorpora uma rota pronta num desenho vazio', async () => {
    const laço = [
      [p1.lat, p1.lng, 0],
      [p2.lat, p2.lng, 0],
      [p1.lat, p1.lng, 0],
    ];

    const ok = await importarRota(laço);

    expect(ok).toBe(true);

    const estado = getEstado();
    expect(estado.coordenadasNiveis).toEqual([p1, p1]);
    expect(estado.segmentosRota[0]).toEqual([[p1.lat, p1.lng]]);
    expect(estado.segmentosRota[1]).toEqual([
      [p1.lat, p1.lng],
      [p2.lat, p2.lng],
      [p1.lat, p1.lng],
    ]);
    expect(estado.modosTraco).toEqual(['rua', 'rua']);
    expect(estado.distanciaTotal).toBeGreaterThan(0);
    expect(buscarRota).not.toHaveBeenCalled();
  });

  it('liga a rota da forma ao traçado existente com um trecho de rua', async () => {
    estadoComDoisPontos();
    buscarRota.mockResolvedValueOnce([
      [p2.lat, p2.lng, 0],
      [-32.05, -52.15, 0],
      [p1.lat, p1.lng, 0],
    ]);

    const ok = await importarRota([
      { lat: p1.lat, lng: p1.lng },
      { lat: p2.lat, lng: p2.lng },
    ]);

    expect(ok).toBe(true);
    expect(buscarRota).toHaveBeenCalledWith(p2, p1, { modoLivre: false });

    const estado = getEstado();
    expect(estado.coordenadasNiveis).toHaveLength(3);
    expect(estado.segmentosRota[2]).toEqual([
      [p2.lat, p2.lng],
      [-32.05, -52.15, 0],
      [p1.lat, p1.lng, 0],
      [p2.lat, p2.lng],
    ]);
    expect(estado.distanciaTotal).toBeGreaterThan(0);
  });

  it('recusa rotas com menos de dois pontos válidos', async () => {
    expect(await importarRota([[p1.lat, p1.lng]])).toBe(false);
    expect(await importarRota(null)).toBe(false);
    expect(getEstado().coordenadasNiveis).toHaveLength(0);
  });

  it('exclui segmentos em pausa da distância total', async () => {
    await adicionarPonto(p1, false);
    buscarRota.mockResolvedValueOnce(rota(p1, p2));
    const ok = await adicionarPonto(p2, true, { modoTraco: 'pausa' });

    expect(ok).toBe(true);
    const estado = getEstado();
    expect(estado.modosTraco).toEqual(['rua', 'pausa']);
    expect(estado.distanciaTotal).toBe(0);
  });

  it('duplica trajeto em sentido inverso com idaEVolta', () => {
    estadoComDoisPontos();
    const distIda = getEstado().distanciaTotal;
    expect(idaEVolta()).toBe(true);

    const estado = getEstado();
    expect(estado.coordenadasNiveis).toEqual([p1, p2, p1]);
    expect(estado.segmentosRota).toHaveLength(3);
    expect(estado.modosTraco).toEqual(['rua', 'rua', 'rua']);
    expect(estado.distanciaTotal).toBeGreaterThan(distIda);
  });

  it('remove ponto intermediário religando vizinhos', async () => {
    const p3 = { lat: -32.05, lng: -52.25 };
    commitEstado({
      coordenadasNiveis: [p1, p2, p3],
      segmentosRota: [[[p1.lat, p1.lng]], rota(p1, p2), rota(p2, p3)],
      modosTraco: ['rua', 'rua', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 3,
    });
    buscarRota.mockResolvedValueOnce(rota(p1, p3));

    const ok = await removerPonto(1);
    expect(ok).toBe(true);
    expect(getEstado().coordenadasNiveis).toEqual([p1, p3]);
    expect(getEstado().segmentosRota).toHaveLength(2);
    expect(buscarRota).toHaveBeenCalledWith(p1, p3, { modoLivre: false });
  });

  it('redefine início em loop fechado e alterna modo do trecho rua -> livre -> pausa -> rua', async () => {
    commitEstado({
      coordenadasNiveis: [p1, p2, p1],
      segmentosRota: [[[p1.lat, p1.lng]], rota(p1, p2), rota(p2, p1)],
      modosTraco: ['rua', 'rua', 'livre'],
      distanciaTotal: 0,
      contadorPontos: 3,
    });

    expect(definirInicio(1)).toBe(true);
    expect(getEstado().coordenadasNiveis).toEqual([p2, p1, p2]);
    expect(getEstado().modosTraco).toEqual(['rua', 'livre', 'rua']);

    buscarRota.mockResolvedValueOnce(rota(p2, p1));
    expect(await alternarModoSegmento(1)).toBe(true);
    expect(getEstado().modosTraco[1]).toBe('pausa');
    expect(getEstado().distanciaTotal).toBeGreaterThan(0);

    buscarRota.mockResolvedValueOnce(rota(p2, p1));
    expect(await alternarModoSegmento(1)).toBe(true);
    expect(getEstado().modosTraco[1]).toBe('rua');

    buscarRota.mockResolvedValueOnce(rota(p2, p1));
    expect(await alternarModoSegmento(1)).toBe(true);
    expect(getEstado().modosTraco[1]).toBe('livre');
  });

  it('divide, apara, inverte e remove intervalos em bloco', async () => {
    const p3 = { lat: -32.05, lng: -52.25 };
    const p4 = { lat: -32.06, lng: -52.3 };
    commitEstado({
      coordenadasNiveis: [p1, p2, p3, p4],
      segmentosRota: [[[p1.lat, p1.lng]], rota(p1, p2), rota(p2, p3), rota(p3, p4)],
      modosTraco: ['rua', 'rua', 'rua', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 4,
    });

    expect(dividirNoPonto(1)).toBe(true);
    expect(getEstado().modosTraco[2]).toBe('pausa');

    expect(inverterIntervalo(0, 2)).toBe(true);
    expect(getEstado().coordenadasNiveis[0]).toEqual(p3);

    expect(apararAntes(1)).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(3);

    expect(apararDepois(1)).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(2);

    expect(await removerIntervalo(1, 1)).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(1);
  });

  it('removerIntervalo no meio deixa quebra em pausa (0 HTTP) e religarQuebra reconecta', async () => {
    const p3 = { lat: -32.05, lng: -52.25 };
    const p4 = { lat: -32.06, lng: -52.3 };
    commitEstado({
      coordenadasNiveis: [p1, p2, p3, p4],
      segmentosRota: [[[p1.lat, p1.lng]], rota(p1, p2), rota(p2, p3), rota(p3, p4)],
      modosTraco: ['rua', 'rua', 'rua', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 4,
    });

    expect(await removerIntervalo(1, 2)).toBe(true);
    expect(buscarRota).not.toHaveBeenCalled();
    expect(getEstado().coordenadasNiveis).toEqual([p1, p4]);
    expect(getEstado().modosTraco).toEqual(['rua', 'pausa']);

    buscarRota.mockResolvedValueOnce(rota(p1, p4));
    expect(await religarQuebra(1)).toBe(true);
    expect(getEstado().modosTraco).toEqual(['rua', 'rua']);
    expect(getEstado().segmentosRota[1][0]).toEqual([p1.lat, p1.lng]);
  });

  it('aplicarAcaoRecorte cria pontos de corte in-place no delete (0 HTTP, 1 Undo)', async () => {
    const a = { lat: -32.04, lng: -52.12 };
    const b = { lat: -32.04, lng: -52.1 };
    commitEstado({
      coordenadasNiveis: [a, b],
      segmentosRota: [
        [[a.lat, a.lng]],
        [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      ],
      modosTraco: ['rua', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 2,
    });
    const est = getEstado();
    const caixa = [
      [-32.042, -52.114],
      [-32.042, -52.106],
      [-32.038, -52.106],
      [-32.038, -52.114],
    ];
    const rec = cliparSegmentosNoPoligono(est.coordenadasNiveis, est.segmentosRota, caixa, {
      modosTraco: est.modosTraco,
    });

    const ok = await aplicarAcaoRecorte(rec.pedacos, 'delete');
    expect(ok).toBe(true);
    expect(buscarRota).not.toHaveBeenCalled();
    expect(getEstado().coordenadasNiveis).toHaveLength(4);
    expect(getEstado().modosTraco).toEqual(['rua', 'rua', 'pausa', 'rua']);
    expect(getEstado().coordenadasNiveis[1].lng).toBeCloseTo(-52.114, 5);
    expect(getEstado().coordenadasNiveis[2].lng).toBeCloseTo(-52.106, 5);

    desfazer();
    expect(getEstado().coordenadasNiveis).toHaveLength(2);
  });

  it('aplicarAcaoRecorte keep com 2 trechos separados converte o vão intermediário em pausa', async () => {
    commitEstado({
      coordenadasNiveis: [
        { lat: -32.04, lng: -52.12 },
        { lat: -32.04, lng: -52.11 },
        { lat: -32.04, lng: -52.1 },
        { lat: -32.04, lng: -52.09 },
      ],
      segmentosRota: [
        [[-32.04, -52.12]],
        [
          [-32.04, -52.12],
          [-32.04, -52.11],
        ],
        [
          [-32.04, -52.11],
          [-32.04, -52.1],
        ],
        [
          [-32.04, -52.1],
          [-32.04, -52.09],
        ],
      ],
      modosTraco: ['rua', 'rua', 'rua', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 4,
    });
    const est = getEstado();
    const pedacos = [
      {
        segIdx: 1,
        entraNaBorda: false,
        saiNaBorda: false,
        totalSegM: 942,
        inicio: { j: 1, u: 0, distM: 0, pt: [-32.04, -52.12] },
        fim: { j: 1, u: 1, distM: 942, pt: [-32.04, -52.11] },
        polyline: [
          [-32.04, -52.12],
          [-32.04, -52.11],
        ],
      },
      {
        segIdx: 3,
        entraNaBorda: false,
        saiNaBorda: false,
        totalSegM: 942,
        inicio: { j: 1, u: 0, distM: 0, pt: [-32.04, -52.1] },
        fim: { j: 1, u: 1, distM: 942, pt: [-32.04, -52.09] },
        polyline: [
          [-32.04, -52.1],
          [-32.04, -52.09],
        ],
      },
    ];
    expect(await aplicarAcaoRecorte(pedacos, 'keep')).toBe(true);
    expect(getEstado().modosTraco).toEqual(['rua', 'rua', 'pausa', 'rua']);
    expect(est.coordenadasNiveis).toHaveLength(4);
  });

  it('importa rota em Modo Misto preservando saltos pausa e suporta substituir', async () => {
    const ok = await importarRota(
      [
        [-32.03, -52.1],
        [-32.035, -52.12],
        [-32.04, -52.14],
      ],
      { modosSegmentos: ['rua', 'pausa'], substituir: true },
    );
    expect(ok).toBe(true);
    expect(getEstado().modosTraco).toEqual(['rua', 'rua', 'pausa']);
  });

  it('preserva âncoras estruturais ao importar forma e isola o arrasto às arestas vizinhas', async () => {
    const a = { lat: -32.04, lng: -52.12 };
    const b = { lat: -32.04, lng: -52.116 };
    const c = { lat: -32.036, lng: -52.116 };
    const d = { lat: -32.036, lng: -52.112 };
    const rotaCompleta = [
      [a.lat, a.lng, 0],
      [-32.04, -52.118, 0],
      [b.lat, b.lng, 0],
      [-32.038, -52.116, 0],
      [c.lat, c.lng, 0],
      [-32.036, -52.114, 0],
      [d.lat, d.lng, 0],
    ];

    const ok = await importarRota(rotaCompleta, { ancoras: [a, b, c, d], substituir: true });
    expect(ok).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(4);

    const seg1Antes = getEstado().segmentosRota[1];
    const movido = { lat: -32.035, lng: -52.115 };
    obterPontoRua.mockResolvedValueOnce(movido);
    buscarRota
      .mockResolvedValueOnce([
        [b.lat, b.lng, 0],
        [movido.lat, movido.lng, 0],
      ])
      .mockResolvedValueOnce([
        [movido.lat, movido.lng, 0],
        [d.lat, d.lng, 0],
      ]);

    expect(await aoArrastarPonto(2, movido)).toBe(true);
    expect(getEstado().segmentosRota[1]).toEqual(seg1Antes);
    expect(getEstado().coordenadasNiveis[2]).toEqual(movido);
  });

  it('divide trechos rua consecutivos em âncoras estruturais no modo misto', async () => {
    const ok = await importarRota(
      [
        [-32.04, -52.12],
        [-32.04, -52.118],
        [-32.04, -52.116],
        [-32.036, -52.116],
        [-32.036, -52.112],
      ],
      {
        modosSegmentos: ['rua', 'rua', 'rua', 'livre'],
        ancoras: [
          [-32.04, -52.12],
          [-32.04, -52.116],
          [-32.036, -52.116],
          [-32.036, -52.112],
        ],
        substituir: true,
      },
    );
    expect(ok).toBe(true);
    expect(getEstado().coordenadasNiveis).toHaveLength(4);
    expect(getEstado().modosTraco).toEqual(['rua', 'rua', 'rua', 'livre']);
  });

  it('encaixa ponto em via ao arrastar vértice misto (chegada livre, saída rua)', async () => {
    const a = { lat: -32.04, lng: -52.12 };
    const b = { lat: -32.04, lng: -52.116 };
    const c = { lat: -32.036, lng: -52.116 };
    const snap = { lat: -32.0395, lng: -52.1155 };
    commitEstado({
      coordenadasNiveis: [a, b, c],
      segmentosRota: [[[a.lat, a.lng]], rota(a, b), rota(b, c)],
      modosTraco: ['rua', 'livre', 'rua'],
      distanciaTotal: 0,
      contadorPontos: 3,
    });

    obterPontoRua.mockResolvedValueOnce(snap);
    buscarRota.mockResolvedValueOnce(rota(a, snap)).mockResolvedValueOnce(rota(snap, c));

    expect(await aoArrastarPonto(1, { lat: -32.0396, lng: -52.1154 })).toBe(true);
    expect(obterPontoRua).toHaveBeenCalledTimes(1);
    expect(getEstado().coordenadasNiveis[1]).toEqual(snap);
  });
});
