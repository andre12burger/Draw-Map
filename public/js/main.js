/**
 * @file main.js
 * @description Ponto de entrada do frontend. Inicializa estado, mapa, handlers,
 * ferramentas de UI e atalhos globais na ordem correta.
 */

import {
  atualizarEstado,
  commitEstado,
  getCampo,
  getEstado,
  inicializarEstado,
  inscrever,
} from './core/state.js';
import { tamanho as tamanhoUndo, tamanhoRedo } from './core/history.js';
import { calcularMetricasRota, detectarVerticesSaltoIsolados } from './core/metrics.js';
import {
  cliparSegmentosNoPoligono,
  indicesQuebrasRota,
  transformarCoord,
} from './core/selection.js';
import { importarArquivoRota } from './core/route-import.js';
import { gerarLinkCompartilhavel, lerRotaDaUrl } from './core/share.js';
import {
  ESTILOS_MAPA,
  alternarFavoritoMapa,
  definirEstiloMapa,
  getEstiloMapa,
  getMap,
  lerFavoritosMapa,
} from './map/map.js';
import {
  agendarRotaFantasma,
  alternarVisibilidadeFantasma,
  configurarCallbackFantasma,
} from './map/ghost-route.js';
import {
  alternarCamadaBarreiras,
  alternarCamadaCobertura,
  alternarCamadaRuas,
  carregarRuasSilencioso,
  definirCoresCamadas,
  obterGrafoLocal,
  rotearLocalSeCoberto,
} from './map/layers.js';
import { obterPerfilRotaApi, rotearPontos } from './services/api.js';
import { atualizarEstilos, configurarHandlers, redesenhar } from './map/render.js';
import {
  alternarModoSegmento,
  aoArrastarPonto,
  aoInserirPonto,
  aplicarAcaoRecorte,
  inserirPontoNaLinha,
  apararAntes,
  apararDepois,
  definirInicio,
  desfazer,
  dividirNoPonto,
  enfileirarPonto,
  estaOcupado,
  fecharLoop,
  idaEVolta,
  inverterRota,
  limparRuidoRota,
  limparTudo,
  refazer,
  religarQuebra,
  removerPonto,
  removerUltimoPonto,
} from './map/draw.js';
import { inicializarPencil } from './map/pencil.js';
import {
  aplicarFormaPersonalizada,
  definirMixLivre,
  inicializarEstudioForma,
  obterGeometriaForma,
  selecionarForma,
} from './map/shape-studio.js';
import {
  alternarModoPintarRuas,
  aplicarSolucaoRpp,
  descartarSolucaoRpp,
  otimizarRotaAtual,
} from './map/paint-optimizer.js';
import {
  definirOpacidade,
  inicializarImagemReferencia,
  mostrarImagem,
  removerImagem,
} from './map/image-overlay.js';
import { inicializarPreview, limparPrevia } from './map/preview.js';
import {
  alternarModoPausa,
  definirFerramenta,
  inicializarToolbar,
  sincronizarPerfilApi,
} from './ui/toolbar.js';
import { inicializarBusca } from './ui/search.js';
import { gerarGPX, inicializarExportacao } from './export/gpx.js';
import { baixarGeoJSON, baixarTCX } from './export/formats.js';
import { baixarPNG } from './export/png.js';
import { extrairContornoBinario } from './core/image-tracer.js';
import { importarFormaSvg } from './core/svg-parser.js';
import { IDIOMAS, aplicarI18n, criarSvgBandeira, t, tp } from './core/i18n.js';
import { calcularGanhoElevacaoTerrarium } from './core/elevation.js';
import {
  atualizarSettings,
  getSettings,
  inicializarSettings,
  inscreverSettings,
} from './core/settings.js';
import {
  atualizarBannerFantasma,
  atualizarEstatisticas,
  definirElevacaoTerrarium,
} from './ui/stats.js';
import { configurarTratamentoGlobal, mostrarToast } from './ui/toast.js';
import { abrirDiscoveryModal, inicializarDiscoveryModal } from './ui/discovery-modal.js';
import { inicializarSettingsModal } from './ui/settings-modal.js';
import { ehCampoEditavel } from './core/utils.js';

configurarTratamentoGlobal();
inicializarSettings();

const estadoInicial = inicializarEstado();
const mapa = getMap();

const menuContexto = document.getElementById('menu-contexto-mapa');

function fecharMenuContexto() {
  if (!menuContexto) return;
  menuContexto.hidden = true;
  menuContexto.replaceChildren();
}

function abrirMenuContexto(clientX, clientY, itens) {
  if (!menuContexto || !Array.isArray(itens) || itens.length === 0) return;

  const frag = document.createDocumentFragment();
  for (const item of itens) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = item.perigo
      ? 'menu-contexto__item menu-contexto__item--perigo'
      : 'menu-contexto__item';
    btn.setAttribute('role', 'menuitem');
    btn.textContent = item.rotulo;
    btn.addEventListener('click', () => {
      fecharMenuContexto();
      void item.acao();
    });
    frag.appendChild(btn);
  }
  menuContexto.replaceChildren(frag);
  menuContexto.hidden = false;

  const largura = 210;
  const altura = itens.length * 36 + 12;
  menuContexto.style.left = `${Math.max(8, Math.min(window.innerWidth - largura, clientX))}px`;
  menuContexto.style.top = `${Math.max(8, Math.min(window.innerHeight - altura, clientY))}px`;
}

