/**
 * @file map/shape-studio.js
 * @description Coordenador do modo Shape / Auto-Fit. O polígono é apenas um
 * molde: os vértices amostrados são enviados ao motor de rotas e a resposta
 * (linha vermelha) é desenhada sobre a forma, seguindo as ruas reais.
 *
 * Fluxo:
 * 1. `calcularWaypointsDaForma` amostra até 25 pontos ao redor do molde;
 * 2. `rotearPontos` resolve a rota multi-ponto com o perfil ativo;
 * 3. `desenharRota` pinta a linha vermelha; a distância alimenta o painel;
 * 4. `usarRotaAtual` injeta a geometria no desenho oficial e destrói o molde.
 *
 * Qualquer transformação (mover, rodar, redimensionar) agenda um novo ajuste
 * com debounce; cálculos antigos são abortados por versão + AbortController.
 */

import {
  detectarAnguloMalha,
  douglasPeucker,
  fidelityMetrics,
  haversine,
  removerDuplicados,
  resample,
  sampleShapeWaypoints,
  totalLength,
} from '../core/geo.js';
import { getCampo } from '../core/state.js';
import { calcularFidelidadeMolde } from '../core/metrics.js';
import { buscarRotaLote, rotearPontos } from '../services/api.js';
import { mostrarToast } from '../ui/toast.js';
import {
  atualizarPainelForma,
  definirAlvoKm,
  destacarFormaSelecionada,
  formatarKm,
  inicializarPainelForma,
  mostrarPainelForma,
  obterAlvoKm,
  FORMAS_PAINEL,
} from '../ui/shape-panel.js';
import { importarRota } from './draw.js';
import { getMap } from './map.js';
import { carregarRuasSilencioso, obterRuasLocais } from './layers.js';
import { criarFormaTexto } from '../core/text-shape.js';
import {
  SHAPE_DEFAULT_SIZE_M,
  SHAPE_MIN_SIZE_M,
  atualizarForma,
  carregarCatalogoFormas,
  criarForma,
  getForma,
  obterDefinicaoForma,
  registrarForma,
  removerForma,
} from './shapes.js';

const ID_FORMA = 'forma-ativa';
const N_MIN = 6;
const N_MAX = 25;
const PASSO_ALVO_M = 300;
const ATRASO_AJUSTE_MS = 420;
const ALVO_MIN_KM = 0.2;
const ALVO_MAX_KM = 60;
const TAMANHO_MAX_M = 20_000;
const METROS_POR_GRAU = 111_320;

let formaId = null;
let formaNome = 'estrela';
let alvoKm = 2;
let rota = null;
let camadaRota = null;
let versao = 0;
let controlador = null;
let temporizador = null;
let estadoCalculo = 'idle';
let mensagem = '';
let aoSairDoModo = () => {};

function limitar(valor, minimo, maximo) {
  return Math.min(maximo, Math.max(minimo, valor));
}

function arredondarKm(valor) {
  return Math.round(valor * 10) / 10;
}

/**
 * Converte `latlngs` públicos da forma em pares `[lat, lng]`.
 * @param {Object|null} forma
 * @returns {Array<[number, number]>}
 */
export function paresDaForma(forma) {
  const lista = Array.isArray(forma?.latlngs) ? forma.latlngs : [];

  return lista
    .map((ponto) => [Number(ponto?.lat), Number(ponto?.lng)])
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
}

function formaFechada(forma) {
  return Boolean(forma?.shape?.closed ?? forma?.shape?.type === 'polygon');
}

/**
 * Perímetro do molde em metros (fecha o anel quando necessário).
 * @param {Object|null} forma
 * @returns {number}
 */
export function perimetroDaForma(forma) {
  const pares = paresDaForma(forma);
  if (pares.length < 2) return 0;

  return totalLength(formaFechada(forma) ? [...pares, pares[0]] : pares);
}

const N_MAX_COMPLEXO = 60;

