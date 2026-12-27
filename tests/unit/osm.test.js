import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import criarApp from '../../server/app.js';

const fetchReal = globalThis.fetch;
let servidor;
let baseUrl;
let modoUpstream = 'ok';
let chamadasUpstream = 0;

function respostaOverpass(elements) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ elements }),
  };
}

async function pedir(caminho) {
  const resposta = await fetchReal(`${baseUrl}${caminho}`);
  return {
    status: resposta.status,
    cache: resposta.headers.get('x-cache'),
    corpo: await resposta.json(),
  };
}

beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => {
    chamadasUpstream += 1;

    if (modoUpstream === '429') {
      return { ok: false, status: 429, text: async () => 'Too Many Requests' };
    }
    if (modoUpstream === 'timeout') {
      const erro = new Error('The operation was aborted due to timeout');
      erro.name = 'TimeoutError';
      throw erro;
    }
    if (modoUpstream === 'json-invalido') {
      return { ok: true, status: 200, text: async () => '{nao-e-json' };
    }

    return respostaOverpass([
      {
        type: 'way',
        tags: { highway: 'residential' },
        geometry: [
          { lat: -32.04, lon: -52.11 },
          { lat: -32.041, lon: -52.111 },
        ],
      },
      {
        type: 'way',
        tags: { waterway: 'canal' },
        geometry: [
          { lat: -32.042, lon: -52.112 },
          { lat: -32.043, lon: -52.113 },
        ],
      },
    ]);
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
  modoUpstream = 'ok';
  chamadasUpstream = 0;
});

describe('GET /api/barriers e GET /api/roads', () => {
  it('rejeita ausência de parâmetros com 400', async () => {
    const r = await pedir('/api/roads');
    expect(r.status).toBe(400);
    expect(chamadasUpstream).toBe(0);
  });

  it('rejeita bbox maior que 0.25° com 400', async () => {
    const r = await pedir('/api/barriers?south=-32.5&west=-52.5&north=-32.0&east=-52.0');
    expect(r.status).toBe(400);
    expect(chamadasUpstream).toBe(0);
  });

  it('retorna MISS seguido de HIT no cache para /api/barriers', async () => {
    const url = '/api/barriers?south=-32.0500&west=-52.1200&north=-32.0300&east=-52.1000';
    const primeiro = await pedir(url);
    expect(primeiro.status).toBe(200);
    expect(primeiro.cache).toBe('MISS');
    expect(primeiro.corpo.barriers).toHaveLength(2);
    expect(chamadasUpstream).toBe(1);

    const segundo = await pedir(url);
    expect(segundo.status).toBe(200);
    expect(segundo.cache).toBe('HIT');
    expect(chamadasUpstream).toBe(1);
  });

  it('retorna MISS seguido de HIT no cache para /api/roads', async () => {
    const url = '/api/roads?south=-32.0501&west=-52.1201&north=-32.0301&east=-52.1001';
    const primeiro = await pedir(url);
    expect(primeiro.status).toBe(200);
    expect(primeiro.cache).toBe('MISS');
    expect(primeiro.corpo.roads).toHaveLength(2);
    expect(chamadasUpstream).toBe(1);

    const segundo = await pedir(url);
    expect(segundo.status).toBe(200);
    expect(segundo.cache).toBe('HIT');
    expect(chamadasUpstream).toBe(1);
  });

  it('mapeia 429 do Overpass para 503', async () => {
    modoUpstream = '429';
    const r = await pedir('/api/roads?south=-32.0600&west=-52.1300&north=-32.0500&east=-52.1200');
    expect(r.status).toBe(503);
  });

  it('mapeia TimeoutError para 504', async () => {
    modoUpstream = 'timeout';
    const r = await pedir(
      '/api/barriers?south=-32.0700&west=-52.1400&north=-32.0600&east=-52.1300',
    );
    expect(r.status).toBe(504);
  });

  it('mapeia JSON inválido do Overpass para 502', async () => {
    modoUpstream = 'json-invalido';
    const r = await pedir('/api/roads?south=-32.0800&west=-52.1500&north=-32.0700&east=-52.1400');
    expect(r.status).toBe(502);
  });
});
