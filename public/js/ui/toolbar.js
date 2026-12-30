/**
 * @file ui/toolbar.js
 * @description Barra inferior em pílula: perfis de roteamento (Cycling/Walking/
 * Free) e ferramentas (Points/Pencil/Shape), atalhos 1–4, estado `aria-pressed`
 * e sincronização do modo de arrasto do mapa.
 *
 * Perfis e ferramentas são independentes: trocar de perfil com o modo Shape
 * ativo apenas recalcula o Auto-Fit, sem destruir o molde.
 */

import { atualizarEstado, getCampo, getEstado, inscrever } from '../core/state.js';
import { getMap } from '../map/map.js';
import { cancelarLapis, sincronizarArrasto } from '../map/pencil.js';
import { limparPrevia } from '../map/preview.js';
import { ehCampoEditavel } from '../core/utils.js';
import { t } from '../core/i18n.js';
import { mostrarToast } from './toast.js';
import { definirPerfilRotaApi } from '../services/api.js';
import { getSettings } from '../core/settings.js';
import {
  abrirEstudioForma,
  fecharEstudioForma,
  reajustarEstudioForma,
} from '../map/shape-studio.js';

const FERRAMENTAS = new Set(['mao', 'rua', 'livre', 'lapis', 'forma', 'selecionar']);
const PERFIS = new Set(['bike', 'foot', 'free', 'pause']);
const CHAVES_PERFIL = Object.freeze({
  bike: 'dock.cycling',
  foot: 'dock.walking',
  free: 'dock.free',
  pause: 'dock.pause',
});

let inicializado = false;
let ultimoPerfilRota = null;
let ferramentaAntesForma = 'rua';
let ferramentaAntesSelecionar = 'rua';
let formaAbertaComMao = false;

/**
 * Sincroniza o perfil de roteamento da API respeitando o perfil de transporte
 * (`bike`/`foot`) e o slider `Conforto ↔ Fidelidade` (`followLines` 1..3).
 * @param {'bike'|'foot'} perfilBase
 * @param {number} [followLines]
 */
export function sincronizarPerfilApi(perfilBase, followLines = getSettings().followLines) {
  const nivel = Number(followLines);
  if (nivel === 1) {
    definirPerfilRotaApi(perfilBase === 'bike' ? 'trekking' : 'hiking-beta');
  } else if (nivel === 3) {
    definirPerfilRotaApi('shortest');
  } else {
    definirPerfilRotaApi(perfilBase);
  }
}

function aplicarDom(estado) {
  document.querySelectorAll('[data-ferramenta]').forEach((botao) => {
    const ativo = botao.dataset.ferramenta === estado.ferramentaAtiva;
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  });

  document.querySelectorAll('[data-perfil]').forEach((botao) => {
    const ativo =
      botao.dataset.perfil === estado.perfilRota || botao.dataset.perfil === estado.perfilUi;
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  });

  const blocoMixLapis = document.getElementById('bloco-mix-lapis');
  if (blocoMixLapis) blocoMixLapis.hidden = estado.ferramentaAtiva !== 'lapis';

  const rotulo = document.getElementById('painel-perfil-rotulo');
  if (rotulo) {
    const chave = CHAVES_PERFIL[estado.perfilUi] ?? 'dock.walking';
    rotulo.dataset.i18n = chave;
    rotulo.textContent = t(chave);
  }
  if (estado.perfilRota !== ultimoPerfilRota) {
    ultimoPerfilRota = estado.perfilRota;
    sincronizarPerfilApi(estado.perfilRota);
  }

  const container = getMap().getContainer();
  container.classList.toggle('cursor-lapis', estado.ferramentaAtiva === 'lapis');
  container.classList.toggle('cursor-forma', estado.ferramentaAtiva === 'forma');
  container.classList.toggle('cursor-mao', estado.ferramentaAtiva === 'mao');
  container.classList.toggle('cursor-selecionar', estado.ferramentaAtiva === 'selecionar');
  const emSel = estado.ferramentaAtiva === 'selecionar';
  document.querySelectorAll('#btn-selecionar-trecho, #btn-selecionar-dock').forEach((b) => {
    b.classList.toggle('ativo', emSel);
    b.setAttribute('aria-pressed', String(emSel));
  });
  if (emSel) {
    getMap().dragging.disable();
  }
  sincronizarArrasto();
}

/**
 * @param {'mao'|'rua'|'livre'|'lapis'|'forma'|'selecionar'} ferramenta
 */
