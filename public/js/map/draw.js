/**
 * @file map/draw.js
 * @description Operações de desenho/roteamento. Toda mutação é transacional:
 * o estado é clonado, validado e só então commitado (com snapshot para undo).
 * Nenhum handler assíncrono pode deixar `carregando` preso — todos usam
 * try/catch/finally.
 */

import { commitEstado, desfazerUltimo, getEstado, refazerUltimo } from '../core/state.js';
import { buscarRota, buscarRotaLote, obterPerfilRotaApi, obterPontoRua } from '../services/api.js';
import { calcularDistanciaTotal, distanciaMetros } from './distance.js';
import { simplificarRuidoSegmentos } from '../core/metrics.js';
import { transformarCoord } from '../core/selection.js';
import { rotearLocalSeCoberto } from './layers.js';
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
  estado.distanciaTotal = calcularDistanciaTotal(estado.segmentosRota, estado.modosTraco) / 1000;
  estado.contadorPontos = estado.coordenadasNiveis.length;
  return estado;
}

function aplicar(estado) {
  return commitEstado(comMetricas(estado));
}

async function calcularTrecho(origem, destino, { modoLivre = false, perfilRota = 'foot' } = {}) {
  if (!modoLivre && obterPerfilRotaApi() === 'shortest' && perfilRota !== 'bike') {
    const local = rotearLocalSeCoberto([origem, destino]);
    if (local) return local;
  }
  return buscarRota(origem, destino, { modoLivre });
}

function normalizarPontoXY(ponto) {
  if (Array.isArray(ponto)) return normalizarLatLng({ lat: ponto[0], lng: ponto[1] });
  return normalizarLatLng(ponto);
}

/**
 * Projeta âncoras estruturais (quinas de formas/letras) sobre `rotaPts` de
 * forma monotônica, ignorando pontos distantes (>120 m) ou duplicados (<12 m).
 * @param {Array<[number,number]>} rotaPts
 * @param {Array<[number,number]|{lat:number,lng:number}>|null} ancoras
 * @returns {number[]}
 */
function projetarIndicesAncoras(rotaPts, ancoras) {
  const n = Array.isArray(rotaPts) ? rotaPts.length : 0;
  if (n < 2) return [];
  if (!Array.isArray(ancoras) || ancoras.length < 3 || n < 3) return [0, n - 1];

  const validas = ancoras.map(normalizarPontoXY).filter((p) => p !== null);
  if (validas.length < 3) return [0, n - 1];

  const indices = [0];
  let cursor = 0;
  const maxDistM = 120;
  const minPassoM = 12;

  for (let i = 1; i < validas.length - 1; i += 1) {
    const alvo = validas[i];
    const restantes = Math.max(1, validas.length - 1 - i);
    const passo = Math.ceil(((n - 1 - cursor) / restantes) * 3);
    const limite = Math.min(n - 2, cursor + Math.max(150, passo));
    let melhorIdx = -1;
    let melhorDist = maxDistM;

    for (let j = cursor + 1; j <= limite; j += 1) {
      const d = distanciaMetros([alvo.lat, alvo.lng], rotaPts[j]);
      if (d <= melhorDist) {
        melhorDist = d;
        melhorIdx = j;
        if (d < 8) break;
      }
    }

    if (melhorIdx > cursor && distanciaMetros(rotaPts[cursor], rotaPts[melhorIdx]) >= minPassoM) {
      indices.push(melhorIdx);
      cursor = melhorIdx;
    }
  }

  const ultimoIdx = n - 1;
  if (
    indices.length > 1 &&
    distanciaMetros(rotaPts[indices[indices.length - 1]], rotaPts[ultimoIdx]) < minPassoM
  ) {
    indices[indices.length - 1] = ultimoIdx;
  } else {
    indices.push(ultimoIdx);
  }
  return indices;
}

/**
 * Adiciona um ponto ao final da rota.
 * @param {{lat:number,lng:number}} latlng
 * @param {boolean} [modoLivre=false]
 * @param {{modoTraco?:'rua'|'livre'|'pausa'|null}} [opcoes]
 * @returns {Promise<boolean>}
 */
