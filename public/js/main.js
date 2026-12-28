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
import { calcularMetricasRota } from './core/metrics.js';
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
import { alternarCamadaBarreiras, alternarCamadaRuas } from './map/layers.js';
import { atualizarEstilos, configurarHandlers, redesenhar } from './map/render.js';
import {
  alternarModoSegmento,
  aoArrastarPonto,
  aoInserirPonto,
  apararAntes,
  apararDepois,
  definirInicio,
  definirModoIntervalo,
  desfazer,
  dividirNoPonto,
  enfileirarPonto,
  estaOcupado,
  fecharLoop,
  idaEVolta,
  inverterIntervalo,
  inverterRota,
  limparTudo,
  refazer,
  removerIntervalo,
  removerPonto,
  removerUltimoPonto,
} from './map/draw.js';
import { inicializarPencil } from './map/pencil.js';
import {
  aplicarFormaPersonalizada,
  definirModoMisto,
  inicializarEstudioForma,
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
import { inicializarPreview } from './map/preview.js';
import { definirFerramenta, inicializarToolbar } from './ui/toolbar.js';
import { inicializarBusca } from './ui/search.js';
import { gerarGPX, inicializarExportacao } from './export/gpx.js';
import { baixarGeoJSON, baixarTCX } from './export/formats.js';
import { baixarPNG } from './export/png.js';
import { extrairContornoBinario } from './core/image-tracer.js';
import { importarFormaSvg } from './core/svg-parser.js';
import { definirPerfilRotaApi, inscreverContadorRequisicoes } from './services/api.js';
import { atualizarBannerFantasma, atualizarContadorApi } from './ui/stats.js';
import { configurarTratamentoGlobal, mostrarToast } from './ui/toast.js';
import { inicializarDiscoveryModal } from './ui/discovery-modal.js';
import { ehCampoEditavel } from './core/utils.js';

configurarTratamentoGlobal();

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

mapa.on('contextmenu', (evento) => {
  const latlng = { lat: evento.latlng.lat, lng: evento.latlng.lng };
  const x = evento.originalEvent?.clientX ?? 20;
  const y = evento.originalEvent?.clientY ?? 20;
  const coordsTexto = `${latlng.lat.toFixed(6)}, ${latlng.lng.toFixed(6)}`;

  abrirMenuContexto(x, y, [
    {
      rotulo: 'Add point here',
      acao: () => enfileirarPonto(latlng, false, { modoTraco: 'rua' }),
    },
    {
      rotulo: 'Add straight point (Free)',
      acao: () => enfileirarPonto(latlng, true, { modoTraco: 'livre' }),
    },
    {
      rotulo: 'Add pause jump',
      acao: () => enfileirarPonto(latlng, true, { modoTraco: 'pausa' }),
    },
    {
      rotulo: `Copy ${coordsTexto}`,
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
      rotulo: 'Open in OpenStreetMap',
      acao: () => {
        window.open(
          `https://www.openstreetmap.org/#map=17/${latlng.lat.toFixed(6)}/${latlng.lng.toFixed(6)}`,
          '_blank',
          'noopener,noreferrer',
        );
      },
    },
    {
      rotulo: 'Open in Google Street View',
      acao: () => {
        window.open(
          `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latlng.lat.toFixed(6)},${latlng.lng.toFixed(6)}`,
          '_blank',
          'noopener,noreferrer',
        );
      },
    },
  ]);
});

configurarHandlers({
  arrastarPonto: aoArrastarPonto,
  inserirPonto: aoInserirPonto,
  menuMarcador: (indice, originalEvent) => {
    const estado = getEstado();
    const modoAtual = estado.modosTraco[indice] || 'rua';
    const proximoModo =
      modoAtual === 'rua'
        ? 'Free (straight)'
        : modoAtual === 'livre'
          ? 'Pause (excluded)'
          : 'Street';
    const itens = [];

    if (indice > 0) {
      itens.push({
        rotulo: `Switch leg to ${proximoModo}`,
        acao: () => alternarModoSegmento(indice),
      });
    }
    if (indice > 0 && indice < estado.coordenadasNiveis.length - 1) {
      itens.push({
        rotulo: 'Make start here',
        acao: () => {
          if (definirInicio(indice)) {
            mostrarToast('Start point updated.', { tipo: 'sucesso', duracao: 1800 });
          }
        },
      });
    }
    if (indice < estado.coordenadasNiveis.length - 1) {
      itens.push({
        rotulo: 'Split here (insert Pause)',
        acao: () => {
          if (dividirNoPonto(indice)) {
            mostrarToast('Route split with a Pause jump.', { tipo: 'info', duracao: 2000 });
          }
        },
      });
      itens.push({
        rotulo: 'Trim after this point',
        acao: () => apararDepois(indice),
      });
    }
    if (indice > 0) {
      itens.push({
        rotulo: 'Trim before this point',
        acao: () => apararAntes(indice),
      });
    }
    itens.push({
      rotulo: 'Remove point',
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

// O observer redesenha sempre que o estado muda (clique, drag, undo, clear).
inscrever((estado) => {
  redesenhar(estado);
  atualizarBotoesHistorico();
  agendarRotaFantasma(estado);
});

mapa.on('zoomend', atualizarEstilos);

mapa.on('click', async (evento) => {
  fecharMenuContexto();
  if (modoSelecao) return;
  const ferramenta = getCampo('ferramentaAtiva');
  if (ferramenta === 'lapis' || ferramenta === 'forma') return;

  const perfilUi = getCampo('perfilUi');
  const modoTraco =
    perfilUi === 'pause'
      ? 'pausa'
      : Boolean(evento.originalEvent?.shiftKey) || ferramenta === 'livre' || perfilUi === 'free'
        ? 'livre'
        : 'rua';

  await enfileirarPonto(evento.latlng, modoTraco !== 'rua', { modoTraco });
});

document.getElementById('btn-limpar')?.addEventListener('click', () => {
  if (limparTudo()) {
    mostrarToast('Drawing cleared.', {
      tipo: 'info',
      duracao: 6000,
      acao: {
        rotulo: 'Undo',
        onClick: () => {
          if (estaOcupado()) {
            mostrarToast('Wait for the current calculation before undoing.', { tipo: 'aviso' });
            return;
          }
          if (desfazer()) {
            mostrarToast('Drawing restored.', { tipo: 'sucesso', duracao: 1800 });
          }
        },
      },
    });
  } else if (!estaOcupado()) {
    mostrarToast('Nothing to clear.', { tipo: 'aviso', duracao: 2000 });
  }
});

// --- Painel recolhível e botões rápidos do topo -------------------------------

const painelContexto = document.getElementById('painel-contexto');
const btnTogglePainel = document.getElementById('btn-toggle-painel');
const btnRecolherPainel = document.getElementById('btn-recolher-painel');

function definirPainelAberto(aberto) {
  if (!painelContexto) return;
  painelContexto.classList.toggle('recolhido', !aberto);
  btnTogglePainel?.setAttribute('aria-expanded', String(aberto));
}

btnTogglePainel?.addEventListener('click', () => {
  const estaAberto = !painelContexto?.classList.contains('recolhido');
  definirPainelAberto(!estaAberto);
});

btnRecolherPainel?.addEventListener('click', () => definirPainelAberto(false));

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
  mostrarToast(restaurado ? 'Last step undone.' : 'Nothing to undo.', {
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
  mostrarToast(refeito ? 'Step redone.' : 'Nothing to redo.', {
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
    if (refeito) {
      mostrarToast('Passo refeito.', { tipo: 'sucesso', duracao: 2000 });
    } else {
      mostrarToast('Nada para refazer.', { tipo: 'aviso', duracao: 2000 });
    }
    return;
  }

  const restaurado = desfazer();
  if (restaurado) {
    mostrarToast('Último passo desfeito.', { tipo: 'sucesso', duracao: 2000 });
  } else {
    mostrarToast('Nada para desfazer.', { tipo: 'aviso', duracao: 2000 });
  }
});

inicializarEstudioForma({ aoSairDoModo: () => definirFerramenta('rua') });
inicializarDiscoveryModal({
  aoSelecionarShape: (id) => {
    definirFerramenta('forma');
    selecionarForma(id);
    definirPainelAberto(true);
  },
  aoAplicarForma: (def, msg) => {
    aplicarFormaPersonalizada(def, msg);
    definirFerramenta('forma');
    definirPainelAberto(true);
  },
});
inicializarToolbar();
inicializarBusca();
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
  btnToggleFantasma.textContent = visivel ? 'Hide' : 'Show';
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

inputOpacidade?.addEventListener('input', () => {
  definirOpacidade(Number(inputOpacidade.value) / 100);
});

document.getElementById('btn-remover-imagem')?.addEventListener('click', () => {
  if (!removerImagem()) return;
  if (urlImagemReferencia) {
    URL.revokeObjectURL(urlImagemReferencia);
    urlImagemReferencia = null;
  }
  if (controloOpacidade) controloOpacidade.hidden = true;
  mostrarToast('Imagem de referência removida.', { tipo: 'info', duracao: 1500 });
});

// --- Overlays popover (top-right bar) & toggles: Image (Q) / Drawing (W) / Route (E)

const btnOverlays = document.getElementById('btn-overlays');
const popoverOverlays = document.getElementById('popover-overlays');

function definirPopoverOverlays(aberto) {
  if (!popoverOverlays || !btnOverlays) return;
  if (aberto) definirPopoverEstilos(false);
  popoverOverlays.hidden = !aberto;
  btnOverlays.setAttribute('aria-expanded', String(aberto));
}

btnOverlays?.addEventListener('click', (evento) => {
  evento.stopPropagation();
  definirPopoverOverlays(Boolean(popoverOverlays?.hidden));
});

document.addEventListener('click', (evento) => {
  if (!popoverOverlays || popoverOverlays.hidden) return;
  if (!popoverOverlays.contains(evento.target) && !btnOverlays?.contains(evento.target)) {
    definirPopoverOverlays(false);
  }
});

window.addEventListener('keydown', (evento) => {
  if (evento.key === 'Escape' && popoverOverlays && !popoverOverlays.hidden) {
    definirPopoverOverlays(false);
  }
});

const mapaContainer = mapa.getContainer();
const visibilidade = { imagem: true, desenho: true, rota: true };

function alternarVisibilidade(chave) {
  if (!(chave in visibilidade)) return;
  visibilidade[chave] = !visibilidade[chave];
  mapaContainer.classList.toggle(`oculta-${chave}`, !visibilidade[chave]);
  const btn = document.querySelector(`[data-vis="${chave}"]`);
  if (btn) {
    btn.classList.toggle('ativo', visibilidade[chave]);
    btn.setAttribute('aria-pressed', String(visibilidade[chave]));
  }
}

document.querySelectorAll('[data-vis]').forEach((btn) => {
  btn.addEventListener('click', () => alternarVisibilidade(btn.dataset.vis));
});

window.addEventListener('keydown', (evento) => {
  if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
  if (ehCampoEditavel(evento.target)) return;
  const k = evento.key.toLowerCase();
  if (k === 'q') alternarVisibilidade('imagem');
  else if (k === 'w') alternarVisibilidade('desenho');
  else if (k === 'e') alternarVisibilidade('rota');
});

const btnExportarMenu = document.getElementById('btn-exportar-menu');
const menuExportar = document.getElementById('menu-exportar');
const exportResumo = document.getElementById('export-resumo');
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

function atualizarResumoExport() {
  const estado = getEstado();
  if (inputNomeRota && estado.nomeRota) inputNomeRota.value = estado.nomeRota;
  if (!exportResumo) return;
  const m = calcularMetricasRota(estado.segmentosRota, estado.perfilRota, estado.modosTraco);
  if (m.distanciaM <= 0) {
    exportResumo.textContent = 'Draw at least 2 points to export or share your route.';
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
    definirPopoverOverlays(false);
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
  if (inverterRota()) mostrarToast('Sentido da rota invertido.', { tipo: 'info', duracao: 1800 });
  else mostrarToast('Desenhe pelo menos 2 pontos para inverter.', { tipo: 'aviso' });
});

document.getElementById('btn-ida-volta')?.addEventListener('click', () => {
  if (idaEVolta())
    mostrarToast('Retorno adicionado (Out & back)!', { tipo: 'sucesso', duracao: 2000 });
  else mostrarToast('Desenhe pelo menos 2 pontos para criar ida e volta.', { tipo: 'aviso' });
});

document.getElementById('btn-fechar-loop')?.addEventListener('click', async () => {
  const perfilUi = getCampo('perfilUi');
  const modoTraco = perfilUi === 'pause' ? 'pausa' : perfilUi === 'free' ? 'livre' : 'rua';
  const ok = await fecharLoop(modoTraco !== 'rua', { modoTraco });
  if (ok) mostrarToast('Loop fechado!', { tipo: 'sucesso', duracao: 1800 });
});

document.getElementById('btn-remover-ultimo')?.addEventListener('click', () => {
  if (removerUltimoPonto()) mostrarToast('Último ponto removido.', { tipo: 'info', duracao: 1500 });
  else mostrarToast('Nenhum ponto para remover.', { tipo: 'aviso', duracao: 1500 });
});

// --- Modo Misto, Paint/RPP & Selection Box ----------------------------------

document.getElementById('chk-modo-misto')?.addEventListener('change', (evento) => {
  definirModoMisto(Boolean(evento.target.checked));
});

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

// Retângulo de seleção em bloco (Select)
const btnSelect = document.getElementById('btn-selecionar-trecho');
const barraSelecao = document.getElementById('barra-selecao');
const infoSelecao = document.getElementById('selecao-info');
let modoSelecao = false;
let inicioCaixa = null;
let retanguloSelecao = null;
let intervaloSelecionado = null;

function limparSelecaoCaixa() {
  if (retanguloSelecao) {
    mapa.removeLayer(retanguloSelecao);
    retanguloSelecao = null;
  }
  inicioCaixa = null;
  intervaloSelecionado = null;
  if (barraSelecao) barraSelecao.hidden = true;
}

function alternarModoSelecao() {
  modoSelecao = !modoSelecao;
  if (btnSelect) {
    btnSelect.classList.toggle('ativo', modoSelecao);
    btnSelect.setAttribute('aria-pressed', String(modoSelecao));
  }
  if (modoSelecao) {
    mapa.dragging.disable();
    mostrarToast('Drag a rectangle over waypoints to select a section.', {
      tipo: 'info',
      duracao: 2500,
    });
  } else {
    mapa.dragging.enable();
    limparSelecaoCaixa();
  }
}

btnSelect?.addEventListener('click', alternarModoSelecao);

mapa.on('mousedown', (evento) => {
  if (!modoSelecao || evento.originalEvent?.button !== 0) return;
  inicioCaixa = evento.latlng;
  if (retanguloSelecao) mapa.removeLayer(retanguloSelecao);
  retanguloSelecao = L.rectangle([inicioCaixa, inicioCaixa], {
    color: '#0f766e',
    weight: 2,
    dashArray: '4, 4',
    fillOpacity: 0.12,
    interactive: false,
  }).addTo(mapa);
});

mapa.on('mousemove', (evento) => {
  if (!modoSelecao || !inicioCaixa || !retanguloSelecao) return;
  retanguloSelecao.setBounds(L.latLngBounds(inicioCaixa, evento.latlng));
});

mapa.on('mouseup', (evento) => {
  if (!modoSelecao || !inicioCaixa) return;
  const bounds = L.latLngBounds(inicioCaixa, evento.latlng);
  inicioCaixa = null;

  const coords = getEstado().coordenadasNiveis;
  const hits = [];
  for (let i = 0; i < coords.length; i += 1) {
    if (bounds.contains([coords[i].lat, coords[i].lng])) hits.push(i);
  }
  if (hits.length === 0) {
    limparSelecaoCaixa();
    return;
  }
  intervaloSelecionado = { min: hits[0], max: hits[hits.length - 1] };
  if (infoSelecao) {
    infoSelecao.textContent = `${intervaloSelecionado.max - intervaloSelecionado.min + 1} pts (#${intervaloSelecionado.min + 1}–#${intervaloSelecionado.max + 1})`;
  }
  if (barraSelecao) barraSelecao.hidden = false;
});

document.getElementById('btn-sel-street')?.addEventListener('click', async () => {
  if (!intervaloSelecionado) return;
  await definirModoIntervalo(intervaloSelecionado.min, intervaloSelecionado.max, 'rua');
  limparSelecaoCaixa();
});
document.getElementById('btn-sel-free')?.addEventListener('click', async () => {
  if (!intervaloSelecionado) return;
  await definirModoIntervalo(intervaloSelecionado.min, intervaloSelecionado.max, 'livre');
  limparSelecaoCaixa();
});
document.getElementById('btn-sel-pause')?.addEventListener('click', async () => {
  if (!intervaloSelecionado) return;
  await definirModoIntervalo(intervaloSelecionado.min, intervaloSelecionado.max, 'pausa');
  limparSelecaoCaixa();
});
document.getElementById('btn-sel-reverse')?.addEventListener('click', () => {
  if (!intervaloSelecionado) return;
  inverterIntervalo(intervaloSelecionado.min, intervaloSelecionado.max);
  limparSelecaoCaixa();
});
document.getElementById('btn-sel-delete')?.addEventListener('click', async () => {
  if (!intervaloSelecionado) return;
  await removerIntervalo(intervaloSelecionado.min, intervaloSelecionado.max);
  limparSelecaoCaixa();
});
document.getElementById('btn-sel-clear')?.addEventListener('click', () => {
  modoSelecao = false;
  if (btnSelect) {
    btnSelect.classList.remove('ativo');
    btnSelect.setAttribute('aria-pressed', 'false');
  }
  mapa.dragging.enable();
  limparSelecaoCaixa();
});

document.getElementById('input-fidelidade')?.addEventListener('input', (evento) => {
  const valor = Number(evento.target.value);
  if (valor === 1) definirPerfilRotaApi('trekking');
  else if (valor === 3) definirPerfilRotaApi('shortest');
  else definirPerfilRotaApi(getCampo('perfilRota'));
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

    aplicarFormaPersonalizada(forma, 'Silhueta vetorizada! Ajuste o molde no mapa.');
    definirFerramenta('forma');
    definirPainelAberto(true);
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

inscreverContadorRequisicoes(atualizarContadorApi);

const rotaCompartilhada = lerRotaDaUrl();
if (rotaCompartilhada) {
  atualizarEstado({
    nomeRota: rotaCompartilhada.nomeRota,
    perfilRota: rotaCompartilhada.perfilRota,
    perfilUi: rotaCompartilhada.perfilRota,
    coordenadasNiveis: rotaCompartilhada.coordenadasNiveis,
    segmentosRota: rotaCompartilhada.segmentosRota,
    modosTraco: rotaCompartilhada.modosTraco,
    contadorPontos: rotaCompartilhada.coordenadasNiveis.length,
  });
  const primeiro = rotaCompartilhada.coordenadasNiveis[0];
  if (primeiro) mapa.setView([primeiro.lat, primeiro.lng], 14);
  mostrarToast('Rota compartilhada carregada!', { tipo: 'sucesso', duracao: 3000 });
} else if (estadoInicial.coordenadasNiveis.length > 0) {
  mostrarToast('Progresso anterior restaurado.', { tipo: 'info', duracao: 2500 });
}
