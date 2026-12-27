import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import criarApp from '../../server/app.js';

const fetchReal = globalThis.fetch;
let servidor;
let baseUrl;
let chamadas = [];
let handlerMock = async () => {
  throw new Error('Mock não configurado');
};

function geoJsonBrouter(lonlats, distancia = '849', duracao = '615') {
  const coords = lonlats.split('|').map((par) => par.split(',').map(Number));
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { 'track-length': distancia, 'total-time': duracao },
            geometry: { type: 'LineString', coordinates: coords },
          },
        ],
      }),
  };
}

function respostaOsrm(coords, distancia = 650.7, duracao = 522.5) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        code: 'Ok',
        routes: [
          {
            distance: distancia,
            duration: duracao,
            geometry: { type: 'LineString', coordinates: coords },
          },
        ],
      }),
  };
}

async function pedirGet(caminho) {
  const resposta = await fetchReal(`${baseUrl}${caminho}`);
  return {
    status: resposta.status,
    cache: resposta.headers.get('x-cache'),
    provider: resposta.headers.get('x-routing-provider'),
    corpo: await resposta.json(),
  };
}

async function pedirPost(caminho, body) {
  const resposta = await fetchReal(`${baseUrl}${caminho}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    status: resposta.status,
    corpo: await resposta.json(),
  };
}

beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url, opcoes) => {
    const urlTexto = String(url);
    chamadas.push(urlTexto);
    return handlerMock(urlTexto, opcoes);
  });

  servidor = criarApp().listen(0);
  await new Promise((resolver) => servidor.once('listening', resolver));
  baseUrl = `http://127.0.0.1:${servidor.address().port}`;
});

afterAll(async () => {
  globalThis.fetch = fetchReal;
  await new Promise((resolver) => servidor.close(resolver));
});

beforeEach(() => {
  chamadas = [];
});

describe('failover de provedores em /api/rota e /api/route-points', () => {
  it('faz failover para bikerouter quando brouter.de dá timeout e coloca o primário em cooldown', async () => {
    handlerMock = async (urlTexto) => {
      if (urlTexto.includes('brouter.de')) {
        const erro = new Error('timeout');
        erro.name = 'TimeoutError';
        throw erro;
      }
      if (urlTexto.includes('bikerouter.de')) {
        const lonlats = new URL(urlTexto).searchParams.get('lonlats');
        return geoJsonBrouter(lonlats);
      }
      throw new Error(`URL inesperada: ${urlTexto}`);
    };

    const primeira = await pedirGet(
      '/api/rota?lonlats=-52.123,-32.045|-52.117,-32.043&profile=hiking-beta',
    );
    expect(primeira.status).toBe(200);
    expect(primeira.cache).toBe('MISS');
    expect(primeira.provider).toBe('brouter-fallback');
    expect(primeira.corpo.features[0].geometry.coordinates).toHaveLength(2);
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0]).toContain('brouter.de');
    expect(chamadas[1]).toContain('bikerouter.de');

    // Próxima rota distinta deve ir direto ao bikerouter (brouter.de em cooldown).
    chamadas = [];
    const segunda = await pedirGet(
      '/api/rota?lonlats=-52.124,-32.046|-52.118,-32.044&profile=hiking-beta',
    );
    expect(segunda.status).toBe(200);
    expect(segunda.provider).toBe('brouter-fallback');
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toContain('bikerouter.de');

    // Hit de cache preserva o header X-Routing-Provider.
    chamadas = [];
    const emCache = await pedirGet(
      '/api/rota?lonlats=-52.123,-32.045|-52.117,-32.043&profile=hiking-beta',
    );
    expect(emCache.status).toBe(200);
    expect(emCache.cache).toBe('HIT');
    expect(emCache.provider).toBe('brouter-fallback');
    expect(chamadas).toHaveLength(0);
  });

  it('usa OSRM FOSSGIS como último fallback convertendo para GeoJSON FeatureCollection', async () => {
    handlerMock = async (urlTexto) => {
      if (urlTexto.includes('routing.openstreetmap.de')) {
        expect(urlTexto).toContain('/routed-foot/route/v1/foot/');
        return respostaOsrm([
          [-52.125, -32.047],
          [-52.119, -32.045],
        ]);
      }
      return { ok: false, status: 503, text: async () => 'busy' };
    };

    const resposta = await pedirGet(
      '/api/rota?lonlats=-52.125,-32.047|-52.119,-32.045&profile=hiking-beta',
    );
    expect(resposta.status).toBe(200);
    expect(resposta.provider).toBe('osrm-fallback');
    expect(resposta.corpo.type).toBe('FeatureCollection');
    expect(resposta.corpo.features[0].properties['track-length']).toBe('651');
    expect(resposta.corpo.features[0].properties['total-time']).toBe('523');
    expect(resposta.corpo.features[0].geometry.coordinates).toEqual([
      [-52.125, -32.047],
      [-52.119, -32.045],
    ]);
  });

  it('não faz failover em 400 do BRouter (ponto não roteável)', async () => {
    handlerMock = async () => ({ ok: false, status: 400, text: async () => 'unroutable' });

    const resposta = await pedirPost('/api/route-points', {
      points: [
        [-32.055, -52.135],
        [-32.056, -52.136],
      ],
      profile: 'foot',
    });
    expect(resposta.status).toBe(422);
    expect(chamadas).toHaveLength(1);
  });

  it('preserva 503 em POST /api/route-points quando todos os provedores retornam 429', async () => {
    handlerMock = async () => ({ ok: false, status: 429, text: async () => 'rate limited' });

    const resposta = await pedirPost('/api/route-points', {
      points: [
        [-32.065, -52.145],
        [-32.066, -52.146],
      ],
      profile: 'bike',
    });
    expect(resposta.status).toBe(503);
    expect(chamadas).toHaveLength(3);
  });
});
