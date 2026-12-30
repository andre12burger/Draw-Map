# Draw Map — Design System & UI/UX Guide

Este documento é a **fonte única da verdade** visual e de interação do Draw Map. Qualquer alteração de interface deve seguir estas regras. Se uma mudança não estiver coberta aqui, atualize este arquivo antes de escrever CSS ou HTML.

---

## 1. Identidade Visual: "Cartographic Studio"

O Draw Map é uma **ferramenta de precisão cartográfica** (no mesmo universo de Figma, Linear, Felt e RouteDoodle), não um app lúdico ou dashboard genérico.

- **Princípio 1 — O mapa é o herói:** A UI é silenciosa, neutra e de baixo ruído para que o traçado vermelho e as ruas reais concentrem 100% da atenção.
- **Princípio 2 — Uma linguagem só:** Nunca misturar bordas grossas neobrutalistas com glassmorphism ou botões pastéis. Superfícies são brancas/neutras opacas (96–100%), com borda `1px` sutil e sombra de elevação consistente.
- **Princípio 3 — Zero emojis na interface:** Emojis mudam de aparência entre OS (Windows/macOS/Linux/Android) e destroem a sensação profissional. Todo ícone usa SVG vetorial Lucide (`stroke-width: 1.75`, `stroke-linecap: round`, `stroke-linejoin: round`, `fill: none`).
- **Princípio 4 — Proximidade espacial (Lei de Gestalt):** Controles que afetam um objeto ficam **fisicamente acoplados** a esse objeto.
  - O botão de recolher/expandir a sidebar esquerda fica **na borda da própria sidebar** (nunca no canto oposto da tela).
  - `Undo` / `Redo` ficam **no dock de desenho**, junto das ferramentas que modificam o traço.
  - Seletor de estilo/camadas do mapa fica no topo direito sobre o mapa.

---

## 2. Design Tokens (`public/css/style.css`)

### 2.1 Paleta de Cores (máximo 1 acento de marca + semânticas)

| Token                | Valor     | Uso exclusivo                                                         |
| -------------------- | --------- | --------------------------------------------------------------------- |
| `--canvas`           | `#edf0ee` | Fundo base atrás do mapa Leaflet                                      |
| `--surface`          | `#ffffff` | Painéis, dock, busca, menus                                           |
| `--surface-elevated` | `#ffffff` | Menus flutuantes (Export, sugestões)                                  |
| `--surface-subtle`   | `#f4f6f5` | Fundos de KPI, inputs em repouso, hover leve                          |
| `--surface-active`   | `#ebefec` | Hover/press em controles neutros                                      |
| `--border`           | `#dde2df` | Bordas hairline `1px` padrão                                          |
| `--border-strong`    | `#c2cbc6` | Borda de foco, hover ativo, divisores                                 |
| `--ink`              | `#121716` | Texto principal, estado ativo do dock                                 |
| `--ink-secondary`    | `#4c5754` | Labels, descrições, ícones inativos                                   |
| `--ink-muted`        | `#6c7774` | Placeholders, microtextos, timestamps                                 |
| `--accent`           | `#d9382e` | **Rota no mapa**, botão de ação primária (`Export`, `Use this route`) |
| `--accent-hover`     | `#b82b22` | Hover do acento primário                                              |
| `--accent-soft`      | `#fdf0ef` | Fundo suave de erro/alerta crítico                                    |
| `--fit`              | `#0f766e` | Confirmação de encaixe, molde Shape, Walking badge                    |
| `--fit-soft`         | `#edf7f6` | Fundo suave de estado positivo/Shape                                  |
| `--warn`             | `#9a6700` | Avisos (ex.: overlap, cálculo em andamento)                           |
| `--warn-soft`        | `#fff8e6` | Fundo suave de aviso                                                  |
| `--danger`           | `#b42318` | Ações destrutivas (`Clear All`, `Remove shape`)                       |