/**
 * Amostra os waypoints preservando **vértices e cantos reais** do molde
 * (pontas de estrela, curvas de coração, quinas de letras) em vez de espaçar
 * pontos às cegas e "cortar" as pontas.
 * - Formas simples: até 25 waypoints (rápido via `/api/route-points`).
 * - Textos e formas complexas: até 60 waypoints (roteados em lote via `buscarRotaLote`).
 * Formas fechadas devolvem o primeiro ponto também no fim para fechar o laço.
 * @param {Object|null} forma
 * @returns {Array<[number, number]>}
 */
export function calcularWaypointsDaForma(forma) {
  const pares = paresDaForma(forma);
  if (pares.length < 2) return [];

  const fechada = formaFechada(forma);
  const ehTexto = String(forma?.shape?.id ?? '').startsWith('texto-');
  const maxPontos = ehTexto || pares.length > 22 ? N_MAX_COMPLEXO : N_MAX;
  let abertos = removerDuplicados(pares, 0.5);

  if (fechada && abertos.length > 3) {
    const primeiro = abertos[0];
    const ultimo = abertos[abertos.length - 1];
    if (haversine(primeiro, ultimo) <= 1) abertos = abertos.slice(0, -1);
  }

  if (abertos.length < 2) return [];

  const anel = fechada ? [...abertos, [abertos[0][0], abertos[0][1]]] : abertos;
  const perimetro = totalLength(anel);
  const orcamento = fechada ? maxPontos - 1 : maxPontos;

  let base = abertos;
  if (base.length > orcamento) {
    // Reduz suavemente mantendo os cantos mais salientes.
    const simpl = douglasPeucker(anel, Math.max(8, perimetro / (orcamento * 8)));
    base = fechada ? simpl.slice(0, -1) : simpl;
    if (base.length > orcamento) {
      base = sampleShapeWaypoints(abertos, Math.max(2, orcamento));
    }
  }

  // Se ainda há folga de waypoints, subdivide apenas arestas longas (> passo alvo)
  // para impedir que o roteador corte diagonalmente pelos lados da forma.
  const traco = fechada ? [...base, [base[0][0], base[0][1]]] : base;
  let waypoints = traco;

  if (!ehTexto && traco.length < maxPontos && perimetro > 0) {
    const passo = Math.max(PASSO_ALVO_M, perimetro / Math.max(N_MIN, maxPontos - 1));
    const subdividido = resample(traco, passo);
    if (subdividido.length <= maxPontos) {
      waypoints = subdividido;
    } else if (subdividido.length > maxPontos) {
      // Mantém os vértices originais garantidos (sem nunca perder as pontas).
      waypoints = traco;
    }
  }

  if (fechada && waypoints.length >= 2) {
    const primeiro = waypoints[0];
    const ultimo = waypoints[waypoints.length - 1];
    if (haversine(primeiro, ultimo) > 1) {
      waypoints = [...waypoints, [primeiro[0], primeiro[1]]];
    }
  }

  return removerDuplicados(waypoints, 0.5);
}

function perfilAtual() {
  return getCampo('perfilRota') === 'foot' ? 'foot' : 'bike';
}

function dimensaoFormatada(metros) {
  const valor = Number(metros);
  if (!Number.isFinite(valor) || valor <= 0) return '—';
  return valor >= 1000 ? `${formatarKm(valor / 1000)} km` : `${Math.round(valor)} m`;
}

function resumoDaForma(forma) {
  const nome = FORMAS_PAINEL[formaNome] ?? forma?.shape?.name ?? 'Shape';
  if (!forma) return nome;

  const largura = forma.size * (forma.scaleX ?? 1);
  const altura = forma.size * (forma.scaleY ?? 1);
  const rotacao = Math.round(Number(forma.rotation) || 0);

  return `${nome} · ${dimensaoFormatada(largura)} × ${dimensaoFormatada(altura)} · ${rotacao}°`;
}