export async function adicionarPonto(latlng, modoLivre = false, opcoes = {}) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado) return false;
  const modo = opcoes?.modoTraco ?? (modoLivre ? 'livre' : 'rua');
  const semRoteamento = modo !== 'rua';
  if (
    !iniciar(
      modo === 'pausa'
        ? 'Adicionando pausa...'
        : semRoteamento
          ? 'Adicionando ponto livre...'
          : 'Calculando rota...',
    )
  ) {
    return false;
  }

  try {
    const estado = getEstado();
    const coordenadas = estado.coordenadasNiveis;

    if (coordenadas.length === 0) {
      let inicial = clicado;

      if (!semRoteamento) {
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
      estado.modosTraco.push(modo);
      aplicar(estado);
      return true;
    }

    const anterior = coordenadas[coordenadas.length - 1];
    const alvo = !semRoteamento ? (obterSnapRecente(clicado) ?? clicado) : clicado;
    const trecho = await calcularTrecho(anterior, alvo, {
      modoLivre: semRoteamento,
      perfilRota: estado.perfilRota,
    });

    if (!trecho) {
      mostrarToast('Não foi possível calcular o trecho. Tente novamente.', {
        tipo: 'erro',
      });
      return false;
    }

    let destino = alvo;
    if (!semRoteamento) {
      const ultimo = trecho[trecho.length - 1];
      destino = { lat: ultimo[0], lng: ultimo[1] };
      trecho[0] = [anterior.lat, anterior.lng];
    }

    coordenadas.push(destino);
    estado.segmentosRota.push(trecho);
    estado.modosTraco.push(modo);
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
 * Insere um ponto exatamente sobre a geometria existente de um trecho, sem
 * re-rotear e sem desviar a rota atual (0 chamadas HTTP).
 * @param {number} indice - índice do trecho (1..n-1)
 * @param {{lat:number,lng:number}} latlng
 * @returns {boolean}
 */
export function inserirPontoNaLinha(indice, latlng) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado || ocupado) return false;

  const estado = getEstado();
  const coordenadas = estado.coordenadasNiveis;
  const modos = estado.modosTraco;

  if (!Number.isInteger(indice) || indice < 1 || indice >= coordenadas.length) {
    return false;
  }

  const seg = estado.segmentosRota[indice];
  if (!Array.isArray(seg) || seg.length < 2) return false;

  const mLat = 111_320;
  const mLng = 111_320 * Math.cos((clicado.lat * Math.PI) / 180);
  let melhorJ = 1;
  let melhorU = 0;
  let melhorD2 = Infinity;

  for (let j = 1; j < seg.length; j += 1) {
    const a = seg[j - 1];
    const b = seg[j];
    const ax = (a[1] - clicado.lng) * mLng;
    const ay = (a[0] - clicado.lat) * mLat;
    const bx = (b[1] - clicado.lng) * mLng;
    const by = (b[0] - clicado.lat) * mLat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 <= 1e-9 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const px = ax + u * dx;
    const py = ay + u * dy;
    const d2 = px * px + py * py;
    if (d2 < melhorD2) {
      melhorD2 = d2;
      melhorJ = j;
      melhorU = u;
    }
  }

  const a = seg[melhorJ - 1];
  const b = seg[melhorJ];
  const projLat = a[0] + (b[0] - a[0]) * melhorU;
  const projLng = a[1] + (b[1] - a[1]) * melhorU;
  const temZ = a.length >= 3 || b.length >= 3;
  const pontoProj = temZ
    ? [
        projLat,
        projLng,
        (Number(a[2]) || 0) + ((Number(b[2]) || 0) - (Number(a[2]) || 0)) * melhorU,
      ]
    : [projLat, projLng];

  const segAntes = seg.slice(0, melhorJ).map((pt) => [...pt]);
  if (segAntes.length < 2 || distanciaMetros(segAntes[segAntes.length - 1], pontoProj) >= 0.2) {
    segAntes.push([...pontoProj]);
  }

  const segDepois = seg.slice(melhorJ).map((pt) => [...pt]);
  if (segDepois.length < 2 || distanciaMetros(pontoProj, segDepois[0]) >= 0.2) {
    segDepois.unshift([...pontoProj]);
  }

  const modo = modos[indice] === 'pausa' ? 'pausa' : modos[indice] === 'livre' ? 'livre' : 'rua';
  const novoPonto = { lat: projLat, lng: projLng };

  coordenadas.splice(indice, 0, novoPonto);
  estado.segmentosRota.splice(indice, 0, segAntes);
  modos.splice(indice, 0, modo);
  estado.segmentosRota[indice + 1] = segDepois;

  aplicar(estado);
  return true;
}

/**
 * Insere um ponto no meio de um trecho existente (arrasto da alça para outra rua).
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

    const modo = modos[indice] === 'pausa' ? 'pausa' : modos[indice] === 'livre' ? 'livre' : 'rua';
    const semRoteamento = modo !== 'rua';
    const anterior = coordenadas[indice - 1];
    const proximo = coordenadas[indice];

    const trechoAnterior = await calcularTrecho(anterior, clicado, {
      modoLivre: semRoteamento,
      perfilRota: estado.perfilRota,
    });
    if (!trechoAnterior) {
      mostrarToast('Não foi possível calcular o trecho anterior.', { tipo: 'erro' });
      return false;
    }

    let novoPonto = clicado;
    if (!semRoteamento) {
      const ultimo = trechoAnterior[trechoAnterior.length - 1];
      novoPonto = { lat: ultimo[0], lng: ultimo[1] };
      trechoAnterior[0] = [anterior.lat, anterior.lng];
    }

    const trechoProximo = await calcularTrecho(novoPonto, proximo, {
      modoLivre: semRoteamento,
      perfilRota: estado.perfilRota,
    });
    if (!trechoProximo) {
      mostrarToast('Não foi possível recalcular o trecho seguinte.', { tipo: 'erro' });
      return false;
    }
    if (!semRoteamento) {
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

    const modo = modos[indice] === 'pausa' ? 'pausa' : modos[indice] === 'livre' ? 'livre' : 'rua';
    const modoProximo =
      indice < coordenadas.length - 1
        ? modos[indice + 1] === 'pausa'
          ? 'pausa'
          : modos[indice + 1] === 'livre'
            ? 'livre'
            : 'rua'
        : null;
    const precisaSnap = (indice > 0 && modo === 'rua') || modoProximo === 'rua';
    let novaPosicao = alvo;

    if (precisaSnap) {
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
      trechoAnterior = await calcularTrecho(coordenadas[indice - 1], novaPosicao, {
        modoLivre: modo !== 'rua',
        perfilRota: estado.perfilRota,
      });
      if (!trechoAnterior) {
        mostrarToast('Não foi possível recalcular o trecho anterior.', { tipo: 'erro' });
        redesenhar(getEstado());
        return false;
      }
      if (modo === 'rua') {
        trechoAnterior[0] = [coordenadas[indice - 1].lat, coordenadas[indice - 1].lng];
        const fimAnt = trechoAnterior[trechoAnterior.length - 1];
        if (distanciaMetros([novaPosicao.lat, novaPosicao.lng], fimAnt) <= 120) {
          novaPosicao = { lat: fimAnt[0], lng: fimAnt[1] };
        }
      }
    }

    let trechoProximo = null;
    if (indice < coordenadas.length - 1) {
      trechoProximo = await calcularTrecho(novaPosicao, coordenadas[indice + 1], {
        modoLivre: modoProximo !== 'rua',
        perfilRota: estado.perfilRota,
      });
      if (!trechoProximo) {
        mostrarToast('Não foi possível recalcular o trecho seguinte.', { tipo: 'erro' });
        redesenhar(getEstado());
        return false;
      }
      if (modoProximo === 'rua') {
        trechoProximo[0] = [novaPosicao.lat, novaPosicao.lng];
        trechoProximo[trechoProximo.length - 1] = [
          coordenadas[indice + 1].lat,
          coordenadas[indice + 1].lng,
        ];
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
 * Incorpora uma geometria já roteada (ex.: Auto-Fit da forma, RPP ou Pencil local)
 * ao desenho oficial. Aceita `modosSegmentos` opcional para preservar saltos `pausa`
 * do Modo Misto (cujas pontas já estão ancoradas em vias públicas).
 * @param {Array<[number,number]|{lat:number,lng:number}>} pontos
 * @param {{modosSegmentos?:Array<'rua'|'livre'|'pausa'>, ancoras?:Array<[number,number]|{lat:number,lng:number}>|null, substituir?:boolean}} [opcoes]
 * @returns {Promise<boolean>}
 */
