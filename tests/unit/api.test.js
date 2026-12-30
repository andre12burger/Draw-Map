import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buscarRota,
  definirPerfilRotaApi,
  getTotalRequisicoes,
  limparCacheRotas,
  obterPerfilRotaApi,
  obterSnap,
  rotearPontos,
} from '../../public/js/services/api.js';

function respostaJson(corpo, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => corpo,
  };
}

const geojson = {
  features: [
    {
      geometry: {
        coordinates: [
          [-52.1, -32.03, 5],
          [-52.11, -32.04, 6],
        ],
      },
    },
  ],
};

describe('services/api', () => {
  beforeEach(() => {
    limparCacheRotas();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('modo livre não faz requisição', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const rota = await buscarRota({ lat: 1, lng: 2 }, { lat: 3, lng: 4 }, { modoLivre: true });
    expect(rota).toEqual([
      [1, 2, 0],
      [3, 4, 0],
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('converte [lon,lat] em [lat,lng] e conta a requisição', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respostaJson(geojson)));
    const antes = getTotalRequisicoes();

    const rota = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });

    expect(rota).toEqual([
      [-32.03, -52.1, 5],
      [-32.04, -52.11, 6],
    ]);
    expect(getTotalRequisicoes()).toBe(antes + 1);
  });

  it('retorna null em erro 400 sem retentativa', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respostaJson({ erro: 'x' }, 400));
    vi.stubGlobal('fetch', fetchMock);

    const rota = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });
    expect(rota).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('snap silencioso não incrementa o contador', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respostaJson(geojson)));
    const antes = getTotalRequisicoes();

    const snap = await obterSnap({ lat: -32.03, lng: -52.1 });
    expect(snap).toEqual({ lat: -32.03, lng: -52.1 });
    expect(getTotalRequisicoes()).toBe(antes);
  });

  it('snap lê payload { lat, lng } de /api/snap', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(respostaJson({ lat: -32.031, lng: -52.101, distance_m: 8 }));
    vi.stubGlobal('fetch', fetchMock);

    const snap = await obterSnap({ lat: -32.03, lng: -52.1 });
    expect(snap).toEqual({ lat: -32.031, lng: -52.101 });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/snap?');
  });

  it('ignora entradas inválidas', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await buscarRota({ lat: 999, lng: 0 }, { lat: 0, lng: 0 })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rotearPontos envia POST com points/profile e converte a resposta', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      respostaJson({
        coordinates: [
          [-32.03, -52.1],
          [-32.031, -52.101],
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const rota = await rotearPontos(
      [
        { lat: -32.03, lng: -52.1 },
        { lat: -32.031, lng: -52.101 },
      ],
      { perfil: 'foot' },
    );

    expect(rota).toEqual([
      [-32.03, -52.1, 0],
      [-32.031, -52.101, 0],
    ]);

    const [url, opcoes] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/route-points');
    expect(opcoes.method).toBe('POST');
    expect(opcoes.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(opcoes.body)).toEqual({
      points: [
        [-32.03, -52.1],
        [-32.031, -52.101],
      ],
      profile: 'foot',
    });
  });

  it('rotearPontos recusa mais de 25 pontos sem chamar a rede', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const pontos = Array.from({ length: 26 }, (_, i) => ({ lat: -32 + i * 0.0001, lng: -52 }));
    expect(await rotearPontos(pontos)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rotearPontos devolve null em erro 400 e não repete', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respostaJson({ erro: 'x' }, 400));
    vi.stubGlobal('fetch', fetchMock);

    const rota = await rotearPontos([
      { lat: -32.03, lng: -52.1 },
      { lat: -32.031, lng: -52.101 },
    ]);

    expect(rota).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('não retenta erro 504 (failover já ocorre no servidor)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respostaJson({ erro: 'timeout' }, 504));
    vi.stubGlobal('fetch', fetchMock);

    const rota = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });

    expect(rota).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reutiliza cache LRU de pernas em buscarRota sem nova requisição', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respostaJson(geojson));
    vi.stubGlobal('fetch', fetchMock);

    const primeira = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });
    // Mutação no retorno não deve corromper a entrada em cache.
    primeira[0][0] = 0;

    const segunda = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });
    expect(segunda[0][0]).toBe(-32.03);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retenta erro 429 respeitando cabeçalho Retry-After', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ 'retry-after': '0' }),
        json: async () => ({ erro: 'rate limit' }),
      })
      .mockResolvedValueOnce(respostaJson(geojson));
    vi.stubGlobal('fetch', fetchMock);

    const rota = await buscarRota({ lat: -32.03, lng: -52.1 }, { lat: -32.04, lng: -52.11 });

    expect(rota).toEqual([
      [-32.03, -52.1, 5],
      [-32.04, -52.11, 6],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('definirPerfilRotaApi preserva trekking (Conforto), fastbike, hiking-beta e shortest', () => {
    definirPerfilRotaApi('trekking');
    expect(obterPerfilRotaApi()).toBe('trekking');
    definirPerfilRotaApi('shortest');
    expect(obterPerfilRotaApi()).toBe('shortest');
    definirPerfilRotaApi('bike');
    expect(obterPerfilRotaApi()).toBe('fastbike');
    definirPerfilRotaApi('foot');
    expect(obterPerfilRotaApi()).toBe('hiking-beta');
  });
});
