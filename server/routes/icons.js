'use strict';

/**
 * @file server/routes/icons.js
 * @description Proxies cacheados e gratuitos (zero chave, CSP `connect-src 'self'`):
 * - Iconify API (com tradução local PT→EN, `limit` até 96 e filtro de estilo)
 * - Wikimedia Commons API (qualquer termo PT/EN + filtro opcional de silhueta/SVG)
 * - Proxy seguro de imagens com allowlist estrita (`upload.wikimedia.org`)
 */

const express = require('express');
const config = require('../config');
const CacheTTL = require('../lib/cache');
const { ErroUpstream, asyncHandler, responderErroUpstream } = require('../lib/http');
const { filtrarIconesPorEstilo, traduzirTermoBusca } = require('../lib/search-terms');

const ICONIFY_BASE = 'https://api.iconify.design';
const OPENVERSE_API = 'https://api.openverse.org/v1/images/';
const WIKIMEDIA_API = 'https://commons.wikimedia.org/w/api.php';
const IMAGE_PROXY_HOSTS = new Set([
  'api.openverse.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
]);
const REGEX_ICON_ID = /^[a-z0-9-]+:[a-z0-9-]+$/;
const MAX_SVG_BYTES = 32_768;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const TIMEOUT_ICONIFY_MS = 5_000;
const TIMEOUT_WIKI_MS = 6_000;
const MIMES_IMAGEM = new Set(['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp']);

const cacheBusca = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 200 });
const cacheSvg = new CacheTTL({ ttlMs: 24 * 60 * 60 * 1000, maxEntradas: 400 });
const cacheWikiBusca = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 150 });
const cacheWikiImg = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 120 });