function limparCamadaRota() {
  if (!camadaRota) return;
  getMap().removeLayer(camadaRota);
  camadaRota = null;
}

function desenharRota() {
  limparCamadaRota();
  if (!Array.isArray(rota) || rota.length < 2) return;

  camadaRota = L.polyline(
    rota.map(([lat, lng]) => [lat, lng]),
    {
      color: '#e53935',
      weight: 5,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
      className: 'rota-forma',
    },
  ).addTo(getMap());
}

function publicar(extra = {}) {
  const forma = formaId ? getForma(formaId) : null;
  const distanciaKm = Array.isArray(rota) ? totalLength(rota) / 1000 : null;
  const calculando = estadoCalculo === 'calculando';
  const ajustando = estadoCalculo === 'ajustando';
  const waypoints = forma && Array.isArray(rota) && rota.length >= 2 ? paresDaForma(forma) : [];
  const fidelidade =
    waypoints.length >= 2 && Array.isArray(rota) && rota.length >= 2
      ? calcularFidelidadeMolde(waypoints, rota)
      : null;

  atualizarPainelForma({
    resumo: resumoDaForma(forma),
    alvoKm,
    distanciaKm,
    fidelidade,
    status:
      extra.status ??
      (mensagem || 'Move, rotate or resize the shape: the route follows the streets as you go.'),
    podeUsar: Boolean(rota && rota.length >= 2) && estadoCalculo === 'pronto',
    calculando,
    ajustando,
  });
}

function cancelarCalculo() {
  clearTimeout(temporizador);
  temporizador = null;
  versao += 1;
  controlador?.abort();
  controlador = null;
}

function agendarAjuste(atraso = ATRASO_AJUSTE_MS) {
  clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    temporizador = null;
    void ajustarForma();
  }, atraso);
}

async function rotearWaypoints(waypoints, sinal) {
  if (!Array.isArray(waypoints) || waypoints.length < 3) return null;

  const lista = waypoints.map(([lat, lng]) => ({ lat, lng }));
  if (lista.length > N_MAX) {
    return buscarRotaLote(lista);
  }

  return rotearPontos(lista, { perfil: perfilAtual(), sinal });
}

/**
 * Recalcula a rota da forma atual e redesenha a linha vermelha.
 * @returns {Promise<Array<[number, number, number]>|null>}
 */
export async function ajustarForma() {
  const forma = formaId ? getForma(formaId) : null;
  if (!forma) return null;

  clearTimeout(temporizador);
  temporizador = null;

  const meu = ++versao;
  controlador?.abort();
  controlador = new AbortController();

  const waypoints = calcularWaypointsDaForma(forma);

  if (waypoints.length < 3) {
    estadoCalculo = 'erro';
    mensagem = 'The shape is too small to snap to streets. Increase the target distance.';
    limparCamadaRota();
    rota = null;
    publicar();
    return null;
  }

  estadoCalculo = 'calculando';
  mensagem = 'Fitting the route to the streets…';
  // A linha antiga não deve permanecer visível enquanto a nova é calculada.
  limparCamadaRota();
  rota = null;
  publicar();

  const resultado = await rotearWaypoints(waypoints, controlador.signal);
  if (meu !== versao) return null;

  if (!resultado) {
    estadoCalculo = 'erro';
    mensagem = 'Could not fit the shape to the streets. Try another location or shape.';
    limparCamadaRota();
    rota = null;
    publicar();
    mostrarToast('Could not fit the shape to the streets.', { tipo: 'erro' });
    return null;
  }

  rota = resultado;
  estadoCalculo = 'pronto';
  mensagem = 'Route fitted to the streets. Click “Use route” to keep it.';
  desenharRota();
  publicar();
  return resultado;
}

/**
 * Agenda um novo Auto-Fit (usado após criar/transformar a forma).
 * @param {number} [atraso]
 */
export function agendarAutoFit(atraso = ATRASO_AJUSTE_MS) {
  if (!formaId) return;
  agendarAjuste(atraso);
}