> **Regra de ouro (60-30-10):** 90% da UI é neutra (`--surface`, `--surface-subtle`, `--ink`, `--border`). Apenas o traçado e CTAs primários recebem `--accent` ou `--fit`.

### 2.2 Tipografia

- **Família única:** `'Geist', system-ui, -apple-system, sans-serif` (auto-hospedada em `public/fonts/geist-latin.woff2` — zero dependência de CDN).
- **Números alinhados:** Sempre aplicar `font-variant-numeric: tabular-nums` em distâncias, tempos, porcentagens, ângulos e contadores.
- **Escala:**
  - `15px` / `600` (`--text-base`): Título de painel (`Route`, `Shapes`), marca.
  - `13px` / `500` (`--text-sm`): Botões, itens de menu, inputs, texto principal de controle.
  - `12px` / `500` (`--text-xs`): Labels secundárias, chips de camada, ações compactas.
  - `11px` / `600` uppercase `tracking: 0.04em` (`--text-micro`): Cabeçalhos de seção e rótulos de KPI.

### 2.3 Espaçamento (Grid de 4 px)

Somente múltiplos de `4px`: `4`, `8`, `12`, `16`, `20`, `24`.

- Padding interno de sidebar: `16px`.
- Gap entre seções da sidebar: `16px` (separadas por `border-top: 1px solid var(--border)`, **não** por caixas dentro de caixas!).
- Padding de controles interativos: `6px 10px` (mini), `8px 12px` (padrão).
- Altura mínima de alvo de clique: `32px` (desktop) / `40px` (mobile/touch).

### 2.4 Raios & Elevação

| Token           | Valor                                                                  | Uso                                             |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------- |
| `--radius-sm`   | `6px`                                                                  | Mini botões, badges, itens internos             |
| `--radius-md`   | `10px`                                                                 | Inputs, cards de KPI, menus, botões padrão      |
| `--radius-lg`   | `14px`                                                                 | Sidebar, popovers flutuantes                    |
| `--radius-pill` | `999px`                                                                | Barra de busca, dock inferior, chips de camadas |
| `--shadow-sm`   | `0 1px 2px rgba(18, 23, 22, 0.06)`                                     | Botões elevados leves                           |
| `--shadow-md`   | `0 8px 24px rgba(18, 23, 22, 0.10), 0 1px 3px rgba(18, 23, 22, 0.06)`  | Busca, barra de camadas, sidebar                |
| `--shadow-lg`   | `0 16px 40px rgba(18, 23, 22, 0.14), 0 2px 6px rgba(18, 23, 22, 0.08)` | Dock flutuante, menu Export                     |

### 2.5 Z-Index Layers (sem números mágicos soltos)

- `--z-map`: `0`
- `--z-panel`: `1000` (Sidebar + aba de recolher acoplada)
- `--z-chrome`: `1100` (Barra superior, controle de camadas, dock inferior)
- `--z-popover`: `1300` (Menu Export, sugestões de busca)
- `--z-toast`: `1400` (Status e notificações)

---

## 3. Regras de Componentes & Layout

1. **Sidebar esquerda (`#painel-contexto`):**
   - Largura fixa `304px` no desktop (`calc(100vw - 28px)` no mobile).
   - **Aba de recolher/expandir (`#btn-toggle-painel`)** ancorada diretamente na borda direita da sidebar (`position: absolute; right: -28px; top: 16px`). Quando recolhida, a sidebar desliza para fora e a aba permanece visível na borda esquerda.
   - Zero caixas dentro de caixas: seções internas usam divisores horizontais finos (`1px solid var(--border)`) em vez de bordas 4-lados aninhadas.
2. **Dock inferior flutuante (`#barra-inferior`):**
   - Único ponto central de ferramentas de desenho.
   - Ordem lógica (da esquerda para a direita):
     1. Histórico: `Undo` | `Redo`
     2. Perfil de roteamento: `Cycling` | `Walking` | `Free` (`Pause` via tecla `P` ou menu `≡`)
     3. Ferramenta: `Points` | `Pencil` | `Shape`
     4. Ações finais: `Clear` | `Share` | `Export ▾`
