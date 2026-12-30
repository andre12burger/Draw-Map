# Guia de Ferramentas

Manual prático de cada recurso disponível no **Draw Map**, do primeiro clique à exportação para o relógio.

## 1. Perfis de movimento e desenho manual

| Controle               | Atalho | Como funciona                                                                                                                             |
| :--------------------- | :----: | :---------------------------------------------------------------------------------------------------------------------------------------- |
| **Caminhada (`foot`)** |   —    | Perfil padrão. Prioriza vias caminháveis (`hiking-beta` no BRouter).                                                                      |
| **Ciclismo (`bike`)**  |   —    | Prioriza ciclovias e rotas compatíveis (`trekking`/`fastbike`/`shortest`).                                                                |
| **Livre (reta)**       |  `2`   | Traça uma linha reta entre dois pontos (ex.: técnica de pausar/despausar GPS).                                                            |
| **Pontos**             |  `1`   | Clica ponto a ponto e encaixa o caminho pelas ruas reais.                                                                                 |
| **Lápis**              |  `3`   | Desenho contínuo à mão livre; simplifica pontos e faz snap no grafo local se `Ruas` estiver carregado. Segure `Espaço` para mover o mapa. |
| **Forma**              |  `4`   | Abre o Shape Studio para encaixar formas geométricas, SVGs, imagens ou letreiros nas ruas.                                                |
| **Salto de Pausa**     |  `P`   | Marca uma reta livre como trecho pausado (tracejado cinza, excluído da distância ativa e gravado em `<trkseg>` separado no GPX).          |

- **Conforto ↔ Fidelidade (`Editar rota`):** define o perfil BRouter **apenas para novos trechos**. Em `Ciclismo`: `1` = `trekking`, `2` = `fastbike`, `3` = `shortest`. Em `Caminhada`: `1` e `2` usam `hiking-beta` (iguais nos servidores públicos) e `3` usa `shortest`.
- **Rota fantasma (`EST. NAS RUAS`):** quando há trechos `Livre`, exibe uma prévia translúcida mostrando a distância real caso você percorresse pelas ruas sem pausar.

## 2. Shape Studio, `Equilíbrio` e `Spots`

1. **Escolha um molde:** formas prontas na grade ou clique em **Explorar formas, ícones e letras**.
2. **Distância alvo:** redimensiona o molde proporcionalmente. Quando já existem `Spots` calculados, o ranking é reordenado imediatamente (sem novas chamadas HTTP).
3. **Alinhar grade:** detecta o ângulo dominante das ruas da região (ou do próprio traçado) e rotaciona o molde para reduzir zigue-zague.
4. **Equilíbrio do desenho (`0% · Ruas ↔ 100% · Livre`):**
   - `0%`: somente ruas reais.
   - `1–99%`: substitui as arestas com pior desvio por retas livres ancoradas em esquinas reais, respeitando o teto proporcional (`maxSaltosRatio`).
   - `100%`: usa todas as arestas como retas livres ancoradas.
   - Checkbox **Marcar retas livres como Pausa**: alterna entre `Livre` (vermelho tracejado, soma reta na km) e `Pausa` (cinza tracejado, `0 km` ativa e `<trkseg>` separado).
5. **Spots (`Melhor local`):** gera até `16–24` candidatos dentro da área (ou ao redor da forma) com **pré-ranking geométrico gratuito** antes de consultar o roteador, cache em memória por pose, concorrência HTTP limitada (`2`) e **0 requisições extras** quando o grafo local (`Ruas`) está carregado. Cada card exibe:
   - Miniatura do mapa real por trás da rota SVG (zoom ajustado para até `4` tiles por card, reaproveitando o cache do navegador);
   - Métrica **F1 simétrica**, **Overlap (%)**, contagem de saltos (`L`/`P`) e aviso `off-road` quando cantos caem longe da malha viária.
6. **Usar rota:** incorpora o desenho ao editor agrupando trechos consecutivos de rua numa polilinha única (sem poluir o mapa com bolinhas brancas), preservando todos os saltos `Livre`/`Pausa` e selos numerados (`1`, `2`, `3`).

## 3. Área de desenho (máscara raster `512 px`)

Substitui o antigo recorte em quadrado por uma máscara adaptativa suave:

