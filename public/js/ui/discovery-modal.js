/**
 * @file ui/discovery-modal.js
 * @description Modal unificado de descoberta:
 * - Shapes (geométricos + recentes)
 * - Icons (Iconify até 128 ícones com carregamento progressivo no scroll)
 * - Images (Openverse + Wikimedia com scroll infinito `page`/`gsroffset`,
 *   filtro/prompt de estilo editável `silhouette` / `line art` / etc.,
 *   atalhos de janela lateral Bing/Brave e paste/drag-drop `Ctrl+V` direto!)
 * - Lettering (traço único client-side)
 */

import { FORMAS_PAINEL } from './shape-panel.js';
import { ESTILOS_TEXTO, criarFormaTexto } from '../core/text-shape.js';
import { extrairContornoBinario } from '../core/image-tracer.js';
import { importarFormaSvg } from '../core/svg-parser.js';
import { mostrarToast } from './toast.js';

const CHAVE_RECENTES = 'draw-map-discovery-recent';
const MAX_RECENTES = 8;
const LOTE_ICONES = 32;

let inicializado = false;
let abaAtiva = 'shapes';
let estiloLetra = 'any';
let estiloIcone = 'all';
let espacamentoLetra = 0.35;
let controladorBusca = null;
let abrirExterno = null;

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

const cacheContornos = new Map();

function extrairContornoDeImg(img, tamanhoMax = 72) {
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  const src = img.currentSrc || img.src;
  if (src && cacheContornos.has(src)) return cacheContornos.get(src);

  try {
    const escala = Math.min(1, tamanhoMax / Math.max(img.naturalWidth, img.naturalHeight));
    const largura = Math.max(8, Math.round(img.naturalWidth * escala));
    const altura = Math.max(8, Math.round(img.naturalHeight * escala));
    const canvas = document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    const { data } = ctx.getImageData(0, 0, largura, altura);
    const forma = extrairContornoBinario(data, largura, altura, { limiar: 190, maxPontos: 72 });
    if (src && forma) {
      if (cacheContornos.size > 240) cacheContornos.clear();
      cacheContornos.set(src, forma);
    }
    return forma;
  } catch {
    return null;
  }
}

function criarOverlayContorno(forma) {
  const b = forma?.bounds;
  if (!b || !Array.isArray(forma.points) || forma.points.length < 3) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${b.largura} ${b.altura}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'descoberta-card__overlay');

  const spanX = Math.max(1, b.maxX - b.minX);
  const spanY = Math.max(1, b.maxY - b.minY);
  const pts = forma.points
    .map(([x, y]) => `${(b.minX + x * spanX).toFixed(1)},${(b.minY + y * spanY).toFixed(1)}`)
    .join(' ');
  const sw = Math.max(1.6, Math.max(b.largura, b.altura) * 0.032).toFixed(1);

  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', pts);
  poly.setAttribute('fill', 'none');
  poly.setAttribute('stroke', '#2563eb');
  poly.setAttribute('stroke-width', sw);
  poly.setAttribute('stroke-linejoin', 'round');
  poly.setAttribute('stroke-linecap', 'round');
  svg.appendChild(poly);
  return svg;
}

function criarMidiaCardComContorno(src, alt) {
  const wrap = document.createElement('div');
  wrap.className = 'descoberta-card__midia';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.className = 'descoberta-card__img';
  const renderizarContorno = () => {
    const forma = extrairContornoDeImg(img, 72);
    const svg = criarOverlayContorno(forma);
    if (svg && !wrap.querySelector('.descoberta-card__overlay')) {
      wrap.appendChild(svg);
    }
  };
  img.addEventListener('load', () => {
    // Escalonamento leve para não travar a renderização de 32 cards simultâneos.
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(renderizarContorno);
    else renderizarContorno();
  });
  wrap.appendChild(img);
  return wrap;
}

function vetorizarImagemUrl(url) {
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
    img.src = url;
  });
}

