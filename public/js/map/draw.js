/**
 * @file map/draw.js
 * @description Operações de desenho/roteamento. Toda mutação é transacional:
 * o estado é clonado, validado e só então commitado (com snapshot para undo).
 * Nenhum handler assíncrono pode deixar `carregando` preso — todos usam
 * try/catch/finally.
 */

import { commitEstado, desfazerUltimo, getEstado, refazerUltimo } from '../core/state.js';
import { buscarRota, buscarRotaLote, obterPontoRua } from '../services/api.js';
import { calcularDistanciaTotal, distanciaMetros } from './distance.js';
import { getMap } from './map.js';
import { obterSnapRecente } from './preview.js';
import { redesenhar } from './render.js';
import { definirStatus } from '../ui/stats.js';
import { mostrarToast } from '../ui/toast.js';

let ocupado = false;
const filaPontos = [];
let drenandoFila = false;

export function estaOcupado() {
  return ocupado;
}

function removerCamadaSegura(camada) {
  if (!camada) return;
  try {
    getMap().removeLayer(camada);
  } catch {
    // Em testes sem instância de mapa ativa, ignora remoção visual.
  }
}

function limparFilaPendente() {
  while (filaPontos.length > 0) {
    const item = filaPontos.shift();
    removerCamadaSegura(item.markerTmp);
    removerCamadaSegura(item.lineTmp);
  }
}

function criarCamadasOtimistas(clicado, modoLivre) {
  if (typeof globalThis.L === 'undefined') return { markerTmp: null, lineTmp: null };

  try {
    const mapa = getMap();
    const estado = getEstado();
    const ultimoFila = filaPontos[filaPontos.length - 1]?.clicado ?? null;
    const ultimoEstado =
      estado.coordenadasNiveis.length > 0
        ? estado.coordenadasNiveis[estado.coordenadasNiveis.length - 1]
        : null;
    const origem = ultimoFila ?? ultimoEstado;

    const lineTmp = origem
      ? L.polyline(
          [
            [origem.lat, origem.lng],
            [clicado.lat, clicado.lng],
          ],
          {
            color: modoLivre ? '#121716' : '#d9382e',
            weight: 3,
            opacity: 0.5,
            dashArray: '6, 6',
            interactive: false,
            className: 'linha-otimista',
          },
        ).addTo(mapa)
      : null;

    const markerTmp = L.marker([clicado.lat, clicado.lng], {
      icon: L.divIcon({
        className: modoLivre
          ? 'marcador-custom marcador-livre marcador-pendente'
          : 'marcador-custom marcador-pendente',
        iconSize: [12, 12],
        iconAnchor: [6, 6],
      }),
      interactive: false,
      keyboard: false,
    }).addTo(mapa);

    return { markerTmp, lineTmp };
  } catch {
    return { markerTmp: null, lineTmp: null };
  }
}

async function resolverSnap(clicado) {
  const recente = obterSnapRecente(clicado);
  if (recente) return recente;
  return obterPontoRua(clicado);
}

function iniciar(mensagem) {
  if (ocupado) return false;
  ocupado = true;
  definirStatus(mensagem, { ocupado: true });
  return true;
}

function finalizar() {
  ocupado = false;
  definirStatus('');
}