/**
 * Chamado no `dragstart` das alças: aborta cálculos pendentes e esconde a
 * linha vermelha. Nenhuma requisição é feita enquanto a alça está a ser movida.
 */
function iniciarTransformacao() {
  cancelarCalculo();
  limparCamadaRota();
  rota = null;
  estadoCalculo = 'ajustando';
  mensagem = 'Release the handle to recalculate the route.';
  publicar();
}

/**
 * Chamado após o `dragend` das alças: recalcula imediatamente a rota, já com
 * a geometria final do molde, cancelando qualquer pedido anterior.
 */
function finalizarTransformacao() {
  if (!formaId) return;

  cancelarCalculo();
  estadoCalculo = 'calculando';
  mensagem = 'Recalculating the route…';
  publicar();
  void ajustarForma();
}

function criarFormaNoMapa({ centro, tamanho, rotacao = 0 } = {}) {
  const mapa = getMap();
  const base = centro ?? mapa.getCenter();
  let rotacaoInicial = rotacao;
  if (rotacaoInicial === 0) {
    const ruas = obterRuasLocais();
    if (ruas.length > 0) {
      const ang = detectarAnguloMalha(ruas.map((item) => item?.coords).filter(Array.isArray));
      if (ang !== null) rotacaoInicial = ang;
    }
  }

  const forma = criarForma({
    id: ID_FORMA,
    shape: formaNome,
    center: { lat: Number(base.lat), lng: Number(base.lng) },
    size: tamanho ?? SHAPE_DEFAULT_SIZE_M,
    rotation: rotacaoInicial,
    interativa: true,
    callbacks: {
      onTransformStart: iniciarTransformacao,
      onTransformEnd: finalizarTransformacao,
      onSizeChange: () => publicar(),
      onRotationChange: () => publicar(),
      onScaleChange: () => publicar(),
    },
  });

  formaId = forma?.id ?? null;
  rota = null;
  estadoCalculo = 'idle';
  mensagem = '';
  limparCamadaRota();

  const perimetro = perimetroDaForma(getForma(formaId));
  if (perimetro > 0) {
    alvoKm = limitar(arredondarKm(perimetro / 1000), ALVO_MIN_KM, ALVO_MAX_KM);
    definirAlvoKm(alvoKm);
  }

  publicar();
  return forma;
}

/**
 * Entra no modo Shape: abre o painel e cria o molde se ainda não existir.
 */
export function abrirEstudioForma() {
  destacarFormaSelecionada(formaNome);
  mostrarPainelForma(true);

  if (!formaId || !getForma(formaId)) {
    criarFormaNoMapa();
    agendarAjuste(150);
  } else {
    publicar();
    agendarAjuste(0);
  }
}

/**
 * Sai do modo Shape e destrói molde, alças e rota de encaixe.
 */
export function fecharEstudioForma() {
  cancelarCalculo();
  limparCamadaRota();
  if (formaId) removerForma(formaId);

  formaId = null;
  rota = null;
  estadoCalculo = 'idle';
  mensagem = '';
  mostrarPainelForma(false);
  document.body.classList.remove('modo-forma');
}

/**
 * Recalcula imediatamente (ex.: troca de perfil Cycling/Walking).
 */
export function reajustarEstudioForma() {
  if (!formaId) return;
  publicar();
  agendarAjuste(0);
}

/**
 * Troca o tipo de forma mantendo centro, tamanho e rotação.
 * @param {string} nome
 */
export function selecionarForma(nome) {
  if (!FORMAS_PAINEL[nome] || nome === formaNome) return;

  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const tamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = nome;
  destacarFormaSelecionada(nome);
  criarFormaNoMapa({ centro, tamanho, rotacao });
  agendarAjuste(120);
}

/**
 * Redimensiona o molde para que o perímetro se aproxime da distância alvo.
 * @param {number} valorKm
 */
