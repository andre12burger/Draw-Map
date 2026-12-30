<div align="center">

# Draw Map

**Estúdio web de GPS Art / Strava Art que converte formas, SVGs, imagens e traços livres em rotas reais prontas para o relógio.**

[![CI][ci-badge]][ci-url]
[![Live Demo][demo-badge]][demo-url]
[![License][license-badge]](LICENSE)
[![Node][node-badge]](package.json)
[![Zero Cost][cost-badge]][demo-url]

[**Abrir Demo Online**][demo-url] · [**Guia de Ferramentas**](docs/tools-guide.md) · [**Arquitetura**](docs/architecture.md) · [**Algoritmos e Matemática**](docs/algorithms-and-math.md) · [**API & Deploy**](docs/api-and-deployment.md)

<br />

<img src="docs/assets/hero-studio.png" alt="Draw Map — Shape Studio com forma estrela encaixada nas ruas reais de Rio Grande sobre mapa OpenStreetMap" width="960" />

</div>

## Por que existe

Planejar desenhos em mapas (**Strava Art / GPS Art**) costuma exigir malabarismo entre editores de imagem, sobreposição manual e planejadores de rota sem suporte a moldes, pausas ou controle de distorção no relógio. O **Draw Map** unifica todo o fluxo em um único estúdio web sem login, sem banco de dados e a **\$0 de infraestrutura** (Cloudflare Workers + OpenStreetMap): desenhe ou cole uma silhueta, isole a cidade da água com um clique, compare variações (`Spots`), ajuste o equilíbrio entre ruas e retas livres (`Pausa`/`Livre`) e exporte `.gpx` calibrado para o relógio.

## Destaques visuais

<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/assets/osm-mask.png" alt="Máscara raster 512 px isolando a costa de Rio Grande da Lagoa dos Patos" />
      <br /><sub><b>Máscara raster 512 px (costa OSM)</b> — isola terra de água/ilhas sem chamadas extras</sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/assets/discovery-modal.png" alt="Modal unificado de descoberta com preview azul de contorno nos cards" />
      <br /><sub><b>Busca unificada + contorno ao vivo</b> — 128 ícones PT→EN, Wikimedia Commons e <code>Ctrl+V</code></sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/assets/command-menu.png" alt="Menu unificado de comandos e atalhos acima dos botões Show/Hide" />
      <br /><sub><b>Menu unificado <code>≡</code></b> — 27 comandos, checkmarks vivos e badges <code>&lt;kbd&gt;</code></sub>
    </td>
  </tr>
</table>

## O que vem pronto

- **4 modos de desenho:** **Pontos** (`1`), **Livre** (`2` / `Shift+Clique`), **Lápis** (`3`, snap local ao grafo) e **Forma** (`4`).
- **Shape Studio + `Equilíbrio` (`0% Ruas ↔ 100% Livre`):** ajuste contínuo com teto proporcional (`maxSaltosRatio`), opção de marcar retas como **Pausa** (`<trkseg>` separado), alinhamento automático à grade viária (**Alinhar grade**) e espelhamento.
- **Spots com F1 simétrico e contenção estrita:** compara posição, rotação e escala (`±25%` do alvo) com miniaturas sobre tiles reais, penalidade _off-road_ e rejeição estrita fora da máscara pintada.
- **Máscara adaptativa + pincel/borracha estilo Paint:** recorte automático por segmentos viários (`Ruas`) ou por pixels terra/água dos próprios tiles OSM já exibidos, com borracha/pincel arredondados de `50–1500 m`.
- **Vetorização limpa (Moore-Neighbor + Douglas-Peucker):** descarta marcas d'água, preenche buracos internos e sincroniza o overlay de imagem ao mover, redimensionar, girar ou trocar `Spot`.
- **Otimizador `RPP` e limpeza de ruído:** modo **Pintar ruas obrigatórias**, solver Frederickson (MST + MWPM + Hierholzer) com guardas contra distorção de saltos `Livre`/`Pausa`, mais `Dividir`, `Manter só` e `Limpar ruído`.
- **Pronto para relógios esportivos:** exportação `.gpx` 1.1 (incl. preset **Huawei / Watch Fit 3**), `.tcx`, `.geojson` e `.png`, detecção/alerta de vértices isolados entre pausas, relevo real `D+` (AWS Terrarium) e alternância **`pt-BR` / `en`**.

> Veja o manual completo em [`docs/tools-guide.md`](docs/tools-guide.md) e a matemática de cada algoritmo em [`docs/algorithms-and-math.md`](docs/algorithms-and-math.md).

## Invariantes & Limitações

