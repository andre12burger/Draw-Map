/**
 * @file ui/discovery-modal.js
 * @description Modal unificado de descoberta:
 * - Shapes (geométricos + recentes)
 * - Icons (Iconify API com tradução PT→EN, limit 64 e filtro Todos/Contorno/Sólido)
 * - Images (Wikimedia Commons gratuito via proxy seguro, silhueta/SVG opcional)
 * - Lettering (traço único client-side)
 * Ao selecionar um ícone ou imagem, opcionalmente carrega a imagem original
 * como overlay no mapa (`mostrarImagem`) para que o botão Show/Hide Image (`Q`)
 * e o slider de opacidade funcionem em conjunto com o molde vetorial.
 */

import { FORMAS_PAINEL } from './shape-panel.js';
import { ESTILOS_TEXTO, criarFormaTexto } from '../core/text-shape.js';
import { extrairContornoBinario } from '../core/image-tracer.js';
import { importarFormaSvg } from '../core/svg-parser.js';
import { mostrarToast } from './toast.js';

const CHAVE_RECENTES = 'draw-map-discovery-recent';
const MAX_RECENTES = 8;

let inicializado = false;
let abaAtiva = 'shapes';
let estiloLetra = 'any';
let estiloIcone = 'all';
let espacamentoLetra = 0.35;
let controladorBusca = null;
let abrirExterno = null;

/**
 * Abre o modal de descoberta diretamente em uma aba/termo (usado pela omnibox).
 * @param {{aba?:'shapes'|'icons'|'images'|'lettering', termo?:string}} [opcoes]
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

function vetorizarImagemUrl(proxyUrl) {
  return new Promise((resolver) => {
    const img = new Image();
    img.onload = () => {
      const tamanhoMax = 160;
      const escala = Math.min(1, tamanhoMax / Math.max(img.width || 1, img.height || 1));
      const largura = Math.max(8, Math.round((img.width || 64) * escala));
      const altura = Math.max(8, Math.round((img.height || 64) * escala));
      const canvas = document.createElement('canvas');
      canvas.width = largura;
      canvas.height = altura;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolver({ forma: null, aspectRatio: 1 });
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, largura, altura);
      ctx.drawImage(img, 0, 0, largura, altura);
      const { data } = ctx.getImageData(0, 0, largura, altura);
      const forma = extrairContornoBinario(data, largura, altura, { limiar: 190, maxPontos: 80 });
      resolver({
        forma,
        aspectRatio:
          img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1,
      });
    };
    img.onerror = () => resolver({ forma: null, aspectRatio: 1 });
    img.src = proxyUrl;
  });
}

/**
 * Inicializa o modal unificado `#modal-descoberta`.
 * @param {{aoSelecionarShape:(id:string)=>void, aoAplicarForma:(def:Object, msg?:string, imagemInfo?:{url:string, aspectRatio?:number}|null)=>void, aoAplicarImagemApenas?:(url:string, label:string)=>void}} handlers
 */
