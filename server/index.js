'use strict';

/**
 * @file server/index.js
 * @description Ponto de entrada do processo: inicia o servidor HTTP e implementa
 * encerramento gracioso em SIGINT/SIGTERM.
 */

const config = require('./config');
const criarApp = require('./app');
const logger = require('./lib/logger');

const servidor = criarApp().listen(config.porta, () => {
  logger.info('Server listening', {
    port: config.porta,
    env: config.ambiente,
    url: `http://localhost:${config.porta}`,
  });
});

servidor.on('error', (erro) => {
  if (erro.code === 'EADDRINUSE') {
    logger.error('Port already in use', { port: config.porta, code: erro.code });
  } else {
    logger.error('Failed to start server', { error: erro.message, code: erro.code ?? null });
  }
  process.exitCode = 1;
});

let encerrando = false;

function encerrar(sinal) {
  if (encerrando) return;
  encerrando = true;
  logger.info('Shutdown signal received', { signal: sinal });

  const temporizador = setTimeout(() => {
    logger.error('Forced shutdown after timeout', { timeoutMs: 10_000 });
    process.exit(1);
  }, 10_000);
  temporizador.unref();

  servidor.close((erro) => {
    clearTimeout(temporizador);
    if (erro) {
      logger.error('Error while closing server', { error: erro.message });
      process.exitCode = 1;
    }
    process.exit();
  });
}

process.on('SIGINT', () => encerrar('SIGINT'));
process.on('SIGTERM', () => encerrar('SIGTERM'));