export function definirFerramenta(ferramenta) {
  if (!FERRAMENTAS.has(ferramenta)) return;
  const atual = getCampo('ferramentaAtiva');
  if (atual === ferramenta) {
    // Clicar novamente em `Forma` ou `Selecionar` fecha o modo rapidamente.
    if (ferramenta === 'forma') {
      formaAbertaComMao = false;
      definirFerramenta(ferramentaAntesForma === 'forma' ? 'rua' : ferramentaAntesForma);
    } else if (ferramenta === 'selecionar') {
      definirFerramenta(
        ferramentaAntesSelecionar === 'selecionar' ? 'rua' : ferramentaAntesSelecionar,
      );
    }
    return;
  }

  // Usar `Mão` dentro de `Forma` mantém o painel e o molde abertos para só pan/inspeção.
  if (ferramenta === 'mao' && (atual === 'forma' || formaAbertaComMao)) {
    formaAbertaComMao = true;
    atualizarEstado({ ferramentaAtiva: 'mao' }, { registrarHistorico: false });
    aplicarDom(getEstado());
    return;
  }

  if (ferramenta === 'selecionar' && atual !== 'selecionar') {
    ferramentaAntesSelecionar = atual === 'forma' ? 'rua' : atual;
    cancelarLapis();
    limparPrevia();
    atualizarEstado({ ferramentaAtiva: 'selecionar' }, { registrarHistorico: false });
    aplicarDom(getEstado());
    return;
  }

  if (ferramenta === 'forma' && atual !== 'forma') {
    if (formaAbertaComMao) {
      formaAbertaComMao = false;
      atualizarEstado({ ferramentaAtiva: 'forma' }, { registrarHistorico: false });
      aplicarDom(getEstado());
      return;
    }
    ferramentaAntesForma = atual === 'mao' ? 'mao' : 'rua';
  }

  formaAbertaComMao = false;
  cancelarLapis();
  limparPrevia();

  const alteracoes = { ferramentaAtiva: ferramenta };
  if (ferramenta === 'livre') {
    alteracoes.perfilUi = 'free';
  } else if (ferramenta === 'rua' && getCampo('perfilUi') === 'free') {
    alteracoes.perfilUi = getCampo('perfilRota') === 'bike' ? 'bike' : 'foot';
  }

  atualizarEstado(alteracoes, { registrarHistorico: false });

  if (ferramenta === 'forma') abrirEstudioForma();
  else fecharEstudioForma();

  aplicarDom(getEstado());
}

/**
 * Troca o perfil de roteamento. Com o modo Shape ativo, recalcula o Auto-Fit
 * usando o novo perfil (Free mantém o último perfil roteável).
 * @param {'bike'|'foot'|'free'} perfil
 */
export function definirPerfil(perfil) {
  if (!PERFIS.has(perfil)) return;

  const emForma = getCampo('ferramentaAtiva') === 'forma';
  const perfilAnterior = getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
  const perfilRota = perfil === 'foot' ? 'foot' : perfil === 'bike' ? 'bike' : perfilAnterior;

  const alteracoes = { perfilUi: perfil, perfilRota };

  if (!emForma) {
    // Perfis são independentes da ferramenta: Free mantém Points ativo, mas
    // desenha sem rotear. Sair do lápis exige cancelar o gesto pendente.
    if (getCampo('ferramentaAtiva') === 'lapis') {
      cancelarLapis();
      limparPrevia();
    }
    alteracoes.ferramentaAtiva = 'rua';
  }

  atualizarEstado(alteracoes, { registrarHistorico: false });

  if (emForma) reajustarEstudioForma();

  aplicarDom(getEstado());
}

export function alternarModoPausa() {
  const emPausa = getCampo('perfilUi') === 'pause';
  const destino = emPausa ? getCampo('perfilRota') : 'pause';
  definirPerfil(destino);
  mostrarToast(emPausa ? t('toast.pause_off') : t('toast.pause_on'), {
    tipo: 'info',
    duracao: 2200,
  });
}

export function inicializarToolbar() {
  if (inicializado) return;
  inicializado = true;

  document.querySelectorAll('[data-ferramenta]').forEach((botao) => {
    botao.addEventListener('click', () => definirFerramenta(botao.dataset.ferramenta));
  });

  document.querySelectorAll('[data-perfil]').forEach((botao) => {
    botao.addEventListener('click', () => definirPerfil(botao.dataset.perfil));
  });

  window.addEventListener('keydown', (evento) => {
    if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
    if (ehCampoEditavel(evento.target)) return;

    if (evento.key.toLowerCase() === 'h') definirFerramenta('mao');
    if (evento.key === '1') definirFerramenta('rua');
    if (evento.key === '2') definirFerramenta('livre');
    if (evento.key === '3') definirFerramenta('lapis');
    if (evento.key === '4') definirFerramenta('forma');
    if (evento.key.toLowerCase() === 'p') alternarModoPausa();
    if (evento.key === 'Escape' && (getCampo('ferramentaAtiva') === 'forma' || formaAbertaComMao)) {
      const temModalAberto =
        document.querySelector(
          '#modal-descoberta:not([hidden]), #modal-settings:not([hidden]), #menu-exportar:not([hidden]), #menu-comandos:not([hidden]), #popover-estilos-mapa:not([hidden]), #popover-idioma:not([hidden])',
        ) !== null;
      if (!temModalAberto) {
        formaAbertaComMao = false;
        fecharEstudioForma();
        const destino = ferramentaAntesForma === 'forma' ? 'rua' : ferramentaAntesForma;
        atualizarEstado({ ferramentaAtiva: destino }, { registrarHistorico: false });
        aplicarDom(getEstado());
      }
    }
  });

  inscrever(aplicarDom);
}
