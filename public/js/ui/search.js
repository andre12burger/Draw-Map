/**
 * @file ui/search.js
 * @description Omnibox unificada (estilo RouteDoodle, 100% legal/zero scraping):
 * - Em foco vazio: `My location (Shift+L)`, `Recent` (com `×` e `Clear all`) e
 *   chips `Try one of these` com silhuetas SVG.
 * - Ao digitar: `Icons of "<q>"` (Iconify), `Lettering "<q>"`, `Places` com
 *   seta de rumo cardinal + distância em km/mi do centro do mapa e `Recent`.
 */

import { buscarEndereco } from '../services/api.js';
import { getMap, irPara } from '../map/map.js';
import { haversine } from '../core/geo.js';
import { t } from '../core/i18n.js';
import { formatarDistanciaCurta, getSettings, rumoCardinal } from '../core/settings.js';
import { ehCampoEditavel } from '../core/utils.js';
import { definirStatus } from './stats.js';
import { mostrarToast } from './toast.js';

const ATRASO_BUSCA_MS = 380;
const MINIMO_CARACTERES = 2;
const CHAVE_RECENTES = 'draw-map-search-recent-v1';
const MAX_RECENTES = 6;

const IDEIAS_SILHUETA = Object.freeze([
  {
    id: 'coracao',
    label: 'Heart',
    kind: 'shape',
    path: 'M50,88 L22,64 L8,42 L10,24 L25,12 L41,15 L50,28 L59,15 L75,12 L90,24 L92,42 L78,64 Z',
  },
  {
    id: 'estrela',
    label: 'Star',
    kind: 'shape',
    path: 'M50,6 L62,36 L94,38 L69,58 L77,90 L50,72 L23,90 L31,58 L6,38 L38,36 Z',
  },
  {
    id: 'circulo',
    label: 'Circle',
    kind: 'shape',
    path: 'M50,10 A40,40 0 1,0 50,90 A40,40 0 1,0 50,10 Z',
  },
  {
    id: 'horse',
    label: 'Horse',
    kind: 'icon',
    path: 'M24,78 L24,52 L42,38 L58,20 L74,24 L68,36 L78,44 L78,78 M42,58 L42,78 M62,58 L62,78',
  },
  {
    id: 'dinosaur',
    label: 'Dinosaur',
    kind: 'icon',
    path: 'M14,72 L34,62 L46,44 L66,22 L84,22 L84,36 L68,38 L66,72 M42,60 L42,76 M58,56 L58,76',
  },
  {
    id: 'whale',
    label: 'Whale',
    kind: 'icon',
    path: 'M12,56 Q28,32 62,38 Q82,42 86,60 L74,66 L26,66 Q16,66 12,56 Z M84,54 L94,40 M84,54 L94,62',
  },
  {
    id: 'elephant',
    label: 'Elephant',
    kind: 'icon',
    path: 'M18,74 L18,46 Q18,26 42,26 L68,26 Q82,26 84,46 L86,70 L78,70 M30,56 L30,74 M58,56 L58,74 M68,46 L68,74',
  },
]);

let inicializado = false;

function lerRecentes() {
  try {
    const bruto = localStorage.getItem(CHAVE_RECENTES);
    const parsed = bruto ? JSON.parse(bruto) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENTES) : [];
  } catch {
    return [];
  }
}

function salvarRecentes(lista) {
  try {
    localStorage.setItem(CHAVE_RECENTES, JSON.stringify(lista.slice(0, MAX_RECENTES)));
  } catch {
    // Storage indisponível.
  }
}

function registrarRecente(termo) {
  const limpo = String(termo || '').trim();
  if (limpo.length < 2) return;
  const proximos = [limpo, ...lerRecentes().filter((x) => x.toLowerCase() !== limpo.toLowerCase())];
  salvarRecentes(proximos);
}

function criarSvgIcone(pathD, cls = 'sugestao-icone') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', pathD);
  svg.appendChild(p);
  return svg;
}

function criarSvgSilhueta(pathD) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'idea-chip__svg');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', pathD);
  svg.appendChild(p);
  return svg;
}

function criarSetaRumo(deg) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'sugestao-meta__seta');
  svg.style.transform = `rotate(${deg}deg)`;
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M8 13V3m0 0L4 7m4-4 4 4');
  svg.appendChild(p);
  return svg;
}

/**
 * Inicializa a omnibox unificada em `#form-busca`.
 * @param {{aoBuscarIcones?:(termo:string)=>void, aoAbrirLettering?:(termo:string)=>void, aoSelecionarShape?:(id:string)=>void, aoIrMinhaLocalizacao?:()=>void}} [handlers]
 */
