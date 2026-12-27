# Changelog

Todas as mudanças relevantes do **Draw Map** seguem [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [Semantic Versioning](https://semver.org/).

## [2.1.0] - 2026-12-27

### Added

- Logger estruturado JSON sem dependências externas (`server/lib/logger.js`).
- `OVERPASS_URL` configurável via ambiente em `server/config.js` e `.env.example`.
- Paridade de `detectarAnguloMalha` em `server/lib/geo.js` (coberta por `geo-parity.test.js`).
- Testes unitários de `/api/barriers` e `/api/roads` (`tests/unit/osm.test.js`) e testes de `Retry-After` e `aplicarFormaPersonalizada`.
- Ação clicável **Undo** no toast ao acionar **Clear All**.
- Suporte a `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` em `playwright.config.js`.
- Governança Porte M: `.editorconfig`, `AGENTS.md`, `GEMINI.md` e endurecimento do `.gitignore`.
- Dois novos testes E2E (toggle do painel lateral e **Undo** após **Clear All**).

### Changed

- CSP endurecida em `server/app.js` (`connect-src 'self'`, remoção de domínio legado CARTO).
- `public/js/services/api.js`: respeito ao cabeçalho `Retry-After` e backoff exponencial com jitter.
- `layers.js`, `shapes.js` e `shape-panel.js`: timeouts explícitos com `AbortSignal.timeout`.
- Botões **Roads** e **Barriers** com trava `disabled` e `aria-busy` durante consulta Overpass.
- Vetorização de imagem com resolução base ampliada (`96` → `160`).
- `README.md` reescrito de acordo com os padrões de documentação enxuta.
- Cache-busting de assets atualizado para `?v=8`.

### Fixed

- Upload de SVG e vetorização de silhueta agora ativam a forma personalizada diretamente no Shape Studio via `aplicarFormaPersonalizada` (antes abriam a estrela padrão).
- Remoção de `innerHTML` em `stats.js` e `search.js` (API DOM segura com `textContent` / `replaceChildren`).
- Remoção de emojis residuais em logs de `persistence.js`.
- Correção de race condition e menu de exportação/perfil padrão `foot` na suíte E2E (`tests/e2e/app.spec.js`).
- Tratamento explícito de `TimeoutError`, falhas de rede e JSON inválido em `server/routes/osm.js`.

### Removed

- Arquivo obsoleto `docs/ci/workflow-ci.yml`.

## [2.0.0] - 2026-12-24

### Added

- Paridade de recursos GPS Art: exportação GPX 1.1, TCX, GeoJSON e cartão PNG; camadas Overpass (`Roads` / `Barriers`); texto single-stroke Hershey; importação SVG e vetorização de silhueta.
- Sistema visual **Cartographic Studio** documentado em `DESIGN_SYSTEM.md` (zero emojis na UI, `tabular-nums`, painel lateral recolhível).
- Perfil padrão **Walking (`foot`)**, menu de exportação unificado, **Undo/Redo** sempre acessível e pan com botão do meio/scroll.
- Calibração automática e botão **Align grid** (`detectarAnguloMalha`, grade real de Rio Grande ~26°–27°).
- Deploy público no Google Cloud Run (`us-east1`).