3. **Nomenclatura clara:**
   - Evitar jargão técnico de dev (`Inspector`, `Pop last`, `Requests` em destaque).
   - Usar verbos diretos e curtos: `Route`, `Shapes`, `Remove last`, `Reverse`, `Close loop`, `Export`, `Try Heart`.
   - **Modal `Share & Export`:** concentra o campo `Route name`, resumo rápido da rota (distância, tempo, curvas, overlap), link compartilhável e os formatos (`GPX`, `TCX`, `GeoJSON`, `PNG Card`) — liberando espaço vertical na sidebar principal (padrão RouteDoodle / Ride with GPS).
   - **Guia ao vivo em `Points`:** exibir linha tracejada provisória entre o último ponto e o cursor, além de marcador otimista imediato enquanto a rota é calculada em fila.
   - **Rota fantasma para trechos `Free` (distância real nas ruas):** quando houver segmentos em linha reta (`modo === 'livre'`) ou rota importada com arestas longas cruzando quarteirões, desenhar por baixo o caminho provável pelas ruas em baixa opacidade (`#0f766e` / `--fit`, `opacity: 0.28`, `weight: 3.5`, `interactive: false`) e exibir uma faixa compacta `#banner-rota-fantasma` logo abaixo dos KPIs com a distância e tempo reais estimados (sem alterar o número reto de `#distancia-total`).
   - **Modo `Pause` (`pausa`):** linha pontilhada neutra (`--ink-muted`, `dashArray: '3, 7'`) que **não** soma na distância, tempo, curvas ou overlap (pausar o relógio entre blocos) e gera novo `<trkseg>` no GPX 1.1.
   - **Menu contextual (`Right-click`) e rubber-band na linha:** botão direito em marcador oferece `Remove point`, `Make start here` e ciclo de modo (`Street` / `Free` / `Pause`); botão direito no mapa oferece `Add point`, `Add straight`, `Add pause jump`, `Copy lat, lng`, `Open in OpenStreetMap` e `Open in Google Street View`; arrastar a alça flutuante sobre qualquer trecho da linha insere e re-roteia um ponto no soltar.
   - **Marcadores de início/fim e setas de direção:** `Start` usa selo verde com ícone Lucide `play`; `End` usa selo escuro/vermelho com quadrado; loops fechados (`<= 35 m`) exibem anel duplo `.marcador-loop`; setas direcionais (chevrons) ao longo da polilinha indicam o sentido da rota com espaçamento proporcional ao zoom (sem poluir trechos em `Pause`).
   - **Estilos de mapa e favoritos (topo direito):** popover compacto (`Map style`) reunindo tiles gratuitos sem API key (`Clean`, `OSM`, `OpenTopoMap`, `CyclOSM`, `HOT`, `Esri Topo/Street/Gray`, `Satellite`), variações CSS/canvas (`Dark`, `Midnight`, `Blueprint`, `Sepia`, `Mono`, `High Contrast`, `Minimal`, `Blank White`, `Blank Black`) e barra de favoritos persistida em `localStorage`.
   - **Preset GPX `Huawei / Watch Fit 3` (no modal `Share & Export`):** deduplica pontos `< 0,5 m`, injeta âncoras flanqueando curvas `>= 25°` (`±5 m` e `±12 m`, limitadas a `<= 35%` da aresta), subdivide retas `<= 55 m`, respeita teto de `2 000` `<trkpt>` (sem descartar âncoras de esquina) e oferece toggle opcional para achatar pausas em `<trkseg>` único.
   - **Toggles de visibilidade independentes (`Image` / `Drawing` / `Route`):** agrupados no stack flutuante **`#controle-show-hide`** no canto inferior esquerdo da área livre (atalhos `Q` / `W` / `E`, `Shift+` isola, `A` alterna tudo, `Shift+A` mostra e centraliza, `0` oculta tudo).
   - **Menu unificado `≡` (`#btn-menu-comandos`):** concentra camadas, edição, busca, exportação e todos os atalhos de teclado (substituindo a antiga seção `Atalhos` da sidebar).
   - **Modal unificado de descoberta (`Shapes` | `Icons` | `Images` | `Lettering`):** catálogo visual de formas + recentes em `localStorage`, busca Iconify (`128` resultados, dicionário PT→EN), imagens livres Wikimedia Commons + `Ctrl+V`/arrastar-e-soltar (vetorização Moore-Neighbor + Douglas-Peucker) e lettering single-stroke.
   - **Edição em bloco, `Split` e `Equilíbrio` (`0% Ruas ↔ 100% Livre`):** botão direito em marcador inclui `Split here (Pause)`, `Trim before` e `Trim after`; `#barra-selecao` inclui `Dividir` e `Manter só`; `Equilíbrio do desenho` controla o teto proporcional de retas livres (`maxSaltosRatio`) e checkbox opcional `Marcar retas livres como Pausa`.
   - **Idioma e formatação:** `pt-BR` como idioma padrão (`<html lang="pt-BR">`) com alternância instantânea para `en` via bandeiras SVG circulares e arquitetura extensível (`public/js/core/i18n.js` + `public/js/core/locales/<code>.js` com fallback automático para `pt-BR`).
   - **Motor `Spots` e Otimizador RPP (`Paint` / `Optimize`):** `Spots` fica sempre visível no Shape Studio (iniciando com `Where it was`), suporta máscara raster suave `512 px` (recorte automático por ruas ou terra/água OSM + borracha/pincel contínuos), penalidade off-road, pré-ranking geométrico antes do roteador, cache em memória por pose, concorrência limitada (`2`), expansão de `16–24` candidatos no grafo local (`0 HTTP`) e projeção de tiles reais compartilhados atrás dos cards (até `4` tiles por card, `loading="lazy"`). `Paint` e `Optimize` usam o grafo local (`road-graph.js` + `rpp-solver.js` Frederickson/Hierholzer) com guardas para rotas mistas e cobertura viária `< 70%`.
   - **Importação de rota (`Import`):** ação compacta na sidebar para carregar `.gpx`, `.tcx` ou `.geojson` 100% client-side, preservando a geometria original e detectando automaticamente arestas retas longas para ativar a rota fantasma.