export function atualizarAlvo(valorKm) {
  const forma = formaId ? getForma(formaId) : null;
  if (!forma) return;

  const alvo = limitar(Number(valorKm), ALVO_MIN_KM, ALVO_MAX_KM);
  if (!Number.isFinite(alvo)) return;

  const perimetro = perimetroDaForma(forma);
  if (perimetro <= 1) return;

  cancelarCalculo();
  limparCamadaRota();
  rota = null;

  const tamanho = limitar(
    forma.size * ((alvo * 1000) / perimetro),
    SHAPE_MIN_SIZE_M,
    TAMANHO_MAX_M,
  );

  alvoKm = arredondarKm(alvo);
  definirAlvoKm(alvoKm);
  atualizarForma(formaId, { size: tamanho });
  estadoCalculo = 'calculando';
  mensagem = 'Resizing the shape…';
  publicar();
  agendarAjuste(120);
}

function deslocarCentro(centro, metros, azimuteGraus) {
  const rad = (azimuteGraus * Math.PI) / 180;
  const dLat = (metros * Math.cos(rad)) / METROS_POR_GRAU;
  const dLng =
    (metros * Math.sin(rad)) /
    (METROS_POR_GRAU * Math.max(0.01, Math.cos((centro.lat * Math.PI) / 180)));

  return { lat: centro.lat + dLat, lng: centro.lng + dLng };
}

/**
 * Procura um posicionamento/rotação alternativo que aproxime a rota das ruas
 * da distância alvo (e da silhueta do molde). Até 3 tentativas de roteamento.
 * @returns {Promise<boolean>}
 */
export async function procurarMelhorEncaixe() {
  const base = formaId ? getForma(formaId) : null;
  if (!base) return false;
  if (estadoCalculo === 'calculando' || estadoCalculo === 'ajustando') return false;

  clearTimeout(temporizador);
  temporizador = null;
  const rotaAnterior = Array.isArray(rota) ? rota : null;
  limparCamadaRota();
  rota = null;

  const meu = ++versao;
  controlador?.abort();
  controlador = new AbortController();
  estadoCalculo = 'calculando';
  mensagem = 'Looking for a better fit…';
  publicar();

  const ruasLocais = obterRuasLocais();
  const fontesAngulo =
    ruasLocais.length > 0
      ? ruasLocais.map((item) => item?.coords).filter(Array.isArray)
      : Array.isArray(rotaAnterior) && rotaAnterior.length >= 2
        ? [rotaAnterior]
        : [];
  const anguloMalha = detectarAnguloMalha(fontesAngulo);

  const candidatos = [
    { rotation: base.rotation, center: base.center },
    ...(anguloMalha !== null
      ? [
          { rotation: anguloMalha, center: base.center },
          { rotation: anguloMalha, center: deslocarCentro(base.center, base.size * 0.1, 45) },
        ]
      : [
          { rotation: base.rotation + 12, center: base.center },
          { rotation: base.rotation - 12, center: base.center },
        ]),
    { rotation: base.rotation + 20, center: deslocarCentro(base.center, base.size * 0.12, 225) },
    { rotation: base.rotation - 20, center: deslocarCentro(base.center, base.size * 0.12, 135) },
  ];

  let melhor = null;

  try {
    for (const candidato of candidatos) {
      if (meu !== versao) return false;

      atualizarForma(formaId, { rotation: candidato.rotation, center: candidato.center });
      const forma = getForma(formaId);
      const waypoints = calcularWaypointsDaForma(forma);
      if (waypoints.length < 3) continue;

      const resultado = await rotearWaypoints(waypoints, controlador.signal);
      if (meu !== versao) return false;
      if (!resultado) continue;

      const distancia = totalLength(resultado) / 1000;
      const desvio = fidelityMetrics(resultado, paresDaForma(forma)).mediaM;
      const score = Math.abs(distancia - alvoKm) / Math.max(alvoKm, ALVO_MIN_KM) + desvio / 800;

      if (!melhor || score < melhor.score) {
        melhor = { score, rotation: candidato.rotation, center: candidato.center, rota: resultado };
      }
    }
  } finally {
    if (meu === versao) controlador = null;
  }

  if (meu !== versao) return false;

  if (!melhor) {
    atualizarForma(formaId, { rotation: base.rotation, center: base.center });
    estadoCalculo = 'erro';
    mensagem = 'No better fit found nearby. Try moving the shape.';
    publicar();
    mostrarToast('No better fit found nearby.', { tipo: 'aviso' });
    return false;
  }

  atualizarForma(formaId, { rotation: melhor.rotation, center: melhor.center });
  rota = melhor.rota;
  estadoCalculo = 'pronto';
  mensagem = 'Better fit found. Fine-tune it with the green handles.';
  desenharRota();
  publicar();
  mostrarToast('Better fit found.', { tipo: 'sucesso', duracao: 2000 });
  return true;
}