export function inicializarDiscoveryModal({
  aoSelecionarShape,
  aoAplicarForma,
  aoAplicarImagemApenas = null,
}) {
  const modal = document.getElementById('modal-descoberta');
  if (!modal || inicializado) return;
  inicializado = true;

  const btnAbrir = document.getElementById('btn-abrir-descoberta');
  const btnFechar = document.getElementById('btn-fechar-descoberta');
  const chkMostrarMapa = document.getElementById('chk-mostrar-img-mapa');
  const abas = modal.querySelectorAll('[data-descoberta-aba]');
  const paineis = modal.querySelectorAll('[data-descoberta-painel]');
  const gridRecentes = document.getElementById('descoberta-recentes');
  const gridShapes = document.getElementById('descoberta-shapes-grid');

  const formIcones = document.getElementById('form-busca-icones');
  const inputIcones = document.getElementById('input-busca-icones');
  const statusIcones = document.getElementById('status-busca-icones');
  const gridIcones = document.getElementById('descoberta-icones-grid');
  const filtrosIcone = modal.querySelectorAll('[data-estilo-icone]');
  const btnBuscarEmImagens = document.getElementById('btn-ir-para-imagens');

  const formImagens = document.getElementById('form-busca-imagens');
  const inputImagens = document.getElementById('input-busca-imagens');
  const chkSilhueta = document.getElementById('chk-wiki-silhueta');
  const statusImagens = document.getElementById('status-busca-imagens');
  const gridImagens = document.getElementById('descoberta-imagens-grid');

  const inputLetras = document.getElementById('input-descoberta-letras');
  const inputEspaco = document.getElementById('input-espacamento-letras');
  const rotuloEspaco = document.getElementById('rotulo-espacamento-letras');
  const filtrosLetra = modal.querySelectorAll('[data-estilo-letra]');
  const gridLetras = document.getElementById('descoberta-letras-grid');

  const fechar = () => {
    modal.hidden = true;
    controladorBusca?.abort();
  };

  const querImagemNoMapa = () => (chkMostrarMapa ? Boolean(chkMostrarMapa.checked) : true);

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
    const svgUrl = `/api/icons/svg?id=${encodeURIComponent(id)}`;
    try {
      const res = await fetch(svgUrl, {
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) {
        mostrarToast('Could not load SVG icon.', { tipo: 'erro' });
        return;
      }
      const svgTexto = await res.text();
      const forma = importarFormaSvg(svgTexto, label);
      const imgInfo = querImagemNoMapa() ? { url: svgUrl, aspectRatio: 1 } : null;
      if (!forma) {
        if (imgInfo && aoAplicarImagemApenas) {
          aoAplicarImagemApenas(svgUrl, label);
          mostrarToast(`"${label}" placed on map as image overlay (no vector outline).`, {
            tipo: 'info',
            duracao: 2600,
          });
          fechar();
          return;
        }
        mostrarToast('This icon has no supported outline path. Try another one.', {
          tipo: 'aviso',
        });
        return;
      }
      registrarRecente({ tipo: 'icon', id, label, query: inputIcones?.value?.trim() ?? '' });
      aoAplicarForma(forma, `Icon "${label}" loaded!`, imgInfo);
      fechar();
    } catch {
      mostrarToast('Failed to fetch icon SVG.', { tipo: 'erro' });
    }
  };

  const aplicarImagemWiki = async (item) => {
    const proxyUrl = `/api/images/proxy?url=${encodeURIComponent(item.fullUrl)}`;
    const thumbProxy = `/api/images/proxy?url=${encodeURIComponent(item.thumbUrl)}`;
    const aspectRatio = item.width > 0 && item.height > 0 ? item.width / item.height : undefined;
    const imgInfo = querImagemNoMapa() ? { url: thumbProxy, aspectRatio } : null;

    if (item.mime === 'image/svg+xml') {
      try {
        const res = await fetch(proxyUrl, { signal: AbortSignal.timeout(7_000) });
        if (res.ok) {
          const svgTexto = await res.text();
          const forma = importarFormaSvg(svgTexto, item.title);
          if (forma) {
            aoAplicarForma(forma, `Image "${item.title}" loaded as mold + overlay!`, imgInfo);
            fechar();
            return;
          }
        }
      } catch {
        // Fallback para vetorização raster pela miniatura.
      }
    }

    const { forma, aspectRatio: aspectReal } = await vetorizarImagemUrl(thumbProxy);
    const infoFinal = querImagemNoMapa()
      ? { url: thumbProxy, aspectRatio: aspectRatio ?? aspectReal }
      : null;
    if (forma) {
      aoAplicarForma(forma, `Image "${item.title}" traced + placed on map!`, infoFinal);
      fechar();
      return;
    }

    if (infoFinal && aoAplicarImagemApenas) {
      aoAplicarImagemApenas(thumbProxy, item.title);
      mostrarToast(`Image "${item.title}" placed on map as reference overlay.`, {
        tipo: 'info',
        duracao: 2500,
      });
      fechar();
    } else {
      mostrarToast('Could not detect a silhouette in this image. Try a simpler one.', {
        tipo: 'aviso',
      });
    }
  };

  const buscarIcones = async (termo) => {
    const q = String(termo ?? '').trim();
    if (q.length < 2) {
      if (statusIcones)
        statusIcones.textContent = 'Digite ao menos 2 letras (ex.: dinossauro, cat).';
      return;
    }

    controladorBusca?.abort();
    controladorBusca = new AbortController();
    if (statusIcones) statusIcones.textContent = 'Buscando ícones SVG livres…';

    try {
      const qs = new URLSearchParams({ q, limit: '64', style: estiloIcone }).toString();
      const res = await fetch(`/api/icons/search?${qs}`, {
        signal: AbortSignal.any
          ? AbortSignal.any([controladorBusca.signal, AbortSignal.timeout(7_000)])
          : controladorBusca.signal,
      });
      if (!res.ok) {
        if (statusIcones) statusIcones.textContent = 'Busca de ícones indisponível no momento.';
        return;
      }
      const dados = await res.json();
      const lista = Array.isArray(dados?.icons) ? dados.icons : [];
      const prefixoTrad = dados?.translated ? `"${q}" → "${dados.queryUsed}" · ` : '';

      if (lista.length === 0) {
        if (statusIcones) {
          statusIcones.textContent = `${prefixoTrad}Nenhum ícone SVG encontrado. Tente a aba Imagens!`;
        }
        gridIcones?.replaceChildren();
        return;
      }
      if (statusIcones) {
        statusIcones.textContent = `${prefixoTrad}${lista.length} ícones encontrados (clique para aplicar).`;
      }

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
      if (statusIcones) statusIcones.textContent = 'Erro de rede ao buscar ícones.';
    }
  };

  const buscarImagens = async (termo) => {
    const q = String(termo ?? '').trim();
    if (q.length < 2) {
      if (statusImagens)
        statusImagens.textContent = 'Digite ao menos 2 letras para buscar imagens.';
      return;
    }

    controladorBusca?.abort();
    controladorBusca = new AbortController();
    if (statusImagens) statusImagens.textContent = 'Buscando na Wikimedia Commons (grátis)…';

    try {
      const sil = chkSilhueta && !chkSilhueta.checked ? '0' : '1';
      const qs = new URLSearchParams({ q, silhouette: sil, limit: '24' }).toString();
      const res = await fetch(`/api/images/search?${qs}`, {
        signal: AbortSignal.any
          ? AbortSignal.any([controladorBusca.signal, AbortSignal.timeout(8_000)])
          : controladorBusca.signal,
      });
      if (!res.ok) {
        if (statusImagens) statusImagens.textContent = 'Busca de imagens indisponível no momento.';
        return;
      }
      const dados = await res.json();
      const lista = Array.isArray(dados?.images) ? dados.images : [];
      const prefixoTrad = dados?.translated ? `"${q}" → "${dados.queryUsed}" · ` : '';

      if (lista.length === 0) {
        if (statusImagens) {
          statusImagens.textContent = `${prefixoTrad}Nenhuma imagem encontrada. Tente desmarcar "Preferir silhuetas / SVG".`;
        }
        gridImagens?.replaceChildren();
        return;
      }
      if (statusImagens) {
        statusImagens.textContent = `${prefixoTrad}${lista.length} imagens livres encontradas (clique para aplicar).`;
      }

      const cards = lista.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'descoberta-card';
        btn.title = `${item.title} (${item.mime})`;

        const img = document.createElement('img');
        img.src = `/api/images/proxy?url=${encodeURIComponent(item.thumbUrl)}`;
        img.alt = item.title;
        img.loading = 'lazy';
        img.className = 'descoberta-card__img';

        const span = document.createElement('span');
        span.className = 'descoberta-card__rotulo';
        span.textContent = item.title;

        btn.append(img, span);
        btn.addEventListener('click', () => void aplicarImagemWiki(item));
        return btn;
      });
      gridImagens?.replaceChildren(...cards);
    } catch (erro) {
      if (erro?.name === 'AbortError') return;
      if (statusImagens) statusImagens.textContent = 'Erro de rede ao buscar imagens.';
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
    } else if (abaInicial === 'images') {
      if (inputImagens && termo) {
        inputImagens.value = termo;
        void buscarImagens(termo);
      }
      inputImagens?.focus();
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

  filtrosIcone.forEach((btn) => {
    btn.addEventListener('click', () => {
      estiloIcone = btn.dataset.estiloIcone || 'all';
      filtrosIcone.forEach((o) => {
        const ativo = o.dataset.estiloIcone === estiloIcone;
        o.classList.toggle('ativo', ativo);
        o.setAttribute('aria-pressed', String(ativo));
      });
      if (inputIcones?.value?.trim().length >= 2) void buscarIcones(inputIcones.value);
    });
  });

  btnBuscarEmImagens?.addEventListener('click', () => {
    const termo = inputIcones?.value?.trim() || '';
    if (inputImagens && termo) inputImagens.value = termo;
    trocarAba('images');
    if (termo.length >= 2) void buscarImagens(termo);
  });

  formImagens?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    void buscarImagens(inputImagens?.value);
  });

  chkSilhueta?.addEventListener('change', () => {
    if (inputImagens?.value?.trim().length >= 2) void buscarImagens(inputImagens.value);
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