4. **Ícones:**
   - Todos os ícones em `public/index.html` e componentes dinâmicos usam `class="icone"` (`16×16px` padrão, `stroke="currentColor"`, `stroke-width="1.75"`, `aria-hidden="true"`).
   - Botões somente com ícone **sempre** têm `aria-label` e `title` claros.
5. **Acessibilidade & Foco:**
   - Contraste mínimo WCAG AA (`4.5:1` para texto normal, `3:1` para bordas/controles grandes).
   - `:focus-visible` obrigatório com `outline: 2px solid var(--ink); outline-offset: 2px`.
   - Respeitar `@media (prefers-reduced-motion: reduce)`.

---

## 4. Checklist Anti-Regressão (antes de aprovar qualquer PR/edição de UI)

- [ ] Existe algum emoji em HTML, JS ou toast? **Se sim, remova e use SVG.**
- [ ] Foi introduzida alguma cor hex fora dos tokens `:root`? **Se sim, reuse ou documente aqui.**
- [ ] Algum botão controla um painel do lado oposto da tela? **Se sim, aproxime.**
- [ ] Há 3+ níveis de cards com bordas aninhadas? **Se sim, achate com divisores.**
- [ ] Os números de distância, tempo e métricas usam `tabular-nums`?
- [ ] Testado visualmente em desktop (`1280×800`) com painel aberto, painel recolhido, modo Shapes e menu Export aberto?
