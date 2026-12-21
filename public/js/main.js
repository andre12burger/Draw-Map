/**
 * @file main.js
 * @description Ponto de entrada do frontend. Inicializa estado, mapa, handlers,
 * ferramentas de UI e atalhos globais na ordem correta.
 */

import {
  atualizarEstado,
  getCampo,
  getEstado,
  inicializarEstado,
  inscrever,
} from './core/state.js';
import { gerarLinkCompartilhavel, lerRotaDaUrl } from './core/share.js';
import { getMap } from './map/map.js';
import { atualizarEstilos, configurarHandlers, redesenhar } from './map/render.js';
import {
  adicionarPonto,
  aoArrastarPonto,
  aoInserirPonto,
  desfazer,
  estaOcupado,
  limparTudo,
  refazer,
} from './map/draw.js';
import { inicializarPencil } from './map/pencil.js';
import { inicializarEstudioForma } from './map/shape-studio.js';
import {
  definirOpacidade,
  inicializarImagemReferencia,
  mostrarImagem,
  removerImagem,
} from './map/image-overlay.js';
import { inicializarPreview } from './map/preview.js';
import { definirFerramenta, inicializarToolbar } from './ui/toolbar.js';
import { inicializarBusca } from './ui/search.js';
import { inicializarExportacao } from './export/gpx.js';
import { inscreverContadorRequisicoes } from './services/api.js';
import { atualizarContadorApi } from './ui/stats.js';
import { configurarTratamentoGlobal, mostrarToast } from './ui/toast.js';
import { ehCampoEditavel } from './core/utils.js';

configurarTratamentoGlobal();

const estadoInicial = inicializarEstado();
const mapa = getMap();

configurarHandlers({
  arrastarPonto: aoArrastarPonto,
  inserirPonto: aoInserirPonto,
});

// O observer redesenha sempre que o estado muda (clique, drag, undo, clear).
inscrever((estado) => redesenhar(estado));

mapa.on('zoomend', atualizarEstilos);

mapa.on('click', async (evento) => {
  const ferramenta = getCampo('ferramentaAtiva');
  if (ferramenta === 'lapis' || ferramenta === 'forma') return;

  if (estaOcupado()) {
    mostrarToast('Aguarde o cálculo anterior terminar.', { tipo: 'aviso', duracao: 2000 });
    return;
  }

  const modoLivre =
    Boolean(evento.originalEvent?.shiftKey) ||
    ferramenta === 'livre' ||
    getCampo('perfilUi') === 'free';

  await adicionarPonto(evento.latlng, modoLivre);
});

document.getElementById('btn-limpar')?.addEventListener('click', () => {
  if (limparTudo()) {
    mostrarToast('Desenho apagado. Use Ctrl+Z para desfazer.', { tipo: 'info' });
  } else if (!estaOcupado()) {
    mostrarToast('Não há nada para apagar.', { tipo: 'aviso', duracao: 2000 });
  }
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
inicializarToolbar();
inicializarBusca();
inicializarPencil();
inicializarPreview();
inicializarExportacao();
inicializarImagemReferencia();

// --- Imagem de referência ----------------------------------------------------

let urlImagemReferencia = null;

const controloOpacidade = document.getElementById('controlo-opacidade');
const inputOpacidade = document.getElementById('input-opacidade');
const inputImagem = document.getElementById('input-imagem');

document.getElementById('btn-imagem')?.addEventListener('click', () => inputImagem?.click());

inputImagem?.addEventListener('change', () => {
  const arquivo = inputImagem.files?.[0];
  if (!arquivo) return;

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

document.getElementById('btn-compartilhar')?.addEventListener('click', async () => {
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
});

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
