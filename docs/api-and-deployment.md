# API, Deploy e Operação

Referência operacional dos endpoints `/api/*`, variáveis de ambiente, execução local, deploy em Cloudflare Workers e portão de qualidade.

## 1. Endpoints HTTP

Todos os endpoints são expostos de forma equivalente por `server/` (Express) e `worker/index.js` (Cloudflare Workers).

| Método | Rota                                         | Descrição                            | Limites e Cache                           |
| :----- | :------------------------------------------- | :----------------------------------- | :---------------------------------------- |
| `GET`  | `/api/health`                                | Status, versão, ambiente e uptime    | Sem cache                                 |
| `GET`  | `/api/pesquisa?q=<termo>`                    | Autocomplete via Nominatim OSM       | `q ≤ 200` chars · cache `24 h`            |
| `GET`  | `/api/rota?lonlats=...&profile=...`          | Roteamento BRouter com failover      | `≤ 50` pts · cache `1 h`                  |
| `POST` | `/api/route-points`                          | Roteamento multi-ponto em lote       | `2–25` pts, pernas `≤ 8 km` · cache `1 h` |
| `GET`  | `/api/roads?south=&west=&north=&east=`       | Malha viária Overpass                | `≤ 0.25°`/eixo · cache `30 min`           |
| `GET`  | `/api/barriers?south=&west=&north=&east=`    | Rios, ferrovias e rodovias Overpass  | `≤ 0.25°`/eixo · cache `30 min`           |
| `GET`  | `/api/terrain/:z/:x/:y.png`                  | Tiles RGB AWS Terrarium (`D+`)       | `z ≤ 15`, `≤ 512 KB`                      |
| `GET`  | `/api/icons/search?q=&limit=&style=`         | Busca Iconify com dicionário PT→EN   | `limit ≤ 128` · cache `1 h`               |
| `GET`  | `/api/icons/svg?id=<prefix:name>`            | SVG sanitizado (SMIL removido)       | `≤ 32 KB` · cache `24 h`                  |
| `GET`  | `/api/images/search?q=&page=&offset=&style=` | Imagens livres Openverse / Wikimedia | Paginação real · cache `30 min`           |
| `GET`  | `/api/images/proxy?url=<https://...>`        | Proxy seguro para canvas/vetorização | Allowlist estrita, `image/*`, `≤ 2 MB`    |

## 2. Variáveis de ambiente (`.env`)

| Variável                 | Padrão                                         | Descrição                                        |
| :----------------------- | :--------------------------------------------- | :----------------------------------------------- |
| `PORT`                   | `3000`                                         | Porta do servidor Express                        |
| `NODE_ENV`               | `development`                                  | `development`, `production` ou `test`            |
| `CONTACT_EMAIL`          | `contato@exemplo.com`                          | Contato no `User-Agent` (exigido pelo Nominatim) |
| `BROUTER_URL`            | `https://brouter.de/brouter`                   | Endpoint primário do BRouter                     |
| `BROUTER_FALLBACK_URLS`  | `https://bikerouter.de/brouter-engine/brouter` | Espelhos BRouter (CSV; vazio desativa)           |
| `OSRM_FALLBACK_URL`      | `https://routing.openstreetmap.de`             | Fallback OSRM FOSSGIS (vazio desativa)           |
| `NOMINATIM_URL`          | `https://nominatim.openstreetmap.org`          | Endpoint Nominatim                               |
| `OVERPASS_URL`           | `https://overpass-api.de/api/interpreter`      | Endpoint primário Overpass                       |
| `OVERPASS_FALLBACK_URLS` | `https://maps.mail.ru/...`                     | Espelhos Overpass (CSV; vazio desativa)          |
| `UPSTREAM_TIMEOUT_MS`    | `12000`                                        | Timeout externo (ms)                             |
| `RATE_LIMIT_WINDOW_MS`   | `60000`                                        | Janela do rate limit (ms)                        |
| `RATE_LIMIT_MAX`         | `60`                                           | Máximo de requisições por IP na janela           |
| `TRUST_PROXY`            | `false`                                        | Ative atrás de proxy reverso                     |

> Nunca commite `.env` nem chaves reais; use `.env.example` como base.

## 3. Deploy em produção (Cloudflare Workers — \$0 sem cartão)

A configuração fica em `wrangler.jsonc` (`run_worker_first: ["/api/*"]`):

```bash
npx --yes wrangler@latest login
npx --yes wrangler@latest deploy
```

O deploy publica `public/` direto no edge CDN e sobe `worker/index.js` (~`15 KiB` gzip).

## 4. Portão de qualidade obrigatório

```bash
npm run lint && npm run format:check && npm test && npm run test:e2e
```

Em máquinas com Chrome fora do cache padrão do Playwright:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe" npm run test:e2e
```

## 5. Solução de problemas conhecidos

- **`GET /api/roads` retorna `504` em produção:** os mirrors públicos da Overpass API sofrem throttling/bloqueio frequente nos IPs de borda da Cloudflare. O recorte de água/terra da máscara (`Preencher`) continua funcionando 100% local lendo os tiles OSM exibidos na tela.
- **Busca de `Imagens` cai no fallback Wikimedia na Cloudflare:** Openverse eventualmente limita IPs de datacenter; a aba `Ícones` (Iconify) e o fluxo de colar imagem com **`Ctrl+V`** (Bing P&B / Brave) não sofrem esse limite.
- **Tiles em `Satellite` / `Esri` sem recorte automático:** esses servidores não garantem o mesmo padrão de cores de água/CORS do OSM Carto; use `OSM`/`Clean`/`Dark` para recorte automático ou refine com `Borracha`/`Pincel`.
