# Draw Map

Planejador de rotas de **GPS Art / Strava Art** que converte traços livres, formas geométricas, SVGs e texto em traço único em rotas contínuas sobre ruas reais, prontas para exportar em `.gpx`, `.tcx`, `.geojson` ou `.png`.

- **Demo online:** https://draw-map-1057590426122.us-east1.run.app
- **Design System:** [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md)
- **Guia para agentes:** [`AGENTS.md`](AGENTS.md)
- **Histórico de versões:** [`CHANGELOG.md`](CHANGELOG.md)

## Por que existe

Desenhar Strava Art à mão sobre mapas exige equilibrar silhueta reconhecível, sentido das ruas, distância alvo e ausência de sobreposição excessiva — geralmente alternando entre editores de imagem em camadas e planejadores de rota sem suporte a moldes. O **Draw Map** reúne desenho sobre mapa, alinhamento à grade viária da cidade, camadas de scouting (ruas e barreiras) e exportação multi-formato num único estúdio web sem login e sem dependências de banco de dados.

## Quick Start

```bash
cp .env.example .env
npm install
npm start
```

Requer **Node.js ≥ 22.12** e acesso à internet para tiles OpenStreetMap, Nominatim, BRouter e Overpass API.

## Funcionalidades principais

- **Modos de desenho:** **Points** (`1`), **Free** (`2` ou `Shift+clique`), **Pencil** (`3`, simplificação + snap ao grafo local) e **Shape** (`4`).
- **Perfil padrão Walking (`foot`):** alterna livremente entre **Walking**, **Cycling** e **Free** sem destruir moldes ativos.
- **Shape Studio + Auto-Fit:** formas nativas, catálogo extra (`public/data/shapes.json`), texto single-stroke (estilo Hershey), importação de `.svg`, vetorização de silhueta em imagem de referência, espelhamento horizontal, **Align grid** (detecção do ângulo dominante da malha viária) e **Find a better spot**.
- **Scouting cartográfico:** camadas **Clean / OSM / Sat**, overlay de **Roads** (alimenta o snap local do lápis) e **Barriers** (rios, ferrovias e rodovias via Overpass).
- **Edição e histórico:** arraste de marcadores, inserção de ponto intermediário com botão direito, **Undo/Redo** (`Ctrl+Z` / `Ctrl+Y`), botão **Undo** no toast de **Clear All**, inversão de sentido, fechamento de loop e métricas de distância, tempo, curvas e overlap.
- **Exportação unificada:** GPX 1.1, TCX, GeoJSON e cartão PNG, além de link compartilhável na URL e persistência local versionada (`localStorage`).

## Arquitetura

```mermaid
flowchart LR
    U["Usuário (Browser)"] --> FE["Frontend Estático\nLeaflet + ES Modules\n(public/js/*)"]
    FE -->|"/api/rota, /api/route-points\n/api/pesquisa, /api/roads, /api/barriers"| API["Express Proxy v2.1.0\nHelmet · CSP · Rate Limit · Cache TTL\n(server/*)"]
    API --> BR["BRouter\n(Roteamento)"]
    API --> NM["Nominatim OSM\n(Geocodificação)"]
    API --> OV["Overpass API\n(Ruas e Barreiras)"]
    FE -.->|"Tiles"| OSM["OpenStreetMap Tiles"]
```

- **Zero CDN crítico:** Leaflet é copiado localmente para `public/vendor/` pelo `postinstall`.
- **Estado único e imutável:** `public/js/core/state.js` centraliza snapshots e histórico em memória.
- **Resiliência HTTP:** proxy com `AbortSignal.timeout`, cache TTL em memória, rate limiting e logs JSON estruturados (`server/lib/logger.js`). No cliente, `public/js/services/api.js` aplica retentativas com `Retry-After` e jitter.
- **Núcleo geodésico espelhado:** `server/lib/geo.js` (CommonJS) e `public/js/core/geo.js` (ESM) mantêm paridade numérica validada por `tests/unit/geo-parity.test.js`.

## Invariantes & Limitações

