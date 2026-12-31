/**
 * @file ui/shape-panel.js
 * @description Painel contextual da ferramenta Shape: seleção de forma,
 * distância alvo, distância da rota encaixada nas ruas e ações
 * (`Find a better spot`, `Use this route`, `Remove shape`).
 *
 * Este módulo é apenas DOM: não conhece o motor de rotas nem o estado global.
 * O coordenador (`map/shape-studio.js`) injeta os handlers via
 * `inicializarPainelForma` e publica o resultado com `atualizarPainelForma`.
 */

import { ESTILOS_MAPA, getEstiloMapa } from '../map/map.js';
import { t } from '../core/i18n.js';

function rotuloSpot(label) {
  return label === 'Where it was' ? t('spots.original') : label;
}

export const FORMAS_PAINEL = Object.freeze({
  triangulo: 'Triangle',
  estrela: 'Star',
  hexagono: 'Hexagon',
  coracao: 'Heart',
  seta: 'Arrow',
  raio: 'Bolt',
  quadrado: 'Square',
  losango: 'Diamond',
  pentagono: 'Pentagon',
  casa: 'House',
  arvore: 'Tree',
  infinito: 'Infinity',
  circulo: 'Circle',
  lua: 'Moon',
  coroa: 'Crown',
  nuvem: 'Cloud',
  peixe: 'Fish',
  borboleta: 'Butterfly',
  diamante: 'Gem',
  cruz: 'Cross',
  bandeira: 'Flag',
  aviao: 'Plane',
  osso: 'Bone',
  estrela8: 'Star 8',
});

const formatador = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const handlers = {
  onSelecionarForma: () => {},
  onAlvoChange: () => {},
  onMelhorLocal: () => {},
  onAlinharGrade: () => {},
  onUsarRota: () => {},
  onRemover: () => {},
  onFechar: () => {},
  onAplicarTexto: () => {},
  onEspelhar: () => {},
};

let inicializado = false;
let alvoAtual = 2;

function elemento(id) {
  return document.getElementById(id);
}

/**
 * Formata uma distância em km para exibição pt-BR.
 * @param {number|null|undefined} km
 * @returns {string}
 */
export function formatarKm(km) {
  const numero = Number(km);
  return Number.isFinite(numero) ? formatador.format(numero) : '—';
}

/**
 * Liga os eventos do painel aos handlers do coordenador.
 * @param {Object} [novos]
 * @param {(nome:string)=>void} [novos.onSelecionarForma]
 * @param {(alvoKm:number)=>void} [novos.onAlvoChange]
 * @param {()=>void} [novos.onMelhorLocal]
 * @param {()=>void} [novos.onAlinharGrade]
 * @param {()=>void} [novos.onUsarRota]
 * @param {()=>void} [novos.onRemover]
 * @param {()=>void} [novos.onFechar]
 */
export function inicializarPainelForma(novos = {}) {
  Object.assign(handlers, novos);
  if (inicializado) return;
  inicializado = true;

  const containerFormas = document.querySelector('.forma-opcoes');
  if (containerFormas) {
    containerFormas.addEventListener('click', (evento) => {
      const botao = evento.target?.closest?.('[data-forma]');
      if (!botao) return;
      handlers.onSelecionarForma(botao.dataset.forma);
    });
    void carregarFormasExtras(containerFormas);
  } else {
    document.querySelectorAll('[data-forma]').forEach((botao) => {
      botao.addEventListener('click', () => handlers.onSelecionarForma(botao.dataset.forma));
    });
  }

  elemento('input-alvo')?.addEventListener('change', (evento) => {
    const valor = Number(evento.target.value);
    if (!Number.isFinite(valor)) return;
    handlers.onAlvoChange(valor);
  });

  elemento('btn-melhor-local')?.addEventListener('click', () => handlers.onMelhorLocal());
  elemento('btn-alinhar-grade')?.addEventListener('click', () => handlers.onAlinharGrade());
  elemento('btn-usar-rota')?.addEventListener('click', () => handlers.onUsarRota());
  elemento('btn-remover-forma')?.addEventListener('click', () => handlers.onRemover());
  elemento('btn-fechar-forma')?.addEventListener('click', () => handlers.onFechar());
  elemento('btn-espelhar-forma')?.addEventListener('click', () => handlers.onEspelhar());
}

