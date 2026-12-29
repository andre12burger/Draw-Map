/**
 * @file ui/discovery-modal.js
 * @description Modal unificado de descoberta (Shapes | Icons via Iconify | Lettering OFL-style)
 * com histórico recente em `localStorage` e previews SVG vetoriais 100% client-side.
 * Zero `innerHTML` e compatível com CSP `connect-src 'self'`.
 */

import { FORMAS_PAINEL } from './shape-panel.js';
import { ESTILOS_TEXTO, criarFormaTexto } from '../core/text-shape.js';
import { importarFormaSvg } from '../core/svg-parser.js';
import { mostrarToast } from './toast.js';

const CHAVE_RECENTES = 'draw-map-discovery-recent';
const MAX_RECENTES = 8;

let inicializado = false;
let abaAtiva = 'shapes';
let estiloLetra = 'any';
let espacamentoLetra = 0.35;
let controladorBusca = null;
let abrirExterno = null;

/**
 * Abre o modal de descoberta diretamente em uma aba/termo (usado pela omnibox).
 * @param {{aba?:'shapes'|'icons'|'lettering', termo?:string}} [opcoes]
 */
export function abrirDiscoveryModal(opcoes = {}) {
  abrirExterno?.(opcoes);
}

function lerRecentes() {
  try {
    const bruto = localStorage.getItem(CHAVE_RECENTES);
    const parsed = bruto ? JSON.parse(bruto) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENTES) : [];
  } catch {
    return [];
  }
}

function registrarRecente(item) {
  const atual = lerRecentes().filter((r) => !(r.tipo === item.tipo && r.id === item.id));
  const proximo = [item, ...atual].slice(0, MAX_RECENTES);
  try {
    localStorage.setItem(CHAVE_RECENTES, JSON.stringify(proximo));
  } catch {
    // Storage indisponível.
  }
}

