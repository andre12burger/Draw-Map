/**
 * @file core/share.js
 * @description Codificação e decodificação de rotas compartilháveis via hash
 * na URL (`#r=...`), sem necessidade de banco de dados ou login.
 */

const PREFIXO_HASH = '#r=';
const VERSAO_LINK = 1;
const MAX_PONTOS_LINK = 2000;

function paraBase64Url(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  for (const byte of bytes) {
    binario += String.fromCharCode(byte);
  }
  return btoa(binario).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function deBase64Url(codificado) {
  const normalizado = String(codificado ?? '')
    .replaceAll('-', '+')
    .replaceAll('_', '/');
  const padding = (4 - (normalizado.length % 4)) % 4;
  const binario = atob(normalizado + '='.repeat(padding));
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) {
    bytes[i] = binario.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function arredondar(numero, casas = 5) {
  const fator = 10 ** casas;
  return Math.round(Number(numero) * fator) / fator;
}

function pontoValido(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Codifica o desenho/rota atual em uma string Base64URL compacta.
 * @param {Object} estado
 * @returns {string|null}
 */
export function codificarRota(estado) {
  const coordenadas = Array.isArray(estado?.coordenadasNiveis) ? estado.coordenadasNiveis : [];
  if (coordenadas.length < 2) return null;

  const pontosCompactos = coordenadas
    .slice(0, MAX_PONTOS_LINK)
    .map((p) => [arredondar(p?.lat), arredondar(p?.lng)])
    .filter(([lat, lng]) => pontoValido(lat, lng));

  if (pontosCompactos.length < 2) return null;

  const payload = {
    v: VERSAO_LINK,
    n: String(estado?.nomeRota ?? 'Strava Art Route').slice(0, 80),
    p: estado?.perfilRota === 'foot' ? 'foot' : 'bike',
    c: pontosCompactos,
    s: (Array.isArray(estado?.segmentosRota) ? estado.segmentosRota : [])
      .slice(0, MAX_PONTOS_LINK)
      .map((seg) =>
        Array.isArray(seg)
          ? seg
              .slice(0, MAX_PONTOS_LINK)
              .map((pt) => [arredondar(pt?.[0]), arredondar(pt?.[1])])
              .filter(([lat, lng]) => pontoValido(lat, lng))
          : [],
      ),
    m: (Array.isArray(estado?.modosTraco) ? estado.modosTraco : [])
      .slice(0, MAX_PONTOS_LINK)
      .map((modo) => (modo === 'pausa' ? 'p' : modo === 'livre' ? 'l' : 'r')),
  };

  return paraBase64Url(JSON.stringify(payload));
}

/**
 * Decodifica e sanitiza uma string gerada por `codificarRota`.
 * @param {string} codificado
 * @returns {{nomeRota:string, perfilRota:'bike'|'foot', coordenadasNiveis:Array<{lat:number,lng:number}>, segmentosRota:Array<Array<[number,number]>>, modosTraco:Array<'rua'|'livre'>}|null}
 */
export function decodificarRota(codificado) {
  if (!codificado || typeof codificado !== 'string') return null;

  try {
    const bruto = JSON.parse(deBase64Url(codificado));
    if (!bruto || bruto.v !== VERSAO_LINK || !Array.isArray(bruto.c)) return null;

    const coordenadasNiveis = bruto.c
      .slice(0, MAX_PONTOS_LINK)
      .map((par) => ({ lat: Number(par?.[0]), lng: Number(par?.[1]) }))
      .filter((p) => pontoValido(p.lat, p.lng));

    if (coordenadasNiveis.length < 2) return null;

    const segmentosBrutos = Array.isArray(bruto.s)
      ? bruto.s.slice(0, coordenadasNiveis.length).map((seg) =>
          Array.isArray(seg)
            ? seg
                .slice(0, MAX_PONTOS_LINK)
                .map((pt) => [Number(pt?.[0]), Number(pt?.[1])])
                .filter(([lat, lng]) => pontoValido(lat, lng))
            : [],
        )
      : [];
    const segmentosRota = coordenadasNiveis.map((pt, i) => {
      const seg = segmentosBrutos[i];
      if (i === 0) return Array.isArray(seg) && seg.length >= 1 ? seg : [[pt.lat, pt.lng]];
      if (Array.isArray(seg) && seg.length >= 2) return seg;
      const ant = coordenadasNiveis[i - 1];
      return [
        [ant.lat, ant.lng],
        [pt.lat, pt.lng],
      ];
    });

    const modosTraco = Array.isArray(bruto.m)
      ? bruto.m
          .slice(0, coordenadasNiveis.length)
          .map((m) => (m === 'p' ? 'pausa' : m === 'l' ? 'livre' : 'rua'))
      : coordenadasNiveis.map(() => 'rua');

    return {
      nomeRota: String(bruto.n ?? 'Strava Art Route')
        .trim()
        .slice(0, 80),
      perfilRota: bruto.p === 'foot' ? 'foot' : 'bike',
      coordenadasNiveis,
      segmentosRota,
      modosTraco,
    };
  } catch {
    return null;
  }
}

/**
 * Monta a URL completa compartilhável com `#r=...`.
 * @param {Object} estado
 * @param {string} [baseUrl]
 * @returns {string|null}
 */
export function gerarLinkCompartilhavel(
  estado,
  baseUrl = typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/',
) {
  const codigo = codificarRota(estado);
  if (!codigo) return null;
  const limpa = String(baseUrl).split('#')[0];
  return `${limpa}${PREFIXO_HASH}${codigo}`;
}

/**
 * Lê e decodifica o hash da URL atual caso contenha `#r=...`.
 * @param {string} [hash]
 */
export function lerRotaDaUrl(hash = typeof window !== 'undefined' ? window.location.hash : '') {
  if (typeof hash !== 'string' || !hash.startsWith(PREFIXO_HASH)) return null;
  return decodificarRota(hash.slice(PREFIXO_HASH.length));
}