function normalizarLatLng(latlng) {
  const lat = Number(latlng?.lat);
  const lng = Number(latlng?.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function comMetricas(estado) {
  estado.distanciaTotal = calcularDistanciaTotal(estado.segmentosRota) / 1000;
  estado.contadorPontos = estado.coordenadasNiveis.length;
  return estado;
}

function aplicar(estado) {
  return commitEstado(comMetricas(estado));
}

/**
 * Adiciona um ponto ao final da rota.
 * @param {{lat:number,lng:number}} latlng
 * @param {boolean} [modoLivre=false]
 * @returns {Promise<boolean>}
 */
export async function adicionarPonto(latlng, modoLivre = false) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado) return false;
  if (!iniciar(modoLivre ? 'Adicionando ponto livre...' : 'Calculando rota...')) {
    return false;
  }

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;

    if (coordenadas.length === 0) {
      let inicial = clicado;

      if (!modoLivre) {
        const snap = await resolverSnap(clicado);
        if (!snap) {
          mostrarToast('Não foi possível encaixar o ponto em uma via próxima.', {
            tipo: 'erro',
          });
          return false;
        }
        inicial = snap;
      }

      coordenadas.push(inicial);
      estado.segmentosRota.push([[inicial.lat, inicial.lng]]);
      estado.modosTraco.push(modoLivre ? 'livre' : 'rua');
      aplicar(estado);
      return true;
    }

    const anterior = coordenadas[coordenadas.length - 1];
    const trecho = await buscarRota(anterior, clicado, { modoLivre });

    if (!trecho) {
      mostrarToast('Não foi possível calcular o trecho. Tente novamente.', {
        tipo: 'erro',
      });
      return false;
    }

    let destino = clicado;
    if (!modoLivre) {
      const ultimo = trecho[trecho.length - 1];
      destino = { lat: ultimo[0], lng: ultimo[1] };
      trecho[0] = [anterior.lat, anterior.lng];
    }

    coordenadas.push(destino);
    estado.segmentosRota.push(trecho);
    estado.modosTraco.push(modoLivre ? 'livre' : 'rua');
    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao adicionar ponto:', erro);
    mostrarToast('Erro inesperado ao adicionar o ponto.', { tipo: 'erro' });
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Insere um ponto no meio de um trecho existente (botão direito na linha).
 * As duas metades são calculadas ANTES de mutar o estado; se qualquer uma falhar,
 * nada é alterado. Funciona inclusive no último trecho.
 * @param {number} indice - índice do trecho (1..n-1)
 * @param {{lat:number,lng:number}} latlng
 * @returns {Promise<boolean>}
 */
export async function aoInserirPonto(indice, latlng) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado) return false;
  if (!iniciar('Inserindo ponto no trecho...')) return false;

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;
    const modos = estado.modosTraco;

    if (!Number.isInteger(indice) || indice < 1 || indice >= coordenadas.length) {
      return false;
    }

    const modo = modos[indice] === 'livre' ? 'livre' : 'rua';
    const anterior = coordenadas[indice - 1];
    const proximo = coordenadas[indice];

    const trechoAnterior = await buscarRota(anterior, clicado, {
      modoLivre: modo === 'livre',
    });
    if (!trechoAnterior) {
      mostrarToast('Não foi possível calcular o trecho anterior.', { tipo: 'erro' });
      return false;
    }

    let novoPonto = clicado;
    if (modo === 'rua') {
      const ultimo = trechoAnterior[trechoAnterior.length - 1];
      novoPonto = { lat: ultimo[0], lng: ultimo[1] };
      trechoAnterior[0] = [anterior.lat, anterior.lng];
    }

    const trechoProximo = await buscarRota(novoPonto, proximo, {
      modoLivre: modo === 'livre',
    });
    if (!trechoProximo) {
      mostrarToast('Não foi possível recalcular o trecho seguinte.', { tipo: 'erro' });
      return false;
    }
    if (modo === 'rua') {
      trechoProximo[0] = [novoPonto.lat, novoPonto.lng];
    }

    coordenadas.splice(indice, 0, novoPonto);
    estado.segmentosRota.splice(indice, 0, trechoAnterior);
    modos.splice(indice, 0, modo);
    estado.segmentosRota[indice + 1] = trechoProximo;

    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao inserir ponto:', erro);
    mostrarToast('Erro inesperado ao inserir o ponto.', { tipo: 'erro' });
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Reposiciona um marcador, re-roteando os trechos vizinhos.
 * @param {number} indice
 * @param {{lat:number,lng:number}} latlng
 * @returns {Promise<boolean>}
 */
