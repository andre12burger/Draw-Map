/**
 * @file core/history.js
 * @description Pilha de undo mantida apenas em memória.
 *
 * Semântica: antes de cada mutação, `registrar` recebe uma cópia do estado
 * anterior. `desfazer` devolve o último estado anterior e o remove da pilha.
 * A pilha nunca é persistida no LocalStorage, evitando estouro de cota e
 * vazamento de dezenas de rotas completas entre sessões.
 */

import { clonarProfundo } from './utils.js';

const LIMITE_PADRAO = 50;

let pilha = [];
let pilhaRedo = [];
let limite = LIMITE_PADRAO;

/**
 * @param {Object} estado - Snapshot do estado ANTES da mutação.
 */
export function registrar(estado) {
  pilha.push(clonarProfundo(estado));
  pilhaRedo = [];
  if (pilha.length > limite) pilha.shift();
}

/**
 * @param {Object} [estadoAtual] - Estado atual para empilhar no redo.
 * @returns {Object|null} Estado anterior ou null se não houver undo disponível.
 */
export function desfazer(estadoAtual) {
  if (pilha.length === 0) return null;
  if (estadoAtual !== undefined) {
    pilhaRedo.push(clonarProfundo(estadoAtual));
    if (pilhaRedo.length > limite) pilhaRedo.shift();
  }
  return clonarProfundo(pilha.pop());
}

/**
 * @param {Object} [estadoAtual] - Estado atual para empilhar no undo.
 * @returns {Object|null} Estado refeito ou null se não houver redo disponível.
 */
export function refazer(estadoAtual) {
  if (pilhaRedo.length === 0) return null;
  if (estadoAtual !== undefined) {
    pilha.push(clonarProfundo(estadoAtual));
    if (pilha.length > limite) pilha.shift();
  }
  return clonarProfundo(pilhaRedo.pop());
}

export function limpar() {
  pilha = [];
  pilhaRedo = [];
}

export function tamanho() {
  return pilha.length;
}

export function tamanhoRedo() {
  return pilhaRedo.length;
}

/**
 * Define o limite da pilha (usado em testes).
 * @param {number} novoLimite
 */
export function definirLimite(novoLimite) {
  limite = Math.max(1, Number(novoLimite) || LIMITE_PADRAO);
  while (pilha.length > limite) pilha.shift();
  while (pilhaRedo.length > limite) pilhaRedo.shift();
}
