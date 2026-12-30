# Algoritmos e Matemática

Explicação objetiva das fórmulas e algoritmos que alimentam o **Draw Map**, para auditoria, estudo ou extensão do código.

## 1. Geometria esférica e projeção (`core/geo.js` ↔ `server/lib/geo.js`)

- **Distância geodésica (Haversine):** usada para comprimentos de perna, snap, desvios e penalidades:
  $$d = 2R \arcsin\!\left(\sqrt{\sin^2\frac{\Delta\phi}{2} + \cos\phi_1\cos\phi_2\sin^2\frac{\Delta\lambda}{2}}\right), \quad R = 6\,371\,000\text{ m}$$
- **Plano tangente local (metros):** para operações rápidas em escala de bairro ($\le 20\text{ km}$):
  $$k_y = 111\,320\text{ m/}^\circ, \quad k_x = 111\,320 \cdot \cos(\phi_\text{ref})$$
- **Bounds da imagem de referência (zoom 20 Web Mercator):**
  $$\text{m/px}(z=20) = \frac{156\,543{,}03392 \cdot \cos(\phi)}{2^{20}}$$
- **Alinhamento de miniaturas de `Spots`:** projeta cada tile `256×256` em coordenadas Web Mercator normalizadas para casar `1:1` com o `<svg>` da rota sobre o mapa real, limitando `viewW/viewH <= 220 px` (`<= 4` tiles `2×2` por card) para maximizar reuso no cache HTTP.

## 2. Orientação dominante da malha viária (`detectarAnguloMalha`)

1. Calcula o azimute $\theta \in [0, 90^\circ)$ (módulo $90^\circ$, explorando a simetria de grades urbanas ortogonais) de cada segmento de rua ponderado pelo seu comprimento $L$.
2. Acumula num histograma de direção (ou vetor duplo/quádruplo $e^{i 4\theta}$):
   $$\theta^* = \frac{1}{4}\operatorname{atan2}\!\left(\sum L \sin(4\theta),\; \sum L \cos(4\theta)\right)$$
3. Rotaciona o molde para $\theta^*$, alinhando arestas retas às avenidas e reduzindo o efeito "escada".

## 3. Fidelidade simétrica F1 e ranking de `Spots` (`core/metrics.js`, `map/shape-studio.js`)

Comparar apenas a distância do molde até a rota (_recall_) permite que uma rota dê voltas enormes extras mantendo "99%". Por isso o **Draw Map** usa **F1 simétrico**:

- **Recall ($R$):** fração de amostras do molde que ficam próximas ($\le \tau$) da rota.
- **Precision ($P$):** fração de amostras da rota que ficam próximas ($\le \tau$) do molde.
- **F1:**
  $$F_1 = \frac{2 \cdot P \cdot R}{P + R}$$
- **Pontuação final do Spot:**
  $$\text{score} = F_1 - 0{,}15 \cdot \bar{d}_{\text{stray}} - 0{,}35 \cdot \text{overlap}\% - 5 \cdot |d_{\text{km}} - d_{\text{alvo}}| - P_{\text{snap}} - P_{\text{mask}}$$
  onde:
  - $P_{\text{snap}} = \max(0, (d_{\max,\text{canto}\to\text{rua}} - 70) \cdot 0{,}25)$ penaliza cantos que caíram em água ou longe de ruas.
  - $P_{\text{mask}} = (1 - c_{\text{mask}}) \cdot 160$ penaliza saídas da máscara pintada; na seleção final, qualquer candidato não-baseline com $c_{\text{mask}} < 0{,}98$ é **rejeitado** se houver alternativas internas.

## 4. Equilíbrio `Ruas ↔ Livre` e teto proporcional (`extrairSegmentosMistos`)

Cada aresta original $(a \to b)$ do molde compara:

- Distância em linha reta: $d_{\text{air}}$
- Distância percorrida pelas ruas: $d_{\text{street}}$
- Razão de desvio: $r = d_{\text{street}} / d_{\text{air}}$
- Pior afastamento perpendicular da rua à corda $(a \to b)$: $s_{\max}$

Em modo misto (`pct` $\in (0, 100)$), uma aresta é elegível se $r \ge r_{\min}$ **ou** $s_{\max} \ge s_{\min}$, e o número máximo convertido é limitado por:
$$k_{\max} = \operatorname{round}\!\left(\frac{\text{pct}}{100} \cdot |\text{arestas}|\right)$$
ordenando as elegíveis pela severidade do desvio. Isso garante que `20% · Misto` realmente converta cerca de 20% das arestas em vez de transformar quase tudo quando há uma barreira (ex.: orla de lagoa).

