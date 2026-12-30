# Arquitetura

O **Draw Map** separa apresentação interativa (100% client-side, zero-build ES Modules) de uma camada fina de proxy stateless para APIs públicas de mapas, geocodificação, ícones, imagens e relevo — com duas implementações equivalentes: **Express (Node 22+)** para uso local/containers e **Cloudflare Worker** para produção gratuita na borda.

## 1. Visão de contexto (C4)

```mermaid
flowchart LR
    U["Usuário (Browser)"] --> SPA["Frontend Estático\nLeaflet + ES Modules\n(public/js/*)"]
    SPA -->|"Tiles + crossOrigin"| OSM["OpenStreetMap / Esri / Topo"]
    SPA -->|"/api/* (CSP connect-src 'self')"| EDGE["Proxy Stateless\nCloudflare Worker (worker/index.js)\nou Express (server/*)"]
    EDGE --> BR["BRouter / Bikerouter / OSRM"]
    EDGE --> NM["Nominatim (OSM)"]
    EDGE --> OV["Overpass API (4 mirrors)"]
    EDGE --> IC["Iconify API (SVG)"]
    EDGE --> IMG["Openverse / Wikimedia Commons"]
    EDGE --> DEM["AWS Terrarium Elevation Tiles"]
```

## 2. Organização do repositório

```text
Draw-Map/
├── public/                     # Frontend zero-build servido diretamente
│   ├── index.html              # Estrutura HTML + SVG inline + cache-bust (?v=N)
│   ├── css/style.css           # Design tokens e layout responsivo (DESIGN_SYSTEM.md)
│   ├── vendor/leaflet/         # Leaflet copiado no postinstall (zero CDN crítico)
│   ├── data/shapes.json        # Catálogo adicional de formas pré-definidas
│   └── js/
│       ├── main.js             # Bootstrap, eventos globais, menu ≡, atalhos e fidelidade
│       ├── core/               # Módulos puros (zero DOM acoplado, testáveis em Node)
│       │   ├── state.js        # Fonte única da verdade + snapshots imutáveis
│       │   ├── history.js      # Pilha de Undo/Redo em memória (não vai p/ LocalStorage)
│       │   ├── persistence.js  # Persistência versionada no LocalStorage
│       │   ├── geo.js          # Haversine, projeção Mercator, orientação da malha
│       │   ├── metrics.js      # Distância, overlap, F1 simétrico, saltos isolados, ruído
│       │   ├── road-graph.js   # Grafo viário local, Dijkstra e snap
│       │   ├── rpp-solver.js   # Rural Postman Problem (MST + MWPM + Hierholzer)
│       │   ├── image-tracer.js # Vetorizador Moore-Neighbor + Douglas-Peucker
│       │   ├── svg-parser.js   # Importação de caminhos SVG para moldes normalizados
│       │   ├── text-shape.js   # Tipografia single-stroke (estilo Hershey)
│       │   ├── elevation.js    # Decodificação RGB AWS Terrarium (D+)
│       │   ├── route-import.js # Parser GPX/KML/GeoJSON
│       │   ├── settings.js     # Preferências persistidas (unidades, cores, pacing)
│       │   ├── share.js        # Serialização compacta na URL
│       │   ├── i18n.js         # pt-BR (padrão) e en + bandeiras SVG circulares
│       │   └── utils.js        # Helpers puros
│       ├── map/                # Integração com Leaflet e ferramentas interativas
│       │   ├── map.js          # Estilos base, favoritos e crossOrigin OSM
│       │   ├── draw.js         # Pontos, Livre, Pausa, Split, Keep, Limpar ruído
│       │   ├── pencil.js       # Traço livre à mão com simplificação e snap local
│       │   ├── shapes.js       # Molde interativo (mover, girar, escalar, espelhar)
│       │   ├── shape-studio.js # Auto-Fit, Equilíbrio Ruas↔Livre, Spots e máscara
│       │   ├── search-area.js  # Máscara raster 512 px OSM + pincel/borracha suave
│       │   ├── image-overlay.js# Imagem de referência vinculada ou livre + rotação CSS
│       │   ├── paint-optimizer.js # Modo Pintar ruas + guardas do solver RPP
│       │   ├── ghost-route.js  # Estimativa visual pelas ruas em trechos livres
│       │   ├── layers.js       # Camadas Ruas, Barreiras e Cobertura
│       │   ├── preview.js      # Prévia interativa do próximo clique
│       │   └── render.js       # Desenho da rota, setas, selos 1/2/3 e anéis âmbar
│       ├── services/api.js     # Cliente HTTP com AbortSignal.timeout e retentativa
│       ├── export/             # GPX 1.1 (com presets Watch Fit 3), TCX, GeoJSON, PNG
│       └── ui/                 # Painéis, modais (Descoberta, Settings), busca, toasts
├── server/                     # Proxy Express (Node 22+)
│   ├── config.js               # Env vars e defaults
│   ├── routes/                 # routing, geocode, osm, icons, images
│   └── lib/                    # cache, geo (espelho), http, logger JSON, validators
├── worker/index.js             # Cloudflare Worker (espelho leve, zero deps externas)
├── tests/
│   ├── unit/                   # Vitest (jsdom + Node, 34 arquivos / 250+ testes)
│   └── e2e/                    # Playwright Chromium (13 fluxos desktop + mobile)
└── docs/                       # Esta documentação modular + assets visuais
```

