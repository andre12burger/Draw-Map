'use strict';

/**
 * @file server/lib/logger.js
 * @description Logger JSON estruturado sem dependências externas.
 * Emite logs em uma linha JSON por evento (`stdout` para info, `stderr` para warn/error)
 * e silencia `info` quando `NODE_ENV === 'test'`.
 */

function emit(level, msg, meta = {}) {
  if (level === 'info' && process.env.NODE_ENV === 'test') return;

  const safeMeta = meta && typeof meta === 'object' ? meta : {};
  const entry = {
    ...safeMeta,
    ts: new Date().toISOString(),
    level,
    service: 'draw-map',
    msg,
  };

  const linha = `${JSON.stringify(entry)}\n`;
  if (level === 'info') {
    process.stdout.write(linha);
  } else {
    process.stderr.write(linha);
  }
}

module.exports = {
  info: (msg, meta) => emit('info', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  error: (msg, meta) => emit('error', msg, meta),
};