export async function importarRota(
  pontos,
  { modosSegmentos = null, ancoras = null, substituir = false } = {},
) {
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
    if (substituir) {
      estado.coordenadasNiveis = [];
      estado.segmentosRota = [];
      estado.modosTraco = [];
    }
    const coordenadas = estado.coordenadasNiveis;
    const rota = normalizados.map((ponto) => [ponto.lat, ponto.lng]);
    const inicio = normalizados[0];

    // Se vierem modos por segmento (Modo Misto), separa trechos rua vs pausa corretamente.
    if (
      Array.isArray(modosSegmentos) &&
      modosSegmentos.length === normalizados.length - 1 &&
      modosSegmentos.some((m) => m === 'pausa' || m === 'livre')
    ) {
      if (coordenadas.length === 0) {
        coordenadas.push(inicio);
        estado.segmentosRota.push([[inicio.lat, inicio.lng]]);
        estado.modosTraco.push('rua');
      } else {
        const ultimo = coordenadas[coordenadas.length - 1];
        const conexao = await buscarRota(ultimo, inicio, { modoLivre: false });
        if (conexao) {
          conexao[0] = [ultimo.lat, ultimo.lng];
          coordenadas.push(inicio);
          estado.segmentosRota.push(conexao);
          estado.modosTraco.push('rua');
        } else {
          coordenadas.push(inicio);
          estado.segmentosRota.push([
            [ultimo.lat, ultimo.lng],
            [inicio.lat, inicio.lng],
          ]);
          estado.modosTraco.push('pausa');
        }
      }

      // Agrupa trechos consecutivos de 'rua', mas preserva âncoras estruturais
      // (quinas de formas/letras) para que mover um ponto afete apenas as 2 arestas vizinhas.
      const indicesAncora = new Set(projetarIndicesAncoras(rota, ancoras));
      let i = 0;
      while (i < modosSegmentos.length) {
        const modoAtual = modosSegmentos[i];
        if (modoAtual === 'rua') {
          const segPts = [[normalizados[i].lat, normalizados[i].lng]];
          const iniRun = i;
          while (i < modosSegmentos.length && modosSegmentos[i] === 'rua') {
            segPts.push([normalizados[i + 1].lat, normalizados[i + 1].lng]);
            i += 1;
            if (i > iniRun && i < modosSegmentos.length && indicesAncora.has(i)) {
              break;
            }
          }
          coordenadas.push(normalizados[i]);
          estado.segmentosRota.push(segPts);
          estado.modosTraco.push('rua');
        } else {
          const a = normalizados[i];
          const b = normalizados[i + 1];
          coordenadas.push(b);
          estado.segmentosRota.push([
            [a.lat, a.lng],
            [b.lat, b.lng],
          ]);
          estado.modosTraco.push(modoAtual);
          i += 1;
        }
      }

      aplicar(estado);
      return true;
    }

    const cortes = projetarIndicesAncoras(rota, ancoras);

    if (coordenadas.length === 0) {
      coordenadas.push(inicio);
      estado.segmentosRota.push([[inicio.lat, inicio.lng]]);
      estado.modosTraco.push('rua');

      for (let k = 1; k < cortes.length; k += 1) {
        const aIdx = cortes[k - 1];
        const bIdx = cortes[k];
        coordenadas.push(normalizados[bIdx]);
        estado.segmentosRota.push(rota.slice(aIdx, bIdx + 1));
        estado.modosTraco.push('rua');
      }

      aplicar(estado);
      return true;
    }

    const ultimo = coordenadas[coordenadas.length - 1];
    const conexao = await calcularTrecho(ultimo, inicio, {
      modoLivre: false,
      perfilRota: estado.perfilRota,
    });

    if (!conexao) {
      mostrarToast('Não foi possível ligar o desenho atual à rota da forma.', {
        tipo: 'erro',
      });
      return false;
    }

    conexao[0] = [ultimo.lat, ultimo.lng];

    const primeiroCorte = cortes[1] ?? rota.length - 1;
    coordenadas.push(normalizados[primeiroCorte]);
    estado.segmentosRota.push(conexao.concat(rota.slice(1, primeiroCorte + 1)));
    estado.modosTraco.push('rua');

    for (let k = 2; k < cortes.length; k += 1) {
      const aIdx = cortes[k - 1];
      const bIdx = cortes[k];
      coordenadas.push(normalizados[bIdx]);
      estado.segmentosRota.push(rota.slice(aIdx, bIdx + 1));
      estado.modosTraco.push('rua');
    }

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
export async function enfileirarPonto(latlng, modoLivre = false, opcoes = {}) {
  const clicado = normalizarLatLng(latlng);
  if (!clicado) return false;

  const modoTraco = opcoes?.modoTraco ?? (modoLivre ? 'livre' : 'rua');
  const { markerTmp, lineTmp } = criarCamadasOtimistas(clicado, modoTraco !== 'rua');
  const item = { clicado, modoLivre: modoTraco !== 'rua', modoTraco, markerTmp, lineTmp };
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
        ultimoResultado = await adicionarPonto(atual.clicado, atual.modoLivre, {
          modoTraco: atual.modoTraco,
        });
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
export async function fecharLoop(modoLivre = false, opcoes = {}) {
  if (ocupado) return false;
  const estado = getEstado();
  if (estado.coordenadasNiveis.length < 2) return false;

  const primeiro = estado.coordenadasNiveis[0];
  return adicionarPonto({ lat: primeiro.lat, lng: primeiro.lng }, modoLivre, opcoes);
}

/**
 * Duplica o trajeto no sentido inverso (ida e volta / Out and Back).
 * @returns {boolean}
 */
export function idaEVolta() {
  if (ocupado) return false;
  const estado = getEstado();
  const n = estado.coordenadasNiveis.length;
  if (n < 2) return false;

  const coordsVolta = estado.coordenadasNiveis.slice(0, -1).reverse();
  const segsVolta = estado.segmentosRota
    .slice(1)
    .reverse()
    .map((seg) => (Array.isArray(seg) ? seg.slice().reverse() : []));
  const modosVolta = estado.modosTraco.slice(1).reverse();

  estado.coordenadasNiveis = estado.coordenadasNiveis.concat(coordsVolta);
  estado.segmentosRota = estado.segmentosRota.concat(segsVolta);
  estado.modosTraco = estado.modosTraco.concat(modosVolta);
  aplicar(estado);
  return true;
}

/**
 * Remove um ponto intermediário/inicial/final e religa os vizinhos.
 * @param {number} indice
 * @returns {Promise<boolean>}
 */
export async function removerPonto(indice) {
  if (!iniciar('Removendo ponto...')) return false;

  try {
    const estado = getEstado();
    const coords = estado.coordenadasNiveis;
    const segs = estado.segmentosRota;
    const modos = estado.modosTraco;

    if (!Number.isInteger(indice) || indice < 0 || indice >= coords.length) return false;
    if (coords.length === 1) {
      estado.coordenadasNiveis = [];
      estado.segmentosRota = [];
      estado.modosTraco = [];
      aplicar(estado);
      return true;
    }

    if (indice === coords.length - 1) {
      coords.pop();
      segs.pop();
      modos.pop();
      aplicar(estado);
      return true;
    }

    if (indice === 0) {
      coords.shift();
      segs.shift();
      modos.shift();
      segs[0] = [[coords[0].lat, coords[0].lng]];
      modos[0] = 'rua';
      aplicar(estado);
      return true;
    }

    const anterior = coords[indice - 1];
    const proximo = coords[indice + 1];
    const modoPonte =
      modos[indice + 1] === 'pausa' ? 'pausa' : modos[indice + 1] === 'livre' ? 'livre' : 'rua';
    const trecho = await buscarRota(anterior, proximo, { modoLivre: modoPonte !== 'rua' });
    if (!trecho) {
      mostrarToast('Não foi possível religar os pontos vizinhos.', { tipo: 'erro' });
      return false;
    }
    if (modoPonte === 'rua') {
      trecho[0] = [anterior.lat, anterior.lng];
    }

    coords.splice(indice, 1);
    segs.splice(indice, 2, trecho);
    modos.splice(indice, 2, modoPonte);
    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao remover ponto:', erro);
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Redefine o ponto de início de um loop fechado rotacionando os trechos.
 * @param {number} indice
 * @returns {boolean}
 */
export function definirInicio(indice) {
  if (ocupado) return false;
  const estado = getEstado();
  const coords = estado.coordenadasNiveis;
  if (!Number.isInteger(indice) || indice <= 0 || indice >= coords.length - 1) return false;

  const primeiro = coords[0];
  const ultimo = coords[coords.length - 1];
  const fechado = distanciaMetros([primeiro.lat, primeiro.lng], [ultimo.lat, ultimo.lng]) <= 35;
  if (!fechado) {
    mostrarToast('Close the loop first to move the start point.', { tipo: 'aviso' });
    return false;
  }

  const coordsSemFecho = coords.slice(0, -1);
  const segsArestas = estado.segmentosRota.slice(1);
  const modosArestas = estado.modosTraco.slice(1);

  const novasCoords = coordsSemFecho
    .slice(indice)
    .concat(coordsSemFecho.slice(0, indice), [coordsSemFecho[indice]]);
  const novosSegs = [
    [[novasCoords[0].lat, novasCoords[0].lng]],
    ...segsArestas.slice(indice),
    ...segsArestas.slice(0, indice),
  ];
  const novosModos = ['rua', ...modosArestas.slice(indice), ...modosArestas.slice(0, indice)];

  estado.coordenadasNiveis = novasCoords;
  estado.segmentosRota = novosSegs;
  estado.modosTraco = novosModos;
  aplicar(estado);
  return true;
}

/**
 * Alterna o modo do trecho `indice` (1..n-1) no ciclo: `rua → livre → pausa → rua`.
 * @param {number} indice
 * @returns {Promise<boolean>}
 */
export async function alternarModoSegmento(indice) {
  if (!iniciar('Atualizando modo do trecho...')) return false;

  try {
    const estado = getEstado();
    const coords = estado.coordenadasNiveis;
    if (!Number.isInteger(indice) || indice < 1 || indice >= coords.length) return false;

    const atual = estado.modosTraco[indice] || 'rua';
    const proximo = atual === 'rua' ? 'livre' : atual === 'livre' ? 'pausa' : 'rua';
    const anterior = coords[indice - 1];
    const destino = coords[indice];

    const trecho = await buscarRota(anterior, destino, { modoLivre: proximo !== 'rua' });
    if (!trecho) {
      mostrarToast('Não foi possível recalcular este trecho.', { tipo: 'erro' });
      return false;
    }
    if (proximo === 'rua') {
      trecho[0] = [anterior.lat, anterior.lng];
    }

    estado.modosTraco[indice] = proximo;
    estado.segmentosRota[indice] = trecho;
    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao alternar modo do trecho:', erro);
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Religa uma quebra (`modosTraco[indice] === 'pausa'`) pelas ruas usando o
 * menor caminho local quando coberto ou `buscarRota` como fallback.
 * @param {number} indice
 * @returns {Promise<boolean>}
 */
export async function religarQuebra(indice) {
  if (!iniciar('Religando quebra...')) return false;

  try {
    const estado = getEstado();
    const coords = estado.coordenadasNiveis;
    if (!Number.isInteger(indice) || indice < 1 || indice >= coords.length) return false;
    if (estado.modosTraco[indice] !== 'pausa') return false;

    const anterior = coords[indice - 1];
    const destino = coords[indice];
    const local =
      obterPerfilRotaApi() === 'shortest' && estado.perfilRota !== 'bike'
        ? rotearLocalSeCoberto([anterior, destino])
        : null;
    const trecho = local ?? (await buscarRota(anterior, destino, { modoLivre: false }));
    if (!trecho) {
      mostrarToast('Não foi possível religar esta quebra.', { tipo: 'erro' });
      return false;
    }
    trecho[0] = [anterior.lat, anterior.lng];
    estado.modosTraco[indice] = 'rua';
    estado.segmentosRota[indice] = trecho;
    aplicar(estado);
    return true;
  } catch (erro) {
    console.error('Erro ao religar quebra:', erro);
    return false;
  } finally {
    finalizar();
  }
}

/**
 * Divide logicamente a rota no ponto `indice` convertendo o trecho seguinte em
 * `pausa` (gera salto separado / `<trkseg>` sem quebrar o modelo linear).
 * @param {number} indice
 * @returns {boolean}
 */
export function dividirNoPonto(indice) {
  if (ocupado) return false;
  const estado = getEstado();
  if (!Number.isInteger(indice) || indice < 0 || indice >= estado.coordenadasNiveis.length - 1) {
    return false;
  }
  const segIdx = indice + 1;
  const a = estado.coordenadasNiveis[indice];
  const b = estado.coordenadasNiveis[segIdx];
  estado.modosTraco[segIdx] = 'pausa';
  estado.segmentosRota[segIdx] = [
    [a.lat, a.lng],
    [b.lat, b.lng],
  ];
  aplicar(estado);
  return true;
}

/**
 * Remove todos os pontos anteriores a `indice`.
 * @param {number} indice
 * @returns {boolean}
 */
export function apararAntes(indice) {
  if (ocupado) return false;
  const estado = getEstado();
  if (!Number.isInteger(indice) || indice <= 0 || indice >= estado.coordenadasNiveis.length) {
    return false;
  }
  estado.coordenadasNiveis = estado.coordenadasNiveis.slice(indice);
  estado.segmentosRota = estado.segmentosRota.slice(indice);
  estado.modosTraco = estado.modosTraco.slice(indice);
  const primeiro = estado.coordenadasNiveis[0];
  estado.segmentosRota[0] = [[primeiro.lat, primeiro.lng]];
  estado.modosTraco[0] = 'rua';
  aplicar(estado);
  return true;
}

/**
 * Remove todos os pontos posteriores a `indice`.
 * @param {number} indice
 * @returns {boolean}
 */
export function apararDepois(indice) {
  if (ocupado) return false;
  const estado = getEstado();
  if (!Number.isInteger(indice) || indice < 0 || indice >= estado.coordenadasNiveis.length - 1) {
    return false;
  }
  estado.coordenadasNiveis = estado.coordenadasNiveis.slice(0, indice + 1);
  estado.segmentosRota = estado.segmentosRota.slice(0, indice + 1);
  estado.modosTraco = estado.modosTraco.slice(0, indice + 1);
  aplicar(estado);
  return true;
}

/**
 * Remove um intervalo inclusivo `[inicio..fim]`. Quando ocorre no meio da rota,
 * mantém as duas partes separadas com uma quebra `pausa` (0 HTTP, sem inventar desvios).
 * @param {number} inicio
 * @param {number} fim
 * @returns {Promise<boolean>}
 */
export async function removerIntervalo(inicio, fim) {
  if (!iniciar('Removendo trecho selecionado...')) return false;
  try {
    const estado = getEstado();
    const n = estado.coordenadasNiveis.length;
    const a = Math.max(0, Math.min(inicio, fim));
    const b = Math.min(n - 1, Math.max(inicio, fim));
    if (a > b || n === 0) return false;

    if (a === 0 && b === n - 1) {
      estado.coordenadasNiveis = [];
      estado.segmentosRota = [];
      estado.modosTraco = [];
      aplicar(estado);
      return true;
    }

    if (a === 0) {
      estado.coordenadasNiveis = estado.coordenadasNiveis.slice(b + 1);
      estado.segmentosRota = estado.segmentosRota.slice(b + 1);
      estado.modosTraco = estado.modosTraco.slice(b + 1);
      const p0 = estado.coordenadasNiveis[0];
      estado.segmentosRota[0] = [[p0.lat, p0.lng]];
      estado.modosTraco[0] = 'rua';
      aplicar(estado);
      return true;
    }

    if (b === n - 1) {
      estado.coordenadasNiveis = estado.coordenadasNiveis.slice(0, a);
      estado.segmentosRota = estado.segmentosRota.slice(0, a);
      estado.modosTraco = estado.modosTraco.slice(0, a);
      aplicar(estado);
      return true;
    }

    const ant = estado.coordenadasNiveis[a - 1];
    const prox = estado.coordenadasNiveis[b + 1];
    const qtd = b - a + 1;
    estado.coordenadasNiveis.splice(a, qtd);
    estado.segmentosRota.splice(a, qtd + 1, [
      [ant.lat, ant.lng],
      [prox.lat, prox.lng],
    ]);
    estado.modosTraco.splice(a, qtd + 1, 'pausa');
    aplicar(estado);
    return true;
  } finally {
    finalizar();
  }
}

/**
 * Altera o modo (`'rua' | 'livre' | 'pausa'`) de todos os trechos em `(inicio..fim]`.
 * @param {number} inicio
 * @param {number} fim
 * @param {'rua'|'livre'|'pausa'} modo
 * @returns {Promise<boolean>}
 */
export async function definirModoIntervalo(inicio, fim, modo) {
  if (!iniciar(`Aplicando modo ${modo}...`)) return false;
  try {
    const estado = getEstado();
    const n = estado.coordenadasNiveis.length;
    const a = Math.max(1, Math.min(inicio, fim));
    const b = Math.min(n - 1, Math.max(inicio, fim));
    if (a > b) return false;

    for (let i = a; i <= b; i += 1) {
      const ant = estado.coordenadasNiveis[i - 1];
      const dest = estado.coordenadasNiveis[i];
      const trecho = await buscarRota(ant, dest, { modoLivre: modo !== 'rua' });
      if (!trecho) continue;
      if (modo === 'rua') trecho[0] = [ant.lat, ant.lng];
      estado.modosTraco[i] = modo;
      estado.segmentosRota[i] = trecho;
    }
    aplicar(estado);
    return true;
  } finally {
    finalizar();
  }
}

/**
 * Desloca um intervalo inclusivo `[inicio..fim]` por `(dLat, dLng)` e recalcula
 * apenas os trechos conectados afetados em uma única transação reversível.
 * @param {number} inicio
 * @param {number} fim
 * @param {number} dLat
 * @param {number} dLng
 * @returns {Promise<boolean>}
 */
export async function moverIntervalo(inicio, fim, dLat, dLng) {
  if (!Number.isFinite(dLat) || !Number.isFinite(dLng)) return false;
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return false;
  if (!iniciar('Movendo trecho selecionado...')) return false;

  try {
    const estado = getEstado();
    const n = estado.coordenadasNiveis.length;
    const a = Math.max(0, Math.min(inicio, fim));
    const b = Math.min(n - 1, Math.max(inicio, fim));
    if (a > b || n === 0) return false;

    for (let i = a; i <= b; i += 1) {
      estado.coordenadasNiveis[i] = {
        lat: estado.coordenadasNiveis[i].lat + dLat,
        lng: estado.coordenadasNiveis[i].lng + dLng,
      };
    }

    estado.segmentosRota[0] = [[estado.coordenadasNiveis[0].lat, estado.coordenadasNiveis[0].lng]];
    const iniSeg = Math.max(1, a);
    const fimSeg = Math.min(n - 1, b + 1);
    for (let i = iniSeg; i <= fimSeg; i += 1) {
      const modo = estado.modosTraco[i] || 'rua';
      const ant = estado.coordenadasNiveis[i - 1];
      const dest = estado.coordenadasNiveis[i];
      const trecho = await buscarRota(ant, dest, { modoLivre: modo !== 'rua' });
      if (trecho) {
        if (modo === 'rua') trecho[0] = [ant.lat, ant.lng];
        estado.segmentosRota[i] = trecho;
      } else {
        estado.segmentosRota[i] = [
          [ant.lat, ant.lng],
          [dest.lat, dest.lng],
        ];
      }
    }

    aplicar(estado);
    return true;
  } finally {
    finalizar();
  }
}

/**
 * Inverte localmente a ordem de um subtrecho `[inicio..fim]`.
 * @param {number} inicio
 * @param {number} fim
 * @returns {boolean}
 */
export function inverterIntervalo(inicio, fim) {
  if (ocupado) return false;
  const estado = getEstado();
  const n = estado.coordenadasNiveis.length;
  const a = Math.max(0, Math.min(inicio, fim));
  const b = Math.min(n - 1, Math.max(inicio, fim));
  if (b - a < 1) return false;

  const coordsSub = estado.coordenadasNiveis.slice(a, b + 1).reverse();
  const segsSub = estado.segmentosRota
    .slice(a + 1, b + 1)
    .reverse()
    .map((s) => (Array.isArray(s) ? s.slice().reverse() : []));
  const modosSub = estado.modosTraco.slice(a + 1, b + 1).reverse();

  estado.coordenadasNiveis.splice(a, b - a + 1, ...coordsSub);
  estado.segmentosRota.splice(a + 1, b - a, ...segsSub);
  estado.modosTraco.splice(a + 1, b - a, ...modosSub);
  aplicar(estado);
  return true;
}

function dividirSegmentoEmCortes(seg, cortes) {
  if (!Array.isArray(cortes) || cortes.length === 0) {
    return [seg.map((pt) => [...pt])];
  }
  const ordenados = [...cortes].sort((a, b) => a.distM - b.distM);
  const subs = [];
  let subAtual = [[...seg[0]]];
  let idxCorte = 0;

  for (let j = 1; j < seg.length; j += 1) {
    const fimNoVertice = [];
    while (idxCorte < ordenados.length && ordenados[idxCorte].j === j) {
      const c = ordenados[idxCorte];
      idxCorte += 1;
      if (c.u <= 1e-6) {
        if (subAtual.length >= 2) {
          subs.push(subAtual);
          subAtual = [[...seg[j - 1]]];
        }
      } else if (c.u >= 1 - 1e-6) {
        fimNoVertice.push(c);
      } else {
        subAtual.push([...c.pt]);
        if (subAtual.length >= 2) subs.push(subAtual);
        subAtual = [[...c.pt]];
      }
    }
    subAtual.push([...seg[j]]);
    if (fimNoVertice.length > 0 && j < seg.length - 1) {
      if (subAtual.length >= 2) subs.push(subAtual);
      subAtual = [[...seg[j]]];
    }
  }
  if (subAtual.length >= 2) subs.push(subAtual);
  return subs;
}

/**
 * Executa o recorte preguiçoso (*lazy split on apply*): cria pontos apenas nas
 * bordas da seleção no momento da ação, em 1 único snapshot de Undo e 0 HTTP
 * para dividir ou excluir.
 * @param {Array<Object>} pedacos - saída `pedacos` de `cliparSegmentosNoPoligono`
 * @param {'rua'|'livre'|'pausa'|'delete'|'keep'|'transform'} acao
 * @param {{dLat?:number, dLng?:number, scale?:number, rotRad?:number, pivot?:{lat:number,lng:number}}} [transform]
 * @returns {Promise<boolean>}
 */
export async function aplicarAcaoRecorte(pedacos, acao, transform = null) {
  if (!Array.isArray(pedacos) || pedacos.length === 0) return false;
  if (!iniciar('Aplicando ação na seleção...')) return false;

  try {
    const estado = getEstado();
    const mascaraSegs = new Array(estado.segmentosRota.length).fill(false);
    const porSeg = new Map();
    for (const p of pedacos) {
      if (!Number.isInteger(p?.segIdx) || p.segIdx < 1 || p.segIdx >= estado.segmentosRota.length) {
        continue;
      }
      if (!porSeg.has(p.segIdx)) porSeg.set(p.segIdx, []);
      porSeg.get(p.segIdx).push(p);
    }
    if (porSeg.size === 0) return false;

    const segIndicesDesc = Array.from(porSeg.keys()).sort((a, b) => b - a);
    for (const segIdx of segIndicesDesc) {
      const seg = estado.segmentosRota[segIdx];
      if (!Array.isArray(seg) || seg.length < 2) continue;
      const grupo = porSeg.get(segIdx).sort((a, b) => a.inicio.distM - b.inicio.distM);
      const totalSegM = grupo[0].totalSegM ?? 0;
      const modo = estado.modosTraco[segIdx] || 'rua';

      const cortes = [];
      for (const p of grupo) {
        if (p.entraNaBorda) cortes.push(p.inicio);
        if (p.saiNaBorda) cortes.push(p.fim);
      }
      cortes.sort((a, b) => a.distM - b.distM);
      const cortesUnicos = [];
      for (const c of cortes) {
        if (
          cortesUnicos.length === 0 ||
          Math.abs(c.distM - cortesUnicos[cortesUnicos.length - 1].distM) > 1
        ) {
          cortesUnicos.push(c);
        }
      }

      const subs = dividirSegmentoEmCortes(seg, cortesUnicos);
      const limites = [0, ...cortesUnicos.map((c) => c.distM), totalSegM];
      const flags = subs.map((_, k) => {
        const dMid = ((limites[k] ?? 0) + (limites[k + 1] ?? totalSegM)) * 0.5;
        return grupo.some((p) => dMid >= p.inicio.distM - 1 && dMid <= p.fim.distM + 1);
      });

      const novosPontos = [];
      for (let k = 0; k < subs.length - 1; k += 1) {
        const ult = subs[k][subs[k].length - 1];
        novosPontos.push({ lat: ult[0], lng: ult[1] });
      }
      const novosModos = subs.map(() => modo);

      if (novosPontos.length > 0) {
        estado.coordenadasNiveis.splice(segIdx, 0, ...novosPontos);
      }
      estado.segmentosRota.splice(segIdx, 1, ...subs);
      estado.modosTraco.splice(segIdx, 1, ...novosModos);
      mascaraSegs.splice(segIdx, 1, ...flags);
    }

    if (acao === 'rua' || acao === 'livre' || acao === 'pausa') {
      let falhas = 0;
      for (let i = 1; i < mascaraSegs.length; i += 1) {
        if (!mascaraSegs[i]) continue;
        const ant = estado.coordenadasNiveis[i - 1];
        const dest = estado.coordenadasNiveis[i];
        if (!ant || !dest) continue;
        if (acao === 'rua') {
          const local =
            obterPerfilRotaApi() === 'shortest' && estado.perfilRota !== 'bike'
              ? rotearLocalSeCoberto([ant, dest])
              : null;
          const trecho = local ?? (await buscarRota(ant, dest, { modoLivre: false }));
          if (!trecho) {
            falhas += 1;
            continue;
          }
          trecho[0] = [ant.lat, ant.lng];
          estado.segmentosRota[i] = trecho;
        } else {
          estado.segmentosRota[i] = [
            [ant.lat, ant.lng],
            [dest.lat, dest.lng],
          ];
        }
        estado.modosTraco[i] = acao;
      }
      if (falhas > 0) {
        mostrarToast(`${falhas} trecho(s) não puderam ser convertidos para rua.`, {
          tipo: 'aviso',
        });
      }
      aplicar(estado);
      return true;
    }

    if (acao === 'delete') {
      if (mascaraSegs.length > 1 && mascaraSegs.slice(1).every(Boolean)) {
        estado.coordenadasNiveis = [];
        estado.segmentosRota = [];
        estado.modosTraco = [];
        aplicar(estado);
        return true;
      }
      for (let i = 1; i < mascaraSegs.length; i += 1) {
        if (!mascaraSegs[i]) continue;
        const ant = estado.coordenadasNiveis[i - 1];
        const dest = estado.coordenadasNiveis[i];
        estado.modosTraco[i] = 'pausa';
        estado.segmentosRota[i] = [
          [ant.lat, ant.lng],
          [dest.lat, dest.lng],
        ];
      }
      for (let i = estado.modosTraco.length - 1; i >= 2; i -= 1) {
        if (estado.modosTraco[i] === 'pausa' && estado.modosTraco[i - 1] === 'pausa') {
          const ant = estado.coordenadasNiveis[i - 2];
          const dest = estado.coordenadasNiveis[i];
          estado.coordenadasNiveis.splice(i - 1, 1);
          estado.segmentosRota.splice(i - 1, 2, [
            [ant.lat, ant.lng],
            [dest.lat, dest.lng],
          ]);
          estado.modosTraco.splice(i - 1, 2, 'pausa');
        }
      }
      while (estado.modosTraco.length > 1 && estado.modosTraco[1] === 'pausa') {
        estado.coordenadasNiveis.shift();
        estado.segmentosRota.shift();
        estado.modosTraco.shift();
        const p0 = estado.coordenadasNiveis[0];
        if (p0) {
          estado.segmentosRota[0] = [[p0.lat, p0.lng]];
          estado.modosTraco[0] = 'rua';
        }
      }
      while (
        estado.modosTraco.length > 1 &&
        estado.modosTraco[estado.modosTraco.length - 1] === 'pausa'
      ) {
        estado.coordenadasNiveis.pop();
        estado.segmentosRota.pop();
        estado.modosTraco.pop();
      }
      if (estado.coordenadasNiveis.length < 2) {
        estado.coordenadasNiveis = [];
        estado.segmentosRota = [];
        estado.modosTraco = [];
      }
      aplicar(estado);
      return true;
    }

    if (acao === 'keep') {
      const first = mascaraSegs.indexOf(true);
      const last = mascaraSegs.lastIndexOf(true);
      if (first < 1 || last < first) return false;
      estado.coordenadasNiveis = estado.coordenadasNiveis.slice(first - 1, last + 1);
      estado.segmentosRota = estado.segmentosRota.slice(first - 1, last + 1);
      estado.modosTraco = estado.modosTraco.slice(first - 1, last + 1);
      const keepMask = mascaraSegs.slice(first - 1, last + 1);
      for (let i = 1; i < keepMask.length; i += 1) {
        if (!keepMask[i]) {
          const ant = estado.coordenadasNiveis[i - 1];
          const dest = estado.coordenadasNiveis[i];
          estado.modosTraco[i] = 'pausa';
          estado.segmentosRota[i] = [
            [ant.lat, ant.lng],
            [dest.lat, dest.lng],
          ];
        }
      }
      for (let i = estado.modosTraco.length - 1; i >= 2; i -= 1) {
        if (estado.modosTraco[i] === 'pausa' && estado.modosTraco[i - 1] === 'pausa') {
          const ant = estado.coordenadasNiveis[i - 2];
          const dest = estado.coordenadasNiveis[i];
          estado.coordenadasNiveis.splice(i - 1, 1);
          estado.segmentosRota.splice(i - 1, 2, [
            [ant.lat, ant.lng],
            [dest.lat, dest.lng],
          ]);
          estado.modosTraco.splice(i - 1, 2, 'pausa');
        }
      }
      const p0 = estado.coordenadasNiveis[0];
      estado.segmentosRota[0] = [[p0.lat, p0.lng]];
      estado.modosTraco[0] = 'rua';
      aplicar(estado);
      return true;
    }

    if (acao === 'transform' && transform?.pivot) {
      const movedPts = new Set();
      for (let i = 1; i < mascaraSegs.length; i += 1) {
        if (!mascaraSegs[i]) continue;
        movedPts.add(i - 1);
        movedPts.add(i);
      }
      for (const idx of movedPts) {
        const pt = estado.coordenadasNiveis[idx];
        const [nLat, nLng] = transformarCoord(pt.lat, pt.lng, transform.pivot, transform);
        estado.coordenadasNiveis[idx] = { lat: nLat, lng: nLng };
      }
      for (let i = 1; i < mascaraSegs.length; i += 1) {
        if (mascaraSegs[i]) {
          const seg = estado.segmentosRota[i];
          estado.segmentosRota[i] = seg.map((pt) => {
            const [nLat, nLng] = transformarCoord(pt[0], pt[1], transform.pivot, transform);
            return pt.length >= 3 ? [nLat, nLng, pt[2]] : [nLat, nLng];
          });
        } else if (movedPts.has(i - 1) || movedPts.has(i)) {
          const ant = estado.coordenadasNiveis[i - 1];
          const dest = estado.coordenadasNiveis[i];
          const modo = estado.modosTraco[i] || 'rua';
          if (modo === 'rua') {
            const local =
              obterPerfilRotaApi() === 'shortest' && estado.perfilRota !== 'bike'
                ? rotearLocalSeCoberto([ant, dest])
                : null;
            const trecho = local ?? (await buscarRota(ant, dest, { modoLivre: false }));
            if (trecho) {
              trecho[0] = [ant.lat, ant.lng];
              estado.segmentosRota[i] = trecho;
            } else {
              estado.segmentosRota[i] = [
                [ant.lat, ant.lng],
                [dest.lat, dest.lng],
              ];
            }
          } else {
            estado.segmentosRota[i] = [
              [ant.lat, ant.lng],
              [dest.lat, dest.lng],
            ];
          }
        }
      }
      if (estado.coordenadasNiveis[0]) {
        estado.segmentosRota[0] = [
          [estado.coordenadasNiveis[0].lat, estado.coordenadasNiveis[0].lng],
        ];
      }
      aplicar(estado);
      return true;
    }

    return false;
  } finally {
    finalizar();
  }
}

/**
 * Mantém apenas o intervalo inclusivo `[inicio..fim]` (equivalente ao Clean
 * `outside` do gpx.studio) em uma única transação reversível via Ctrl+Z.
 * @param {number} inicio
 * @param {number} fim
 * @returns {boolean}
 */
export function manterIntervalo(inicio, fim) {
  if (ocupado) return false;
  const estado = getEstado();
  const n = estado.coordenadasNiveis.length;
  const a = Math.max(0, Math.min(inicio, fim));
  const b = Math.min(n - 1, Math.max(inicio, fim));
  if (b - a < 1) return false;
  if (a === 0 && b === n - 1) return false;

  const coords = estado.coordenadasNiveis.slice(a, b + 1);
  const segs = estado.segmentosRota.slice(a, b + 1);
  const modos = estado.modosTraco.slice(a, b + 1);
  segs[0] = [[coords[0].lat, coords[0].lng]];
  modos[0] = 'rua';

  estado.coordenadasNiveis = coords;
  estado.segmentosRota = segs;
  estado.modosTraco = modos;
  aplicar(estado);
  return true;
}

/**
 * Limpa pontos duplicados e micro-ruído colinear dentro dos segmentos ativos
 * sem alterar extremidades, waypoints de usuário nem segmentos `pausa`.
 * @param {{minDistM?:number, tolColinearM?:number}} [opcoes]
 * @returns {{removidos:number, totalAntes:number, totalDepois:number}|null}
 */
export function limparRuidoRota(opcoes = {}) {
  if (ocupado) return null;
  const estado = getEstado();
  const res = simplificarRuidoSegmentos(estado.segmentosRota, estado.modosTraco, opcoes);
  if (res.removidos <= 0) {
    return { removidos: 0, totalAntes: res.totalAntes, totalDepois: res.totalDepois };
  }
  estado.segmentosRota = res.segmentos;
  aplicar(estado);
  return { removidos: res.removidos, totalAntes: res.totalAntes, totalDepois: res.totalDepois };
}