export function inicializarBusca(handlers = {}) {
  if (inicializado) return;
  inicializado = true;

  const form = document.getElementById('form-busca');
  const input = document.getElementById('input-endereco');
  const caixa = document.getElementById('sugestoes-endereco');
  const botao = document.getElementById('btn-buscar-endereco');

  if (!form || !input || !caixa || !botao) return;

  let opcoes = [];
  let indiceAtivo = -1;
  let temporizador = null;
  let controlador = null;
  let sequencia = 0;

  function fechar() {
    caixa.replaceChildren();
    caixa.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    opcoes = [];
    indiceAtivo = -1;
  }

  function destacar(indice) {
    const itens = caixa.querySelectorAll('[role="option"]');
    itens.forEach((item, posicao) => {
      const ativo = posicao === indice;
      item.classList.toggle('ativo', ativo);
      item.setAttribute('aria-selected', String(ativo));
    });

    if (indice >= 0 && itens[indice]) {
      input.setAttribute('aria-activedescendant', itens[indice].id);
      itens[indice].scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
    indiceAtivo = indice;
  }

  function adicionarCabecalho(titulo, acaoExtra = null) {
    const row = document.createElement('div');
    row.className = 'sugestao-secao';
    const label = document.createElement('span');
    label.textContent = titulo;
    row.appendChild(label);
    if (acaoExtra) row.appendChild(acaoExtra);
    caixa.appendChild(row);
  }

  function adicionarOpcao(el, acao) {
    const idx = opcoes.length;
    el.id = `sugestao-${idx}`;
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', 'false');
    el.addEventListener('click', () => acao());
    opcoes.push({ el, acao });
    caixa.appendChild(el);
  }

  function selecionarLugar(resultado) {
    input.value = resultado.nome;
    registrarRecente(resultado.nome.split(',')[0]);
    fechar();
    irPara(resultado, 16);
    input.blur();
  }

  function renderizarLinhaAcao(texto, pathIcone, acao, kbdTexto = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sugestao-item sugestao-item--acao';
    btn.appendChild(criarSvgIcone(pathIcone));
    const span = document.createElement('span');
    span.className = 'sugestao-item__texto';
    span.textContent = texto;
    btn.appendChild(span);
    if (kbdTexto) {
      const kbd = document.createElement('span');
      kbd.className = 'chip-vis__kbd';
      kbd.textContent = kbdTexto;
      btn.appendChild(kbd);
    }
    adicionarOpcao(btn, acao);
  }

  function renderizarIdeias() {
    adicionarCabecalho(t('omni.ideas'));
    const grade = document.createElement('div');
    grade.className = 'sugestao-ideias';
    for (const ideia of IDEIAS_SILHUETA) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'idea-chip';
      const labelTrad = t(`idea.${ideia.id}`);
      chip.append(criarSvgSilhueta(ideia.path), document.createTextNode(labelTrad));
      chip.addEventListener('click', () => {
        registrarRecente(labelTrad);
        fechar();
        input.blur();
        if (ideia.kind === 'shape') {
          handlers.aoSelecionarShape?.(ideia.id);
        } else {
          handlers.aoBuscarIcones?.(ideia.id);
        }
      });
      grade.appendChild(chip);
    }
    caixa.appendChild(grade);
  }

  function renderizarRecentes(filtro = '') {
    const todos = lerRecentes();
    const lista = filtro
      ? todos.filter((r) => r.toLowerCase().includes(filtro.toLowerCase()))
      : todos;
    if (lista.length === 0) return;

    const btnClear = document.createElement('button');
    btnClear.type = 'button';
    btnClear.className = 'sugestao-secao__acao';
    btnClear.textContent = t('omni.clear_all');
    btnClear.addEventListener('click', (evento) => {
      evento.stopPropagation();
      salvarRecentes([]);
      renderizarOmnibox(input.value.trim(), []);
    });
    adicionarCabecalho(t('omni.recent'), btnClear);

    for (const item of lista) {
      const row = document.createElement('div');
      row.className = 'sugestao-recente';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sugestao-item sugestao-recente__btn';
      btn.appendChild(criarSvgIcone('M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'));
      const span = document.createElement('span');
      span.className = 'sugestao-item__texto';
      span.textContent = item;
      btn.appendChild(span);
      const idx = opcoes.length;
      btn.id = `sugestao-${idx}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');
      const acao = () => {
        input.value = item;
        void buscar(item, { navegar: false });
        renderizarOmnibox(item, []);
      };
      btn.addEventListener('click', acao);
      opcoes.push({ el: btn, acao });

      const btnX = document.createElement('button');
      btnX.type = 'button';
      btnX.className = 'sugestao-recente__x';
      btnX.setAttribute('aria-label', `Remove ${item} from recent searches`);
      btnX.textContent = '×';
      btnX.addEventListener('click', (evento) => {
        evento.stopPropagation();
        salvarRecentes(lerRecentes().filter((x) => x !== item));
        renderizarOmnibox(input.value.trim(), []);
      });

      row.append(btn, btnX);
      caixa.appendChild(row);
    }
  }

  function renderizarOmnibox(termo, lugares = []) {
    caixa.replaceChildren();
    opcoes = [];
    indiceAtivo = -1;

    if (termo.length >= MINIMO_CARACTERES) {
      renderizarLinhaAcao(
        t('omni.icons_of', { q: termo }),
        'M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5',
        () => {
          registrarRecente(termo);
          fechar();
          input.blur();
          handlers.aoBuscarIcones?.(termo);
        },
      );
      renderizarLinhaAcao(
        t('omni.lettering_of', { q: termo }),
        'M4 18 9 6l5 12 M6 14h6 M15 11h5 M18 11v7',
        () => {
          registrarRecente(termo);
          fechar();
          input.blur();
          handlers.aoAbrirLettering?.(termo);
        },
      );
    }

    if (Array.isArray(lugares) && lugares.length > 0) {
      adicionarCabecalho(t('omni.places'));
      const mapa = getMap();
      const centro = mapa?.getCenter?.() ?? null;
      const units = getSettings().units;
      for (const resultado of lugares) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sugestao-item sugestao-item--lugar';
        btn.appendChild(
          criarSvgIcone(
            'M12 21s-7-5.8-7-11a7 7 0 0 1 14 0c0 5.2-7 11-7 11z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
          ),
        );
        const span = document.createElement('span');
        span.className = 'sugestao-item__texto';
        span.textContent = resultado.nome;
        btn.appendChild(span);

        if (centro && Number.isFinite(resultado.lat) && Number.isFinite(resultado.lng)) {
          const distM = haversine([centro.lat, centro.lng], [resultado.lat, resultado.lng]);
          const rumo = rumoCardinal(centro, { lat: resultado.lat, lng: resultado.lng });
          const meta = document.createElement('span');
          meta.className = 'sugestao-meta';
          meta.append(
            criarSetaRumo(rumo.deg),
            document.createTextNode(formatarDistanciaCurta(distM, units)),
          );
          meta.title = `${rumo.cardinal} · ${formatarDistanciaCurta(distM, units)} from map center`;
          btn.appendChild(meta);
        }
        adicionarOpcao(btn, () => selecionarLugar(resultado));
      }
    }

    renderizarLinhaAcao(
      t('omni.my_location'),
      'M3 11 21 3l-8 18-2-8-8-2z',
      () => {
        fechar();
        input.blur();
        handlers.aoIrMinhaLocalizacao?.();
      },
      'Shift+L',
    );

    renderizarRecentes(termo);
    if (!termo) renderizarIdeias();

    caixa.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function cancelarPendente() {
    clearTimeout(temporizador);
    if (controlador) controlador.abort();
    controlador = null;
  }

  async function buscar(termo, { navegar }) {
    cancelarPendente();
    const token = sequencia + 1;
    sequencia = token;
    controlador = new AbortController();

    if (navegar) {
      botao.disabled = true;
      input.disabled = true;
      definirStatus(t('status.searching'), { ocupado: true });
    }

    try {
      const lista = await buscarEndereco(termo, { sinal: controlador.signal });
      if (token !== sequencia) return;

      if (!lista || lista.length === 0) {
        if (navegar) {
          mostrarToast(t('toast.addr_missing'), {
            tipo: 'aviso',
          });
        }
        renderizarOmnibox(termo, []);
        return;
      }

      renderizarOmnibox(termo, lista);
      if (navegar) selecionarLugar(lista[0]);
    } finally {
      if (token === sequencia) {
        botao.disabled = false;
        input.disabled = false;
        if (navegar) definirStatus('');
      }
    }
  }

  input.addEventListener('focus', () => {
    renderizarOmnibox(input.value.trim(), []);
    const termo = input.value.trim();
    if (termo.length >= MINIMO_CARACTERES) {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => void buscar(termo, { navegar: false }), ATRASO_BUSCA_MS);
    }
  });

  input.addEventListener('input', () => {
    const termo = input.value.trim();
    clearTimeout(temporizador);
    renderizarOmnibox(termo, []);

    if (termo.length < MINIMO_CARACTERES) {
      cancelarPendente();
      return;
    }

    temporizador = setTimeout(() => {
      void buscar(termo, { navegar: false });
    }, ATRASO_BUSCA_MS);
  });

  input.addEventListener('keydown', (evento) => {
    if (caixa.hidden) return;

    if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      destacar(Math.min(indiceAtivo + 1, opcoes.length - 1));
    } else if (evento.key === 'ArrowUp') {
      evento.preventDefault();
      destacar(Math.max(indiceAtivo - 1, 0));
    } else if (evento.key === 'Enter' && indiceAtivo >= 0) {
      evento.preventDefault();
      opcoes[indiceAtivo]?.acao?.();
    } else if (evento.key === 'Escape') {
      evento.preventDefault();
      fechar();
    }
  });

  form.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const termo = input.value.trim();
    if (termo.length < 2) return;
    void buscar(termo, { navegar: true });
  });

  document.addEventListener('click', (evento) => {
    if (!form.contains(evento.target)) fechar();
  });

  window.addEventListener('keydown', (evento) => {
    if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
    if (ehCampoEditavel(evento.target)) return;
    const k = evento.key.toLowerCase();
    if (evento.key === '/' || evento.key === "'" || k === 'f') {
      evento.preventDefault();
      input.focus();
      input.select();
    }
  });
}
