'use strict';

/**
 * @file server/routes/icons.js
 * @description Proxy cacheado da Iconify API (open source, CORS *, zero chave)
 * para busca legal de silhuetas/ícones vetoriais mantendo CSP `connect-src 'self'`.
 * - `GET /api/icons/search?q=<termo>&limit=24`
 * - `GET /api/icons/svg?id=<prefix:name>`
 */

const express = require('express');
const config = require('../config');
const CacheTTL = require('../lib/cache');
const { ErroUpstream, asyncHandler, responderErroUpstream } = require('../lib/http');

const ICONIFY_BASE = 'https://api.iconify.design';
const REGEX_ICON_ID = /^[a-z0-9-]+:[a-z0-9-]+$/;
const MAX_SVG_BYTES = 32_768;
const TIMEOUT_ICONIFY_MS = 5_000;

const cacheBusca = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 200 });
const cacheSvg = new CacheTTL({ ttlMs: 24 * 60 * 60 * 1000, maxEntradas: 400 });

function criarRotasIcons() {
  const router = express.Router();

  router.get(
    '/icons/search',
    asyncHandler(async (req, res) => {
      const q = String(req.query?.q ?? '')
        .trim()
        .slice(0, 60);
      if (q.length < 2) {
        return res.status(400).json({ erro: 'Informe ao menos 2 caracteres para buscar ícones.' });
      }
      const limitBruto = Number(req.query?.limit);
      const limit = Number.isFinite(limitBruto)
        ? Math.max(1, Math.min(48, Math.trunc(limitBruto)))
        : 24;
      const chave = `${q.toLowerCase()}|${limit}`;
      const cached = cacheBusca.get(chave);
      if (cached) return res.set('X-Cache', 'HIT').json(cached);

      const url = `${ICONIFY_BASE}/search?${new URLSearchParams({ query: q, limit: String(limit) }).toString()}`;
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
        const rawIcons = Array.isArray(dados?.icons) ? dados.icons : [];
        const icons = rawIcons
          .filter((id) => typeof id === 'string' && REGEX_ICON_ID.test(id))
          .slice(0, limit)
          .map((id) => {
            const [prefix, name] = id.split(':');
            return { id, prefix, name };
          });

        const payload = { icons };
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

        const svg = await resposta.text();
        if (!svg.includes('<svg') || svg.length > MAX_SVG_BYTES) {
          throw new ErroUpstream('Resposta SVG inválida ou muito grande.', { status: 502 });
        }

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

  return router;
}

module.exports = criarRotasIcons;
