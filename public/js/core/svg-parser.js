/**
 * @file core/svg-parser.js
 * @description Parser nativo de arquivos SVG simples (`<polygon>`, `<polyline>`,
 * `<path>` com comandos M/L/H/V/Z) para importar como molde em `map/shapes.js`.
 */

function parsePairs(texto) {
  const numeros = String(texto ?? '')
    .match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)
    ?.map(Number)
    .filter(Number.isFinite);
  if (!numeros || numeros.length < 4) return [];

  const pares = [];
  for (let i = 0; i + 1 < numeros.length; i += 2) {
    pares.push([numeros[i], numeros[i + 1]]);
  }
  return pares;
}

function parsePathData(d) {
  const tokens = String(d ?? '').match(/[MLHVZmlhvz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens) return [];

  const pontos = [];
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let i = 0;

  while (i < tokens.length) {
    if (/^[MLHVZmlhvz]$/.test(tokens[i])) {
      cmd = tokens[i];
      i += 1;
      if (cmd === 'Z' || cmd === 'z') {
        pontos.push([startX, startY]);
        x = startX;
        y = startY;
      }
      continue;
    }

    if (cmd === 'M' || cmd === 'm' || cmd === 'L' || cmd === 'l') {
      const nx = Number(tokens[i]);
      const ny = Number(tokens[i + 1]);
      i += 2;
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
      if (cmd === 'm' || cmd === 'l') {
        x += nx;
        y += ny;
      } else {
        x = nx;
        y = ny;
      }
      pontos.push([x, y]);
      if (cmd === 'M' || cmd === 'm') {
        startX = x;
        startY = y;
        cmd = cmd === 'M' ? 'L' : 'l';
      }
    } else if (cmd === 'H' || cmd === 'h') {
      const nx = Number(tokens[i]);
      i += 1;
      if (!Number.isFinite(nx)) continue;
      x = cmd === 'h' ? x + nx : nx;
      pontos.push([x, y]);
    } else if (cmd === 'V' || cmd === 'v') {
      const ny = Number(tokens[i]);
      i += 1;
      if (!Number.isFinite(ny)) continue;
      y = cmd === 'v' ? y + ny : ny;
      pontos.push([x, y]);
    } else {
      i += 1;
    }
  }

  return pontos;
}

/**
 * Converte texto XML de um SVG em uma forma normalizada `[0, 1]`.
 * @param {string} svgTexto
 * @param {string} [nome='SVG Shape']
 * @returns {Object|null}
 */
export function importarFormaSvg(svgTexto, nome = 'SVG Shape') {
  if (!svgTexto || typeof svgTexto !== 'string') return null;

  const polygonMatch = svgTexto.match(/<polygon[^>]*points="([^"]+)"/i);
  const polylineMatch = svgTexto.match(/<polyline[^>]*points="([^"]+)"/i);
  const pathMatch = svgTexto.match(/<path[^>]*d="([^"]+)"/i);

  let brutos = [];
  let closed = true;

  if (polygonMatch) {
    brutos = parsePairs(polygonMatch[1]);
    closed = true;
  } else if (polylineMatch) {
    brutos = parsePairs(polylineMatch[1]);
    closed = false;
  } else if (pathMatch) {
    brutos = parsePathData(pathMatch[1]);
    closed = /[Zz]/.test(pathMatch[1]);
  }

  if (brutos.length < 2) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of brutos) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const w = Math.max(1e-6, maxX - minX);
  const h = Math.max(1e-6, maxY - minY);
  const points = brutos.map(([x, y]) => [
    Math.round(((x - minX) / w) * 1000) / 1000,
    Math.round(((y - minY) / h) * 1000) / 1000,
  ]);

  if (closed && points.length >= 3) {
    const [fx, fy] = points[0];
    const [lx, ly] = points[points.length - 1];
    if (fx !== lx || fy !== ly) points.push([fx, fy]);
  }

  return {
    id: `svg-${Date.now()}`,
    name: String(nome || 'SVG').slice(0, 24),
    type: closed ? 'polygon' : 'polyline',
    closed,
    tension: 0.4,
    aspectRatio: Math.max(0.25, Math.min(4, w / h)),
    points,
  };
}