async function carregarFormasExtras(container) {
  if (typeof fetch !== 'function') return;
  try {
    const opcoes =
      typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(6_000) } : {};
    const resp = await fetch('/data/shapes.json', opcoes);
    if (!resp.ok) return;
    const dados = await resp.json();
    const lista = Array.isArray(dados?.shapes) ? dados.shapes : [];
    const existentes = new Set(
      Array.from(container.querySelectorAll('[data-forma]')).map((el) => el.dataset.forma),
    );

    const ns = 'http://www.w3.org/2000/svg';
    for (const item of lista) {
      if (!item?.id || existentes.has(item.id) || !Array.isArray(item.points)) continue;
      if (item.points.length < 2) continue;

      const label = FORMAS_PAINEL[item.id] ?? item.name ?? item.id;
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'forma-opcao';
      botao.dataset.forma = item.id;
      botao.setAttribute('aria-pressed', 'false');
      botao.title = label;

      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');

      const poly = document.createElementNS(ns, item.closed === false ? 'polyline' : 'polygon');
      const pontosStr = item.points
        .map(([x, y]) => `${Math.round(Number(x) * 100)},${Math.round(Number(y) * 100)}`)
        .join(' ');
      poly.setAttribute('points', pontosStr);
      svg.appendChild(poly);

      const span = document.createElement('span');
      span.textContent = label;

      botao.append(svg, span);
      container.appendChild(botao);
      existentes.add(item.id);
    }
  } catch {
    // Em testes offline ou sem fetch, os botões estáticos do HTML permanecem disponíveis.
  }
}

/**
 * Alterna entre o painel da rota e o painel da forma.
 * @param {boolean} visivel
 */
export function mostrarPainelForma(visivel) {
  const painelForma = elemento('painel-forma');
  const painelRota = elemento('painel-rota');

  if (painelForma) painelForma.hidden = !visivel;
  if (painelRota) painelRota.hidden = Boolean(visivel);
  document.body.classList.toggle('modo-forma', Boolean(visivel));
}

/**
 * @param {string} nome
 */
export function destacarFormaSelecionada(nome) {
  document.querySelectorAll('[data-forma]').forEach((botao) => {
    const ativo = botao.dataset.forma === nome;
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  });
}

/**
 * @param {number} valor km
 */
export function definirAlvoKm(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) return;
  alvoAtual = numero;

  const input = elemento('input-alvo');
  if (input && document.activeElement !== input) input.value = numero.toFixed(1);
}

/**
 * @returns {number} distância alvo atual em km
 */
export function obterAlvoKm() {
  return alvoAtual;
}

/**
 * Atualiza os textos/estados do painel da forma.
 * @param {{resumo?:string, alvoKm?:number, distanciaKm?:number|null, status?:string, podeUsar?:boolean, calculando?:boolean, ajustando?:boolean}} dados
 */
export function atualizarPainelForma({
  resumo,
  alvoKm,
  distanciaKm,
  fidelidade = null,
  status,
  podeUsar = false,
  calculando = false,
  ajustando = false,
} = {}) {
  const ocupado = Boolean(calculando) || Boolean(ajustando);
  if (typeof resumo === 'string') {
    const alvoResumo = elemento('forma-resumo');
    if (alvoResumo) alvoResumo.textContent = resumo;
  }

  if (Number.isFinite(Number(alvoKm))) definirAlvoKm(Number(alvoKm));

  const distancia = Number(distanciaKm);
  const temDistancia = Number.isFinite(distancia) && distancia >= 0;
  const alvo = Number(alvoKm ?? alvoAtual);

  const campoDistancia = elemento('forma-distancia');
  if (campoDistancia)
    campoDistancia.textContent = temDistancia ? `${formatarKm(distancia)} km` : '—';

  const campoDiferenca = elemento('forma-diferenca');
  if (campoDiferenca) {
    if (temDistancia && Number.isFinite(alvo) && alvo > 0) {
      const diferenca = distancia - alvo;
      const sinal = diferenca > 0 ? '+' : '';
      campoDiferenca.textContent = `${sinal}${formatarKm(diferenca)} km`;
      campoDiferenca.dataset.tendencia =
        diferenca > 0.05 ? 'acima' : diferenca < -0.05 ? 'abaixo' : 'alvo';
    } else {
      campoDiferenca.textContent = '—';
      delete campoDiferenca.dataset.tendencia;
    }
  }

  const campoMatch = elemento('forma-match');
  const campoStray = elemento('forma-stray');
  const campoCorners = elemento('forma-corners');
  if (campoMatch) campoMatch.textContent = fidelidade ? `${fidelidade.matchPct}%` : '—';
  if (campoStray) campoStray.textContent = fidelidade ? `${fidelidade.averageStrayM} m` : '—';
  if (campoCorners)
    campoCorners.textContent =
      fidelidade && fidelidade.cornersTotal > 0
        ? `${fidelidade.cornersKept}/${fidelidade.cornersTotal}`
        : '—';

  if (typeof status === 'string') {
    const campoStatus = elemento('forma-status');
    if (campoStatus) campoStatus.textContent = status;
  }

  const painel = elemento('painel-forma');
  if (painel) {
    painel.classList.toggle('calculando', ocupado);
    painel.dataset.estado = ajustando
      ? 'ajustando'
      : calculando
        ? 'calculando'
        : podeUsar
          ? 'pronto'
          : 'incompleto';
    painel.setAttribute('aria-busy', String(ocupado));
  }

  const botaoUsar = elemento('btn-usar-rota');
  if (botaoUsar) {
    botaoUsar.disabled = !podeUsar || ocupado;
    botaoUsar.setAttribute('aria-busy', String(ocupado));
  }

  const botaoMelhor = elemento('btn-melhor-local');
  if (botaoMelhor) {
    botaoMelhor.disabled = ocupado;
    botaoMelhor.setAttribute('aria-busy', String(ocupado));
  }

  const botaoAlinhar = elemento('btn-alinhar-grade');
  if (botaoAlinhar) {
    botaoAlinhar.disabled = ocupado;
    botaoAlinhar.setAttribute('aria-busy', String(ocupado));
  }
}