/**
 * Incorpora a rota do Auto-Fit ao desenho oficial e destrói o molde.
 * @returns {Promise<boolean>}
 */
export async function usarRotaAtual() {
  if (!Array.isArray(rota) || rota.length < 2) {
    mostrarToast('Calculate the shape route before using it.', { tipo: 'aviso' });
    return false;
  }
  if (estadoCalculo === 'calculando' || estadoCalculo === 'ajustando') return false;

  const nome = FORMAS_PAINEL[formaNome] ?? 'shape';
  const incorporada = await importarRota(rota);
  if (!incorporada) return false;

  fecharEstudioForma();
  mostrarToast(`${nome} route added to the drawing.`, {
    tipo: 'sucesso',
    duracao: 2500,
  });
  aoSairDoModo();
  return true;
}

/**
 * Remove o molde atual e volta para o modo de pontos.
 */
export function removerFormaAtual() {
  fecharEstudioForma();
  mostrarToast('Shape removed.', { tipo: 'info', duracao: 1800 });
  aoSairDoModo();
}

/**
 * Aplica um texto curto em traço único (estilo Hershey) como molde ativo.
 * @param {string} texto
 */
export function aplicarTextoComoForma(texto) {
  const formaTexto = criarFormaTexto(texto);
  if (!formaTexto) {
    mostrarToast('Digite letras ou números válidos (A–Z, 0–9).', { tipo: 'aviso' });
    return false;
  }

  registrarForma(formaTexto.id, formaTexto);
  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const baseTamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const aspecto = Math.max(1, Number(formaTexto.aspectRatio) || 1);
  // Evita que palavras longas fiquem com 8+ km de largura atravessando rios/rodovias.
  const tamanho = limitar(
    Math.round(Math.min(baseTamanho, 2200 / aspecto)),
    SHAPE_MIN_SIZE_M,
    2000,
  );
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = formaTexto.id;
  destacarFormaSelecionada('');
  criarFormaNoMapa({ centro, tamanho, rotacao });
  agendarAjuste(120);
  mostrarToast(`Texto "${formaTexto.name}" aplicado como molde.`, {
    tipo: 'sucesso',
    duracao: 2200,
  });
  return true;
}

/**
 * Registra e ativa imediatamente uma forma personalizada (SVG importado ou
 * silhueta vetorizada) no estúdio de formas, sem cair no molde padrão `estrela`.
 * @param {Object} definicao
 * @param {string} [mensagemSucesso]
 * @returns {boolean}
 */
export function aplicarFormaPersonalizada(definicao, mensagemSucesso = '') {
  if (!definicao?.id || !Array.isArray(definicao.points) || definicao.points.length < 2) {
    return false;
  }

  registrarForma(definicao.id, definicao);
  const atual = formaId ? getForma(formaId) : null;
  const centro = atual?.center ?? getMap().getCenter();
  const tamanho = atual?.size ?? SHAPE_DEFAULT_SIZE_M;
  const rotacao = atual?.rotation ?? 0;

  cancelarCalculo();
  if (formaId) removerForma(formaId);

  formaNome = definicao.id;
  destacarFormaSelecionada('');
  criarFormaNoMapa({ centro, tamanho, rotacao });
  agendarAjuste(120);

  if (mensagemSucesso) {
    mostrarToast(mensagemSucesso, { tipo: 'sucesso', duracao: 2500 });
  }
  return true;
}