- **Perfil padrão:** inicia sempre em **Caminhada (`foot`)**; pilha de Undo fica somente em memória (nunca no `localStorage`).
- **Arquitetura zero-build e UI limpa:** ES Modules nativos, Leaflet local (`public/vendor/`), zero emojis na UI e zero `innerHTML` com dados dinâmicos.
- **Segurança:** CSP `connect-src 'self'`, `AbortSignal.timeout` em todo `fetch()`, allowlist estrita no proxy de imagens (`≤ 2 MB`) e logging JSON estruturado.
- **Limitações conhecidas:**
  - Sem contas ou banco de dados — rotas persistem apenas no `localStorage` ou link compartilhável.
  - Endpoints públicos da **Overpass API** (`/api/roads`, `/api/barriers`) têm limite de `0.25° × 0.25°` e sofrem `504` intermitente a partir da borda da Cloudflare Workers.
  - **Wikimedia Commons** (aba `Imagens`) pode sofrer throttling temporário (`cirrussearch-too-busy-error`); `Ícones` (Iconify) e `Ctrl+V` (Bing P&B / Brave) operam sempre estáveis.
  - O recorte terra/água automático lê cores do estilo OSM (`OSM`, `Clean`, `Dark`, `Midnight`, `Blueprint`, `Sepia`, `Mono`); em `Satellite`/`Esri` usa `Ruas` ou vista atual.

## Arquitetura

```mermaid
flowchart LR
    U["Usuário (Browser)"] --> FE["Frontend Zero-Build\nLeaflet + ES Modules\n(public/js/*)"]
    FE -->|"/api/*"| EDGE["Proxy Stateless\nCloudflare Worker (worker/index.js)\nou Express (server/*)"]
    EDGE --> BR["BRouter / Bikerouter / OSRM\n(Failover + Cooldown 60s)"]
    EDGE --> NM["Nominatim OSM"]
    EDGE --> OV["Overpass API\n(4 mirrors)"]
    EDGE --> IC["Iconify + Wikimedia"]
    EDGE --> DEM["AWS Terrarium (D+)"]
    FE -.->|"Tiles (crossOrigin OSM)"| OSM["OpenStreetMap / Esri / Topo"]
```

- Detalhamento completo de pastas, caches, failover, segurança e paridade geodésica: [`docs/architecture.md`](docs/architecture.md).

## Quick Start

```bash
git clone https://github.com/andre12burger/Draw-Map.git
cd Draw-Map
npm install && cp .env.example .env && npm start
```

Requer **Node.js ≥ 22.12** e conexão para tiles/APIs públicas. Acesse `http://localhost:3000`.

<details>
<summary>Documentação técnica, endpoints e comandos</summary>

- **Índice da documentação:** [`docs/README.md`](docs/README.md)
- **Guia de ferramentas:** [`docs/tools-guide.md`](docs/tools-guide.md)
- **Arquitetura e fluxo de dados:** [`docs/architecture.md`](docs/architecture.md)
- **Algoritmos e matemática:** [`docs/algorithms-and-math.md`](docs/algorithms-and-math.md)
- **Endpoints `/api/*`, `.env` e Cloudflare Workers:** [`docs/api-and-deployment.md`](docs/api-and-deployment.md)
- **Design System:** [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) · **Changelog:** [`CHANGELOG.md`](CHANGELOG.md)

| Comando                            | Ação                                       |
| :--------------------------------- | :----------------------------------------- |
| `npm run dev`                      | Servidor local com reload (`node --watch`) |
| `npm run lint`                     | ESLint                                     |
| `npm run format:check`             | Prettier                                   |
| `npm test`                         | Testes unitários e Worker (Vitest)         |
| `npm run test:e2e`                 | Testes E2E desktop + mobile (Playwright)   |
| `npx --yes wrangler@latest deploy` | Deploy gratuito no Cloudflare Workers      |

</details>

## Testes & Licença

```bash
npm run lint && npm run format:check && npm test && npm run test:e2e
```

Distribuído sob licença **Apache-2.0** — veja [LICENSE](LICENSE).

[ci-badge]: https://github.com/andre12burger/Draw-Map/actions/workflows/ci.yml/badge.svg
[ci-url]: https://github.com/andre12burger/Draw-Map/actions/workflows/ci.yml
[demo-badge]: https://img.shields.io/badge/demo-Cloudflare_Workers-0f766e?style=flat-square
[demo-url]: https://draw-map.andre12burger.workers.dev
[license-badge]: https://img.shields.io/badge/license-Apache--2.0-121716?style=flat-square
[node-badge]: https://img.shields.io/badge/node-%E2%89%A522.12-339933?style=flat-square
[cost-badge]: https://img.shields.io/badge/infra-%240%20free%20tier-d9382e?style=flat-square
