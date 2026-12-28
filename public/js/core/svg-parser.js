/**
 * @file core/svg-parser.js
 * @description Parser nativo de arquivos SVG (`<polygon>`, `<polyline>`,
 * `<path>` com M/L/H/V/C/S/Q/T/A/Z, `<circle>`, `<ellipse>` e `<rect>`)
 * para importar como molde em `map/shapes.js`.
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

function amostrarCubica(p0, p1, p2, p3, passos = 8) {
  const out = [];
  for (let i = 1; i <= passos; i += 1) {
    const t = i / passos;
    const mt = 1 - t;
    out.push([
      mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0],
      mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

function amostrarQuadratica(p0, p1, p2, passos = 6) {
  const out = [];
  for (let i = 1; i <= passos; i += 1) {
    const t = i / passos;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
  return out;
}

function amostrarArco(x1, y1, rxIn, ryIn, phiGraus, largeArc, sweep, x2, y2, passos = 8) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) return [[x2, y2]];

  const phi = (phiGraus * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosP * dx + sinP * dy;
  const y1p = -sinP * dx + cosP * dy;

  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const scale = Math.sqrt(lam);
    rx *= scale;
    ry *= scale;
  }

  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / Math.max(1e-9, den)));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (coef * -ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;

  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= Math.PI * 2;
  if (sweep && dt < 0) dt += Math.PI * 2;

  const out = [];
  for (let i = 1; i <= passos; i += 1) {
    const a = t1 + (dt * i) / passos;
    const x = cx + cosP * rx * Math.cos(a) - sinP * ry * Math.sin(a);
    const y = cy + sinP * rx * Math.cos(a) + cosP * ry * Math.sin(a);
    out.push([x, y]);
  }
  return out;
}

function parsePathData(d) {
  const tokens = String(d ?? '').match(/[MLHVCSQTAZmlhvcsqtaz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens) return [];

  const pontos = [];
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let prevCmd = '';
  let i = 0;
  const lerNum = () => {
    const v = Number(tokens[i]);
    i += 1;
    return Number.isFinite(v) ? v : 0;
  };

  while (i < tokens.length) {
    if (/^[MLHVCSQTAZmlhvcsqtaz]$/.test(tokens[i])) {
      cmd = tokens[i];
      i += 1;
      if (cmd === 'Z' || cmd === 'z') {
        pontos.push([startX, startY]);
        x = startX;
        y = startY;
        prevCmd = cmd;
      }
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'M' || upper === 'L') {
      const nx = lerNum();
      const ny = lerNum();
      x = rel ? x + nx : nx;
      y = rel ? y + ny : ny;
      pontos.push([x, y]);
      if (upper === 'M') {
        startX = x;
        startY = y;
        cmd = rel ? 'l' : 'L';
      }
    } else if (upper === 'H') {
      const nx = lerNum();
      x = rel ? x + nx : nx;
      pontos.push([x, y]);
    } else if (upper === 'V') {
      const ny = lerNum();
      y = rel ? y + ny : ny;
      pontos.push([x, y]);
    } else if (upper === 'C') {
      const x1 = rel ? x + lerNum() : lerNum();
      const y1 = rel ? y + lerNum() : lerNum();
      const x2 = rel ? x + lerNum() : lerNum();
      const y2 = rel ? y + lerNum() : lerNum();
      const nx = rel ? x + lerNum() : lerNum();
      const ny = rel ? y + lerNum() : lerNum();
      pontos.push(...amostrarCubica([x, y], [x1, y1], [x2, y2], [nx, ny]));
      lastCtrlX = x2;
      lastCtrlY = y2;
      x = nx;
      y = ny;
    } else if (upper === 'S') {
      const x1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * x - lastCtrlX : x;
      const y1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * y - lastCtrlY : y;
      const x2 = rel ? x + lerNum() : lerNum();
      const y2 = rel ? y + lerNum() : lerNum();
      const nx = rel ? x + lerNum() : lerNum();
      const ny = rel ? y + lerNum() : lerNum();
      pontos.push(...amostrarCubica([x, y], [x1, y1], [x2, y2], [nx, ny]));
      lastCtrlX = x2;
      lastCtrlY = y2;
      x = nx;
      y = ny;
    } else if (upper === 'Q') {
      const x1 = rel ? x + lerNum() : lerNum();
      const y1 = rel ? y + lerNum() : lerNum();
      const nx = rel ? x + lerNum() : lerNum();
      const ny = rel ? y + lerNum() : lerNum();
      pontos.push(...amostrarQuadratica([x, y], [x1, y1], [nx, ny]));
      lastCtrlX = x1;
      lastCtrlY = y1;
      x = nx;
      y = ny;
    } else if (upper === 'T') {
      const x1 = prevCmd === 'Q' || prevCmd === 'T' ? 2 * x - lastCtrlX : x;
      const y1 = prevCmd === 'Q' || prevCmd === 'T' ? 2 * y - lastCtrlY : y;
      const nx = rel ? x + lerNum() : lerNum();
      const ny = rel ? y + lerNum() : lerNum();
      pontos.push(...amostrarQuadratica([x, y], [x1, y1], [nx, ny]));
      lastCtrlX = x1;
      lastCtrlY = y1;
      x = nx;
      y = ny;
    } else if (upper === 'A') {
      const rx = lerNum();
      const ry = lerNum();
      const rot = lerNum();
      const largeArc = lerNum() !== 0;
      const sweep = lerNum() !== 0;
      const nx = rel ? x + lerNum() : lerNum();
      const ny = rel ? y + lerNum() : lerNum();
      pontos.push(...amostrarArco(x, y, rx, ry, rot, largeArc, sweep, nx, ny));
      x = nx;
      y = ny;
    } else {
      i += 1;
    }
    prevCmd = upper;
  }

  return pontos;
}

function attrNum(tag, nome, fallback = 0) {
  const m = tag.match(new RegExp(`\\b${nome}="(-?\\d*\\.?\\d+)"`, 'i'));
  return m ? Number(m[1]) : fallback;
}

function extrairBasicoSvg(svgTexto) {
  const circle = svgTexto.match(/<circle[^>]*>/i);
  if (circle) {
    const cx = attrNum(circle[0], 'cx', 12);
    const cy = attrNum(circle[0], 'cy', 12);
    const r = attrNum(circle[0], 'r', 8);
    const pts = [];
    for (let i = 0; i <= 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return { brutos: pts, closed: true };
  }

  const ellipse = svgTexto.match(/<ellipse[^>]*>/i);
  if (ellipse) {
    const cx = attrNum(ellipse[0], 'cx', 12);
    const cy = attrNum(ellipse[0], 'cy', 12);
    const rx = attrNum(ellipse[0], 'rx', 10);
    const ry = attrNum(ellipse[0], 'ry', 6);
    const pts = [];
    for (let i = 0; i <= 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    return { brutos: pts, closed: true };
  }

  const rect = svgTexto.match(/<rect[^>]*>/i);
  if (rect) {
    const rx = attrNum(rect[0], 'x', 0);
    const ry = attrNum(rect[0], 'y', 0);
    const rw = attrNum(rect[0], 'width', 16);
    const rh = attrNum(rect[0], 'height', 16);
    if (rw > 0 && rh > 0) {
      return {
        brutos: [
          [rx, ry],
          [rx + rw, ry],
          [rx + rw, ry + rh],
          [rx, ry + rh],
          [rx, ry],
        ],
        closed: true,
      };
    }
  }
  return null;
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

  if (pathMatch) {
    brutos = parsePathData(pathMatch[1]);
    closed = /[Zz]/.test(pathMatch[1]);
  } else if (polygonMatch) {
    brutos = parsePairs(polygonMatch[1]);
    closed = true;
  } else if (polylineMatch) {
    brutos = parsePairs(polylineMatch[1]);
    closed = false;
  } else {
    const basico = extrairBasicoSvg(svgTexto);
    if (basico) {
      brutos = basico.brutos;
      closed = basico.closed;
    }
  }

  if (brutos.length < 2) return null;

  // Amostra suavemente para no máximo ~100 pontos para manter o molde leve.
  if (brutos.length > 100) {
    const passo = Math.ceil(brutos.length / 90);
    const reduzido = [];
    for (let k = 0; k < brutos.length; k += passo) reduzido.push(brutos[k]);
    const ultimo = brutos[brutos.length - 1];
    if (reduzido[reduzido.length - 1] !== ultimo) reduzido.push(ultimo);
    brutos = reduzido;
  }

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