/**
 * Espelha horizontalmente o molde ativo.
 */
export function espelharFormaAtual() {
  const atual = formaId ? getForma(formaId) : null;
  const definicao = atual?.shape ?? obterDefinicaoForma(formaNome);
  if (!atual || !definicao || !Array.isArray(definicao.points)) return false;

  const espelhada = {
    ...definicao,
    id: `${definicao.id}-flip`,
    points: definicao.points.map(([x, y]) => [Math.round((1 - x) * 1000) / 1000, y]),
  };

  registrarForma(espelhada.id, espelhada);
  const { center, size, rotation } = atual;

  cancelarCalculo();
  removerForma(formaId);
  formaNome = espelhada.id;
  criarFormaNoMapa({ centro: center, tamanho: size, rotacao: rotation });
  agendarAjuste(120);
  mostrarToast('Forma espelhada horizontalmente.', { tipo: 'info', duracao: 1800 });
  return true;
}

/**
 * Alinha o molde ativo ao ângulo dominante da malha viária local em 1 clique.
 * Usa as ruas já carregadas, busca `/api/roads` silenciosamente se preciso,
 * ou infere o ângulo diretamente do traçado roteado atual.
 * @returns {Promise<number|null>} ângulo aplicado em graus, ou null se indisponível.
 */
export async function alinharFormaAGrade() {
  const atual = formaId ? getForma(formaId) : null;
  if (!atual) return null;
  if (estadoCalculo === 'calculando' || estadoCalculo === 'ajustando') return null;

  let angulo = null;
  const ruas = obterRuasLocais();
  if (ruas.length > 0) {
    angulo = detectarAnguloMalha(ruas.map((item) => item?.coords).filter(Array.isArray));
  }

  if (angulo === null && Array.isArray(rota) && rota.length >= 2) {
    angulo = detectarAnguloMalha([rota]);
  }

  if (angulo === null) {
    const carregadas = await carregarRuasSilencioso();
    if (carregadas.length > 0) {
      angulo = detectarAnguloMalha(carregadas.map((item) => item?.coords).filter(Array.isArray));
    }
  }

  if (angulo === null) {
    mostrarToast('Could not detect street grid angle here.', { tipo: 'aviso', duracao: 2200 });
    return null;
  }

  atualizarForma(formaId, { rotation: angulo });
  estadoCalculo = 'calculando';
  mensagem = `Aligned to street grid (${angulo}°). Recalculating…`;
  publicar();
  mostrarToast(`Aligned to street grid (${angulo}°).`, { tipo: 'sucesso', duracao: 2000 });
  void ajustarForma();
  return angulo;
}

/**
 * Liga o painel e as ações do estúdio de formas.
 * @param {{aoSairDoModo?:()=>void}} [opcoes]
 */
export function inicializarEstudioForma({ aoSairDoModo: aoSair } = {}) {
  if (typeof aoSair === 'function') aoSairDoModo = aoSair;

  void carregarCatalogoFormas();

  inicializarPainelForma({
    onSelecionarForma: selecionarForma,
    onAlvoChange: atualizarAlvo,
    onMelhorLocal: () => void procurarMelhorEncaixe(),
    onAlinharGrade: () => void alinharFormaAGrade(),
    onUsarRota: () => void usarRotaAtual(),
    onRemover: removerFormaAtual,
    onFechar: removerFormaAtual,
    onAplicarTexto: aplicarTextoComoForma,
    onEspelhar: espelharFormaAtual,
  });

  definirAlvoKm(obterAlvoKm());
}
