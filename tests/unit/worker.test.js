import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { resetarCachesWorker } from '../../worker/index.js';

function geoJsonBrouter(lonlats, distancia = '849', duracao = '615') {
  const coords = lonlats.split('|').map((par) => par.split(',').map(Number));
  return new Response(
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
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('worker/index (Cloudflare Workers)', () => {
  beforeEach(() => {
    resetarCachesWorker();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('responde /api/health com cabeçalhos de segurança', async () => {
    const res = await worker.fetch(new Request('https://draw-map.example/api/health'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.json()).toMatchObject({ status: 'ok', versao: '2.1.0' });
  });

  it('faz failover brouter -> bikerouter, coloca em cooldown e preserva X-Routing-Provider no cache', async () => {
    const chamadas = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const u = String(url);
        chamadas.push(u);
        if (u.includes('brouter.de')) {
          const erro = new Error('timeout');
          erro.name = 'TimeoutError';
          throw erro;
        }
        return geoJsonBrouter(new URL(u).searchParams.get('lonlats'));
      }),
    );

    const url =
      'https://draw-map.example/api/rota?lonlats=-52.123,-32.045|-52.117,-32.043&profile=hiking-beta';
    const r1 = await worker.fetch(new Request(url));
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-routing-provider')).toBe('brouter-fallback');
    expect(r1.headers.get('x-cache')).toBe('MISS');
    expect(chamadas).toHaveLength(2);

    chamadas.length = 0;
    const r2 = await worker.fetch(
      new Request(
        'https://draw-map.example/api/rota?lonlats=-52.124,-32.046|-52.118,-32.044&profile=hiking-beta',
      ),
    );
    expect(r2.status).toBe(200);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toContain('bikerouter.de');

    chamadas.length = 0;
    const hit = await worker.fetch(new Request(url));
    expect(hit.headers.get('x-cache')).toBe('HIT');
    expect(hit.headers.get('x-routing-provider')).toBe('brouter-fallback');
    expect(chamadas).toHaveLength(0);
  });

  it('usa OSRM FOSSGIS como último fallback convertendo para FeatureCollection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (String(url).includes('routing.openstreetmap.de')) {
          return new Response(
            JSON.stringify({
              code: 'Ok',
              routes: [
                {
                  distance: 650.7,
                  duration: 522.5,
                  geometry: {
                    type: 'LineString',
                    coordinates: [
                      [-52.123, -32.045],
                      [-52.117, -32.043],
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('busy', { status: 503 });
      }),
    );

    const res = await worker.fetch(
      new Request(
        'https://draw-map.example/api/rota?lonlats=-52.123,-32.045|-52.117,-32.043&profile=hiking-beta',
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-routing-provider')).toBe('osrm-fallback');
    const corpo = await res.json();
    expect(corpo.type).toBe('FeatureCollection');
    expect(corpo.features[0].properties['track-length']).toBe('651');
  });

  it('roteia POST /api/route-points e preserva 503 quando todos os provedores devolvem 429', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => geoJsonBrouter(new URL(String(url)).searchParams.get('lonlats'))),
    );

    const ok = await worker.fetch(
      new Request('https://draw-map.example/api/route-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: [
            [-32.045, -52.123],
            [-32.043, -52.117],
          ],
          profile: 'foot',
        }),
      }),
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).profile).toBe('hiking-beta');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('rate limit', { status: 429 })),
    );
    const limited = await worker.fetch(
      new Request('https://draw-map.example/api/route-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: [
            [-32.055, -52.135],
            [-32.056, -52.136],
          ],
          profile: 'bike',
        }),
      }),
    );
    expect(limited.status).toBe(503);
  });

  it('faz failover em /api/roads quando o primeiro endpoint Overpass retorna 521', async () => {
    const chamadas = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const u = String(url);
        chamadas.push(u);
        if (u.includes('overpass-api.de')) return new Response('down', { status: 521 });
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: 'way',
                tags: { highway: 'residential' },
                geometry: [
                  { lat: -32.04, lon: -52.11 },
                  { lat: -32.041, lon: -52.111 },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const r = await worker.fetch(
      new Request(
        'https://draw-map.example/api/roads?south=-32.05&west=-52.13&north=-32.04&east=-52.12',
      ),
    );
    expect(r.status).toBe(200);
    expect((await r.json()).roads).toHaveLength(1);
    expect(chamadas).toHaveLength(3);
    expect(chamadas[0]).toContain('lz4.overpass-api.de');
    expect(chamadas[1]).toContain('overpass-api.de');
    expect(chamadas[2]).toContain('maps.mail.ru');
  });

  it('proxy de tiles Terrarium valida zoom/bounds e devolve image/png cacheado', async () => {
    const bad = await worker.fetch(new Request('https://draw-map.example/api/terrain/19/0/0.png'));
    expect(bad.status).toBe(400);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        expect(String(url)).toContain(
          'elevation-tiles-prod.s3.us-east-1.amazonaws.com/v2/terrarium/12/1454/2428.png',
        );
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }),
    );

    const ok = await worker.fetch(
      new Request('https://draw-map.example/api/terrain/12/1454/2428.png'),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('cache-control')).toContain('max-age=604800');
  });

  it('repassa Retry-After em /api/roads quando Overpass retorna 429 e devolve 404 para rotas inexistentes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '4' } }),
      ),
    );

    const r = await worker.fetch(
      new Request(
        'https://draw-map.example/api/roads?south=-32.05&west=-52.13&north=-32.04&east=-52.12',
      ),
    );
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBe('4');

    const notFound = await worker.fetch(new Request('https://draw-map.example/api/inexistente'));
    expect(notFound.status).toBe(404);
  });

  it('responde GET /api/snap via OSRM nearest e faz cache HIT na segunda chamada', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 'Ok',
            waypoints: [{ location: [-52.1231, -32.0452], distance: 12.4 }],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const url = 'https://draw-map.example/api/snap?lat=-32.045&lng=-52.123&profile=hiking-beta';
    const r1 = await worker.fetch(new Request(url));
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-routing-provider')).toBe('osrm-nearest');
    expect(r1.headers.get('x-cache')).toBe('MISS');
    expect(await r1.json()).toEqual({ lat: -32.0452, lng: -52.1231, distance_m: 12 });

    const r2 = await worker.fetch(new Request(url));
    expect(r2.status).toBe(200);
    expect(r2.headers.get('x-cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('proxy /api/icons/search e /api/icons/svg valida ID, cacheia e respeita CSP', async () => {
    const fetchMock = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('/search?')) {
        return new Response(JSON.stringify({ icons: ['mdi:heart', 'INVALID_ID', 'lucide:cat'] }), {
          status: 200,
        });
      }
      return new Response('<svg viewBox="0 0 24 24"><path d="M0 0 L10 10 Z"/></svg>', {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const rSearch = await worker.fetch(
      new Request('https://draw-map.example/api/icons/search?q=heart&limit=10'),
    );
    expect(rSearch.status).toBe(200);
    expect(await rSearch.json()).toEqual({
      icons: [
        { id: 'mdi:heart', prefix: 'mdi', name: 'heart' },
        { id: 'lucide:cat', prefix: 'lucide', name: 'cat' },
      ],
      queryUsed: 'heart',
      translated: false,
    });

    const rBad = await worker.fetch(
      new Request('https://draw-map.example/api/icons/svg?id=../../etc/passwd'),
    );
    expect(rBad.status).toBe(400);

    const rSvg = await worker.fetch(
      new Request('https://draw-map.example/api/icons/svg?id=mdi:heart'),
    );
    expect(rSvg.status).toBe(200);
    expect(rSvg.headers.get('content-type')).toContain('image/svg+xml');
    expect(rSvg.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(await rSvg.text()).toContain('<svg');

    const rSvgHit = await worker.fetch(
      new Request('https://draw-map.example/api/icons/svg?id=mdi:heart'),
    );
    expect(rSvgHit.headers.get('x-cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('estaticiza SVGs animados (line-md) em /api/icons/svg', async () => {
    const animatedSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
      '<path fill="currentColor" fill-opacity="0" d="M12 8Z">' +
      '<animate fill="freeze" attributeName="fill-opacity" to="1"/></path>' +
      '<path fill="none" stroke="currentColor" stroke-dasharray="30" d="M12 8Z">' +
      '<animate fill="freeze" attributeName="stroke-dashoffset" values="30;0"/></path></svg>';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(animatedSvg, { status: 200 })),
    );
    const res = await worker.fetch(
      new Request('https://draw-map.example/api/icons/svg?id=line-md:heart-filled'),
    );
    expect(res.status).toBe(200);
    const texto = await res.text();
    expect(texto).not.toContain('<animate');
    expect(texto).not.toContain('stroke-dasharray');
    expect(texto).toContain('fill-opacity="1"');
  });

  it('delega caminhos estáticos para env.ASSETS', async () => {
    const assetsFetch = vi.fn(async () => new Response('ok-asset', { status: 200 }));
    const res = await worker.fetch(new Request('https://draw-map.example/'), {
      ASSETS: { fetch: assetsFetch },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok-asset');
    expect(assetsFetch).toHaveBeenCalledTimes(1);
  });

  it('traduz termos PT->EN no /api/icons/search e protege /api/images/proxy contra SSRF', async () => {
    const fetchMock = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('api.iconify.design/search')) {
        expect(s).toContain('query=dinosaur');
        return new Response(
          JSON.stringify({ icons: ['mdi:dinosaur', 'lucide:bone', 'fa6-solid:dragon'] }),
          { status: 200 },
        );
      }
      if (s.includes('commons.wikimedia.org/w/api.php')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                1: {
                  index: 1,
                  title: 'File:Dinosaur_silhouette.svg',
                  imageinfo: [
                    {
                      mime: 'image/svg+xml',
                      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Dino.svg',
                      thumburl:
                        'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Dino.png',
                      width: 200,
                      height: 150,
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const rIcon = await worker.fetch(
      new Request('https://draw-map.example/api/icons/search?q=dinossauro&style=outline'),
    );
    expect(rIcon.status).toBe(200);
    const bodyIcon = await rIcon.json();
    expect(bodyIcon.translated).toBe(true);
    expect(bodyIcon.queryUsed).toBe('dinosaur');
    expect(bodyIcon.icons[0].id).toBe('lucide:bone');

    const rWiki = await worker.fetch(
      new Request('https://draw-map.example/api/images/search?q=dinossauro&silhouette=1'),
    );
    expect(rWiki.status).toBe(200);
    const bodyWiki = await rWiki.json();
    expect(bodyWiki.images).toHaveLength(1);
    expect(bodyWiki.images[0].title).toBe('Dinosaur silhouette');

    const rSsrf = await worker.fetch(
      new Request('https://draw-map.example/api/images/proxy?url=http://169.254.169.254/latest'),
    );
    expect(rSsrf.status).toBe(400);

    const rProxy = await worker.fetch(
      new Request(
        'https://draw-map.example/api/images/proxy?url=https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Dino.png',
      ),
    );
    expect(rProxy.status).toBe(200);
    expect(rProxy.headers.get('content-type')).toBe('image/png');
  });
});