document.addEventListener('click', (evento) => {
  if (menuContexto && !menuContexto.hidden && !menuContexto.contains(evento.target)) {
    fecharMenuContexto();
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape') fecharMenuContexto();
});

mapa.on('movestart', fecharMenuContexto);

function encontrarTrechoProximo(latlng, maxPx = 28) {
  const segs = getEstado().segmentosRota;
  if (!Array.isArray(segs) || segs.length < 2) return null;
  const ptTela = mapa.latLngToContainerPoint(latlng);
  let melhor = null;
  let melhorDist = maxPx;

  for (let i = 1; i < segs.length; i += 1) {
    const seg = segs[i];
    if (!Array.isArray(seg) || seg.length < 2) continue;
    for (let j = 1; j < seg.length; j += 1) {
      const a = mapa.latLngToContainerPoint([seg[j - 1][0], seg[j - 1][1]]);
      const b = mapa.latLngToContainerPoint([seg[j][0], seg[j][1]]);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const u =
        len2 <= 1e-4
          ? 0
          : Math.max(0, Math.min(1, ((ptTela.x - a.x) * dx + (ptTela.y - a.y) * dy) / len2));
      const px = a.x + u * dx;
      const py = a.y + u * dy;
      const d = Math.hypot(ptTela.x - px, ptTela.y - py);
      if (d < melhorDist) {
        melhorDist = d;
        const proj = mapa.containerPointToLatLng([px, py]);
        melhor = { indice: i, pos: { lat: proj.lat, lng: proj.lng } };
      }
    }
  }
  return melhor;
}

mapa.on('contextmenu', (evento) => {
  const latlng = { lat: evento.latlng.lat, lng: evento.latlng.lng };
  const x = evento.originalEvent?.clientX ?? 20;
  const y = evento.originalEvent?.clientY ?? 20;
  const coordsTexto = `${latlng.lat.toFixed(6)}, ${latlng.lng.toFixed(6)}`;
  const proximo = encontrarTrechoProximo(latlng, 28);
  const itens = [];
  if (proximo) {
    itens.push({
      rotulo: t('ctx.insert_here'),
      acao: () => {
        const ok = inserirPontoNaLinha(proximo.indice, proximo.pos);
        if (ok) mostrarToast(t('toast.point_inserted'), { tipo: 'info', duracao: 1800 });
      },
    });
  }
  itens.push(
    {
      rotulo: t('ctx.add_point'),
      acao: () => enfileirarPonto(latlng, false, { modoTraco: 'rua' }),
    },
    {
      rotulo: t('ctx.add_free'),
      acao: () => enfileirarPonto(latlng, true, { modoTraco: 'livre' }),
    },
    {
      rotulo: t('ctx.add_pause'),
      acao: () => enfileirarPonto(latlng, true, { modoTraco: 'pausa' }),
    },
    {
      rotulo: t('ctx.copy', { coords: coordsTexto }),
      acao: async () => {
        try {
          await navigator.clipboard?.writeText(coordsTexto);
          mostrarToast(`Copied ${coordsTexto}`, { tipo: 'sucesso', duracao: 1800 });
        } catch {
          mostrarToast(coordsTexto, { tipo: 'info', duracao: 3000 });
        }
      },
    },
    {
      rotulo: t('ctx.osm'),
      acao: () => {
        window.open(
          `https://www.openstreetmap.org/#map=17/${latlng.lat.toFixed(6)}/${latlng.lng.toFixed(6)}`,
          '_blank',
          'noopener,noreferrer',
        );
      },
    },
    {
      rotulo: t('ctx.streetview'),
      acao: () => {
        window.open(
          `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latlng.lat.toFixed(6)},${latlng.lng.toFixed(6)}`,
          '_blank',
          'noopener,noreferrer',
        );
      },
    },
  );
  abrirMenuContexto(x, y, itens);
});

configurarHandlers({
  arrastarPonto: aoArrastarPonto,
  inserirPonto: async (indice, pos) => {
    const ok = await aoInserirPonto(indice, pos);
    if (ok) mostrarToast(t('toast.point_inserted'), { tipo: 'info', duracao: 1800 });
    return ok;
  },
  inserirNaLinha: (indice, pos) => {
    const ok = inserirPontoNaLinha(indice, pos);
    if (ok) mostrarToast(t('toast.point_inserted'), { tipo: 'info', duracao: 1800 });
    return ok;
  },
  menuMarcador: (indice, originalEvent) => {
    const estado = getEstado();
    const modoAtual = estado.modosTraco[indice] || 'rua';
    const proximoModo =
      modoAtual === 'rua'
        ? t('mctx.mode_label_free')
        : modoAtual === 'livre'
          ? t('mctx.mode_label_pause')
          : t('mctx.mode_label_street');
    const itens = [];

    if (indice > 0) {
      itens.push({
        rotulo: t('mctx.switch_leg', { mode: proximoModo }),
        acao: () => alternarModoSegmento(indice),
      });
    }
    if (indice > 0 && indice < estado.coordenadasNiveis.length - 1) {
      itens.push({
        rotulo: t('mctx.make_start'),
        acao: () => {
          if (definirInicio(indice)) {
            mostrarToast(t('toast.start_updated'), { tipo: 'sucesso', duracao: 1800 });
          }
        },
      });
    }
    if (indice < estado.coordenadasNiveis.length - 1) {
      itens.push({
        rotulo: t('mctx.split_here'),
        acao: () => {
          if (dividirNoPonto(indice)) {
            mostrarToast(t('toast.split_pause'), { tipo: 'info', duracao: 2000 });
          }
        },
      });
      itens.push({
        rotulo: t('mctx.trim_after'),
        acao: () => apararDepois(indice),
      });
    }
    if (indice > 0) {
      itens.push({
        rotulo: t('mctx.trim_before'),
        acao: () => apararAntes(indice),
      });
    }
    itens.push({
      rotulo: t('mctx.remove_point_plain'),
      perigo: true,
      acao: () => removerPonto(indice),
    });

    abrirMenuContexto(originalEvent?.clientX ?? 20, originalEvent?.clientY ?? 20, itens);
  },
});

const btnDesfazerTopo = document.getElementById('btn-desfazer');
const btnRefazerTopo = document.getElementById('btn-refazer');

function atualizarBotoesHistorico() {
  if (btnDesfazerTopo) btnDesfazerTopo.disabled = tamanhoUndo() === 0;
  if (btnRefazerTopo) btnRefazerTopo.disabled = tamanhoRedo() === 0;
}

configurarCallbackFantasma(atualizarBannerFantasma);

let temporizadorTerrarium = null;
let chaveTerrariumAtual = '';

function agendarElevacaoTerrarium(estado) {
  const segs = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  if (segs.length < 2) {
    chaveTerrariumAtual = '';
    definirElevacaoTerrarium(0);
    return;
  }
  const chave = `${segs.length}:${Number(estado?.distanciaTotal || 0).toFixed(3)}`;
  if (chave === chaveTerrariumAtual) return;
  chaveTerrariumAtual = chave;
  clearTimeout(temporizadorTerrarium);
  temporizadorTerrarium = setTimeout(async () => {
    const ganho = await calcularGanhoElevacaoTerrarium(segs, estado.modosTraco || []);
    if (ganho !== null && chave === chaveTerrariumAtual) {
      definirElevacaoTerrarium(ganho);
    }
  }, 900);
}

const bannerQuebras = document.getElementById('banner-quebras');
const bannerQuebrasTexto = document.getElementById('banner-quebras-texto');
const btnVerQuebra = document.getElementById('btn-ver-quebra');
const btnReligarQuebra = document.getElementById('btn-religar-quebra');
const btnFecharQuebras = document.getElementById('btn-fechar-quebras');
let indiceQuebraAtual = -1;
let quebrasDispensadasTotal = -1;
let modoSelecao = false;
let selecaoRecorte = null;

function atualizarPillQuebras(estado) {
  if (!bannerQuebras || !bannerQuebrasTexto) return;
  const quebras = indicesQuebrasRota(estado?.modosTraco);
  if (quebras.length === 0) {
    bannerQuebras.hidden = true;
    indiceQuebraAtual = -1;
    quebrasDispensadasTotal = -1;
    return;
  }
  if (quebras.length !== quebrasDispensadasTotal) {
    bannerQuebras.hidden = false;
  }
  bannerQuebrasTexto.textContent = tp('gaps.count', quebras.length);
}

btnVerQuebra?.addEventListener('click', () => {
  const estado = getEstado();
  const quebras = indicesQuebrasRota(estado.modosTraco);
  if (quebras.length === 0) return;
  indiceQuebraAtual = (indiceQuebraAtual + 1) % quebras.length;
  const segIdx = quebras[indiceQuebraAtual];
  const a = estado.coordenadasNiveis[segIdx - 1];
  const b = estado.coordenadasNiveis[segIdx];
  if (a && b) {
    mapa.panTo([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { animate: true });
    mostrarToast(t('toast.gap_focus', { i: indiceQuebraAtual + 1, total: quebras.length }), {
      tipo: 'info',
      duracao: 1600,
    });
  }
});

btnReligarQuebra?.addEventListener('click', async () => {
  const quebras = indicesQuebrasRota(getEstado().modosTraco);
  if (quebras.length === 0) return;
  const idxLista = indiceQuebraAtual >= 0 ? indiceQuebraAtual % quebras.length : 0;
  const segIdx = quebras[idxLista];
  btnReligarQuebra.disabled = true;
  try {
    const ok = await religarQuebra(segIdx);
    if (ok) {
      indiceQuebraAtual = -1;
      mostrarToast(t('toast.gap_reconnected'), { tipo: 'sucesso', duracao: 2000 });
    }
  } finally {
    btnReligarQuebra.disabled = false;
  }
});

btnFecharQuebras?.addEventListener('click', () => {
  const quebras = indicesQuebrasRota(getEstado().modosTraco);
  quebrasDispensadasTotal = quebras.length;
  if (bannerQuebras) bannerQuebras.hidden = true;
});

// O observer redesenha sempre que o estado muda (clique, drag, undo, clear).
inscrever((estado) => {
  const emSel = estado.ferramentaAtiva === 'selecionar';
  if (modoSelecao !== emSel) {
    modoSelecao = emSel;
    const barraEl = document.getElementById('barra-selecao');
    if (!emSel) {
      limparSelecaoCaixa({ manterBarra: false });
    } else if (barraEl) {
      barraEl.hidden = false;
      atualizarBotoesAcaoSelecao();
    }
  }
  redesenhar(estado);
  if (selecaoRecorte) {
    limparSelecaoCaixa({ manterBarra: modoSelecao });
  }
  atualizarBotoesHistorico();
  atualizarPillQuebras(estado);
  agendarRotaFantasma(estado);
  agendarElevacaoTerrarium(estado);
});

mapa.on('zoomend', atualizarEstilos);

mapa.on('click', async (evento) => {
  fecharMenuContexto();
  if (modoSelecao) return;
  const ferramenta = getCampo('ferramentaAtiva');
  if (
    ferramenta === 'mao' ||
    ferramenta === 'lapis' ||
    ferramenta === 'forma' ||
    ferramenta === 'selecionar'
  ) {
    return;
  }

  const perfilUi = getCampo('perfilUi');
  const modoTraco =
    perfilUi === 'pause'
      ? 'pausa'
      : Boolean(evento.originalEvent?.shiftKey) || ferramenta === 'livre' || perfilUi === 'free'
        ? 'livre'
        : 'rua';

  limparPrevia();
  await enfileirarPonto(evento.latlng, modoTraco !== 'rua', { modoTraco });
});

document.getElementById('btn-limpar')?.addEventListener('click', () => {
  if (limparTudo()) {
    mostrarToast(t('toast.cleared'), {
      tipo: 'info',
      duracao: 6000,
      acao: {
        rotulo: t('toast.undo'),
        onClick: () => {
          if (estaOcupado()) {
            mostrarToast('Wait for the current calculation before undoing.', { tipo: 'aviso' });
            return;
          }
          if (desfazer()) {
            mostrarToast(t('toast.restored'), { tipo: 'sucesso', duracao: 1800 });
          }
        },
      },
    });
  } else if (!estaOcupado()) {
    mostrarToast(t('toast.nothing_clear'), { tipo: 'aviso', duracao: 2000 });
  }
});

// --- Painel recolhível e botões rápidos do topo -------------------------------

const painelContexto = document.getElementById('painel-contexto');
const btnTogglePainel = document.getElementById('btn-toggle-painel');

function definirPainelAberto(aberto) {
  if (!painelContexto) return;
  painelContexto.classList.toggle('recolhido', !aberto);
  btnTogglePainel?.setAttribute('aria-expanded', String(aberto));
}

btnTogglePainel?.addEventListener('click', () => {
  const estaAberto = !painelContexto?.classList.contains('recolhido');
  definirPainelAberto(!estaAberto);
});

// Abre automaticamente o inspector ao entrar no modo Shape
document.querySelector('[data-ferramenta="forma"]')?.addEventListener('click', () => {
  definirPainelAberto(true);
});

document.getElementById('btn-desfazer')?.addEventListener('click', () => {
  if (estaOcupado()) {
    mostrarToast('Wait for the current calculation before undoing.', { tipo: 'aviso' });
    return;
  }
  const restaurado = desfazer();
  mostrarToast(restaurado ? t('toast.undone') : t('toast.nothing_undo'), {
    tipo: restaurado ? 'sucesso' : 'aviso',
    duracao: 1800,
  });
});

document.getElementById('btn-refazer')?.addEventListener('click', () => {
  if (estaOcupado()) {
    mostrarToast('Wait for the current calculation before redoing.', { tipo: 'aviso' });
    return;
  }
  const refeito = refazer();
  mostrarToast(refeito ? t('toast.redone') : t('toast.nothing_redo'), {
    tipo: refeito ? 'sucesso' : 'aviso',
    duracao: 1800,
  });
});

window.addEventListener('keydown', (evento) => {
  const tecla = evento.key.toLowerCase();
  const modificador = evento.ctrlKey || evento.metaKey;
  const ctrlZ = modificador && !evento.shiftKey && tecla === 'z';
  const ctrlRedo = modificador && (tecla === 'y' || (evento.shiftKey && tecla === 'z'));
  if (!ctrlZ && !ctrlRedo) return;
  if (ehCampoEditavel(evento.target)) return;

  evento.preventDefault();

  if (estaOcupado()) {
    mostrarToast('Aguarde o cálculo atual antes de desfazer/refazer.', { tipo: 'aviso' });
    return;
  }

  if (ctrlRedo) {
    const refeito = refazer();
    mostrarToast(refeito ? t('toast.redone') : t('toast.nothing_redo'), {
      tipo: refeito ? 'sucesso' : 'aviso',
      duracao: 2000,
    });
    return;
  }

  const restaurado = desfazer();
  mostrarToast(restaurado ? t('toast.undone') : t('toast.nothing_undo'), {
    tipo: restaurado ? 'sucesso' : 'aviso',
    duracao: 2000,
  });
});

inicializarEstudioForma({ aoSairDoModo: () => definirFerramenta('rua') });
function aplicarOverlayImagem(
  url,
  { center, size = 2000, rotation = 0, aspectRatio, opacity = 0.45, interativa = true } = {},
) {
  if (urlImagemReferencia && urlImagemReferencia.startsWith('blob:')) {
    URL.revokeObjectURL(urlImagemReferencia);
  }
  urlImagemReferencia = url;
  const pct = String(Math.round(opacity * 100));
  if (inputOpacidade) inputOpacidade.value = pct;
  const inputOpacidadeForma = document.getElementById('input-opacidade-forma');
  if (inputOpacidadeForma) inputOpacidadeForma.value = pct;
  void mostrarImagem({
    url,
    center: center ?? mapa.getCenter(),
    size,
    rotation,
    opacity,
    aspectRatio,
    interativa,
    callbacks: {
      onTransformEnd: () => mostrarToast('Imagem ajustada.', { tipo: 'info', duracao: 1500 }),
    },
  }).then((img) => {
    if (!img) return;
    if (controloOpacidade) controloOpacidade.hidden = false;
    const ctrlForma = document.getElementById('controlo-opacidade-forma');
    if (ctrlForma) ctrlForma.hidden = false;
  });
}

inicializarDiscoveryModal({
  aoSelecionarShape: (id) => {
    definirFerramenta('forma');
    selecionarForma(id);
    definirPainelAberto(true);
  },
  aoAplicarForma: (def, msg, imagemInfo = null) => {
    aplicarFormaPersonalizada(def, msg);
    definirFerramenta('forma');
    definirPainelAberto(true);
    if (imagemInfo?.url) {
      urlUltimaImagemVetorizada = imagemInfo.url;
      const geo = obterGeometriaForma();
      aplicarOverlayImagem(imagemInfo.url, {
        center: geo?.center,
        size: geo?.size,
        rotation: geo?.rotation ?? 0,
        aspectRatio: imagemInfo.aspectRatio,
        opacity: 0.45,
        interativa: false,
      });
      sincronizarBotaoVetorizar();
    }
  },
  aoAplicarImagemApenas: (url) => {
    aplicarOverlayImagem(url, { size: 1800, opacity: 0.5, interativa: true });
  },
});
function irParaMinhaLocalizacao() {
  if (!navigator.geolocation) {
    mostrarToast(t('toast.loc_unavail'), { tipo: 'aviso' });
    return;
  }
  mostrarToast(t('toast.locating'), { tipo: 'info', duracao: 1800 });
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      mapa.flyTo([latitude, longitude], Math.max(mapa.getZoom(), 14), {
        animate: true,
        duration: 1.0,
      });
    },
    () => {
      mostrarToast(t('toast.loc_denied'), { tipo: 'aviso' });
    },
    { enableHighAccuracy: true, timeout: 8_000, maximumAge: 60_000 },
  );
}

inicializarToolbar();
inicializarBusca({
  aoBuscarIcones: (termo) => abrirDiscoveryModal({ aba: 'icons', termo }),
  aoAbrirLettering: (termo) => abrirDiscoveryModal({ aba: 'lettering', termo }),
  aoSelecionarShape: (id) => {
    definirFerramenta('forma');
    selecionarForma(id);
    definirPainelAberto(true);
  },
  aoIrMinhaLocalizacao: irParaMinhaLocalizacao,
});
inicializarSettingsModal({
  aoAplicarFollow: (nivel) => {
    const slider = document.getElementById('input-fidelidade');
    if (slider) {
      slider.value = String(nivel);
      slider.dispatchEvent(new Event('input'));
    }
  },
});
inicializarPencil();
inicializarPreview();
inicializarExportacao();
inicializarImagemReferencia();