let spotsEmNumeros = false;
let ultimosSpots = [];
let ultimoCallbackSpot = () => {};
let ultimoSpotAtivo = '';

const SPOT_W = 120;
const SPOT_H = 68;

function worldX(lng, z) {
  return ((lng + 180) / 360) * 256 * 2 ** z;
}

function worldY(lat, z) {
  const sin = Math.max(-0.9999, Math.min(0.9999, Math.sin((lat * Math.PI) / 180)));
  return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256 * 2 ** z;
}

function escolherZoomSpot(minLat, maxLat, minLng, maxLng, maxZoom = 14) {
  const cap = Math.min(14, Number(maxZoom) || 14);
  const padFactor = 1.24;
  const alvoRatio = SPOT_W / SPOT_H;
  for (let z = cap; z >= 10; z -= 1) {
    const dx = Math.abs(worldX(maxLng, z) - worldX(minLng, z));
    const dy = Math.abs(worldY(maxLat, z) - worldY(minLat, z));
    let viewW = Math.max(8, dx) * padFactor;
    let viewH = Math.max(8, dy) * padFactor;
    if (viewW / viewH > alvoRatio) viewH = viewW / alvoRatio;
    else viewW = viewH * alvoRatio;
    // Garante view <= 220 px: no máximo 2×2 (4 tiles) e alto reúso no cache do navegador.
    if (viewW <= 220 && viewH <= 220) return z;
  }
  return 10;
}