- **Preencher:** escolhe automaticamente a melhor fonte disponível:
  1. Se `Ruas` estiver carregado → cápsulas contínuas sobre os segmentos viários;
  2. Em estilos baseados em **OSM** (`OSM`, `Clean`, `Dark`, `Midnight`, `Blueprint`, `Sepia`, `Mono`, etc.) → lê os próprios tiles já exibidos na tela (zero chamadas extras), detecta água/balsas e isola a península conectada ao centro;
  3. Em `Satellite`/`Topo`/`Esri`/`Blank` → preenche a vista atual para ajuste manual.
- **Borracha / Pincel:** traço contínuo arredondado estilo Paint com anel de cursor ao vivo e raio ajustável de **`12 m` a `500 m`** (padrão `40 m`, presets rápidos `15 / 40 / 120 / 300 m`) para bloquear ruas ou quadras específicas.
- **Tolerância em `Spots`:** com máscara ativa, candidatos cujo molde ou rota saiam dela (`< 98%`, amostrando arestas a cada `25 m`) são descartados; se a forma for maior que a área pintada, um alerta orienta reduzir a distância alvo ou ampliar a máscara.
- **Snapshot local Rio Grande/RS (`public/data/rio-grande-roads.json`):** `1 993` vias (`40.4 KB` gzip) com todos os cruzamentos preservados, carregadas automaticamente ao usar `Forma`, `Spots`, `Ruas`, `Coverage`, `Paint` ou `RPP` na cidade (zero dependência de Overpass).

## 4. Descoberta unificada (Formas, Ícones, Imagens e Letreiro)

- **Formas:** catálogo nativo + histórico recente.
- **Ícones (`Iconify`):** até `128` resultados (com carregamento em lotes de `32`), tradução local PT→EN (ex.: `dinossauro` → `dinosaur`, `jornal` → `newspaper`), filtros `Todos`/`Contorno`/`Sólido` e contorno azul `#2563eb` sobre cada card.
- **Imagens:** busca gratuita no **Wikimedia Commons** (com scroll infinito via `gsroffset`), campo **Estilo** editável (`silhouette`), atalhos de janela lateral (`Bing P&B`/`Brave`) e área de colar **`Ctrl+V` / arrastar-e-soltar**.
- **Sincronização automática do overlay:** ao selecionar um ícone ou imagem com "Colocar imagem de referência" marcado, o overlay acompanha movimento, escala, rotação e troca de `Spot` automaticamente.
- **Letreiro:** gera texto single-stroke (estilo Hershey) com estilos e espaçamento ajustáveis.

## 5. Edição, seleção e otimização (`RPP`)

- **Inverter / Ida e volta / Fechar loop / Remover últ.**
- **Selecionar (`#barra-selecao`):** `Dividir` rota no trecho, `Manter só` o intervalo selecionado ou remover trecho.
- **Limpar ruído:** simplificação Douglas-Peucker controlada para eliminar zigue-zague/micro-desvios.
- **Pintar + Otimizar rota (`RPP`):**
  - Modo **Pintar**: clique nos segmentos de rua para marcá-los como obrigatórios e gere o menor trajeto contínuo cobrindo todos.
  - Botão **Otimizar rota (RPP)**: para rotas **de ruas puras**, executa o solver Rural Postman Problem e compara antes × depois. Para proteger o seu desenho:
    - Recusa rodar em rotas mistas com trechos `Livre`/`Pausa` (evita distorcer os saltos);
    - Bloqueia se o grafo local cobrir `< 70%` das ruas da rota;
    - Só exibe **Aplicar** quando há redução real de distância.

## 6. Camadas, navegação, idioma e exportação

- **Menu unificado `≡` (canto superior esquerdo):** centraliza camadas, edição, busca, exportação, estilos de mapa e atalhos com checkmarks vivos e badges `<kbd>`.
- **Stack `Show/Hide` (canto inferior esquerdo da área livre):** botões fixos `Imagem` (`Q`), `Desenho` (`W`) e `Rota` (`E`) — `Shift+` isola uma camada, `A` alterna tudo, `Shift+A` mostra e centraliza, `0` oculta tudo.
- **Camadas superiores:** seletor de estilo de mapa (`OSM` padrão), **Cobertura** (`C`), **Ruas** (`R`), **Barreiras** (`B`), **Configurações** (`,`, pesquisável) e seletor circular de idioma extensível (**`pt-BR` base canônica padrão** + pacotes `locales/<code>.js` com fallback automático).
- **Exportação:** `.gpx` (1.1, incluindo preset **Huawei / Watch Fit 3** com densificação de curvas e alerta automático para vértices isolados entre duas retas `Livre`/`Pausa`), `.tcx`, `.geojson` e `.png`, além de link compartilhável.