// --- Importar rota (.gpx / .tcx / .geojson) ----------------------------------

const btnImportarRota = document.getElementById('btn-importar-rota');
const inputImportarRota = document.getElementById('input-importar-rota');
const btnToggleFantasma = document.getElementById('btn-toggle-fantasma');

btnToggleFantasma?.addEventListener('click', () => {
  const visivel = alternarVisibilidadeFantasma();
  btnToggleFantasma.textContent = visivel ? t('route.hide') : t('route.show');
  btnToggleFantasma.setAttribute('aria-pressed', String(visivel));
  agendarRotaFantasma(getEstado(), { imediato: true });
});

btnImportarRota?.addEventListener('click', () => inputImportarRota?.click());

inputImportarRota?.addEventListener('change', () => {
  const arquivo = inputImportarRota.files?.[0];
  if (!arquivo) return;

  const leitor = new FileReader();
  leitor.onload = () => {
    const importada = importarArquivoRota(String(leitor.result ?? ''), arquivo.name);
    if (!importada) {
      mostrarToast('Arquivo de rota inválido ou sem pontos suficientes.', { tipo: 'erro' });
      return;
    }

    commitEstado({
      nomeRota: importada.nomeRota,
      perfilRota: importada.perfilRota,
      perfilUi: importada.retaDetectada ? 'free' : importada.perfilRota,
      coordenadasNiveis: importada.coordenadasNiveis,
      segmentosRota: importada.segmentosRota,
      modosTraco: importada.modosTraco,
      distanciaTotal: importada.distanciaTotal,
      contadorPontos: importada.contadorPontos,
    });

    if (inputNomeRota) inputNomeRota.value = importada.nomeRota;

    const bounds = L.latLngBounds(importada.coordenadasNiveis.map((p) => [p.lat, p.lng]));
    if (bounds.isValid()) mapa.fitBounds(bounds, { padding: [48, 48] });

    if (importada.retaDetectada) {
      agendarRotaFantasma(getEstado(), { imediato: true });
      mostrarToast(
        'Rota importada! Trechos retos detectados — estimando distância real nas ruas.',
        { tipo: 'info', duracao: 3500 },
      );
    } else {
      mostrarToast(`Rota "${importada.nomeRota}" importada!`, { tipo: 'sucesso', duracao: 2500 });
    }
  };
  leitor.onerror = () => mostrarToast('Erro ao ler arquivo de rota.', { tipo: 'erro' });
  leitor.readAsText(arquivo);
  inputImportarRota.value = '';
});

// --- Imagem de referência ----------------------------------------------------

let urlImagemReferencia = null;
let urlUltimaImagemVetorizada = null;

function sincronizarBotaoVetorizar() {
  const btn = document.getElementById('btn-vetorizar-imagem');
  if (!btn) return;
  const jaVetorizada =
    Boolean(urlImagemReferencia) && urlImagemReferencia === urlUltimaImagemVetorizada;
  btn.textContent = jaVetorizada ? t('route.already_traced') : t('route.trace');
  btn.disabled = jaVetorizada;
}

const controloOpacidade = document.getElementById('controlo-opacidade');
const inputOpacidade = document.getElementById('input-opacidade');
const inputImagem = document.getElementById('input-imagem');

document.getElementById('btn-imagem')?.addEventListener('click', () => inputImagem?.click());

inputImagem?.addEventListener('change', () => {
  const arquivo = inputImagem.files?.[0];
  if (!arquivo) return;

  if (arquivo.name.toLowerCase().endsWith('.svg') || arquivo.type === 'image/svg+xml') {
    const leitor = new FileReader();
    leitor.onload = () => {
      const formaSvg = importarFormaSvg(String(leitor.result ?? ''), arquivo.name);
      if (!formaSvg) {
        mostrarToast('SVG inválido ou sem caminhos suportados.', { tipo: 'aviso' });
        return;
      }
      aplicarFormaPersonalizada(formaSvg, 'SVG importado como molde!');
      definirFerramenta('forma');
      definirPainelAberto(true);
    };
    leitor.readAsText(arquivo);
    inputImagem.value = '';
    return;
  }

  if (urlImagemReferencia) URL.revokeObjectURL(urlImagemReferencia);
  urlImagemReferencia = URL.createObjectURL(arquivo);
  urlUltimaImagemVetorizada = null;
  sincronizarBotaoVetorizar();

  const centro = mapa.getCenter();
  const opacidade = Number(inputOpacidade?.value ?? 50) / 100;

  void mostrarImagem({
    url: urlImagemReferencia,
    center: { lat: centro.lat, lng: centro.lng },
    size: 2000,
    opacity: opacidade,
    callbacks: {
      onTransformEnd: () => mostrarToast('Imagem ajustada.', { tipo: 'info', duracao: 1500 }),
    },
  }).then((imagem) => {
    if (!imagem) {
      mostrarToast('Não foi possível carregar a imagem.', { tipo: 'erro' });
      return;
    }
    if (controloOpacidade) controloOpacidade.hidden = false;
    mostrarToast('Imagem de referência carregada.', { tipo: 'sucesso', duracao: 2000 });
  });

  inputImagem.value = '';
});

function limparOverlayReferencia() {
  if (!removerImagem()) return;
  if (urlImagemReferencia && urlImagemReferencia.startsWith('blob:')) {
    URL.revokeObjectURL(urlImagemReferencia);
  }
  urlImagemReferencia = null;
  urlUltimaImagemVetorizada = null;
  sincronizarBotaoVetorizar();
  if (controloOpacidade) controloOpacidade.hidden = true;
  const ctrlForma = document.getElementById('controlo-opacidade-forma');
  if (ctrlForma) ctrlForma.hidden = true;
  mostrarToast('Imagem de referência removida.', { tipo: 'info', duracao: 1500 });
}

inputOpacidade?.addEventListener('input', () => {
  const val = Number(inputOpacidade.value);
  definirOpacidade(val / 100);
  const inputOpacidadeForma = document.getElementById('input-opacidade-forma');
  if (inputOpacidadeForma) inputOpacidadeForma.value = String(val);
});

document.getElementById('input-opacidade-forma')?.addEventListener('input', (evento) => {
  const val = Number(evento.target.value);
  definirOpacidade(val / 100);
  if (inputOpacidade) inputOpacidade.value = String(val);
});

document.getElementById('btn-remover-imagem')?.addEventListener('click', limparOverlayReferencia);
document
  .getElementById('btn-remover-imagem-forma')
  ?.addEventListener('click', limparOverlayReferencia);

// --- Fixed Show/Hide stack (bottom-left): Image (Q) / Drawing (W) / Route (E)
// + Shift+Q/W/E solo, A toggle all, Shift+A show all & center, 0 hide all

const mapaContainer = mapa.getContainer();
const visibilidade = { imagem: true, desenho: true, rota: true };
const toastCamada = document.getElementById('toast-camada');
let timerToastCamada = null;

const NOMES_CAMADA = Object.freeze({
  imagem: { key: 'Q' },
  desenho: { key: 'W' },
  rota: { key: 'E' },
});

function sincronizarBotaoCamada(chave) {
  const btn = document.querySelector(`[data-vis="${chave}"]`);
  if (!btn) return;
  const visivel = visibilidade[chave];
  btn.classList.toggle('ativo', visivel);
  btn.classList.toggle('oculta', !visivel);
  btn.setAttribute('aria-pressed', String(visivel));
}

function mostrarAvisoCamada(mensagem) {
  if (!toastCamada) return;
  clearTimeout(timerToastCamada);
  toastCamada.textContent = mensagem;
  toastCamada.hidden = false;
  timerToastCamada = setTimeout(() => {
    toastCamada.hidden = true;
  }, 3200);
}

function definirVisibilidade(chave, visivel, { silenciarAviso = false } = {}) {
  if (!(chave in visibilidade)) return;
  visibilidade[chave] = Boolean(visivel);
  mapaContainer.classList.toggle(`oculta-${chave}`, !visibilidade[chave]);
  sincronizarBotaoCamada(chave);
  if (!silenciarAviso) {
    const meta = NOMES_CAMADA[chave];
    if (!visibilidade[chave]) {
      mostrarAvisoCamada(t('layer.hidden_toast', { label: t(`layer.${chave}`), key: meta.key }));
    } else if (toastCamada && !toastCamada.hidden) {
      toastCamada.hidden = true;
    }
  }
}

function alternarVisibilidade(chave) {
  definirVisibilidade(chave, !visibilidade[chave]);
}

function isolarVisibilidade(chave) {
  const soEla =
    visibilidade[chave] && Object.entries(visibilidade).every(([k, v]) => (k === chave ? v : !v));
  if (soEla) {
    for (const k of Object.keys(visibilidade))
      definirVisibilidade(k, true, { silenciarAviso: true });
    mostrarAvisoCamada(t('layer.all_shown'));
    return;
  }
  for (const k of Object.keys(visibilidade)) {
    definirVisibilidade(k, k === chave, { silenciarAviso: true });
  }
  mostrarAvisoCamada(t('layer.solo', { label: t(`layer.${chave}`), key: NOMES_CAMADA[chave].key }));
}

function centralizarNaRota() {
  const coords = getEstado().coordenadasNiveis;
  if (!Array.isArray(coords) || coords.length === 0) return;
  const bounds = L.latLngBounds(coords.map((p) => [p.lat, p.lng]));
  if (bounds.isValid()) mapa.fitBounds(bounds, { padding: [56, 56] });
}

document.querySelectorAll('[data-vis]').forEach((btn) => {
  btn.addEventListener('click', (evento) => {
    if (evento.shiftKey) isolarVisibilidade(btn.dataset.vis);
    else alternarVisibilidade(btn.dataset.vis);
  });
});

// Cursor coordinates readout
const coordCursor = document.getElementById('coord-cursor');
mapa.on('mousemove', (evento) => {
  if (!coordCursor || !getSettings().coordDisplay) return;
  coordCursor.textContent = `${evento.latlng.lat.toFixed(5)}, ${evento.latlng.lng.toFixed(5)}`;
});

// Circular flag language switcher (top-right bar)
const btnIdioma = document.getElementById('btn-idioma');
const popoverIdioma = document.getElementById('popover-idioma');

function renderizarMenuIdioma(codigoAtivo) {
  if (!popoverIdioma) return;
  const itens = IDIOMAS.map((info) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      info.code === codigoAtivo ? 'popover-idioma__item ativo' : 'popover-idioma__item';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', String(info.code === codigoAtivo));
    btn.dataset.lang = info.code;
    const label = document.createElement('span');
    label.textContent = info.label;
    btn.append(criarSvgBandeira(info.code, 'bandeira-svg'), label);
    btn.addEventListener('click', () => {
      atualizarSettings({ language: info.code });
      popoverIdioma.hidden = true;
      btnIdioma?.setAttribute('aria-expanded', 'false');
    });
    return btn;
  });
  popoverIdioma.replaceChildren(...itens);
}

function definirPopoverIdioma(aberto) {
  if (!popoverIdioma || !btnIdioma) return;
  if (aberto) {
    definirPopoverEstilos(false);
    renderizarMenuIdioma(getSettings().language);
  }
  popoverIdioma.hidden = !aberto;
  btnIdioma.setAttribute('aria-expanded', String(aberto));
}

btnIdioma?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  definirPopoverIdioma(Boolean(popoverIdioma?.hidden));
});

