/**
 * @file export/png.js
 * @description Gera um cartão PNG estilizado da rota (traçado limpo, nome,
 * distância, tempo estimado, curvas e marca d'água sutil) para compartilhar
 * no Strava, Instagram ou WhatsApp.
 */

import { calcularMetricasRota } from '../core/metrics.js';

function coletarTrechos(estado) {
  const segs = Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [];
  const modos = Array.isArray(estado?.modosTraco) ? estado.modosTraco : [];
  const trechos = [];
  const todos = [];
  for (let s = 0; s < segs.length; s += 1) {
    const seg = segs[s];
    if (!Array.isArray(seg)) continue;
    const modo = modos[s] === 'pausa' ? 'pausa' : modos[s] === 'livre' ? 'livre' : 'rua';
    const pts = [];
    for (const pt of seg) {
      const lat = Number(pt?.[0]);
      const lng = Number(pt?.[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        pts.push([lat, lng]);
        todos.push([lat, lng]);
      }
    }
    if (pts.length >= 2) trechos.push({ modo, pts });
  }
  return { trechos, pontos: todos };
}

/**
 * Renderiza a rota em um canvas e dispara o download como PNG.
 * @param {Object} estado
 * @returns {boolean}
 */
export function baixarPNG(estado) {
  const { trechos, pontos } = coletarTrechos(estado);
  if (pontos.length < 2) return false;

  const largura = 1080;
  const altura = 1080;
  const padding = 130;
  const canvas = document.createElement('canvas');
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const metricas = calcularMetricasRota(
    estado?.segmentosRota,
    estado?.perfilRota,
    estado?.modosTraco,
  );

  // Fundo limpo minimalista estilo Draw My Loop
  ctx.fillStyle = '#f6f7f5';
  ctx.fillRect(0, 0, largura, altura);

  // Grade sutil
  ctx.strokeStyle = 'rgba(16, 20, 24, 0.05)';
  ctx.lineWidth = 1;
  for (let x = 0; x < largura; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, altura);
    ctx.stroke();
  }
  for (let y = 0; y < altura; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(largura, y);
    ctx.stroke();
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of pontos) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  const latMid = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.1, Math.cos(latMid));
  const spanX = Math.max(1e-6, (maxLng - minLng) * cosLat);
  const spanY = Math.max(1e-6, maxLat - minLat);

  const areaW = largura - padding * 2;
  const areaH = altura - padding * 2 - 140;
  const escala = Math.min(areaW / spanX, areaH / spanY);
  const offsetX = (largura - spanX * escala) / 2;
  const offsetY = padding + (areaH - spanY * escala) / 2;

  const projetar = ([lat, lng]) => [
    offsetX + (lng - minLng) * cosLat * escala,
    offsetY + (maxLat - lat) * escala,
  ];

  // Sombra suave (apenas trechos ativos — pula 'pausa')
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const tr of trechos) {
    if (tr.modo === 'pausa') continue;
    ctx.beginPath();
    tr.pts.forEach((p, idx) => {
      const [x, y] = projetar(p);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(217, 56, 46, 0.2)';
    ctx.lineWidth = 22;
    ctx.setLineDash([]);
    ctx.stroke();
  }

  // Traço principal ('rua' sólida, 'livre' tracejada vermelha, 'pausa' tracejada cinza)
  for (const tr of trechos) {
    ctx.beginPath();
    tr.pts.forEach((p, idx) => {
      const [x, y] = projetar(p);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    if (tr.modo === 'pausa') {
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 5;
      ctx.setLineDash([12, 12]);
    } else if (tr.modo === 'livre') {
      ctx.strokeStyle = '#d9382e';
      ctx.lineWidth = 8;
      ctx.setLineDash([16, 12]);
    } else {
      ctx.strokeStyle = '#d9382e';
      ctx.lineWidth = 10;
      ctx.setLineDash([]);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Marcador de início (verde) e fim (vermelho)
  const [sx, sy] = projetar(pontos[0]);
  ctx.fillStyle = '#15803d';
  ctx.beginPath();
  ctx.arc(sx, sy, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();

  const [ex, ey] = projetar(pontos[pontos.length - 1]);
  ctx.fillStyle = '#b91c1c';
  ctx.beginPath();
  ctx.arc(ex, ey, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Rodapé de métricas
  const titulo = String(estado?.nomeRota || 'Draw Map Route').slice(0, 40);
  ctx.fillStyle = '#121716';
  ctx.font = '800 42px system-ui, -apple-system, sans-serif';
  ctx.fillText(titulo, 72, altura - 122);

  ctx.fillStyle = '#4c5754';
  ctx.font = '600 28px system-ui, -apple-system, sans-serif';
  const resumo = `${metricas.distanciaKm.toFixed(2)} km  ·  ~${metricas.tempoEstimadoMin} min  ·  ${metricas.curvas} curves  ·  ${metricas.sobreposicaoPct}% overlap`;
  ctx.fillText(resumo, 72, altura - 74);

  ctx.fillStyle = '#121716';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Draw Map', largura - 72, altura - 74);

  const nome = `${titulo.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'draw_map'}.png`;
  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}