## 5. Vetorização de imagens (`core/image-tracer.js`)

Substitui a antiga ordenação gulosa (que cruzava patas/cauda e capturava marcas d'água) pelo pipeline clássico de visão computacional:

1. **Binarização:** luminância ITU-R BT.601 ($Y = 0{,}299R + 0{,}587G + 0{,}114B < \text{limiar}$) com corte por alfa ($\alpha \ge 128$).
2. **Maior componente conexa (BFS 4-vizinhos):** mantém apenas o corpo principal e descarta marcas d'água/ruídos pequenos.
3. **Preenchimento de buracos:** flood-fill do fundo a partir das bordas com padding de `1 px`; tudo que não for alcançado pelo fundo vira sólido.
4. **Moore-Neighbor Boundary Tracing (8-vizinhos horários):** percorre o contorno externo em ordem geométrica exata, gerando polígono fechado sem auto-cruzamentos.
5. **Douglas-Peucker adaptativo:** ajusta $\varepsilon$ iterativamente até ficar $\le \text{maxPontos}$, preservando vértices salientes (pontas, caudas, patas).

## 6. Máscara espacial raster `512 px` (`map/search-area.js`)

- **Buffer:** `Uint8Array(cols × rows)` com `cols = 512`, `rows ∈ [160, 384]` preservando proporção real ($\cos\phi$).
- **Detector de água OSM (`ehCorAguaOsm`):** identifica `#aad3df` (`B ≥ 180`, `B - R ≥ 22`, `B ≥ G - 4`) e canais/balsas tracejadas (`B ≥ 140`, `B - R ≥ 28`, `B > G`).
- **Isolamento da península (`inundarComponenteConectado`):** BFS iterativo com `Int32Array` a partir do centro do molde/mapa (ou pixel de terra mais próximo), removendo ilhas e margens opostas. Seguido de selagem de micro-furos (`≥ 3` de 4 vizinhos terra).
- **Pincel/Borracha contínuo (`aplicarSegmentoPincelMascara`):** distância ponto-segmento em metros dentro do bbox local do traço; atualiza somente o `dirty rect` no `<canvas>` (`rgba(15, 118, 110, 0.21)` interno + `0.86` na borda).
- **Folga de disco e contenção de arestas:** `folgaDiscoNaMascara()` testa centro + anel `0.5R` (6 pts) + borda `R` (12 pts); `coberturaSegmentosNaMascara()` amostra arestas a cada `50 m` para impedir retas sobre água entre dois vértices em terra.

## 7. Rural Postman Problem — RPP (`core/rpp-solver.js`)

Heurística de **Frederickson** em 5 etapas (zero dependências externas):

1. Identifica componentes conexos das arestas obrigatórias (ruas pintadas ou mapeadas).
2. Conecta os componentes com uma **MST (Prim)** usando caminhos mínimos de Dijkstra no grafo viário.
3. Calcula o grau de cada vértice; se a rota for aberta (`início ≠ fim`), inverte a paridade esperada desses dois nós.
4. Resolve o **Minimum-Weight Perfect Matching (MWPM)** entre vértices ímpares:
   - Até `16` ímpares: **DP exata por bitmask** ($O(n \cdot 2^n)$);
   - Acima de `16`: emparelhamento **guloso + refinamento 2-opt**.
5. Extrai a trilha/ciclo Euleriano contínuo com o algoritmo de **Hierholzer**.

Guardas de segurança em `map/paint-optimizer.js`: rotas mistas (`livre`/`pausa`) são preservadas intactas, mapeamento reinicia `noAnterior` por segmento, cobertura `< 70%` aborta e ausência de redução real oculta **Aplicar**.

## 8. Elevação (`D+`) e calibração GNSS / relógio

- **AWS Terrarium (`core/elevation.js`):** decodifica pixels RGB de tiles PNG via:
  $$h = (R \cdot 256 + G + B / 256) - 32\,768\text{ m}$$
- **Preset Huawei / Watch Fit 3 (`export/gpx.js`):** densifica segmentos retos e adiciona pontos extras perto de curvas acentuadas para reduzir o arredondamento de cantos aplicado pelo firmware do relógio ao seguir GPX.
- **Detector de saltos isolados (`detectarVerticesSaltoIsolados`):** análise forense de arquivos `.fit` brutos vs. GPX exportados pelo Strava mostrou que vértices perdidos entre duas pausas rápidas já vinham sem pontos GNSS no `.fit` (atraso de reaquisição + filtro estacionário). Por isso o app marca tais vértices com anel âmbar tracejado e alerta na exportação (recomendação: _Auto-Pause OFF_ + andar `10–15 m` antes de pausar novamente).