document.addEventListener('click', (evento) => {
  if (!popoverIdioma || popoverIdioma.hidden) return;
  if (!popoverIdioma.contains(evento.target) && !btnIdioma?.contains(evento.target)) {
    definirPopoverIdioma(false);
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape' && popoverIdioma && !popoverIdioma.hidden) {
    definirPopoverIdioma(false);
  }
});

// Apply persisted settings reactively
function aplicarSettings(s) {
  aplicarI18n();
  renderizarMenuIdioma(s.language);
  definirCoresCamadas({
    coverage: s.colors.coverage,
    roads: s.colors.roads,
    barriers: s.colors.barriers,
  });
  document.documentElement.style.setProperty('--fit', s.colors.drawing || '#0f766e');
  document.documentElement.style.setProperty('--route-color', s.colors.route || '#d9382e');
  const scaleEl = mapaContainer.querySelector('.leaflet-control-scale');
  if (scaleEl) scaleEl.hidden = !s.scaleBar;
  if (coordCursor) coordCursor.hidden = !s.coordDisplay;
  const sliderFidelidade = document.getElementById('input-fidelidade');
  if (sliderFidelidade) sliderFidelidade.value = String(s.followLines);
  sincronizarPerfilApi(getCampo('perfilRota'), s.followLines);
  atualizarRotuloFidelidade(s.followLines, getCampo('perfilRota'));
  const mixPct = Math.round(Number(s.mixLivrePct) || 0);
  const rotuloMix =
    mixPct <= 0 ? '0% · Ruas' : mixPct >= 100 ? '100% · Livre' : `${mixPct}% · Misto`;
  const sliderMixLapis = document.getElementById('input-mixed-slider-lapis');
  const lblMixLapis = document.getElementById('rotulo-mixed-pct-lapis');
  const chkMixLapis = document.getElementById('chk-mixed-as-pause-lapis');
  if (sliderMixLapis) sliderMixLapis.value = String(mixPct);
  if (lblMixLapis) lblMixLapis.textContent = rotuloMix;
  if (chkMixLapis) chkMixLapis.checked = Boolean(s.mixedAsPause);
  const menuCmdEl = document.getElementById('menu-comandos');
  if (menuCmdEl && !menuCmdEl.hidden) renderizarMenuComandos();
  const imgPane = mapa.getPane('reference-image');
  if (imgPane) {
    imgPane.style.filter = s.colors.image ? 'grayscale(1) contrast(1.4)' : '';
  }
  atualizarEstilos();
  atualizarEstatisticas(getEstado());
}
aplicarSettings(getSettings());
inscreverSettings(aplicarSettings);

window.addEventListener('keydown', (evento) => {
  const k = evento.key.toLowerCase();
  if ((evento.ctrlKey || evento.metaKey) && evento.shiftKey && k === 'u') {
    evento.preventDefault();
    const prox = getSettings().units === 'km' ? 'mi' : 'km';
    atualizarSettings({ units: prox });
    mostrarToast(t(prox === 'mi' ? 'toast.units_mi' : 'toast.units_km'), {
      tipo: 'info',
      duracao: 1800,
    });
    return;
  }
  if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
  if (ehCampoEditavel(evento.target)) return;

  if (evento.shiftKey && k === 'l') {
    evento.preventDefault();
    irParaMinhaLocalizacao();
    return;
  }
  if (k === 'q') {
    if (evento.shiftKey) isolarVisibilidade('imagem');
    else alternarVisibilidade('imagem');
  } else if (k === 'w') {
    if (evento.shiftKey) isolarVisibilidade('desenho');
    else alternarVisibilidade('desenho');
  } else if (k === 'e') {
    if (evento.shiftKey) isolarVisibilidade('rota');
    else alternarVisibilidade('rota');
  } else if (k === 'a' && !evento.shiftKey) {
    const todosVisiveis = Object.values(visibilidade).every(Boolean);
    for (const chave of Object.keys(visibilidade)) {
      definirVisibilidade(chave, !todosVisiveis, { silenciarAviso: true });
    }
    mostrarAvisoCamada(t(todosVisiveis ? 'layer.all_hidden' : 'layer.all_shown'));
  } else if (k === 'a' && evento.shiftKey) {
    for (const chave of Object.keys(visibilidade)) {
      definirVisibilidade(chave, true, { silenciarAviso: true });
    }
    centralizarNaRota();
    mostrarAvisoCamada(t('layer.all_centered'));
  } else if (k === '0') {
    for (const chave of Object.keys(visibilidade)) {
      definirVisibilidade(chave, false, { silenciarAviso: true });
    }
    mostrarAvisoCamada(t('layer.all_hidden_hint'));
  } else if (k === 'c') {
    document.getElementById('btn-camada-cobertura')?.click();
  } else if (k === 'r') {
    document.getElementById('btn-camada-ruas')?.click();
  } else if (k === 'b') {
    document.getElementById('btn-camada-barreiras')?.click();
  } else if (k === 't') {
    const kpis = document.getElementById('kpis-rota');
    if (kpis) kpis.hidden = !kpis.hidden;
  }
});

const btnExportarMenu = document.getElementById('btn-exportar-menu');
const menuExportar = document.getElementById('menu-exportar');
const exportResumo = document.getElementById('export-resumo');
const exportAlertaSaltos = document.getElementById('export-alerta-saltos');
const exportAlertaSaltosTexto = document.getElementById('export-alerta-saltos-texto');
const inputNomeRota = document.getElementById('input-nome-rota');
const chkGpxHuawei = document.getElementById('chk-gpx-huawei');
const chkGpxSingleSeg = document.getElementById('chk-gpx-single-seg');
const gpxWatchInfo = document.getElementById('gpx-watch-info');

function atualizarInfoGpxWatch() {
  if (!gpxWatchInfo) return;
  const estado = getEstado();
  const base = gerarGPX(estado, {
    relogioHuawei: false,
    achatarPausas: Boolean(chkGpxSingleSeg?.checked),
  });
  if (!base) {
    gpxWatchInfo.textContent = '';
    return;
  }
  const nBase = (base.match(/<trkpt /g) || []).length;
  if (!chkGpxHuawei?.checked) {
    const nSegs = (base.match(/<trkseg>/g) || []).length;
    gpxWatchInfo.textContent = `Standard GPX: ${nBase} trackpoints · ${nSegs} segment${nSegs > 1 ? 's' : ''}`;
    return;
  }
  const opt = gerarGPX(estado, {
    relogioHuawei: true,
    achatarPausas: Boolean(chkGpxSingleSeg?.checked),
  });
  const nOpt = (opt?.match(/<trkpt /g) || []).length;
  const nSegs = (opt?.match(/<trkseg>/g) || []).length;
  gpxWatchInfo.textContent = `Watch Fit 3 GPX: ${nBase} -> ${nOpt} trackpoints · ${nSegs} segment${nSegs > 1 ? 's' : ''}`;
}

chkGpxHuawei?.addEventListener('change', atualizarInfoGpxWatch);
chkGpxSingleSeg?.addEventListener('change', atualizarInfoGpxWatch);

function atualizarAlertaSaltos(estado) {
  if (!exportAlertaSaltos || !exportAlertaSaltosTexto) return;
  const info = detectarVerticesSaltoIsolados(estado.coordenadasNiveis, estado.modosTraco);
  if (info.total <= 0) {
    exportAlertaSaltos.hidden = true;
    exportAlertaSaltosTexto.textContent = '';
    return;
  }
  exportAlertaSaltos.hidden = false;
  if (info.total === 1) {
    exportAlertaSaltosTexto.textContent = t('export.jump_warn_one');
  } else if (info.maxRun >= 2) {
    exportAlertaSaltosTexto.textContent = t('export.jump_warn_many_seq', {
      n: info.total,
      seq: info.maxRun,
    });
  } else {
    exportAlertaSaltosTexto.textContent = t('export.jump_warn_many', { n: info.total });
  }
}

function atualizarResumoExport() {
  const estado = getEstado();
  if (inputNomeRota && estado.nomeRota) inputNomeRota.value = estado.nomeRota;
  atualizarAlertaSaltos(estado);
  if (!exportResumo) return;
  const m = calcularMetricasRota(estado.segmentosRota, estado.perfilRota, estado.modosTraco);
  if (m.distanciaM <= 0) {
    exportResumo.textContent = t('export.empty');
    atualizarInfoGpxWatch();
    return;
  }
  exportResumo.textContent = `${m.distanciaKm.toFixed(2)} km · ~${m.tempoEstimadoMin} min · ${m.curvas} turns · ${m.sobreposicaoPct}% overlap`;
  atualizarInfoGpxWatch();
}

function definirMenuExportar(aberto) {
  if (!menuExportar || !btnExportarMenu) return;
  if (aberto) atualizarResumoExport();
  menuExportar.hidden = !aberto;
  btnExportarMenu.setAttribute('aria-expanded', String(aberto));
  if (aberto) inputNomeRota?.focus();
}

btnExportarMenu?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  definirMenuExportar(Boolean(menuExportar?.hidden));
});

document.getElementById('btn-fechar-exportar')?.addEventListener('click', () => {
  definirMenuExportar(false);
});

document.addEventListener('click', (evento) => {
  if (!menuExportar || menuExportar.hidden) return;
  if (evento.target === menuExportar) {
    definirMenuExportar(false);
    return;
  }
  const clicouMenu = menuExportar.contains(evento.target);
  const clicouBotao = btnExportarMenu?.contains(evento.target);
  if (!clicouMenu && !clicouBotao) {
    definirMenuExportar(false);
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape' && menuExportar && !menuExportar.hidden) {
    definirMenuExportar(false);
  }
});

document.getElementById('btn-exportar')?.addEventListener('click', () => {
  definirMenuExportar(false);
});

document.getElementById('btn-exportar-tcx')?.addEventListener('click', () => {
  definirMenuExportar(false);
  if (baixarTCX(getEstado())) {
    mostrarToast('Arquivo TCX exportado!', { tipo: 'sucesso', duracao: 2000 });
  } else {
    mostrarToast('Desenhe pelo menos 2 pontos antes de exportar TCX.', { tipo: 'aviso' });
  }
});

document.getElementById('btn-exportar-geojson')?.addEventListener('click', () => {
  definirMenuExportar(false);
  if (baixarGeoJSON(getEstado())) {
    mostrarToast('Arquivo GeoJSON exportado!', { tipo: 'sucesso', duracao: 2000 });
  } else {
    mostrarToast('Desenhe pelo menos 2 pontos antes de exportar GeoJSON.', { tipo: 'aviso' });
  }
});

document.getElementById('btn-exportar-png')?.addEventListener('click', () => {
  definirMenuExportar(false);
  if (baixarPNG(getEstado())) {
    mostrarToast('Cartão PNG exportado!', { tipo: 'sucesso', duracao: 2000 });
  } else {
    mostrarToast('Desenhe pelo menos 2 pontos antes de exportar PNG.', { tipo: 'aviso' });
  }
});

// --- Camadas de mapa e scouting (Estilos + favoritos + Roads + Barriers) -----

const btnMapaEstilos = document.getElementById('btn-mapa-estilos');
const rotuloMapaEstilo = document.getElementById('mapa-estilo-rotulo');
const popoverEstilosMapa = document.getElementById('popover-estilos-mapa');
const gridFavoritosMapa = document.getElementById('mapa-favoritos-grid');
const gridEstilosMapa = document.getElementById('mapa-estilos-grid');

function criarIconeEstrela(preenchida) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', preenchida ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z');
  svg.appendChild(path);
  return svg;
}