function urlImagemPermitida(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return null;
    if (!IMAGE_PROXY_HOSTS.has(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function estaticizarSvg(svg) {
  if (!svg || !svg.includes('<animate')) return svg;
  let out = svg.replace(
    /<(path|circle|rect|ellipse|polygon|polyline)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
    (_full, tag, attrs, inner) => {
      let nextAttrs = attrs;
      const mFill = inner.match(
        /<animate\b[^>]*attributeName=["']fill-opacity["'][^>]*to=["']([^"']+)["']/i,
      );
      if (mFill) {
        nextAttrs = /\bfill-opacity=/.test(nextAttrs)
          ? nextAttrs.replace(/\bfill-opacity=["'][^"']*["']/, `fill-opacity="${mFill[1]}"`)
          : `${nextAttrs} fill-opacity="${mFill[1]}"`;
      }
      if (/attributeName=["']stroke-dashoffset["']/i.test(inner)) {
        nextAttrs = nextAttrs.replace(/\s+stroke-dash(?:array|offset)=["'][^"']*["']/gi, '');
      }
      const nextInner = inner.replace(/<animate\b[^>]*?(?:\/>|>[\s\S]*?<\/animate>)/gi, '');
      return `<${tag}${nextAttrs}>${nextInner}</${tag}>`;
    },
  );
  if (/attributeName=["']stroke-dashoffset["']/i.test(out)) {
    out = out.replace(/\s+stroke-dash(?:array|offset)=["'][^"']*["']/gi, '');
  }
  return out.replace(/<animate\b[^>]*?(?:\/>|>[\s\S]*?<\/animate>)/gi, '');
}

async function buscarOpenverse(query, stylePrompt, silhouette, page, limit, headers) {
  const customStyle = stylePrompt && stylePrompt.toLowerCase() !== 'silhouette' ? stylePrompt : '';
  const termo = customStyle ? `${query} ${customStyle}` : query;
  const qs = new URLSearchParams({
    q: termo,
    page: String(page),
    page_size: String(Math.min(20, limit)),
    ...(silhouette ? { category: 'illustration' } : {}),
  });
  const res = await fetch(`${OPENVERSE_API}?${qs.toString()}`, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_WIKI_MS),
  });
  if (!res.ok) return { images: [], hasMore: false, nextPage: null };
  const dados = await res.json();
  const pageCount = Number(dados?.page_count) || 1;
  const images = (Array.isArray(dados?.results) ? dados.results : [])
    .map((item) => {
      const thumbUrl = urlImagemPermitida(item?.thumbnail);
      if (!thumbUrl) return null;
      const mime = item?.filetype === 'svg' ? 'image/svg+xml' : 'image/jpeg';
      return {
        title: String(item?.title || 'Image')
          .replace(/\s+/g, ' ')
          .slice(0, 60),
        mime,
        thumbUrl,
        fullUrl: thumbUrl,
        width: Number(item?.width) || 0,
        height: Number(item?.height) || 0,
      };
    })
    .filter(Boolean);
  const hasMore = page < pageCount && images.length > 0;
  return { images, hasMore, nextPage: hasMore ? page + 1 : null };
}

function criarRotasIcons() {
  const router = express.Router();

  router.get(
    '/icons/search',
    asyncHandler(async (req, res) => {
      const qRaw = String(req.query?.q ?? '')
        .trim()
        .slice(0, 60);
      if (qRaw.length < 2) {
        return res.status(400).json({ erro: 'Informe ao menos 2 caracteres para buscar ícones.' });
      }
      const { query, translated } = traduzirTermoBusca(qRaw);
      const styleRaw = String(req.query?.style ?? 'all').toLowerCase();
      const style = styleRaw === 'outline' || styleRaw === 'solid' ? styleRaw : 'all';
      const limitParam = req.query?.limit;
      const limitBruto =
        limitParam === undefined || limitParam === null || limitParam === ''
          ? NaN
          : Number(limitParam);
      const limit = Number.isFinite(limitBruto)
        ? Math.max(1, Math.min(128, Math.trunc(limitBruto)))
        : 128;
      const upstreamLimit = Math.min(999, style === 'all' ? limit : 128);

      const chave = `${query.toLowerCase()}|${limit}|${style}`;
      const cached = cacheBusca.get(chave);
      if (cached) return res.set('X-Cache', 'HIT').json(cached);

      const url = `${ICONIFY_BASE}/search?${new URLSearchParams({
        query,
        limit: String(upstreamLimit),
      }).toString()}`;
      try {
        let resposta;
        try {
          resposta = await fetch(url, {
            headers: { Accept: 'application/json', 'User-Agent': config.userAgent },
            signal: AbortSignal.timeout(TIMEOUT_ICONIFY_MS),
          });
        } catch (erro) {
          const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
          throw new ErroUpstream(
            expirou ? 'Busca de ícones excedeu o tempo limite.' : 'Falha ao acessar Iconify API.',
            { status: expirou ? 504 : 502, causa: erro },
          );
        }

        if (!resposta.ok) {
          throw new ErroUpstream('Iconify API indisponível no momento.', {
            status: resposta.status === 429 ? 503 : 502,
            upstreamStatus: resposta.status,
          });
        }

        const dados = await resposta.json();
        const validIds = (Array.isArray(dados?.icons) ? dados.icons : []).filter(
          (id) => typeof id === 'string' && REGEX_ICON_ID.test(id),
        );
        const filtrados = filtrarIconesPorEstilo(validIds, style).slice(0, limit);
        const icons = filtrados.map((id) => {
          const [prefix, name] = id.split(':');
          return { id, prefix, name };
        });

        const payload = { icons, queryUsed: query, translated };
        cacheBusca.set(chave, payload);
        return res
          .set('X-Cache', 'MISS')
          .set('Cache-Control', 'public, max-age=3600')
          .json(payload);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'busca de ícones');
      }
    }),
  );

  router.get(
    '/icons/svg',
    asyncHandler(async (req, res) => {
      const id = String(req.query?.id ?? '').trim();
      if (!REGEX_ICON_ID.test(id)) {
        return res.status(400).json({ erro: 'Identificador de ícone inválido.' });
      }
      const cached = cacheSvg.get(id);
      if (cached) {
        return res
          .set('X-Cache', 'HIT')
          .set('Content-Type', 'image/svg+xml; charset=utf-8')
          .set('Cache-Control', 'public, max-age=86400')
          .send(cached);
      }

      const [prefix, name] = id.split(':');
      const url = `${ICONIFY_BASE}/${prefix}/${name}.svg?width=100&height=100`;
      try {
        let resposta;
        try {
          resposta = await fetch(url, {
            headers: { Accept: 'image/svg+xml', 'User-Agent': config.userAgent },
            signal: AbortSignal.timeout(TIMEOUT_ICONIFY_MS),
          });
        } catch (erro) {
          const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
          throw new ErroUpstream(
            expirou ? 'Download de SVG excedeu o tempo limite.' : 'Falha ao baixar ícone SVG.',
            { status: expirou ? 504 : 502, causa: erro },
          );
        }

        if (!resposta.ok) {
          throw new ErroUpstream('Ícone SVG indisponível.', {
            status: resposta.status === 404 ? 404 : 502,
            upstreamStatus: resposta.status,
          });
        }

        const svgBruto = await resposta.text();
        if (!svgBruto.includes('<svg') || svgBruto.length > MAX_SVG_BYTES) {
          throw new ErroUpstream('Resposta SVG inválida ou muito grande.', { status: 502 });
        }
        const svg = estaticizarSvg(svgBruto);

        cacheSvg.set(id, svg);
        return res
          .set('X-Cache', 'MISS')
          .set('Content-Type', 'image/svg+xml; charset=utf-8')
          .set('Cache-Control', 'public, max-age=86400')
          .send(svg);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'svg de ícone');
      }
    }),
  );

  router.get(
    '/images/search',
    asyncHandler(async (req, res) => {
      const qRaw = String(req.query?.q ?? '')
        .trim()
        .slice(0, 60);
      if (qRaw.length < 2) {
        return res.status(400).json({ erro: 'Informe ao menos 2 caracteres para buscar imagens.' });
      }
      const silhouette = req.query?.silhouette !== '0';
      const stylePromptRaw = String(req.query?.stylePrompt ?? (silhouette ? 'silhouette' : ''))
        .replace(/[^a-z0-9\s-]/gi, '')
        .trim()
        .slice(0, 40);
      const pageRaw = Number(req.query?.page);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;
      const offsetRaw = Number(req.query?.offset);
      const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? Math.trunc(offsetRaw) : 0;
      const limitImgParam = req.query?.limit;
      const limitBruto =
        limitImgParam === undefined || limitImgParam === null || limitImgParam === ''
          ? NaN
          : Number(limitImgParam);
      const limit = Number.isFinite(limitBruto)
        ? Math.max(1, Math.min(36, Math.trunc(limitBruto)))
        : 24;
      const { query, translated } = traduzirTermoBusca(qRaw);
      const chave = `${silhouette ? 'sil' : 'all'}|${stylePromptRaw.toLowerCase()}|p${page}|o${offset}|${query.toLowerCase()}|${limit}`;
      const cached = cacheWikiBusca.get(chave);
      if (cached) return res.set('X-Cache', 'HIT').json(cached);

      const headers = { Accept: 'application/json', 'User-Agent': config.userAgent };
      try {
        let images = [];
        let provider = 'openverse';
        let hasMore = false;
        let nextPage = null;
        let nextOffset = null;
        if (offset === 0) {
          try {
            const ov = await buscarOpenverse(
              query,
              stylePromptRaw,
              silhouette,
              page,
              limit,
              headers,
            );
            images = ov.images;
            hasMore = ov.hasMore;
            nextPage = ov.nextPage;
          } catch {
            images = [];
          }
        }

        if (images.length === 0) {
          provider = 'wikimedia';
          const gsrsearch = silhouette
            ? `${query}${stylePromptRaw ? ` ${stylePromptRaw}` : ''} filemime:svg`
            : `${query}${stylePromptRaw ? ` ${stylePromptRaw}` : ''}`;
          const params = {
            action: 'query',
            generator: 'search',
            gsrnamespace: '6',
            gsrlimit: String(limit),
            gsrsearch,
            prop: 'imageinfo',
            iiprop: 'url|mime|size',
            iiurlwidth: '280',
            format: 'json',
          };
          if (offset > 0) params.gsroffset = String(offset);
          const url = `${WIKIMEDIA_API}?${new URLSearchParams(params).toString()}`;

          let resposta;
          try {
            resposta = await fetch(url, {
              headers,
              signal: AbortSignal.timeout(TIMEOUT_WIKI_MS),
            });
          } catch (erro) {
            const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
            throw new ErroUpstream(
              expirou
                ? 'Busca de imagens excedeu o tempo limite.'
                : 'Falha ao acessar serviços de imagem.',
              { status: expirou ? 504 : 502, causa: erro },
            );
          }
          if (!resposta.ok) {
            throw new ErroUpstream('Serviço de imagens indisponível no momento.', {
              status: resposta.status === 429 ? 503 : 502,
              upstreamStatus: resposta.status,
            });
          }
          const dados = await resposta.json();
          if (dados?.error?.code) {
            throw new ErroUpstream('Busca de imagens ocupada no momento. Tente novamente.', {
              status: 503,
              upstreamStatus: 503,
            });
          }
          const pages = dados?.query?.pages ? Object.values(dados.query.pages) : [];
          images = pages
            .sort((a, b) => (a.index ?? 999) - (b.index ?? 999))
            .map((pageObj) => {
              const info = pageObj?.imageinfo?.[0];
              if (!info || !MIMES_IMAGEM.has(info.mime)) return null;
              const thumbUrl = urlImagemPermitida(info.thumburl || info.url);
              const fullUrl = urlImagemPermitida(
                info.mime === 'image/svg+xml' ? info.url : thumbUrl,
              );
              if (!thumbUrl || !fullUrl) return null;
              const title = String(pageObj.title || '')
                .replace(/^File:/i, '')
                .replace(/\.[a-z0-9]+$/i, '')
                .replace(/_/g, ' ')
                .slice(0, 60);
              return {
                title: title || 'Image',
                mime: info.mime,
                thumbUrl,
                fullUrl,
                width: Number(info.width) || 0,
                height: Number(info.height) || 0,
              };
            })
            .filter(Boolean)
            .slice(0, limit);
          if (Number.isFinite(Number(dados?.continue?.gsroffset))) {
            nextOffset = Number(dados.continue.gsroffset);
            hasMore = true;
          }
        }

        const payload = {
          images,
          queryUsed: query,
          translated,
          provider,
          hasMore,
          nextPage,
          nextOffset,
        };
        cacheWikiBusca.set(chave, payload);
        return res
          .set('X-Cache', 'MISS')
          .set('Cache-Control', 'public, max-age=1800')
          .json(payload);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'busca imagens');
      }
    }),
  );

  router.get(
    '/images/proxy',
    asyncHandler(async (req, res) => {
      const target = urlImagemPermitida(req.query?.url);
      if (!target) {
        return res.status(400).json({ erro: 'URL de imagem não permitida.' });
      }
      const cached = cacheWikiImg.get(target);
      if (cached) {
        return res
          .set('X-Cache', 'HIT')
          .set('Content-Type', cached.contentType)
          .set('Cache-Control', 'public, max-age=86400')
          .send(cached.buf);
      }
      try {
        let resposta;
        try {
          resposta = await fetch(target, {
            headers: { 'User-Agent': config.userAgent },
            signal: AbortSignal.timeout(TIMEOUT_WIKI_MS),
          });
        } catch (erro) {
          const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
          throw new ErroUpstream(
            expirou ? 'Download de imagem excedeu o tempo limite.' : 'Falha ao baixar imagem.',
            { status: expirou ? 504 : 502, causa: erro },
          );
        }
        if (!resposta.ok) {
          throw new ErroUpstream('Imagem indisponível.', {
            status: resposta.status === 404 ? 404 : 502,
            upstreamStatus: resposta.status,
          });
        }
        const ct = String(resposta.headers.get('content-type') || '')
          .split(';')[0]
          .trim();
        if (!ct.startsWith('image/')) {
          throw new ErroUpstream('Conteúdo retornado não é imagem.', { status: 502 });
        }
        const arr = await resposta.arrayBuffer();
        if (arr.byteLength === 0 || arr.byteLength > MAX_IMAGE_BYTES) {
          throw new ErroUpstream('Imagem vazia ou excede limite de 2 MB.', { status: 502 });
        }
        const buf = Buffer.from(arr);
        cacheWikiImg.set(target, { buf, contentType: ct });
        return res
          .set('X-Cache', 'MISS')
          .set('Content-Type', ct)
          .set('Cache-Control', 'public, max-age=86400')
          .send(buf);
      } catch (erro) {
        return responderErroUpstream(res, erro, 'proxy imagem');
      }
    }),
  );

  return router;
}

module.exports = criarRotasIcons;