function urlExternaBusca(motor, q, stylePrompt) {
  const termo = [q.trim(), stylePrompt.trim(), 'black and white'].filter(Boolean).join(' ');
  const enc = encodeURIComponent(termo || 'silhouette');
  if (motor === 'brave') return `https://search.brave.com/images?q=${enc}`;
  return `https://www.bing.com/images/search?q=${enc}&qft=+filterui:color2-bw`;
}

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
  const btnMaisIcones = document.getElementById('btn-carregar-mais-icones');
  const filtrosIcone = modal.querySelectorAll('[data-estilo-icone]');
  const btnBuscarEmImagens = document.getElementById('btn-ir-para-imagens');

  const formImagens = document.getElementById('form-busca-imagens');
  const inputImagens = document.getElementById('input-busca-imagens');
  const inputStylePrompt = document.getElementById('input-style-prompt');
  const chkSilhueta = document.getElementById('chk-wiki-silhueta');
  const statusImagens = document.getElementById('status-busca-imagens');
  const gridImagens = document.getElementById('descoberta-imagens-grid');
  const btnMaisImagens = document.getElementById('btn-carregar-mais-imagens');
  const sentinelaImagens = document.getElementById('sentinela-imagens');
  const linkBing = document.getElementById('link-busca-bing');
  const linkBrave = document.getElementById('link-busca-brave');
  const dropzonePaste = document.getElementById('dropzone-colar-imagem');

  const inputLetras = document.getElementById('input-descoberta-letras');
  const inputEspaco = document.getElementById('input-espacamento-letras');
  const rotuloEspaco = document.getElementById('rotulo-espacamento-letras');
  const filtrosLetra = modal.querySelectorAll('[data-estilo-letra]');
  const gridLetras = document.getElementById('descoberta-letras-grid');

  let todosIcones = [];
  let iconesMostrados = 0;
  let estadoImg = {
    termo: '',
    provider: '',
    nextPage: null,
    nextOffset: null,
    hasMore: false,
    carregando: false,
    total: 0,
  };

  const fechar = () => {
    modal.hidden = true;
    controladorBusca?.abort();
  };

  const querImagemNoMapa = () => (chkMostrarMapa ? Boolean(chkMostrarMapa.checked) : true);
  const stylePromptAtual = () => inputStylePrompt?.value?.trim() ?? 'silhouette';

  const atualizarLinksExternos = () => {
    const q = (inputImagens?.value || inputIcones?.value || '').trim();
    const sp = stylePromptAtual();
    if (linkBing) linkBing.href = urlExternaBusca('bing', q, sp);
    if (linkBrave) linkBrave.href = urlExternaBusca('brave', q, sp);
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
    if (nova === 'images') atualizarLinksExternos();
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

  const aplicarArquivoImagem = async (file) => {
    if (!file) return;
    if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '')) {
      const texto = await file.text();
      const forma = importarFormaSvg(texto, file.name || 'SVG');
      const blobUrl = URL.createObjectURL(file);
      const info = querImagemNoMapa() ? { url: blobUrl, aspectRatio: 1 } : null;
      if (forma) {
        aoAplicarForma(forma, 'SVG colado/importado como molde!', info);
        fechar();
      } else if (info && aoAplicarImagemApenas) {
        aoAplicarImagemApenas(blobUrl, file.name || 'SVG');
        fechar();
      }
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    const { forma, aspectRatio } = await vetorizarImagemUrl(blobUrl);
    const info = querImagemNoMapa() ? { url: blobUrl, aspectRatio } : null;
    if (forma) {
      aoAplicarForma(forma, 'Imagem colada vetorizada e aplicada!', info);
      fechar();
    } else if (info && aoAplicarImagemApenas) {
      aoAplicarImagemApenas(blobUrl, file.name || 'Image');
      mostrarToast('Imagem colocada como overlay (sem silhueta forte).', { tipo: 'info' });
      fechar();
    } else {
      URL.revokeObjectURL(blobUrl);
      mostrarToast('Não foi possível vetorizar esta imagem.', { tipo: 'aviso' });
    }
  };

  const aplicarIcone = async (id, label) => {
    const svgUrl = `/api/icons/svg?id=${encodeURIComponent(id)}`;
    try {
      const res = await fetch(svgUrl, { signal: AbortSignal.timeout(6_000) });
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
    } else if (infoFinal && aoAplicarImagemApenas) {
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

  const renderizarMaisIcones = () => {
    if (!gridIcones) return;
    const fatia = todosIcones.slice(iconesMostrados, iconesMostrados + LOTE_ICONES);
    for (const item of fatia) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'descoberta-card';
      btn.title = item.id;

      const span = document.createElement('span');
      span.className = 'descoberta-card__rotulo';
      span.textContent = item.name;
      btn.append(
        criarMidiaCardComContorno(`/api/icons/svg?id=${encodeURIComponent(item.id)}`, item.name),
        span,
      );
      btn.addEventListener('click', () => void aplicarIcone(item.id, item.name));
      gridIcones.appendChild(btn);
    }
    iconesMostrados += fatia.length;
    if (btnMaisIcones) btnMaisIcones.hidden = iconesMostrados >= todosIcones.length;
  };

  const buscarIcones = async (termo) => {
    const q = String(termo ?? '').trim();
    if (q.length < 2) {
      if (statusIcones) statusIcones.textContent = 'Digite ao menos 2 letras (ex.: jornal, cat).';
      return;
    }

    controladorBusca?.abort();
    controladorBusca = new AbortController();
    if (statusIcones) statusIcones.textContent = 'Buscando ícones SVG livres…';
    gridIcones?.replaceChildren();
    todosIcones = [];
    iconesMostrados = 0;
    if (btnMaisIcones) btnMaisIcones.hidden = true;

    try {
      const qs = new URLSearchParams({ q, limit: '128', style: estiloIcone }).toString();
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
      todosIcones = Array.isArray(dados?.icons) ? dados.icons : [];
      const prefixoTrad = dados?.translated ? `"${q}" → "${dados.queryUsed}" · ` : '';
      if (todosIcones.length === 0) {
        if (statusIcones) {
          statusIcones.textContent = `${prefixoTrad}Nenhum ícone SVG encontrado. Tente a aba Imagens ou Bing/Brave!`;
        }
        return;
      }
      if (statusIcones) {
        statusIcones.textContent = `${prefixoTrad}${todosIcones.length} ícones encontrados (limite da API Iconify: 128).`;
      }
      renderizarMaisIcones();
    } catch (erro) {
      if (erro?.name === 'AbortError') return;
      if (statusIcones) statusIcones.textContent = 'Erro de rede ao buscar ícones.';
    }
  };

  const buscarImagens = async (termo, { anexar = false } = {}) => {
    const q = String(termo ?? '').trim();
    if (q.length < 2) {
      if (statusImagens)
        statusImagens.textContent = 'Digite ao menos 2 letras para buscar imagens.';
      return;
    }
    if (anexar && (estadoImg.carregando || !estadoImg.hasMore)) return;

    atualizarLinksExternos();
    if (!anexar) {
      controladorBusca?.abort();
      controladorBusca = new AbortController();
      gridImagens?.replaceChildren();
      estadoImg = {
        termo: q,
        provider: '',
        nextPage: 1,
        nextOffset: 0,
        hasMore: false,
        carregando: true,
        total: 0,
      };
      if (btnMaisImagens) btnMaisImagens.hidden = true;
      if (statusImagens) statusImagens.textContent = 'Buscando silhuetas/imagens livres…';
    } else {
      estadoImg.carregando = true;
    }

    try {
      const sil = chkSilhueta && !chkSilhueta.checked ? '0' : '1';
      const sp = stylePromptAtual();
      const params = { q, silhouette: sil, stylePrompt: sp, limit: '24' };
      if (anexar) {
        if (estadoImg.provider === 'wikimedia' && estadoImg.nextOffset) {
          params.offset = String(estadoImg.nextOffset);
        } else if (estadoImg.nextPage) {
          params.page = String(estadoImg.nextPage);
        }
      }
      const res = await fetch(`/api/images/search?${new URLSearchParams(params).toString()}`, {
        signal: AbortSignal.any
          ? AbortSignal.any([controladorBusca.signal, AbortSignal.timeout(8_000)])
          : controladorBusca.signal,
      });
      if (!res.ok) {
        if (!anexar && statusImagens) {
          statusImagens.textContent =
            'Busca livre ocupada no momento. Use Bing/Brave acima e cole com Ctrl+V!';
        }
        return;
      }
      const dados = await res.json();
      const lista = Array.isArray(dados?.images) ? dados.images : [];
      estadoImg.provider = dados?.provider || estadoImg.provider;
      estadoImg.nextPage = dados?.nextPage ?? null;
      estadoImg.nextOffset = dados?.nextOffset ?? null;
      estadoImg.hasMore = Boolean(dados?.hasMore);
      estadoImg.total += lista.length;

      const prefixoTrad = dados?.translated ? `"${q}" → "${dados.queryUsed}" · ` : '';
      if (estadoImg.total === 0) {
        if (statusImagens) {
          statusImagens.textContent = `${prefixoTrad}Nenhuma imagem encontrada. Tente Bing/Brave acima e cole aqui com Ctrl+V!`;
        }
        return;
      }

      for (const item of lista) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'descoberta-card';
        btn.title = `${item.title} (${item.mime})`;

        const span = document.createElement('span');
        span.className = 'descoberta-card__rotulo';
        span.textContent = item.title;
        btn.append(
          criarMidiaCardComContorno(
            `/api/images/proxy?url=${encodeURIComponent(item.thumbUrl)}`,
            item.title,
          ),
          span,
        );
        btn.addEventListener('click', () => void aplicarImagemWiki(item));
        gridImagens?.appendChild(btn);
      }

      if (statusImagens) {
        statusImagens.textContent = `${prefixoTrad}${estadoImg.total} imagens carregadas (${estadoImg.provider}${estadoImg.hasMore ? ' · role para mais' : ''}).`;
      }
      if (btnMaisImagens) btnMaisImagens.hidden = !estadoImg.hasMore;
    } catch (erro) {
      if (erro?.name === 'AbortError') return;
      if (!anexar && statusImagens) {
        statusImagens.textContent = 'Erro de rede. Use Bing/Brave acima e cole com Ctrl+V!';
      }
    } finally {
      estadoImg.carregando = false;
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
      atualizarLinksExternos();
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

  // Infinite scroll na aba Imagens
  if (typeof IntersectionObserver === 'function' && sentinelaImagens) {
    const obs = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((e) => e.isIntersecting) &&
          !modal.hidden &&
          abaAtiva === 'images' &&
          estadoImg.hasMore &&
          !estadoImg.carregando
        ) {
          void buscarImagens(estadoImg.termo, { anexar: true });
        }
      },
      { root: modal.querySelector('.modal-descoberta'), threshold: 0.1 },
    );
    obs.observe(sentinelaImagens);
  }

  // Paste (Ctrl+V) e Drag-and-Drop de imagem/SVG apenas quando o modal está aberto
  window.addEventListener('paste', (evento) => {
    if (modal.hidden) return;
    if (evento.target?.closest?.('input[type="text"], textarea, [contenteditable="true"]')) return;
    const itens = evento.clipboardData?.items;
    if (!itens) return;
    for (const item of itens) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          evento.preventDefault();
          void aplicarArquivoImagem(file);
          return;
        }
      }
    }
  });

  if (dropzonePaste) {
    ['dragenter', 'dragover'].forEach((ev) => {
      dropzonePaste.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzonePaste.classList.add('ativo');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      dropzonePaste.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzonePaste.classList.remove('ativo');
      });
    });
    dropzonePaste.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file && (file.type.startsWith('image/') || /\.svg$/i.test(file.name || ''))) {
        void aplicarArquivoImagem(file);
      }
    });
  }

  abas.forEach((b) => b.addEventListener('click', () => trocarAba(b.dataset.descobertaAba)));
  formIcones?.addEventListener('submit', (evento) => {
    evento.preventDefault();
    void buscarIcones(inputIcones?.value);
  });
  btnMaisIcones?.addEventListener('click', renderizarMaisIcones);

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
  inputImagens?.addEventListener('input', atualizarLinksExternos);
  inputStylePrompt?.addEventListener('input', atualizarLinksExternos);
  btnMaisImagens?.addEventListener(
    'click',
    () => void buscarImagens(estadoImg.termo, { anexar: true }),
  );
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
  atualizarLinksExternos();
  void abaAtiva;
}