function criarCardEstilo(id, favoritos) {
  const cfg = ESTILOS_MAPA[id];
  const card = document.createElement('div');
  card.className = id === getEstiloMapa() ? 'estilo-card ativo' : 'estilo-card';
  card.dataset.mapa = id;
  card.setAttribute('role', 'button');
  card.setAttribute('tabindex', '0');
  card.setAttribute('aria-pressed', String(id === getEstiloMapa()));

  const swatch = document.createElement('span');
  swatch.className = 'estilo-card__swatch';
  swatch.style.background = cfg.swatch;

  const rotulo = document.createElement('span');
  rotulo.className = 'estilo-card__rotulo';
  rotulo.textContent = cfg.label;

  const favAtivo = favoritos.includes(id);
  const btnFav = document.createElement('button');
  btnFav.type = 'button';
  btnFav.className = favAtivo ? 'estilo-card__fav ativo' : 'estilo-card__fav';
  btnFav.title = favAtivo ? 'Remove from favorites' : 'Pin to favorites';
  btnFav.setAttribute('aria-label', btnFav.title);
  btnFav.appendChild(criarIconeEstrela(favAtivo));
  btnFav.addEventListener('click', (evento) => {
    evento.stopPropagation();
    alternarFavoritoMapa(id);
    renderizarEstilosMapa();
  });

  const selecionar = () => {
    if (!definirEstiloMapa(id)) return;
    if (rotuloMapaEstilo) rotuloMapaEstilo.textContent = cfg.label;
    renderizarEstilosMapa();
  };

  card.addEventListener('click', selecionar);
  card.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' || evento.key === ' ') {
      evento.preventDefault();
      selecionar();
    }
  });

  card.append(swatch, rotulo, btnFav);
  return card;
}

function renderizarEstilosMapa() {
  if (!gridFavoritosMapa || !gridEstilosMapa) return;
  const favoritos = lerFavoritosMapa();
  gridFavoritosMapa.replaceChildren(...favoritos.map((id) => criarCardEstilo(id, favoritos)));
  gridEstilosMapa.replaceChildren(
    ...Object.keys(ESTILOS_MAPA).map((id) => criarCardEstilo(id, favoritos)),
  );
  const atualCfg = ESTILOS_MAPA[getEstiloMapa()];
  if (rotuloMapaEstilo && atualCfg) rotuloMapaEstilo.textContent = atualCfg.label;
}

function definirPopoverEstilos(aberto) {
  if (!popoverEstilosMapa || !btnMapaEstilos) return;
  if (aberto) {
    definirPopoverIdioma(false);
    renderizarEstilosMapa();
  }
  popoverEstilosMapa.hidden = !aberto;
  btnMapaEstilos.setAttribute('aria-expanded', String(aberto));
}

btnMapaEstilos?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  definirPopoverEstilos(Boolean(popoverEstilosMapa?.hidden));
});

document.addEventListener('click', (evento) => {
  if (!popoverEstilosMapa || popoverEstilosMapa.hidden) return;
  if (!popoverEstilosMapa.contains(evento.target) && !btnMapaEstilos?.contains(evento.target)) {
    definirPopoverEstilos(false);
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape' && popoverEstilosMapa && !popoverEstilosMapa.hidden) {
    definirPopoverEstilos(false);
  }
});

renderizarEstilosMapa();

document.getElementById('btn-camada-cobertura')?.addEventListener('click', async (evento) => {
  const botao = evento.currentTarget;
  if (botao.disabled) return;
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  try {
    const ativo = await alternarCamadaCobertura();
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  } finally {
    botao.disabled = false;
    botao.setAttribute('aria-busy', 'false');
  }
});

document.getElementById('btn-camada-ruas')?.addEventListener('click', async (evento) => {
  const botao = evento.currentTarget;
  if (botao.disabled) return;
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  try {
    const ativo = await alternarCamadaRuas();
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  } finally {
    botao.disabled = false;
    botao.setAttribute('aria-busy', 'false');
  }
});

document.getElementById('btn-camada-barreiras')?.addEventListener('click', async (evento) => {
  const botao = evento.currentTarget;
  if (botao.disabled) return;
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  try {
    const ativo = await alternarCamadaBarreiras();
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  } finally {
    botao.disabled = false;
    botao.setAttribute('aria-busy', 'false');
  }
});

// --- Edição avançada de rota & onboarding ------------------------------------

document.getElementById('btn-inverter-rota')?.addEventListener('click', () => {
  if (inverterRota()) mostrarToast(t('toast.reversed'), { tipo: 'info', duracao: 1800 });
  else mostrarToast(t('toast.need_2_reverse'), { tipo: 'aviso' });
});

document.getElementById('btn-ida-volta')?.addEventListener('click', () => {
  if (idaEVolta()) mostrarToast(t('toast.out_back'), { tipo: 'sucesso', duracao: 2000 });
  else mostrarToast(t('toast.need_2_reverse'), { tipo: 'aviso' });
});

document.getElementById('btn-fechar-loop')?.addEventListener('click', async () => {
  const perfilUi = getCampo('perfilUi');
  const modoTraco = perfilUi === 'pause' ? 'pausa' : perfilUi === 'free' ? 'livre' : 'rua';
  const ok = await fecharLoop(modoTraco !== 'rua', { modoTraco });
  if (ok) mostrarToast(t('toast.loop_closed'), { tipo: 'sucesso', duracao: 1800 });
});

document.getElementById('btn-remover-ultimo')?.addEventListener('click', () => {
  if (removerUltimoPonto()) mostrarToast(t('toast.removed_last'), { tipo: 'info', duracao: 1500 });
  else mostrarToast(t('toast.nothing_remove'), { tipo: 'aviso', duracao: 1500 });
});

// --- Modo Misto, Paint/RPP & Selection Box ----------------------------------

function sincronizarModoMistoUi(origem = 'forma') {
  const slider = document.getElementById(
    origem === 'lapis' ? 'input-mixed-slider-lapis' : 'input-mixed-slider',
  );
  const pct = Number(slider?.value ?? 0);
  const chkPause = document.getElementById(
    origem === 'lapis' ? 'chk-mixed-as-pause-lapis' : 'chk-mixed-as-pause',
  );
  definirMixLivre(pct, { tipoSalto: chkPause?.checked ? 'pausa' : 'livre' });
}

document
  .getElementById('input-mixed-slider')
  ?.addEventListener('input', () => sincronizarModoMistoUi('forma'));
document
  .getElementById('chk-mixed-as-pause')
  ?.addEventListener('change', () => sincronizarModoMistoUi('forma'));
document
  .getElementById('input-mixed-slider-lapis')
  ?.addEventListener('input', () => sincronizarModoMistoUi('lapis'));
document
  .getElementById('chk-mixed-as-pause-lapis')
  ?.addEventListener('change', () => sincronizarModoMistoUi('lapis'));

const btnPintarRuas = document.getElementById('btn-pintar-ruas');
btnPintarRuas?.addEventListener('click', async () => {
  const ativo = await alternarModoPintarRuas();
  btnPintarRuas.classList.toggle('ativo', ativo);
  btnPintarRuas.setAttribute('aria-pressed', String(ativo));
});

document.getElementById('btn-otimizar-rpp')?.addEventListener('click', () => {
  void otimizarRotaAtual();
});

document.getElementById('btn-aplicar-rpp')?.addEventListener('click', async () => {
  await aplicarSolucaoRpp();
  if (btnPintarRuas) {
    btnPintarRuas.classList.remove('ativo');
    btnPintarRuas.setAttribute('aria-pressed', 'false');
  }
});

document.getElementById('btn-fechar-rpp')?.addEventListener('click', () => {
  descartarSolucaoRpp();
  const banner = document.getElementById('banner-rpp');
  if (banner) banner.hidden = true;
});

// Seleção em bloco: Caixa (retângulo) ou Laço (polígono livre) + Mover
const btnSelect = document.getElementById('btn-selecionar-trecho');
const btnSelectDock = document.getElementById('btn-selecionar-dock');
const btnSelBox = document.getElementById('btn-sel-modo-box');
const btnSelLasso = document.getElementById('btn-sel-modo-lasso');
const btnSelMove = document.getElementById('btn-sel-move');
const barraSelecao = document.getElementById('barra-selecao');
const infoSelecao = document.getElementById('selecao-info');
const IDS_ACOES_SEL = [
  'btn-sel-move',
  'btn-sel-street',
  'btn-sel-free',
  'btn-sel-pause',
  'btn-sel-keep',
  'btn-sel-delete',
];
const barraSelTransform = document.getElementById('barra-sel-transform');
const selTransformInfo = document.getElementById('sel-transform-info');
let tipoSelecao = 'box';
let modoMoverSel = false;
let inicioCaixa = null;
let retanguloSelecao = null;
let pontosLaco = [];
let poligonoLaco = null;
let camadaDestaqueSel = null;
let grupoTransformSel = null;
let tfEstado = null;

function atualizarBotoesAcaoSelecao() {
  const tem = Boolean(selecaoRecorte?.pedacos?.length);
  for (const id of IDS_ACOES_SEL) {
    const el = document.getElementById(id);
    if (el) el.disabled = !tem;
  }
  if (btnSelBox) {
    btnSelBox.classList.toggle('ativo', tipoSelecao === 'box');
    btnSelBox.setAttribute('aria-pressed', String(tipoSelecao === 'box'));
  }
  if (btnSelLasso) {
    btnSelLasso.classList.toggle('ativo', tipoSelecao === 'lasso');
    btnSelLasso.setAttribute('aria-pressed', String(tipoSelecao === 'lasso'));
  }
  if (btnSelMove) {
    btnSelMove.classList.toggle('ativo', modoMoverSel);
    btnSelMove.setAttribute('aria-pressed', String(modoMoverSel));
  }
  if (barraSelTransform) barraSelTransform.hidden = !modoMoverSel;
}

let timerPreviewTf = null;
let ctrlPreviewTf = null;

function removerAlcaMoverSelecao() {
  clearTimeout(timerPreviewTf);
  timerPreviewTf = null;
  ctrlPreviewTf?.abort();
  ctrlPreviewTf = null;
  if (grupoTransformSel) {
    mapa.removeLayer(grupoTransformSel);
    grupoTransformSel = null;
  }
  tfEstado = null;
  modoMoverSel = false;
  if (barraSelTransform) barraSelTransform.hidden = true;
}

function limparFormaSelecao() {
  if (retanguloSelecao) {
    mapa.removeLayer(retanguloSelecao);
    retanguloSelecao = null;
  }
  if (poligonoLaco) {
    mapa.removeLayer(poligonoLaco);
    poligonoLaco = null;
  }
  inicioCaixa = null;
  ultimoBoundsCaixa = null;
  pontosLaco = [];
}

function limparDestaqueSelecao() {
  if (camadaDestaqueSel) {
    mapa.removeLayer(camadaDestaqueSel);
    camadaDestaqueSel = null;
  }
}

function desenharDestaqueSelecao(recorte) {
  limparDestaqueSelecao();
  if (!recorte?.pedacos?.length) return;
  const grupo = L.layerGroup();

  for (const p of recorte.pedacos) {
    if (!Array.isArray(p.polyline) || p.polyline.length < 2) continue;
    L.polyline(
      p.polyline.map(([lat, lng]) => [lat, lng]),
      {
        color: '#2563eb',
        weight: 10,
        opacity: 0.48,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
        className: 'selecao-destaque-linha',
      },
    ).addTo(grupo);
  }
  for (const pt of recorte.pontosCorte || []) {
    L.circleMarker(pt, {
      radius: 6,
      color: '#2563eb',
      weight: 2.5,
      fillColor: '#ffffff',
      fillOpacity: 1,
      interactive: false,
      className: 'selecao-corte-ponto',
    }).addTo(grupo);
  }
  camadaDestaqueSel = grupo.addTo(mapa);
  grupo.eachLayer?.((l) => l.bringToFront?.());
}

function formatarComprimentoRecorte(metros) {
  return metros >= 1000 ? `${(metros / 1000).toFixed(2)} km` : `${Math.round(metros)} m`;
}