function criarMiniSvgSpot(molde, rota, trechos = null) {
  const wrap = document.createElement('div');
  wrap.className = 'spot-card__mapa';
  wrap.setAttribute('aria-hidden', 'true');

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${SPOT_W} ${SPOT_H}`);
  svg.setAttribute('class', 'spot-card__svg');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  const todos = [...(molde || []), ...(rota || [])];
  if (todos.length < 2) {
    wrap.appendChild(svg);
    return wrap;
  }

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of todos) {
    if (p[0] < minLat) minLat = p[0];
    if (p[0] > maxLat) maxLat = p[0];
    if (p[1] < minLng) minLng = p[1];
    if (p[1] > maxLng) maxLng = p[1];
  }

  const estiloId = getEstiloMapa();
  const cfgMapa = ESTILOS_MAPA[estiloId] ?? ESTILOS_MAPA.osm;
  const z = escolherZoomSpot(minLat, maxLat, minLng, maxLng, cfgMapa?.maxZoom ?? 15);
  const wx0 = worldX(minLng, z);
  const wx1 = worldX(maxLng, z);
  const wy0 = worldY(maxLat, z);
  const wy1 = worldY(minLat, z);
  const spanX = Math.max(8, wx1 - wx0);
  const spanY = Math.max(8, wy1 - wy0);
  const padFactor = 1.24;
  const alvoRatio = SPOT_W / SPOT_H;
  let viewW = spanX * padFactor;
  let viewH = spanY * padFactor;
  if (viewW / viewH > alvoRatio) viewH = viewW / alvoRatio;
  else viewW = viewH * alvoRatio;
  const viewLeft = (wx0 + wx1 - viewW) / 2;
  const viewTop = (wy0 + wy1 - viewH) / 2;

  if (cfgMapa?.url && !cfgMapa.blank) {
    wrap.dataset.estiloMapa = estiloId;
    const txMin = Math.floor(viewLeft / 256);
    const txMax = Math.floor((viewLeft + viewW) / 256);
    const tyMin = Math.floor(viewTop / 256);
    const tyMax = Math.floor((viewTop + viewH) / 256);
    const maxTile = 2 ** z;
    // Garante no máximo 4 tiles (2×2) por card; o cache HTTP reaproveita os mesmos tiles entre cards.
    if ((txMax - txMin + 1) * (tyMax - tyMin + 1) <= 4) {
      for (let ty = tyMin; ty <= tyMax; ty += 1) {
        if (ty < 0 || ty >= maxTile) continue;
        for (let tx = txMin; tx <= txMax; tx += 1) {
          const xNorm = ((tx % maxTile) + maxTile) % maxTile;
          const img = document.createElement('img');
          img.className = 'spot-card__tile';
          const subdominio = ['a', 'b', 'c'][Math.abs(xNorm + ty) % 3];
          img.src = cfgMapa.url
            .replace('{s}', subdominio)
            .replace('{z}', String(z))
            .replace('{x}', String(xNorm))
            .replace('{y}', String(ty));
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.referrerPolicy = 'strict-origin-when-cross-origin';
          img.style.left = `${((tx * 256 - viewLeft) / viewW) * 100}%`;
          img.style.top = `${((ty * 256 - viewTop) / viewH) * 100}%`;
          img.style.width = `${(256 / viewW) * 100}%`;
          img.style.height = `${(256 / viewH) * 100}%`;
          img.onerror = () => img.remove();
          wrap.appendChild(img);
        }
      }
    }
  }

  const proj = (pts) =>
    pts
      .map(
        (p) =>
          `${(((worldX(p[1], z) - viewLeft) / viewW) * SPOT_W).toFixed(1)},${(((worldY(p[0], z) - viewTop) / viewH) * SPOT_H).toFixed(1)}`,
      )
      .join(' ');

  if (Array.isArray(molde) && molde.length >= 2) {
    const pm = document.createElementNS(ns, 'polyline');
    pm.setAttribute('points', proj(molde));
    pm.setAttribute('fill', 'none');
    pm.setAttribute('stroke', '#0f766e');
    pm.setAttribute('stroke-width', '1.8');
    pm.setAttribute('stroke-dasharray', '3 2');
    pm.setAttribute('opacity', '0.78');
    svg.appendChild(pm);
  }
  if (Array.isArray(trechos) && trechos.length > 0) {
    for (const tr of trechos) {
      if (!Array.isArray(tr?.pts) || tr.pts.length < 2) continue;
      const pr = document.createElementNS(ns, 'polyline');
      pr.setAttribute('points', proj(tr.pts));
      pr.setAttribute('fill', 'none');
      pr.setAttribute('stroke', tr.modo === 'pausa' ? '#475569' : '#d9382e');
      pr.setAttribute('stroke-width', tr.modo === 'pausa' ? '2' : '2.4');
      if (tr.modo !== 'rua') pr.setAttribute('stroke-dasharray', '4 3');
      pr.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(pr);
    }
  } else if (Array.isArray(rota) && rota.length >= 2) {
    const pr = document.createElementNS(ns, 'polyline');
    pr.setAttribute('points', proj(rota));
    pr.setAttribute('fill', 'none');
    pr.setAttribute('stroke', '#d9382e');
    pr.setAttribute('stroke-width', '2.4');
    pr.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(pr);
  }
  wrap.appendChild(svg);
  return wrap;
}

/**
 * Renderiza a lista de candidatos do motor `Spots` (tabela `Numbers` ou grade
 * de miniaturas SVG, sem requisições extra de tiles).
 */
export function renderizarListaSpots(spots, aoSelecionar, ativoLabel = '') {
  ultimosSpots = Array.isArray(spots) ? spots : [];
  if (typeof aoSelecionar === 'function') ultimoCallbackSpot = aoSelecionar;
  if (ativoLabel) ultimoSpotAtivo = ativoLabel;

  const secao = elemento('secao-spots');
  const container = elemento('lista-spots');
  const btnNumbers = elemento('btn-spots-numbers');
  if (!secao || !container) return;

  secao.hidden = false;
  if (ultimosSpots.length === 0) {
    container.className = '';
    const vazio = document.createElement('p');
    vazio.className = 'spots-vazio';
    vazio.textContent = t('spots.empty_hint');
    container.replaceChildren(vazio);
    return;
  }

  container.className = spotsEmNumeros ? 'spots-tabela' : 'spots-grade';
  if (btnNumbers) {
    btnNumbers.classList.toggle('ativo', spotsEmNumeros);
    btnNumbers.setAttribute('aria-pressed', String(spotsEmNumeros));
    btnNumbers.onclick = () => {
      spotsEmNumeros = !spotsEmNumeros;
      renderizarListaSpots(ultimosSpots, ultimoCallbackSpot, ultimoSpotAtivo);
    };
  }

  const els = [];
  if (spotsEmNumeros) {
    const cab = document.createElement('div');
    cab.className = 'spots-tabela__cabecalho';
    for (const chave of [
      'spots.col_name',
      'spots.col_match',
      'spots.col_overlap',
      'spots.col_dist',
    ]) {
      const span = document.createElement('span');
      span.textContent = t(chave);
      cab.appendChild(span);
    }
    els.push(cab);
  }

  for (const spot of ultimosSpots) {
    const nomeVisivel = rotuloSpot(spot.label);
    const foraMascara = Number.isFinite(spot.maskCovPct) && spot.maskCovPct < 98;
    const btn = document.createElement('button');
    btn.type = 'button';
    const baseCls = spotsEmNumeros ? 'spot-row' : 'spot-card';
    btn.className = [
      baseCls,
      spot.label === ultimoSpotAtivo ? 'ativo' : '',
      foraMascara ? 'spot-fora-mascara' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const cor = spot.corridor;
    const corTxt = cor
      ? ` · Corridor ${cor.same} exact / ${cor.widened} widened / ${cor.skipped} straight`
      : '';
    const vsTxt =
      spot.label !== 'Where it was' && Number.isFinite(spot.deltaF1)
        ? ` · vs original: ${spot.deltaF1 >= 0 ? '+' : ''}${spot.deltaF1}% F1, ${spot.deltaKm >= 0 ? '+' : ''}${spot.deltaKm.toFixed(1)} km`
        : '';
    const offRoadTxt = spot.offRoadM > 70 ? ` · ${spot.offRoadM} m off-road` : '';
    const maskTxt = foraMascara ? ` · ${t('spots.out_of_mask')}` : '';
    btn.title = `${nomeVisivel}: ${spot.matchPct}% F1 · ${spot.overlapPct}% overlap · ${formatarKm(spot.distanciaKm)} km${corTxt}${vsTxt}${offRoadTxt}${maskTxt}`;

    if (spotsEmNumeros) {
      const nome = document.createElement('strong');
      nome.textContent = foraMascara ? `${nomeVisivel}*` : nomeVisivel;
      const match = document.createElement('span');
      match.textContent = `${spot.matchPct}%`;
      const ov = document.createElement('span');
      ov.textContent = `${spot.overlapPct}%`;
      const dist = document.createElement('span');
      dist.textContent = `${formatarKm(spot.distanciaKm)} km`;
      btn.append(nome, match, ov, dist);
    } else {
      btn.appendChild(criarMiniSvgSpot(spot.molde, spot.rota, spot.trechos));
      const leg = document.createElement('span');
      leg.className = 'spot-card__legenda';
      const sufixo = spot.tipoSalto === 'pausa' ? 'P' : 'L';
      const saltoTag = spot.pausas > 0 ? ` · ${spot.pausas}${sufixo}` : '';
      const foraTag = foraMascara ? ` · ${t('spots.out_tag')}` : '';
      leg.textContent = `${nomeVisivel} · ${formatarKm(spot.distanciaKm)} km${saltoTag}${foraTag}`;
      btn.appendChild(leg);
    }

    btn.addEventListener('click', () => {
      ultimoSpotAtivo = spot.label;
      ultimoCallbackSpot(spot);
      renderizarListaSpots(ultimosSpots, ultimoCallbackSpot, spot.label);
    });
    els.push(btn);
  }

  container.replaceChildren(...els);
}