## 3. Modelo de estado e ciclo de vida

- **Snapshot único:** `core/state.js` concentra `coordenadasNiveis`, `segmentosRota`, `modosTraco` (`'rua' | 'livre' | 'pausa'`), `perfilRota` (`'foot'` por padrão), `mapa` e metadados.
- **Undo/Redo efêmero:** `core/history.js` guarda somente snapshots em memória (não polui o `localStorage`).
- **Renderização incremental:** operações de _append_ atualizam apenas o novo trecho e checam vértices isolados sem reconstruir o mapa inteiro.
- **Zero `innerHTML` com dados dinâmicos:** toda UI dinâmica (menu `≡`, listas, tooltips, cards de `Spots`, modais) usa `createElement`, `createElementNS` e `textContent`.

## 4. Resiliência, cache e failover

```mermaid
sequenceDiagram
    participant C as Browser (api.js)
    participant P as Proxy (Worker / Express)
    participant B1 as BRouter primário
    participant B2 as Bikerouter fallback
    participant O as OSRM FOSSGIS

    C->>P: POST /api/route-points (timeout cliente)
    alt Cache TTL hit
        P-->>C: 200 GeoJSON (X-Cache: HIT)
    else Cache miss
        P->>B1: GET/POST (timeout reduzido)
        B1--xP: 504 / 502 / 429
        Note over P: Coloca B1 em cooldown (60 s)
        P->>B2: Failover automático
        alt B2 falha
            P->>O: Último fallback + conversão p/ FeatureCollection
        end
        P-->>C: 200 GeoJSON + X-Routing-Provider
    end
```

- **Timeouts explícitos:** todo `fetch()` no browser e no servidor usa `AbortSignal.timeout`.
- **Cooldown por provedor:** um endpoint que falha entra em cooldown de 60 s em memória do isolate/processo para evitar timeouts em cascata.
- **Caches em memória (LRU + TTL):**
  - Roteamento: `1 h` (`500` entradas)
  - Geocodificação: `24 h` (`1.000` entradas)
  - Overpass (`Ruas`/`Barreiras`): `30 min`
  - Ícones (busca `1 h`, SVG `24 h`) e imagens (`30–60 min`)
- **Paridade geodésica:** `public/js/core/geo.js` (ESM) e `server/lib/geo.js` (CommonJS) compartilham a mesma matemática, validada em CI por `tests/unit/geo-parity.test.js`.

## 5. Segurança e privacidade

- **CSP estrita:** `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `script-src 'self'`.
- **Proxy de imagens com allowlist:** `/api/images/proxy` aceita apenas `https:` de `api.openverse.org`, `upload.wikimedia.org` e `thumb.wikimedia.org`, valida MIME `image/*` e limita tamanho a `2 MB`.
- **Sanitização de SVGs:** `/api/icons/svg` remove animações SMIL (`<animate>`, `stroke-dasharray`) para captura limpa em canvas e limita payload a `32 KB`.
- **Logging estruturado:** `server/lib/logger.js` e o Worker emitem JSON de uma linha com nível, contexto, provedor e status HTTP — sem segredos.

## 6. Por que dois backends (Express + Worker)?

- **Express (`server/`):** roda localmente (`npm start`), em Docker ou Cloud Run.
- **Cloudflare Worker (`worker/index.js`):** publica o app em `*.workers.dev` a **\$0 sem cartão**, servindo `public/` direto da borda e executando o Worker apenas em `/api/*` (`run_worker_first: ["/api/*"]`, ~`15 KiB` gzip, startup `1–2 ms`).