function limparSelecaoCaixa({ manterBarra = false } = {}) {
  limparFormaSelecao();
  limparDestaqueSelecao();
  removerAlcaMoverSelecao();
  selecaoRecorte = null;
  if (infoSelecao) infoSelecao.textContent = '0 pts';
  atualizarBotoesAcaoSelecao();
  if (barraSelecao) barraSelecao.hidden = !manterBarra;
}

function finalizarRecorteSelecao(recorte) {
  limparFormaSelecao();
  if (!recorte?.pedacos?.length) {
    limparSelecaoCaixa({ manterBarra: modoSelecao });
    return;
  }
  selecaoRecorte = recorte;
  desenharDestaqueSelecao(recorte);
  if (infoSelecao) {
    infoSelecao.textContent = tp('sel.slices', recorte.pedacos.length, {
      dist: formatarComprimentoRecorte(recorte.comprimentoTotalM),
    });
  }
  atualizarBotoesAcaoSelecao();
  if (barraSelecao) barraSelecao.hidden = false;
}

function definirTipoSelecao(novo) {
  tipoSelecao = novo === 'lasso' ? 'lasso' : 'box';
  limparFormaSelecao();
  removerAlcaMoverSelecao();
  atualizarBotoesAcaoSelecao();
}

function alternarModoSelecao() {
  const entrando = getCampo('ferramentaAtiva') !== 'selecionar';
  definirFerramenta('selecionar');
  const ativo = getCampo('ferramentaAtiva') === 'selecionar';
  modoSelecao = ativo;
  if (ativo) {
    mapa.dragging.disable();
    limparSelecaoCaixa({ manterBarra: true });
    if (entrando) {
      mostrarToast(t(tipoSelecao === 'lasso' ? 'sel.lasso_hint' : 'sel.box_hint'), {
        tipo: 'info',
        duracao: 2400,
      });
    }
  } else {
    mapa.dragging.enable();
    limparSelecaoCaixa({ manterBarra: false });
  }
}

btnSelect?.addEventListener('click', alternarModoSelecao);
btnSelectDock?.addEventListener('click', alternarModoSelecao);
window.addEventListener('keydown', (evento) => {
  if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
  if (ehCampoEditavel(evento.target)) return;
  const k = evento.key.toLowerCase();
  if (k === 's') {
    evento.preventDefault();
    alternarModoSelecao();
  } else if (k === 'escape' && modoMoverSel) {
    removerAlcaMoverSelecao();
    desenharDestaqueSelecao(selecaoRecorte);
    atualizarBotoesAcaoSelecao();
  } else if (k === 'enter' && modoMoverSel) {
    evento.preventDefault();
    document.getElementById('btn-sel-transform-apply')?.click();
  } else if (k === 'escape' && getCampo('ferramentaAtiva') === 'selecionar') {
    alternarModoSelecao();
  }
});
btnSelBox?.addEventListener('click', () => definirTipoSelecao('box'));
btnSelLasso?.addEventListener('click', () => definirTipoSelecao('lasso'));

function agendarPreviewRuasTransform() {
  if (!tfEstado) return;
  const tf = tfEstado;
  clearTimeout(timerPreviewTf);
  ctrlPreviewTf?.abort();
  ctrlPreviewTf = null;

  const temLocal = Boolean(obterGrafoLocal());
  const delay = temLocal ? 80 : 400;

  timerPreviewTf = setTimeout(async () => {
    timerPreviewTf = null;
    if (tf !== tfEstado) return;
    const { pivot, dLat, dLng, scale, rotRad, pedacos, ancoraInicio, ancoraFim, previewRuas } = tf;
    if (!previewRuas) return;

    const pares = [];
    if (ancoraInicio && pedacos[0]?.polyline?.length) {
      const [lat, lng] = transformarCoord(
        pedacos[0].polyline[0][0],
        pedacos[0].polyline[0][1],
        pivot,
        { dLat, dLng, scale, rotRad },
      );
      pares.push([
        { lat: ancoraInicio[0], lng: ancoraInicio[1] },
        { lat, lng },
      ]);
    }
    const ult = pedacos[pedacos.length - 1];
    if (ancoraFim && ult?.polyline?.length) {
      const pEnd = ult.polyline[ult.polyline.length - 1];
      const [lat, lng] = transformarCoord(pEnd[0], pEnd[1], pivot, { dLat, dLng, scale, rotRad });
      pares.push([
        { lat, lng },
        { lat: ancoraFim[0], lng: ancoraFim[1] },
      ]);
    }

    const perfilAtivo = obterPerfilRotaApi();
    const usarLocal = temLocal && perfilAtivo === 'shortest' && getCampo('perfilRota') !== 'bike';
    const novasLinhas = [];

    if (usarLocal) {
      for (const par of pares) {
        const res = rotearLocalSeCoberto(par);
        if (res && res.length >= 2) novasLinhas.push(res.map(([a, b]) => [a, b]));
      }
      if (tf === tfEstado) {
        previewRuas.clearLayers();
        for (const pts of novasLinhas) {
          L.polyline(pts, {
            color: '#0f766e',
            weight: 3.5,
            opacity: 0.72,
            interactive: false,
          }).addTo(previewRuas);
        }
      }
      return;
    }

    // Fora do snapshot local: faz no máximo 1 chamada debounced por pausa de arrasto.
    ctrlPreviewTf = new AbortController();
    const sinal = ctrlPreviewTf.signal;
    const perfil = getCampo('perfilRota') === 'bike' ? 'bike' : 'shortest';
    for (const par of pares) {
      if (sinal.aborted || tf !== tfEstado) return;
      const res = await rotearPontos(par, { perfil, sinal, timeout: 6_000 });
      if (res && res.length >= 2) novasLinhas.push(res.map(([a, b]) => [a, b]));
    }
    if (sinal.aborted || tf !== tfEstado) return;
    previewRuas.clearLayers();
    for (const pts of novasLinhas) {
      L.polyline(pts, {
        color: '#0f766e',
        weight: 3.5,
        opacity: 0.72,
        interactive: false,
      }).addTo(previewRuas);
    }
  }, delay);
}

function atualizarPreviewTransformSel() {
  if (!tfEstado) return;
  const {
    pivot,
    dLat,
    dLng,
    scale,
    rotRad,
    previewLinhas,
    previewConectores,
    ancoraInicio,
    ancoraFim,
    pedacos,
    alcaCentro,
    alcaRot,
    alcaEscala,
    moldura,
    baseRotOff,
    baseEscOff,
  } = tfEstado;
  for (let i = 0; i < pedacos.length; i += 1) {
    const p = pedacos[i];
    const pts = p.polyline.map(([lat, lng]) =>
      transformarCoord(lat, lng, pivot, { dLat, dLng, scale, rotRad }),
    );
    previewLinhas[i]?.setLatLngs(pts);
  }
  if (previewConectores) {
    previewConectores.clearLayers();
    if (ancoraInicio && pedacos[0]?.polyline?.length) {
      const p0 = transformarCoord(pedacos[0].polyline[0][0], pedacos[0].polyline[0][1], pivot, {
        dLat,
        dLng,
        scale,
        rotRad,
      });
      L.polyline([ancoraInicio, p0], {
        color: '#64748b',
        weight: 2,
        dashArray: '4, 5',
        opacity: 0.7,
        interactive: false,
      }).addTo(previewConectores);
    }
    const ult = pedacos[pedacos.length - 1];
    if (ancoraFim && ult?.polyline?.length) {
      const pEnd = ult.polyline[ult.polyline.length - 1];
      const p1 = transformarCoord(pEnd[0], pEnd[1], pivot, { dLat, dLng, scale, rotRad });
      L.polyline([p1, ancoraFim], {
        color: '#64748b',
        weight: 2,
        dashArray: '4, 5',
        opacity: 0.7,
        interactive: false,
      }).addTo(previewConectores);
    }
  }
  const cLat = pivot.lat + dLat;
  const cLng = pivot.lng + dLng;
  alcaCentro?.setLatLng([cLat, cLng]);
  const rPt = transformarCoord(pivot.lat + baseRotOff.lat, pivot.lng + baseRotOff.lng, pivot, {
    dLat,
    dLng,
    scale,
    rotRad,
  });
  const ePt = transformarCoord(pivot.lat + baseEscOff.lat, pivot.lng + baseEscOff.lng, pivot, {
    dLat,
    dLng,
    scale,
    rotRad,
  });
  alcaRot?.setLatLng(rPt);
  alcaEscala?.setLatLng(ePt);
  const cantos = tfEstado.cantosBase.map(([lat, lng]) =>
    transformarCoord(lat, lng, pivot, { dLat, dLng, scale, rotRad }),
  );
  moldura?.setLatLngs(cantos);
  if (selTransformInfo) {
    const deg = Math.round((rotRad * 180) / Math.PI);
    selTransformInfo.textContent = `${Math.round(scale * 100)}% · ${deg}°`;
  }
  agendarPreviewRuasTransform();
}

btnSelMove?.addEventListener('click', () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  if (modoMoverSel) {
    removerAlcaMoverSelecao();
    desenharDestaqueSelecao(selecaoRecorte);
    atualizarBotoesAcaoSelecao();
    return;
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of selecaoRecorte.pedacos) {
    for (const [lat, lng] of p.polyline) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
  }
  const pivot = { lat: (minLat + maxLat) * 0.5, lng: (minLng + maxLng) * 0.5 };
  const padLat = Math.max(0.00025, (maxLat - minLat) * 0.08);
  const padLng = Math.max(0.00025, (maxLng - minLng) * 0.08);
  const sLat = minLat - padLat;
  const nLat = maxLat + padLat;
  const wLng = minLng - padLng;
  const eLng = maxLng + padLng;
  const baseRotOff = { lat: nLat - pivot.lat + Math.max(0.00035, (nLat - sLat) * 0.25), lng: 0 };
  const baseEscOff = { lat: sLat - pivot.lat, lng: eLng - pivot.lng };
  const mLat = 111_320;
  const mLng = 111_320 * Math.cos((pivot.lat * Math.PI) / 180);
  const baseEscDist = Math.max(10, Math.hypot(baseEscOff.lat * mLat, baseEscOff.lng * mLng));
  const baseRotAng = Math.atan2(baseRotOff.lat * mLat, baseRotOff.lng * mLng);

  if (!obterGrafoLocal()) {
    void carregarRuasSilencioso({ apenasSnapshot: true });
  }
  const estadoAtual = getEstado();
  const coordsAtual = estadoAtual.coordenadasNiveis || [];
  const pPri = selecaoRecorte.pedacos[0];
  const pUlt = selecaoRecorte.pedacos[selecaoRecorte.pedacos.length - 1];
  const ancoraInicio = pPri.entraNaBorda
    ? [pPri.inicio.pt[0], pPri.inicio.pt[1]]
    : pPri.segIdx > 1 && coordsAtual[pPri.segIdx - 2]
      ? [coordsAtual[pPri.segIdx - 2].lat, coordsAtual[pPri.segIdx - 2].lng]
      : null;
  const ancoraFim = pUlt.saiNaBorda
    ? [pUlt.fim.pt[0], pUlt.fim.pt[1]]
    : pUlt.segIdx < coordsAtual.length - 1 && coordsAtual[pUlt.segIdx + 1]
      ? [coordsAtual[pUlt.segIdx + 1].lat, coordsAtual[pUlt.segIdx + 1].lng]
      : null;

  limparDestaqueSelecao();
  const grupo = L.layerGroup().addTo(mapa);
  const previewConectores = L.layerGroup().addTo(grupo);
  const previewRuas = L.layerGroup().addTo(grupo);
  const cantosBase = [
    [sLat, wLng],
    [sLat, eLng],
    [nLat, eLng],
    [nLat, wLng],
  ];
  const moldura = L.polygon(cantosBase, {
    color: '#0f766e',
    weight: 1.5,
    dashArray: '5, 5',
    fillOpacity: 0.06,
    interactive: false,
  }).addTo(grupo);
  const previewLinhas = selecaoRecorte.pedacos.map((p) =>
    L.polyline(
      p.polyline.map(([lat, lng]) => [lat, lng]),
      {
        color: '#2563eb',
        weight: 5,
        opacity: 0.85,
        dashArray: '7, 5',
        interactive: false,
      },
    ).addTo(grupo),
  );
  const alcaCentro = L.marker([pivot.lat, pivot.lng], {
    draggable: true,
    icon: L.divIcon({ className: 'alca-mover-selecao', iconSize: [24, 24], iconAnchor: [12, 12] }),
    zIndexOffset: 420,
  }).addTo(grupo);
  const alcaRot = L.marker([pivot.lat + baseRotOff.lat, pivot.lng + baseRotOff.lng], {
    draggable: true,
    icon: L.divIcon({
      className: 'alca-rotacionar-selecao',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    }),
    zIndexOffset: 430,
  }).addTo(grupo);
  const alcaEscala = L.marker([pivot.lat + baseEscOff.lat, pivot.lng + baseEscOff.lng], {
    draggable: true,
    icon: L.divIcon({ className: 'alca-escalar-selecao', iconSize: [14, 14], iconAnchor: [7, 7] }),
    zIndexOffset: 430,
  }).addTo(grupo);

  grupoTransformSel = grupo;
  tfEstado = {
    pedacos: selecaoRecorte.pedacos,
    pivot,
    dLat: 0,
    dLng: 0,
    scale: 1,
    rotRad: 0,
    cantosBase,
    baseRotOff,
    baseEscOff,
    moldura,
    previewLinhas,
    previewConectores,
    previewRuas,
    ancoraInicio,
    ancoraFim,
    alcaCentro,
    alcaRot,
    alcaEscala,
  };
  modoMoverSel = true;
  atualizarBotoesAcaoSelecao();
  if (selTransformInfo) selTransformInfo.textContent = t('sel.transform_hint');

  alcaCentro.on('drag', () => {
    const pos = alcaCentro.getLatLng();
    tfEstado.dLat = pos.lat - tfEstado.pivot.lat;
    tfEstado.dLng = pos.lng - tfEstado.pivot.lng;
    atualizarPreviewTransformSel();
  });
  alcaRot.on('drag', () => {
    const pos = alcaRot.getLatLng();
    const dx = (pos.lng - (tfEstado.pivot.lng + tfEstado.dLng)) * mLng;
    const dy = (pos.lat - (tfEstado.pivot.lat + tfEstado.dLat)) * mLat;
    tfEstado.rotRad = Math.atan2(dy, dx) - baseRotAng;
    atualizarPreviewTransformSel();
  });
  alcaEscala.on('drag', () => {
    const pos = alcaEscala.getLatLng();
    const dx = (pos.lng - (tfEstado.pivot.lng + tfEstado.dLng)) * mLng;
    const dy = (pos.lat - (tfEstado.pivot.lat + tfEstado.dLat)) * mLat;
    const dist = Math.hypot(dx, dy);
    tfEstado.scale = Math.max(0.2, Math.min(4, dist / baseEscDist));
    atualizarPreviewTransformSel();
  });
});