function criarSvgPreviewPontos(points, closed = false, aspectRatio = 1) {
  const aspect = Math.max(1, Math.min(6, Number(aspectRatio) || 1));
  const w = 100 * aspect;
  const h = 100;
  const pad = 10;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `${-pad} ${-pad} ${(w + pad * 2).toFixed(1)} ${h + pad * 2}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'descoberta-card__svg');
  const ptsStr = points.map(([x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(' ');
  const el = document.createElementNS(
    'http://www.w3.org/2000/svg',
    closed ? 'polygon' : 'polyline',
  );
  el.setAttribute('points', ptsStr);
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', '#0f766e');
  el.setAttribute('stroke-width', String(Math.max(4, Math.min(10, 4 * (aspect / 1.5)))));
  el.setAttribute('stroke-linejoin', 'round');
  el.setAttribute('stroke-linecap', 'round');
  svg.appendChild(el);
  return svg;
}

/**
 * Inicializa o modal unificado `#modal-descoberta`.
 * @param {{aoSelecionarShape:(id:string)=>void, aoAplicarForma:(def:Object, msg?:string)=>void}} handlers
 */
export function inicializarDiscoveryModal({ aoSelecionarShape, aoAplicarForma }) {
  const modal = document.getElementById('modal-descoberta');
  if (!modal || inicializado) return;
  inicializado = true;

  const btnAbrir = document.getElementById('btn-abrir-descoberta');
  const btnFechar = document.getElementById('btn-fechar-descoberta');
  const abas = modal.querySelectorAll('[data-descoberta-aba]');
  const paineis = modal.querySelectorAll('[data-descoberta-painel]');
  const gridRecentes = document.getElementById('descoberta-recentes');
  const gridShapes = document.getElementById('descoberta-shapes-grid');

  const formIcones = document.getElementById('form-busca-icones');
  const inputIcones = document.getElementById('input-busca-icones');
  const statusIcones = document.getElementById('status-busca-icones');
  const gridIcones = document.getElementById('descoberta-icones-grid');

  const inputLetras = document.getElementById('input-descoberta-letras');
  const inputEspaco = document.getElementById('input-espacamento-letras');
  const rotuloEspaco = document.getElementById('rotulo-espacamento-letras');
  const filtrosLetra = modal.querySelectorAll('[data-estilo-letra]');
  const gridLetras = document.getElementById('descoberta-letras-grid');

  const fechar = () => {
    modal.hidden = true;
    controladorBusca?.abort();
  };

  const trocarAba = (nova) => {
    abaAtiva = nova;
    abas.forEach((b) => {
      const ativo = b.dataset.descobertaAba === nova;
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-selected', String(ativo));
    });
    paineis.forEach((p) => {
      p.hidden = p.dataset.descobertaPainel !== nova;
    });
    if (nova === 'lettering') renderizarLetras();
    if (nova === 'shapes') renderizarRecentes();
  };

  const renderizarRecentes = () => {
    if (!gridRecentes) return;
    const lista = lerRecentes();
    if (lista.length === 0) {
      gridRecentes.replaceChildren();
      return;
    }
    const chips = lista.map((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-contorno btn-mini';
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        if (item.tipo === 'shape') {
          aoSelecionarShape(item.id);
          fechar();
        } else if (item.tipo === 'icon') {
          if (inputIcones) inputIcones.value = item.query || item.label;
          trocarAba('icons');
          void aplicarIcone(item.id, item.label);
        } else if (item.tipo === 'lettering') {
          const def = criarFormaTexto(item.text, {
            estilo: item.estilo,
            espacamento: item.espacamento,
          });
          if (def) {
            aoAplicarForma(def, `Lettering "${item.text}" applied!`);
            fechar();
          }
        }
      });
      return btn;
    });
    gridRecentes.replaceChildren(...chips);
  };

  const renderizarShapes = () => {
    if (!gridShapes) return;
    const cards = Object.entries(FORMAS_PAINEL).map(([id, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'descoberta-card descoberta-card--compacto';
      btn.textContent = label;
      btn.addEventListener('click', () => {
        registrarRecente({ tipo: 'shape', id, label });
        aoSelecionarShape(id);
        fechar();
      });
      return btn;
    });
    gridShapes.replaceChildren(...cards);
  };

  const aplicarIcone = async (id, label) => {
    try {
      const res = await fetch(`/api/icons/svg?id=${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) {
        mostrarToast('Could not load SVG icon.', { tipo: 'erro' });
        return;
      }
      const svgTexto = await res.text();
      const forma = importarFormaSvg(svgTexto, label);
      if (!forma) {
        mostrarToast('This icon has no supported outline path. Try another one.', {
          tipo: 'aviso',
        });
        return;
      }
      registrarRecente({ tipo: 'icon', id, label, query: inputIcones?.value?.trim() ?? '' });
      aoAplicarForma(forma, `Icon "${label}" loaded as mold!`);
      fechar();
    } catch {
      mostrarToast('Failed to fetch icon SVG.', { tipo: 'erro' });
    }
  };

  const buscarIcones = async (termo) => {
    const q = String(termo ?? '').trim();
    if (q.length < 2) {
      if (statusIcones) statusIcones.textContent = 'Type at least 2 characters (e.g. heart, cat).';
      return;
    }

    controladorBusca?.abort();
    controladorBusca = new AbortController();
    if (statusIcones) statusIcones.textContent = 'Searching open-source SVG icons…';

    try {
      const res = await fetch(`/api/icons/search?q=${encodeURIComponent(q)}&limit=24`, {
        signal: AbortSignal.any
          ? AbortSignal.any([controladorBusca.signal, AbortSignal.timeout(7_000)])
          : controladorBusca.signal,
      });
      if (!res.ok) {
        if (statusIcones) statusIcones.textContent = 'Icon search temporarily unavailable.';
        return;
      }
      const dados = await res.json();
      const lista = Array.isArray(dados?.icons) ? dados.icons : [];
      if (lista.length === 0) {
        if (statusIcones) statusIcones.textContent = `No icons found for "${q}".`;
        gridIcones?.replaceChildren();
        return;
      }
      if (statusIcones) statusIcones.textContent = `${lista.length} icons found (click to apply).`;

      const cards = lista.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'descoberta-card';
        btn.title = item.id;

        const img = document.createElement('img');
        img.src = `/api/icons/svg?id=${encodeURIComponent(item.id)}`;
        img.alt = item.name;
        img.loading = 'lazy';
        img.className = 'descoberta-card__img';

        const span = document.createElement('span');
        span.className = 'descoberta-card__rotulo';
        span.textContent = item.name;

        btn.append(img, span);
        btn.addEventListener('click', () => void aplicarIcone(item.id, item.name));
        return btn;
      });
      gridIcones?.replaceChildren(...cards);
    } catch (erro) {
      if (erro?.name === 'AbortError') return;
      if (statusIcones) statusIcones.textContent = 'Network error searching icons.';
    }
  };

  const renderizarLetras = () => {
    if (!gridLetras) return;
    const texto = inputLetras?.value?.trim() || 'LOVE';
    const estilos =
      estiloLetra === 'any' ? ESTILOS_TEXTO : ESTILOS_TEXTO.filter((e) => e.id === estiloLetra);

    const cards = [];
    for (const est of estilos) {
      const def = criarFormaTexto(texto, { estilo: est.id, espacamento: espacamentoLetra });
      if (!def) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'descoberta-card';
      btn.appendChild(criarSvgPreviewPontos(def.points, false, def.aspectRatio));

      const span = document.createElement('span');
      span.className = 'descoberta-card__rotulo';
      span.textContent = est.label;
      btn.appendChild(span);

      btn.addEventListener('click', () => {
        registrarRecente({
          tipo: 'lettering',
          id: `${est.id}:${texto}`,
          label: `${texto} (${est.label})`,
          text: texto,
          estilo: est.id,
          espacamento: espacamentoLetra,
        });
        aoAplicarForma(def, `Lettering "${texto}" (${est.label}) ready!`);
        fechar();
      });
      cards.push(btn);
    }
    gridLetras.replaceChildren(...cards);
  };

  const abrir = (abaInicial = 'icons', termo = '') => {
    modal.hidden = false;
    trocarAba(abaInicial);
    if (abaInicial === 'icons') {
      if (inputIcones && termo) {
        inputIcones.value = termo;
        void buscarIcones(termo);
      }
      inputIcones?.focus();
    } else if (abaInicial === 'lettering') {
      if (inputLetras && termo) {
        inputLetras.value = termo.slice(0, 16);
        renderizarLetras();
      }
      inputLetras?.focus();
    }
  };
  abrirExterno = ({ aba = 'icons', termo = '' } = {}) => abrir(aba, termo);

  btnAbrir?.addEventListener('click', () => abrir('icons'));
  btnFechar?.addEventListener('click', fechar);
  modal.addEventListener('click', (evento) => {
    if (evento.target === modal) fechar();
  });
  window.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !modal.hidden) fechar();
  });

  abas.forEach((b) => {
    b.addEventListener('click', () => trocarAba(b.dataset.descobertaAba));
  });

  formIcones?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    void buscarIcones(inputIcones?.value);
  });

  inputLetras?.addEventListener('input', renderizarLetras);
  inputEspaco?.addEventListener('input', () => {
    espacamentoLetra = Number(inputEspaco.value) || 0.35;
    if (rotuloEspaco) rotuloEspaco.textContent = espacamentoLetra.toFixed(2);
    renderizarLetras();
  });
  filtrosLetra.forEach((btn) => {
    btn.addEventListener('click', () => {
      estiloLetra = btn.dataset.estiloLetra;
      filtrosLetra.forEach((o) => {
        const ativo = o.dataset.estiloLetra === estiloLetra;
        o.classList.toggle('ativo', ativo);
        o.setAttribute('aria-pressed', String(ativo));
      });
      renderizarLetras();
    });
  });

  renderizarShapes();
  renderizarRecentes();
  renderizarLetras();
  void abaAtiva;
}