- **Branch única:** `main` é a fonte de verdade.
- **Perfil inicial:** a aplicação inicia sempre em **Walking (`foot`)**.
- **Design limpo:** zero emojis na interface; seguir tokens e convenções de [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md).
- **Cache de assets:** `.html`, `.js` e `.css` saem com `Cache-Control: no-cache`; ao alterar frontend estático, incremente `?v=N` em `public/index.html`.
- **Paridade geo:** qualquer alteração em `public/js/core/geo.js` exige espelhamento em `server/lib/geo.js` (incluindo `detectarAnguloMalha`).
- **Limitações atuais:**
  - Sem backend de banco/contas; desenhos persistem apenas no `localStorage` do navegador (ou via link compartilhável).
  - As camadas Overpass (`/api/roads`, `/api/barriers`) limitam o bounding box a `0.25° × 0.25°` para proteger o serviço público.
  - Disponibilidade de roteamento e scouting depende das instâncias públicas do BRouter, Nominatim e Overpass.

<details>
<summary>Referência de API e variáveis de ambiente</summary>

### Endpoints HTTP

| Método | Rota                                      | Descrição                                                     |
| ------ | ----------------------------------------- | ------------------------------------------------------------- |
| `GET`  | `/api/health`                             | Status, versão, ambiente e uptime                             |
| `GET`  | `/api/pesquisa?q=<termo>`                 | Autocomplete via Nominatim (cache 24 h)                       |
| `GET`  | `/api/rota?lonlats=...&profile=...`       | Roteamento BRouter (proxy com cache)                          |
| `POST` | `/api/route-points`                       | Roteamento multi-ponto (2–25 pontos, pernas ≤ 8 km)           |
| `GET`  | `/api/roads?south=&west=&north=&east=`    | Malha viária Overpass (`≤ 0.25°`, cache 30 min)               |
| `GET`  | `/api/barriers?south=&west=&north=&east=` | Rios, ferrovias e rodovias Overpass (`≤ 0.25°`, cache 30 min) |

### Variáveis de ambiente (`.env`)

| Variável                 | Padrão                                         | Descrição                                        |
| ------------------------ | ---------------------------------------------- | ------------------------------------------------ |
| `PORT`                   | `3000`                                         | Porta HTTP                                       |
| `NODE_ENV`               | `development`                                  | `development`, `production` ou `test`            |
| `CONTACT_EMAIL`          | `contato@exemplo.com`                          | Contato no `User-Agent` (exigido pelo Nominatim) |
| `BROUTER_URL`            | `https://brouter.de/brouter`                   | Endpoint primário do BRouter                     |
| `BROUTER_FALLBACK_URLS`  | `https://bikerouter.de/brouter-engine/brouter` | Espelhos BRouter (CSV; vazio desativa)           |
| `OSRM_FALLBACK_URL`      | `https://routing.openstreetmap.de`             | Fallback OSRM FOSSGIS (vazio desativa)           |
| `NOMINATIM_URL`          | `https://nominatim.openstreetmap.org`          | Endpoint do Nominatim                            |
| `OVERPASS_URL`           | `https://overpass-api.de/api/interpreter`      | Endpoint primário da Overpass API                |
| `OVERPASS_FALLBACK_URLS` | `https://maps.mail.ru/...`                     | Espelhos Overpass (CSV; vazio desativa)          |
| `UPSTREAM_TIMEOUT_MS`    | `12000`                                        | Timeout das APIs externas (ms)                   |
| `RATE_LIMIT_WINDOW_MS`   | `60000`                                        | Janela do rate limit (ms)                        |
| `RATE_LIMIT_MAX`         | `60`                                           | Máximo de requisições por IP na janela           |
| `TRUST_PROXY`            | `false`                                        | Ative atrás de proxy reverso (Cloud Run)         |

</details>

## Scripts e testes

```bash
npm run dev            # Desenvolvimento com reload nativo (node --watch)
npm run lint           # ESLint
npm run format:check   # Prettier
npm test               # Testes unitários e de rotas (Vitest)
npm run test:e2e       # Testes E2E (Playwright)
```

Em ambientes com Chrome/Chromium pré-instalado fora do cache do Playwright:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome npm run test:e2e
```

## Licença

Apache-2.0