document.getElementById('btn-sel-transform-cancel')?.addEventListener('click', () => {
  removerAlcaMoverSelecao();
  desenharDestaqueSelecao(selecaoRecorte);
  atualizarBotoesAcaoSelecao();
});

document.getElementById('btn-sel-transform-apply')?.addEventListener('click', async () => {
  if (!tfEstado) return;
  const { pedacos, pivot, dLat, dLng, scale, rotRad } = tfEstado;
  removerAlcaMoverSelecao();
  await aplicarAcaoRecorte(pedacos, 'transform', { pivot, dLat, dLng, scale, rotRad });
  limparSelecaoCaixa({ manterBarra: modoSelecao });
});

mapa.on('mousedown', (evento) => {
  if (!modoSelecao || modoMoverSel || evento.originalEvent?.button !== 0) return;
  if (
    evento.originalEvent?.target?.closest?.(
      '.alca-mover-selecao, .alca-rotacionar-selecao, .alca-escalar-selecao',
    )
  ) {
    return;
  }
  evento.originalEvent?.preventDefault?.();
  window.getSelection?.()?.removeAllRanges?.();
  limparFormaSelecao();
  if (tipoSelecao === 'lasso') {
    pontosLaco = [evento.latlng];
    poligonoLaco = L.polygon(pontosLaco, {
      color: '#0f766e',
      weight: 2,
      dashArray: '4, 4',
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(mapa);
    return;
  }
  inicioCaixa = evento.latlng;
  retanguloSelecao = L.rectangle([inicioCaixa, inicioCaixa], {
    color: '#0f766e',
    weight: 2,
    dashArray: '4, 4',
    fillOpacity: 0.12,
    interactive: false,
  }).addTo(mapa);
});

let ultimoBoundsCaixa = null;

function finalizarArrastoSelecao(latlngFim = null) {
  if (!modoSelecao || modoMoverSel) return;
  const estado = getEstado();
  const coords = estado.coordenadasNiveis;
  const segs = estado.segmentosRota;
  const modos = estado.modosTraco;
  if (tipoSelecao === 'lasso' && pontosLaco.length >= 3) {
    const poly = pontosLaco.map((p) => [p.lat, p.lng]);
    pontosLaco = [];
    finalizarRecorteSelecao(cliparSegmentosNoPoligono(coords, segs, poly, { modosTraco: modos }));
    return;
  }
  if (!inicioCaixa) return;
  const bounds = latlngFim
    ? L.latLngBounds(inicioCaixa, latlngFim)
    : ultimoBoundsCaixa || L.latLngBounds(inicioCaixa, inicioCaixa);
  inicioCaixa = null;
  ultimoBoundsCaixa = null;
  const poly = [
    [bounds.getSouth(), bounds.getWest()],
    [bounds.getSouth(), bounds.getEast()],
    [bounds.getNorth(), bounds.getEast()],
    [bounds.getNorth(), bounds.getWest()],
  ];
  finalizarRecorteSelecao(cliparSegmentosNoPoligono(coords, segs, poly, { modosTraco: modos }));
}

mapa.on('mousemove', (evento) => {
  if (!modoSelecao || modoMoverSel) return;
  if (tipoSelecao === 'lasso' && poligonoLaco && pontosLaco.length > 0) {
    pontosLaco.push(evento.latlng);
    poligonoLaco.setLatLngs(pontosLaco);
    return;
  }
  if (inicioCaixa && retanguloSelecao) {
    ultimoBoundsCaixa = L.latLngBounds(inicioCaixa, evento.latlng);
    retanguloSelecao.setBounds(ultimoBoundsCaixa);
  }
});

mapa.on('mouseup', (evento) => {
  finalizarArrastoSelecao(evento.latlng);
});

window.addEventListener('mouseup', () => {
  if (inicioCaixa || pontosLaco.length > 0) finalizarArrastoSelecao(null);
});

document.getElementById('btn-sel-street')?.addEventListener('click', async () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  const pedacos = selecaoRecorte.pedacos;
  limparSelecaoCaixa({ manterBarra: modoSelecao });
  await aplicarAcaoRecorte(pedacos, 'rua');
});
document.getElementById('btn-sel-free')?.addEventListener('click', async () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  const pedacos = selecaoRecorte.pedacos;
  limparSelecaoCaixa({ manterBarra: modoSelecao });
  await aplicarAcaoRecorte(pedacos, 'livre');
});
document.getElementById('btn-sel-pause')?.addEventListener('click', async () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  const pedacos = selecaoRecorte.pedacos;
  limparSelecaoCaixa({ manterBarra: modoSelecao });
  await aplicarAcaoRecorte(pedacos, 'pausa');
});
document.getElementById('btn-limpar-ruido')?.addEventListener('click', () => {
  const res = limparRuidoRota();
  if (!res) return;
  if (res.removidos <= 0) {
    mostrarToast('Nenhum ponto redundante encontrado.', { tipo: 'info', duracao: 2000 });
    return;
  }
  mostrarToast(
    `Ruído limpo: ${res.removidos} ponto${res.removidos > 1 ? 's' : ''} removido${res.removidos > 1 ? 's' : ''} (${res.totalAntes} → ${res.totalDepois}).`,
    { tipo: 'sucesso', duracao: 2600 },
  );
});

document.getElementById('btn-sel-keep')?.addEventListener('click', async () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  const pedacos = selecaoRecorte.pedacos;
  limparSelecaoCaixa({ manterBarra: modoSelecao });
  if (await aplicarAcaoRecorte(pedacos, 'keep')) {
    mostrarToast('Trechos externos removidos (Ctrl+Z desfaz).', { tipo: 'sucesso', duracao: 2200 });
  }
});
document.getElementById('btn-sel-delete')?.addEventListener('click', async () => {
  if (!selecaoRecorte?.pedacos?.length) return;
  const pedacos = selecaoRecorte.pedacos;
  limparSelecaoCaixa({ manterBarra: modoSelecao });
  const ok = await aplicarAcaoRecorte(pedacos, 'delete');
  if (ok && indicesQuebrasRota(getEstado().modosTraco).length > 0) {
    mostrarToast(t('toast.gap_deleted'), { tipo: 'info', duracao: 2600 });
  }
});
document.getElementById('btn-sel-clear')?.addEventListener('click', () => {
  if (selecaoRecorte) {
    limparSelecaoCaixa({ manterBarra: modoSelecao });
    return;
  }
  if (getCampo('ferramentaAtiva') === 'selecionar') {
    definirFerramenta('selecionar');
  }
  modoSelecao = false;
  mapa.dragging.enable();
  limparSelecaoCaixa();
});

function atualizarRotuloFidelidade(valor, perfilBase) {
  const rotulo = document.getElementById('rotulo-fidelidade');
  if (!rotulo) return;
  if (valor === 1) {
    rotulo.textContent = t(perfilBase === 'bike' ? 'fid.bike_1' : 'fid.foot_1');
  } else if (valor === 3) {
    rotulo.textContent = t('fid.any_3');
  } else {
    rotulo.textContent = t(perfilBase === 'bike' ? 'fid.bike_2' : 'fid.foot_2');
  }
}

document.getElementById('input-fidelidade')?.addEventListener('input', (evento) => {
  const valor = Number(evento.target.value);
  const perfilBase = getCampo('perfilRota');
  atualizarSettings({ followLines: valor });
  sincronizarPerfilApi(perfilBase, valor);
  atualizarRotuloFidelidade(valor, perfilBase);
});

// Menu unificado de comandos e atalhos (≡, estilo RouteDoodle)
const btnMenuComandos = document.getElementById('btn-menu-comandos');
const menuComandos = document.getElementById('menu-comandos');

function criarCheckMenuSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'menu-cmd__check');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'm5 12 5 5L20 7');
  svg.appendChild(p);
  return svg;
}

function fecharMenuComandos() {
  if (!menuComandos || !btnMenuComandos) return;
  menuComandos.hidden = true;
  btnMenuComandos.setAttribute('aria-expanded', 'false');
  document.querySelector('.barra-superior')?.classList.remove('menu-aberto');
}