export async function aoArrastarPonto(indice, latlng) {
  const alvo = normalizarLatLng(latlng);
  if (!alvo) return false;
  if (!iniciar('Reposicionando ponto...')) return false;

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;
    const modos = estado.modosTraco;

    if (!Number.isInteger(indice) || indice < 0 || indice >= coordenadas.length) {
      return false;
    }

    const modo = modos[indice] === 'livre' ? 'livre' : 'rua';
    let novaPosicao = alvo;

    if (modo === 'rua') {
      const snap = await resolverSnap(alvo);
      if (!snap) {
        mostrarToast('Não foi possível encaixar o ponto em uma via.', { tipo: 'erro' });
        redesenhar(getEstado());
        return false;
      }
      novaPosicao = snap;
    }

    let trechoAnterior = null;
    if (indice > 0) {
      trechoAnterior = await buscarRota(coordenadas[indice - 1], novaPosicao, {
        modoLivre: modo === 'livre',
      });
      if (!trechoAnterior) {
        mostrarToast('Não foi possível recalcular o trecho anterior.', { tipo: 'erro' });
        redesenhar(getEstado());
        return false;
      }
      if (modo === 'rua') {
        trechoAnterior[0] = [coordenadas[indice - 1].lat, coordenadas[indice - 1].lng];
      }
    }

    let trechoProximo = null;
    if (indice < coordenadas.length - 1) {
      const modoProximo = modos[indice + 1] === 'livre' ? 'livre' : 'rua';
      trechoProximo = await buscarRota(novaPosicao, coordenadas[indice + 1], {
        modoLivre: modoProximo === 'livre',
      });
      if (!trechoProximo) {
        mostrarToast('Não foi possível recalcular o trecho seguinte.', { tipo: 'erro' });
        redesenhar(getEstado());
        return false;
      }
      if (modoProximo === 'rua') {
        trechoProximo[0] = [novaPosicao.lat, novaPosicao.lng];
      }
    }

    coordenadas[indice] = novaPosicao;
    if (indice === 0) {
      estado.segmentosRota[0] = [[novaPosicao.lat, novaPosicao.lng]];
    } else {
      estado.segmentosRota[indice] = trechoAnterior;
    }
    if (trechoProximo) estado.segmentosRota[indice + 1] = trechoProximo;

    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao arrastar ponto:', erro);
    mostrarToast('Erro inesperado ao mover o ponto.', { tipo: 'erro' });
    redesenhar(getEstado());
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Projeta os pontos estratégicos nos índices da rota consolidada, mantendo
 * monotonicidade (um desenho com laço nunca "volta" no índice).
 * @param {Array<{lat:number,lng:number}>} pontos
 * @param {Array<[number,number,number]>} rota
 * @returns {number[]}
 */
function projetarIndices(pontos, rota) {
  const indices = [0];
  const maxIdx = rota.length - 1;
  const passoMedio = Math.max(40, Math.ceil((rota.length / Math.max(1, pontos.length - 1)) * 3));
  const janela = Math.min(800, Math.max(120, passoMedio));
  let indiceAtual = 0;

  for (let i = 1; i < pontos.length - 1; i += 1) {
    const alvo = pontos[i];
    let melhorIndice = indiceAtual;
    let melhorDistancia = Infinity;
    const limite = Math.min(indiceAtual + janela, maxIdx);

    for (let j = indiceAtual + 1; j < limite; j += 1) {
      const distancia = distanciaMetros([alvo.lat, alvo.lng], [rota[j][0], rota[j][1]]);
      if (distancia < melhorDistancia) {
        melhorDistancia = distancia;
        melhorIndice = j;
        if (distancia < 10) break;
      }
    }

    if (melhorIndice > indiceAtual) {
      indices.push(melhorIndice);
      indiceAtual = melhorIndice;
    }
  }

  indices.push(maxIdx);
  return indices;
}

/**
 * Processa o traço do lápis: snap do primeiro ponto, roteamento em lote e
 * divisão da geometria em trechos por projeção.
 * @param {Array<{lat:number,lng:number}>} pontosBrutos
 * @param {boolean} [modoLivre=false]
 * @returns {Promise<boolean>}
 */
export async function processarLoteLapis(pontosBrutos, modoLivre = false) {
  if (!Array.isArray(pontosBrutos) || pontosBrutos.length < 2) return false;
  if (!iniciar('Processando desenho...')) return false;

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;
    const pontosFiltrados = pontosBrutos.map(normalizarLatLng).filter((ponto) => ponto !== null);

    if (pontosFiltrados.length < 2) return false;

    if (coordenadas.length > 0) {
      pontosFiltrados.unshift(coordenadas[coordenadas.length - 1]);
    } else {
      let inicial = pontosFiltrados[0];
      if (!modoLivre) {
        const snap = await resolverSnap(inicial);
        if (snap) inicial = snap;
      }
      coordenadas.push(inicial);
      estado.segmentosRota.push([[inicial.lat, inicial.lng]]);
      estado.modosTraco.push(modoLivre ? 'livre' : 'rua');
    }

    if (modoLivre) {
      for (let i = 1; i < pontosFiltrados.length; i += 1) {
        const anterior = pontosFiltrados[i - 1];
        const atual = pontosFiltrados[i];
        coordenadas.push(atual);
        estado.segmentosRota.push([
          [anterior.lat, anterior.lng],
          [atual.lat, atual.lng],
        ]);
        estado.modosTraco.push('livre');
      }
    } else {
      const rota = await buscarRotaLote(pontosFiltrados);
      if (!rota) {
        mostrarToast('O desenho é muito grande ou o servidor está ocupado. Tente partes menores.', {
          tipo: 'erro',
        });
        return false;
      }

      const indices = projetarIndices(pontosFiltrados, rota);
      let adicionados = 0;

      for (let i = 0; i < indices.length - 1; i += 1) {
        const inicio = indices[i];
        const fim = indices[i + 1];
        if (fim <= inicio) continue;

        const trecho = rota.slice(inicio, fim + 1);
        const destino = trecho[trecho.length - 1];

        coordenadas.push({ lat: destino[0], lng: destino[1] });
        estado.segmentosRota.push(trecho);
        estado.modosTraco.push('rua');
        adicionados += 1;
      }

      if (adicionados === 0) {
        mostrarToast('Não foi possível encaixar o desenho nas ruas.', { tipo: 'erro' });
        return false;
      }
    }

    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao processar lote do lápis:', erro);
    mostrarToast('Erro inesperado ao processar o desenho.', { tipo: 'erro' });
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Incorpora uma geometria já roteada (ex.: Auto-Fit da forma) ao desenho
 * oficial. Não re-roteia o laço: apenas conecta o traçado existente ao início
 * da rota com um trecho de rua, quando necessário.
 * @param {Array<[number,number]|{lat:number,lng:number}>} pontos
 * @returns {Promise<boolean>}
 */
export async function importarRota(pontos) {
  if (!Array.isArray(pontos)) return false;

  const normalizados = pontos
    .map((ponto) =>
      Array.isArray(ponto)
        ? normalizarLatLng({ lat: ponto[0], lng: ponto[1] })
        : normalizarLatLng(ponto),
    )
    .filter((ponto) => ponto !== null);

  if (normalizados.length < 2) return false;
  if (!iniciar('Incorporando rota da forma...')) return false;

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;
    const rota = normalizados.map((ponto) => [ponto.lat, ponto.lng]);
    const inicio = normalizados[0];
    const fim = normalizados[normalizados.length - 1];

    if (coordenadas.length === 0) {
      coordenadas.push(inicio);
      estado.segmentosRota.push([[inicio.lat, inicio.lng]]);
      estado.modosTraco.push('rua');

      coordenadas.push(fim);
      estado.segmentosRota.push(rota);
      estado.modosTraco.push('rua');

      aplicar(estado);
      return true;
    }

    const ultimo = coordenadas[coordenadas.length - 1];
    const conexao = await buscarRota(ultimo, inicio, { modoLivre: false });

    if (!conexao) {
      mostrarToast('Não foi possível ligar o desenho atual à rota da forma.', {
        tipo: 'erro',
      });
      return false;
    }

    conexao[0] = [ultimo.lat, ultimo.lng];

    coordenadas.push(fim);
    estado.segmentosRota.push(conexao.concat(rota.slice(1)));
    estado.modosTraco.push('rua');

    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao incorporar rota da forma:', erro);
    mostrarToast('Erro inesperado ao incorporar a rota da forma.', { tipo: 'erro' });
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Enfileira cliques em `Points`/`Free` com feedback otimista imediato
 * (marcador + linha tracejada provisória) e drenagem sequencial em fila FIFO.
 * Evita que cliques rápidos sejam descartados por `ocupado`.
 * @param {{lat:number,lng:number}} latlng
 * @param {boolean} [modoLivre=false]
 * @returns {Promise<boolean>}
 */
export async function enfileirarPonto(latlng, modoLivre = false) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado) return false;

  const { markerTmp, lineTmp } = criarCamadasOtimistas(clicado, modoLivre);
  const item = { clicado, modoLivre, markerTmp, lineTmp };
  filaPontos.push(item);

  if (drenandoFila) return true;
  drenandoFila = true;

  let ultimoResultado = true;
  try {
    while (filaPontos.length > 0) {
      const atual = filaPontos[0];
      // Se outra operação longa (drag/lápis) estiver em curso, interrompe sem perder camadas.
      if (ocupado) break;

      filaPontos.shift();
      try {
        ultimoResultado = await adicionarPonto(atual.clicado, atual.modoLivre);
      } finally {
        removerCamadaSegura(atual.markerTmp);
        removerCamadaSegura(atual.lineTmp);
      }
    }
  } finally {
    drenandoFila = false;
  }

  return ultimoResultado;
}

/**
 * Apaga a rota, mantendo a possibilidade de desfazer (Ctrl+Z).
 * @returns {boolean}
 */
export function limparTudo() {
  limparFilaPendente();
  if (ocupado) return false;

  const estado = getEstado();
  if (estado.coordenadasNiveis.length === 0) return false;

  estado.coordenadasNiveis = [];
  estado.segmentosRota = [];
  estado.modosTraco = [];
  estado.distanciaTotal = 0;
  estado.contadorPontos = 0;
  aplicar(estado);
  return true;
}

/**
 * @returns {Object|null} estado restaurado ou null.
 */
export function desfazer() {
  limparFilaPendente();
  if (ocupado) return null;
  return desfazerUltimo();
}

/**
 * @returns {Object|null} estado refeito ou null.
 */
export function refazer() {
  limparFilaPendente();
  if (ocupado) return null;
  return refazerUltimo();
}

/**
 * Inverte o sentido de toda a rota (útil para evitar subidas ou contramão).
 * @returns {boolean}
 */
export function inverterRota() {
  if (ocupado) return false;
  const estado = getEstado();
  if (estado.coordenadasNiveis.length < 2) return false;

  const coordsRev = estado.coordenadasNiveis.slice().reverse();
  const segsOrig = estado.segmentosRota.slice(1).reverse();
  const modosOrig = estado.modosTraco.slice(1).reverse();

  estado.coordenadasNiveis = coordsRev;
  estado.segmentosRota = [
    [[coordsRev[0].lat, coordsRev[0].lng]],
    ...segsOrig.map((seg) => (Array.isArray(seg) ? seg.slice().reverse() : [])),
  ];
  estado.modosTraco = ['rua', ...modosOrig];
  aplicar(estado);
  return true;
}

/**
 * Remove apenas o último waypoint adicionado (com suporte a Undo/Redo).
 * @returns {boolean}
 */
export function removerUltimoPonto() {
  if (ocupado) return false;
  const estado = getEstado();
  if (estado.coordenadasNiveis.length === 0) return false;

  estado.coordenadasNiveis.pop();
  estado.segmentosRota.pop();
  estado.modosTraco.pop();
  aplicar(estado);
  return true;
}

/**
 * Fecha o desenho ligando o último ponto ao primeiro (rua ou linha reta).
 * @param {boolean} [modoLivre=false]
 * @returns {Promise<boolean>}
 */
export async function fecharLoop(modoLivre = false) {
  if (ocupado) return false;
  const estado = getEstado();
  if (estado.coordenadasNiveis.length < 2) return false;

  const primeiro = estado.coordenadasNiveis[0];
  return adicionarPonto({ lat: primeiro.lat, lng: primeiro.lng }, modoLivre);
}