function renderizarMenuComandos() {
  if (!menuComandos) return;
  const estado = getEstado();
  const s = getSettings();
  const ativo = (id) => document.getElementById(id)?.getAttribute('aria-pressed') === 'true';

  const secoes = [
    {
      titulo: t('menu.sec_layers'),
      itens: [
        {
          rotulo: t('menu.layer_image'),
          kbd: 'Q',
          marcado: visibilidade.imagem,
          acao: () => alternarVisibilidade('imagem'),
        },
        {
          rotulo: t('menu.layer_drawing'),
          kbd: 'W',
          marcado: visibilidade.desenho,
          acao: () => alternarVisibilidade('desenho'),
        },
        {
          rotulo: t('menu.layer_route'),
          kbd: 'E',
          marcado: visibilidade.rota,
          acao: () => alternarVisibilidade('rota'),
        },
        {
          rotulo: t('menu.layer_toggle_all'),
          kbd: 'A',
          acao: () => {
            const todos = Object.values(visibilidade).every(Boolean);
            for (const ch of Object.keys(visibilidade)) {
              definirVisibilidade(ch, !todos, { silenciarAviso: true });
            }
            mostrarAvisoCamada(t(todos ? 'layer.all_hidden' : 'layer.all_shown'));
          },
        },
        {
          rotulo: t('menu.layer_center_all'),
          kbd: 'Shift+A',
          acao: () => {
            for (const ch of Object.keys(visibilidade)) {
              definirVisibilidade(ch, true, { silenciarAviso: true });
            }
            centralizarNaRota();
            mostrarAvisoCamada(t('layer.all_centered'));
          },
        },
        {
          rotulo: t('menu.layer_hide_all'),
          kbd: '0',
          acao: () => {
            for (const ch of Object.keys(visibilidade)) {
              definirVisibilidade(ch, false, { silenciarAviso: true });
            }
            mostrarAvisoCamada(t('layer.all_hidden_hint'));
          },
        },
      ],
    },
    {
      titulo: t('menu.sec_edit'),
      itens: [
        {
          rotulo: t('menu.undo'),
          kbd: 'Ctrl+Z',
          desabilitado: tamanhoUndo() === 0,
          acao: () => document.getElementById('btn-desfazer')?.click(),
        },
        {
          rotulo: t('menu.redo'),
          kbd: 'Ctrl+Y',
          desabilitado: tamanhoRedo() === 0,
          acao: () => document.getElementById('btn-refazer')?.click(),
        },
        {
          rotulo: t('menu.hand'),
          kbd: 'H',
          marcado: estado.ferramentaAtiva === 'mao',
          acao: () => definirFerramenta('mao'),
        },
        {
          rotulo: t('menu.points'),
          kbd: '1',
          marcado: estado.ferramentaAtiva === 'rua',
          acao: () => definirFerramenta('rua'),
        },
        {
          rotulo: t('menu.free'),
          kbd: '2',
          marcado: estado.ferramentaAtiva === 'livre',
          acao: () => definirFerramenta('livre'),
        },
        {
          rotulo: t('menu.pencil'),
          kbd: '3',
          marcado: estado.ferramentaAtiva === 'lapis',
          acao: () => definirFerramenta('lapis'),
        },
        {
          rotulo: t('menu.shapes'),
          kbd: '4',
          marcado: estado.ferramentaAtiva === 'forma',
          acao: () => definirFerramenta('forma'),
        },
        {
          rotulo: t('menu.pause_toggle'),
          kbd: 'P',
          marcado: estado.perfilUi === 'pause',
          acao: () => alternarModoPausa(),
        },
        {
          rotulo: t('menu.reverse'),
          acao: () => document.getElementById('btn-inverter-rota')?.click(),
        },
        {
          rotulo: t('menu.clean_noise'),
          acao: () => document.getElementById('btn-limpar-ruido')?.click(),
        },
        {
          rotulo: t('menu.clear'),
          acao: () => document.getElementById('btn-limpar')?.click(),
        },
      ],
    },
    {
      titulo: t('menu.sec_share'),
      itens: [
        {
          rotulo: t('menu.export'),
          acao: () => definirMenuExportar(true),
        },
        {
          rotulo: t('menu.copy_link'),
          acao: () => document.getElementById('btn-compartilhar-modal')?.click(),
        },
        {
          rotulo: t('menu.search'),
          kbd: '/ · F',
          acao: () => {
            const inp = document.getElementById('input-endereco');
            inp?.focus();
            inp?.select?.();
          },
        },
        {
          rotulo: t('menu.explore'),
          acao: () => {
            definirFerramenta('forma');
            document.getElementById('btn-abrir-descoberta')?.click();
          },
        },
        {
          rotulo: t('menu.my_location'),
          kbd: 'Shift+L',
          acao: () => irParaMinhaLocalizacao(),
        },
      ],
    },
    {
      titulo: t('menu.sec_map'),
      itens: [
        {
          rotulo: t('menu.coverage'),
          kbd: 'C',
          marcado: ativo('btn-camada-cobertura'),
          acao: () => document.getElementById('btn-camada-cobertura')?.click(),
        },
        {
          rotulo: t('menu.roads'),
          kbd: 'R',
          marcado: ativo('btn-camada-ruas'),
          acao: () => document.getElementById('btn-camada-ruas')?.click(),
        },
        {
          rotulo: t('menu.barriers'),
          kbd: 'B',
          marcado: ativo('btn-camada-barreiras'),
          acao: () => document.getElementById('btn-camada-barreiras')?.click(),
        },
        {
          rotulo: t('menu.stats_toggle'),
          kbd: 'T',
          marcado: !document.getElementById('kpis-rota')?.hidden,
          acao: () => {
            const kpis = document.getElementById('kpis-rota');
            if (kpis) kpis.hidden = !kpis.hidden;
          },
        },
        {
          rotulo: t('menu.units_current', { unit: s.units === 'mi' ? 'mi' : 'km' }),
          kbd: 'Ctrl+Shift+U',
          acao: () => {
            const prox = getSettings().units === 'km' ? 'mi' : 'km';
            atualizarSettings({ units: prox });
            mostrarToast(t(prox === 'mi' ? 'toast.units_mi' : 'toast.units_km'), {
              tipo: 'info',
              duracao: 1800,
            });
          },
        },
        {
          rotulo: t('menu.settings'),
          kbd: ',',
          acao: () => document.getElementById('btn-abrir-settings')?.click(),
        },
      ],
    },
  ];

  const frag = document.createDocumentFragment();
  secoes.forEach((sec, si) => {
    if (si > 0) {
      const hr = document.createElement('hr');
      hr.className = 'menu-cmd__sep';
      frag.appendChild(hr);
    }
    const h = document.createElement('div');
    h.className = 'menu-cmd__titulo';
    h.textContent = sec.titulo;
    frag.appendChild(h);

    for (const item of sec.itens) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-cmd__item';
      btn.setAttribute('role', 'menuitem');
      if (item.desabilitado) btn.disabled = true;

      const chk = document.createElement('span');
      chk.className = 'menu-cmd__chk-slot';
      if (item.marcado) chk.appendChild(criarCheckMenuSvg());

      const lbl = document.createElement('span');
      lbl.className = 'menu-cmd__rotulo';
      lbl.textContent = item.rotulo;

      btn.append(chk, lbl);
      if (item.kbd) {
        const kbd = document.createElement('kbd');
        kbd.className = 'menu-cmd__kbd';
        kbd.textContent = item.kbd;
        btn.appendChild(kbd);
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        fecharMenuComandos();
        item.acao();
      });
      frag.appendChild(btn);
    }
  });

  const nota = document.createElement('p');
  nota.className = 'menu-cmd__nota';
  nota.textContent = t('menu.hint_extras');
  frag.appendChild(nota);

  menuComandos.replaceChildren(frag);
}

btnMenuComandos?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  const abrir = Boolean(menuComandos?.hidden);
  if (abrir) renderizarMenuComandos();
  if (menuComandos) menuComandos.hidden = !abrir;
  btnMenuComandos.setAttribute('aria-expanded', String(abrir));
  document.querySelector('.barra-superior')?.classList.toggle('menu-aberto', abrir);
});

document.addEventListener('click', (evento) => {
  if (!menuComandos || menuComandos.hidden) return;
  if (!menuComandos.contains(evento.target) && !btnMenuComandos?.contains(evento.target)) {
    fecharMenuComandos();
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape' && menuComandos && !menuComandos.hidden) {
    fecharMenuComandos();
  }
});

document.getElementById('btn-demo-coracao')?.addEventListener('click', () => {
  const onboarding = document.getElementById('onboarding-mini');
  if (onboarding) onboarding.hidden = true;
  definirFerramenta('forma');
  selecionarForma('coracao');
});

document.getElementById('lista-cues')?.addEventListener('click', (evento) => {
  const item = evento.target?.closest?.('.cue-item');
  if (!item) return;
  const lat = Number(item.dataset.lat);
  const lng = Number(item.dataset.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    mapa.flyTo([lat, lng], Math.max(mapa.getZoom(), 16), { animate: true, duration: 0.6 });
  }
});

document.getElementById('btn-vetorizar-imagem')?.addEventListener('click', () => {
  if (!urlImagemReferencia) {
    mostrarToast('Carregue uma imagem primeiro.', { tipo: 'aviso' });
    return;
  }
  if (urlImagemReferencia === urlUltimaImagemVetorizada) {
    definirFerramenta('forma');
    definirPainelAberto(true);
    mostrarToast(t('toast.already_traced'), { tipo: 'info', duracao: 2200 });
    return;
  }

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
    if (!ctx) return;

    ctx.drawImage(img, 0, 0, largura, altura);
    const { data } = ctx.getImageData(0, 0, largura, altura);
    const forma = extrairContornoBinario(data, largura, altura, { limiar: 180, maxPontos: 80 });
    if (!forma) {
      mostrarToast('Não foi possível detectar uma silhueta na imagem.', { tipo: 'aviso' });
      return;
    }

    urlUltimaImagemVetorizada = urlImagemReferencia;
    aplicarFormaPersonalizada(forma, 'Silhueta vetorizada! Ajuste o molde no mapa.');
    definirFerramenta('forma');
    definirPainelAberto(true);
    sincronizarBotaoVetorizar();
  };
  img.onerror = () => mostrarToast('Erro ao ler imagem para vetorização.', { tipo: 'erro' });
  img.src = urlImagemReferencia;
});

async function copiarLinkRota() {
  const link = gerarLinkCompartilhavel(getEstado());
  if (!link) {
    mostrarToast('Desenhe pelo menos 2 pontos para compartilhar.', {
      tipo: 'aviso',
      duracao: 2500,
    });
    return;
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
      mostrarToast('Link da rota copiado para a área de transferência!', {
        tipo: 'sucesso',
        duracao: 2500,
      });
    } else {
      window.location.hash = link.split('#')[1] ?? '';
      mostrarToast('Link atualizado na barra de endereços.', { tipo: 'info', duracao: 2500 });
    }
  } catch {
    window.location.hash = link.split('#')[1] ?? '';
    mostrarToast('Link atualizado na barra de endereços.', { tipo: 'info', duracao: 2500 });
  }
}

document.getElementById('btn-compartilhar')?.addEventListener('click', copiarLinkRota);
document.getElementById('btn-compartilhar-modal')?.addEventListener('click', copiarLinkRota);

const rotaCompartilhada = lerRotaDaUrl();
if (rotaCompartilhada) {
  const mComp = calcularMetricasRota(
    rotaCompartilhada.segmentosRota,
    rotaCompartilhada.perfilRota,
    rotaCompartilhada.modosTraco,
  );
  atualizarEstado({
    nomeRota: rotaCompartilhada.nomeRota,
    perfilRota: rotaCompartilhada.perfilRota,
    perfilUi: rotaCompartilhada.perfilRota,
    coordenadasNiveis: rotaCompartilhada.coordenadasNiveis,
    segmentosRota: rotaCompartilhada.segmentosRota,
    modosTraco: rotaCompartilhada.modosTraco,
    distanciaTotal: mComp.distanciaKm,
    contadorPontos: rotaCompartilhada.coordenadasNiveis.length,
  });
  const primeiro = rotaCompartilhada.coordenadasNiveis[0];
  if (primeiro) mapa.setView([primeiro.lat, primeiro.lng], 14);
  mostrarToast('Rota compartilhada carregada!', { tipo: 'sucesso', duracao: 3000 });
} else if (estadoInicial.coordenadasNiveis.length > 0) {
  mostrarToast('Progresso anterior restaurado.', { tipo: 'info', duracao: 2500 });
}
