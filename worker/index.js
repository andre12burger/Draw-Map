/*
 * @file worker/index.js
 * @description Cloudflare Worker (fetch handler leve, zero dependências externas,
 * < 1 ms CPU por requisição) que espelha todos os endpoints `/api/*` do proxy
 * Express em `server/`, mantendo failover BRouter/OSRM, cooldown, cache TTL em
 * memória do isolate, observabilidade JSON estruturada e cabeçalhos de segurança.
 * Static assets (`public/`) são servidos diretamente pela borda via `run_worker_first: ["/api/*"]`.
 */

const VERSAO = '2.1.0';
const RAIO_TERRA_METROS = 6_371_000;
const PERFIS_PERMITIDOS = new Set(['shortest', 'trekking', 'fastbike', 'hiking-beta']);
const PERFIL_PADRAO = 'shortest';
const MAX_PONTOS = 50;
const MAX_PONTOS_ROTA = 25;
const MAX_METROS_POR_PERNA = 8_000;
const MAX_TERMO_BUSCA = 200;
const MAX_BBOX_GRAUS = 0.25;
const MAX_BODY_BYTES = 64 * 1024;
const TIMEOUT_PERNA_MS = 8_000;
const TIMEOUT_TOTAL_MS = 25_000;
const TIMEOUT_COM_FALLBACK_MS = 4_000;
const COOLDOWN_PROVEDOR_MS = 60_000;
const CONCORRENCIA_PERNAS = 4;

const RE_NUMERO = /^-?\d{1,3}(?:\.\d+)?$/;

const PERFIS_ROTA = Object.freeze({
  bike: 'fastbike',
  bicycle: 'fastbike',
  fastbike: 'fastbike',
  trekking: 'trekking',
  shortest: 'shortest',
  foot: 'hiking-beta',
  hiking: 'hiking-beta',
  'hiking-beta': 'hiking-beta',
});

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.tile.openstreetmap.fr https://*.tile.opentopomap.org https://*.tile-cyclosm.openstreetmap.fr https://server.arcgisonline.com",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS_SEGURANCA = Object.freeze({
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
});

class CacheTTL {
  constructor({ ttlMs, maxEntradas = 500 }) {
    this.ttlMs = ttlMs;
    this.maxEntradas = maxEntradas;
    this.entradas = new Map();
  }

  get(chave) {
    const entrada = this.entradas.get(chave);
    if (!entrada) return undefined;
    if (entrada.expiraEm <= Date.now()) {
      this.entradas.delete(chave);
      return undefined;
    }
    this.entradas.delete(chave);
    this.entradas.set(chave, entrada);
    return entrada.valor;
  }

  set(chave, valor) {
    if (this.entradas.has(chave)) this.entradas.delete(chave);
    this.entradas.set(chave, { valor, expiraEm: Date.now() + this.ttlMs });
    while (this.entradas.size > this.maxEntradas) {
      this.entradas.delete(this.entradas.keys().next().value);
    }
  }
}

class ErroUpstream extends Error {
  constructor(
    mensagem,
    { status = 502, statusExterno = null, retryAfter = null, cancelado = false, causa = null } = {},
  ) {
    super(mensagem);
    this.name = 'ErroUpstream';
    this.status = status;
    this.statusExterno = statusExterno;
    this.retryAfter = retryAfter;
    this.cancelado = cancelado;
    this.causa = causa;
  }
}

// Estado compartilhado por isolate (apenas dados puros de cache/saúde de provedores).
const cacheRota = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 500 });
const cachePontos = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 500 });
const cacheGeocode = new CacheTTL({ ttlMs: 24 * 60 * 60 * 1000, maxEntradas: 1000 });
const cacheBarreiras = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 100 });
const cacheRuas = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 60 });
const cacheIconesBusca = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 200 });
const cacheIconesSvg = new CacheTTL({ ttlMs: 24 * 60 * 60 * 1000, maxEntradas: 400 });
const cacheWikiBusca = new CacheTTL({ ttlMs: 30 * 60 * 1000, maxEntradas: 150 });
const cacheWikiImg = new CacheTTL({ ttlMs: 60 * 60 * 1000, maxEntradas: 8 });
const ICONIFY_BASE = 'https://api.iconify.design';
const WIKIMEDIA_API = 'https://commons.wikimedia.org/w/api.php';
const IMAGE_PROXY_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
const TERRARIUM_BASE = 'https://elevation-tiles-prod.s3.us-east-1.amazonaws.com/v2/terrarium';
const REGEX_TERRAIN_PATH = /^\/api\/terrain\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/;
const MAX_TERRAIN_ZOOM = 15;
const MAX_TERRAIN_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const REGEX_ICON_ID = /^[a-z0-9-]+:[a-z0-9-]+$/;
const MAX_SVG_BYTES = 32_768;
const MIMES_IMAGEM = new Set(['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp']);
const DICIONARIO_PT_EN = Object.freeze({
  abacate: 'avocado',
  abacaxi: 'pineapple',
  abelha: 'bee',
  abobora: 'pumpkin',
  acampamento: 'camping',
  aguia: 'eagle',
  alicate: 'pliers',
  alien: 'alien',
  amor: 'love',
  ancora: 'anchor',
  anel: 'ring',
  anjo: 'angel',
  aranha: 'spider',
  arco: 'bow',
  arvore: 'tree',
  astronauta: 'astronaut',
  atomo: 'atom',
  aviao: 'airplane',
  balao: 'balloon',
  balde: 'bucket',
  baleia: 'whale',
  bambu: 'bamboo',
  banana: 'banana',
  bandeira: 'flag',
  barba: 'beard',
  barco: 'boat',
  barraca: 'tent',
  basquete: 'basketball',
  batata: 'fries',
  bateria: 'drums',
  beijo: 'kiss',
  bicicleta: 'bicycle',
  bigode: 'mustache',
  bilhete: 'ticket',
  binoculo: 'binoculars',
  boca: 'lips',
  bola: 'ball',
  bolo: 'cake',
  bolsa: 'purse',
  bomba: 'bomb',
  boneca: 'doll',
  boneco: 'snowman',
  bonsai: 'bonsai',
  borboleta: 'butterfly',
  bota: 'boot',
  boxe: 'boxing',
  bruxa: 'witch',
  bule: 'teapot',
  bussola: 'compass',
  cachecol: 'scarf',
  cachoeira: 'waterfall',
  cachorro: 'dog',
  cacto: 'cactus',
  cadeado: 'lock',
  cadeira: 'chair',
  caderno: 'notebook',
  cafe: 'coffee',
  calca: 'pants',
  calculadora: 'calculator',
  calendario: 'calendar',
  camera: 'camera',
  caminhao: 'truck',
  camisa: 'shirt',
  caneta: 'pen',
  canguru: 'kangaroo',
  cao: 'dog',
  capacete: 'helmet',
  caracol: 'snail',
  carro: 'car',
  carta: 'letter',
  carteira: 'wallet',
  casa: 'house',
  castelo: 'castle',
  cavaleiro: 'knight',
  cavalo: 'horse',
  caveira: 'skull',
  celular: 'smartphone',
  cenoura: 'carrot',
  cerebro: 'brain',
  cereja: 'cherry',
  chapeu: 'hat',
  chave: 'key',
  ciclismo: 'cycling',
  ciclista: 'cyclist',
  cidade: 'city',
  circulo: 'circle',
  cisne: 'swan',
  cobra: 'snake',
  coco: 'coconut',
  coelho: 'rabbit',
  cogumelo: 'mushroom',
  colar: 'necklace',
  colher: 'spoon',
  cometa: 'comet',
  computador: 'computer',
  concha: 'shell',
  copo: 'glass',
  coracao: 'heart',
  coroa: 'crown',
  corredor: 'runner',
  corrida: 'running',
  coruja: 'owl',
  cruz: 'cross',
  cupcake: 'cupcake',
  dado: 'dice',
  danca: 'dance',
  deserto: 'desert',
  diabo: 'devil',
  diamante: 'diamond',
  dinheiro: 'money',
  dino: 'dinosaur',
  dinossauro: 'dinosaur',
  dragao: 'dragon',
  elefante: 'elephant',
  engrenagem: 'gear',
  envelope: 'envelope',
  escudo: 'shield',
  espada: 'sword',
  espiral: 'spiral',
  estrela: 'star',
  faca: 'knife',
  familia: 'family',
  fantasma: 'ghost',
  farol: 'lighthouse',
  fenix: 'phoenix',
  flamingo: 'flamingo',
  flauta: 'flute',
  floco: 'snowflake',
  flor: 'flower',
  floresta: 'forest',
  foca: 'seal',
  fogo: 'fire',
  fogueira: 'campfire',
  foguete: 'rocket',
  folha: 'leaf',
  fone: 'headphone',
  formiga: 'ant',
  frango: 'chicken',
  futebol: 'soccer',
  galaxia: 'galaxy',
  galinha: 'chicken',
  galo: 'rooster',
  garfo: 'fork',
  garrafa: 'bottle',
  gato: 'cat',
  girafa: 'giraffe',
  girassol: 'sunflower',
  globo: 'globe',
  golfinho: 'dolphin',
  guardachuva: 'umbrella',
  guitarra: 'guitar',
  hamburguer: 'burger',
  helicoptero: 'helicopter',
  hexagono: 'hexagon',
  hipopotamo: 'hippo',
  igreja: 'church',
  iguana: 'iguana',
  ilha: 'island',
  infinito: 'infinity',
  ioga: 'yoga',
  jacare: 'alligator',
  joaninha: 'ladybug',
  jornal: 'newspaper',
  labirinto: 'maze',
  lampada: 'bulb',
  lapis: 'pencil',
  laranja: 'orange',
  leao: 'lion',
  limao: 'lemon',
  livro: 'book',
  lobo: 'wolf',
  losango: 'diamond',
  lotus: 'lotus',
  lua: 'moon',
  luva: 'glove',
  maca: 'apple',
  macaco: 'monkey',
  mala: 'suitcase',
  mao: 'hand',
  mapa: 'map',
  mar: 'sea',
  margarida: 'daisy',
  mariposa: 'moth',
  martelo: 'hammer',
  medalha: 'medal',
  meia: 'sock',
  melancia: 'watermelon',
  mesa: 'table',
  microfone: 'microphone',
  microscopio: 'microscope',
  milho: 'corn',
  mochila: 'backpack',
  moeda: 'coin',
  moinho: 'windmill',
  montanha: 'mountain',
  morango: 'strawberry',
  morcego: 'bat',
  moto: 'motorcycle',
  mouse: 'mouse',
  musica: 'music',
  natacao: 'swimming',
  natal: 'christmas',
  navio: 'ship',
  neve: 'snow',
  nota: 'music',
  notebook: 'laptop',
  noticia: 'news',
  noticias: 'newspaper',
  nuvem: 'cloud',
  oculos: 'glasses',
  olho: 'eye',
  onda: 'wave',
  onibus: 'bus',
  orquidea: 'orchid',
  osso: 'bone',
  ovelha: 'sheep',
  ovini: 'ufo',
  palmeira: 'palm tree',
  panda: 'panda',
  panela: 'pan',
  pao: 'bread',
  parafuso: 'screw',
  passaro: 'bird',
  pata: 'paw',
  patins: 'skate',
  pato: 'duck',
  paz: 'peace',
  pe: 'foot',
  peixe: 'fish',
  pena: 'feather',
  pera: 'pear',
  pessoa: 'person',
  piano: 'piano',
  pimenta: 'pepper',
  pinguim: 'penguin',
  pinheiro: 'pine tree',
  pipa: 'kite',
  piramide: 'pyramid',
  pizza: 'pizza',
  planeta: 'planet',
  polvo: 'octopus',
  ponte: 'bridge',
  porco: 'pig',
  praia: 'beach',
  prancha: 'surfboard',
  prato: 'plate',
  predio: 'building',
  prego: 'nail',
  princesa: 'princess',
  puzzle: 'puzzle',
  quadrado: 'square',
  queijo: 'cheese',
  radio: 'radio',
  rainha: 'queen',
  raio: 'lightning',
  raposa: 'fox',
  raquete: 'racket',
  rato: 'mouse',
  rei: 'king',
  relogio: 'clock',
  revista: 'magazine',
  rinoceronte: 'rhinoceros',
  rio: 'river',
  robo: 'robot',
  rosa: 'rose',
  rosto: 'face',
  saia: 'skirt',
  sapato: 'shoe',
  sapo: 'frog',
  saturno: 'saturn',
  saxofone: 'saxophone',
  sereia: 'mermaid',
  serrote: 'saw',
  seta: 'arrow',
  sino: 'bell',
  skate: 'skateboard',
  sol: 'sun',
  sorriso: 'smile',
  sorvete: 'ice cream',
  surf: 'surf',
  sushi: 'sushi',
  taca: 'wine glass',
  taco: 'taco',
  tambor: 'drum',
  tartaruga: 'turtle',
  teclado: 'keyboard',
  teia: 'web',
  telefone: 'phone',
  telescopio: 'telescope',
  tenis: 'shoe',
  tesoura: 'scissors',
  tigre: 'tiger',
  tiranossauro: 't-rex',
  tomate: 'tomato',
  torre: 'tower',
  trem: 'train',
  trevo: 'clover',
  triangulo: 'triangle',
  trofeu: 'trophy',
  trompete: 'trumpet',
  trono: 'throne',
  tubarao: 'shark',
  tulipa: 'tulip',
  tv: 'tv',
  unicornio: 'unicorn',
  urso: 'bear',
  uva: 'grape',
  vaca: 'cow',
  vampiro: 'vampire',
  vassoura: 'broom',
  vela: 'candle',
  vestido: 'dress',
  violao: 'guitar',
  violino: 'violin',
  vulcao: 'volcano',
  xadrez: 'chess',
  xicara: 'cup',
  zebra: 'zebra',
});

function traduzirTermoBusca(termo) {
  const limpo = String(termo ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!limpo) return { query: '', translated: false };
  if (DICIONARIO_PT_EN[limpo]) return { query: DICIONARIO_PT_EN[limpo], translated: true };
  let mudou = false;
  const query = limpo
    .split(/\s+/)
    .map((tok) => {
      if (DICIONARIO_PT_EN[tok]) {
        mudou = true;
        return DICIONARIO_PT_EN[tok];
      }
      return tok;
    })
    .join(' ');
  return { query, translated: mudou };
}

function filtrarIconesPorEstilo(ids, style = 'all') {
  if (style === 'outline') {
    const out = ids.filter((id) =>
      /(outline|line|linear|stroke|thin|light|regular|lucide:|tabler:|feather:|heroicons:)/i.test(
        id,
      ),
    );
    return out.length > 0 ? out : ids;
  }
  if (style === 'solid') {
    const sol = ids.filter(
      (id) =>
        /(solid|fill|filled|glyph|fa6-solid:|mdi:|game-icons:|bxs:|ic:baseline|ic:round)/i.test(
          id,
        ) && !/(outline|line|linear)/i.test(id),
    );
    return sol.length > 0 ? sol : ids;
  }
  return ids;
}

function urlImagemPermitida(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:' || !IMAGE_PROXY_HOSTS.has(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
const cooldownAte = new Map();
const cooldownOverpassAte = new Map();

function logJson(level, msg, fields = {}) {
  const payload = JSON.stringify({
    ...fields,
    ts: new Date().toISOString(),
    level,
    service: 'draw-map-worker',
    msg,
  });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}

function respostaJson(corpo, status = 200, extras = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...HEADERS_SEGURANCA,
      ...extras,
    },
  });
}

function respostaErroUpstream(erro, contexto) {
  if (erro instanceof ErroUpstream && erro.cancelado) {
    return new Response(null, { status: 499 });
  }
  const status = erro instanceof ErroUpstream ? erro.status : 500;
  if (status >= 500) {
    logJson('error', 'Upstream request failed', {
      context: contexto,
      status,
      upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
      error: erro?.message ?? String(erro),
    });
  }
  const corpo = { erro: erro?.message || 'Erro interno.' };
  const extras = {};
  if (erro instanceof ErroUpstream && erro.statusExterno) corpo.upstream = erro.statusExterno;
  if (erro instanceof ErroUpstream && erro.retryAfter) {
    extras['Retry-After'] = String(erro.retryAfter);
  }
  return respostaJson(corpo, status, extras);
}

function inteiroPositivo(valor, padrao) {
  const numero = Number.parseInt(valor, 10);
  return Number.isFinite(numero) && numero > 0 ? numero : padrao;
}

function listaUrls(valor, padrao) {
  const bruto = valor === undefined ? padrao : valor;
  return String(bruto)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function obterConfig(env = {}) {
  const contato = env.CONTACT_EMAIL || 'contato@strava-art-generator.local';
  const brouterUrl = env.BROUTER_URL || 'https://brouter.de/brouter';
  const brouterFallbackUrls = listaUrls(
    env.BROUTER_FALLBACK_URLS,
    'https://bikerouter.de/brouter-engine/brouter',
  ).filter((url) => url !== brouterUrl);
  const osrmFallbackUrl =
    env.OSRM_FALLBACK_URL === undefined
      ? 'https://routing.openstreetmap.de'
      : String(env.OSRM_FALLBACK_URL).trim();

  const overpassUrl = env.OVERPASS_URL || 'https://lz4.overpass-api.de/api/interpreter';
  const overpassFallbackUrls = listaUrls(
    env.OVERPASS_FALLBACK_URLS,
    'https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://overpass.private.coffee/api/interpreter',
  ).filter((url) => url !== overpassUrl);

  return {
    versao: VERSAO,
    ambiente: env.NODE_ENV || 'production',
    userAgent: `StravaArtGenerator/${VERSAO} (+${contato})`,
    brouterUrl,
    brouterFallbackUrls,
    osrmFallbackUrl,
    nominatimUrl: env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
    overpassUrl,
    overpassFallbackUrls,
    upstreamTimeoutMs: inteiroPositivo(env.UPSTREAM_TIMEOUT_MS, 12_000),
  };
}

function pontoValido(ponto) {
  if (!Array.isArray(ponto) || ponto.length < 2) return false;
  const lat = Number(ponto[0]);
  const lng = Number(ponto[1]);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function haversine(a, b) {
  if (!pontoValido(a) || !pontoValido(b)) return 0;
  const rad = (g) => (g * Math.PI) / 180;
  const lat1 = rad(Number(a[0]));
  const lat2 = rad(Number(b[0]));
  const dLat = lat2 - lat1;
  const dLng = rad(Number(b[1]) - Number(a[1]));
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_TERRA_METROS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function totalLength(pontos) {
  if (!Array.isArray(pontos)) return 0;
  let total = 0;
  for (let i = 1; i < pontos.length; i += 1) {
    total += haversine(pontos[i - 1], pontos[i]);
  }
  return total;
}

function analisarCoordenada(valor) {
  if (typeof valor !== 'string') return null;
  const partes = valor.split(',');
  if (partes.length !== 2) return null;
  const [lonTexto, latTexto] = partes;
  if (!RE_NUMERO.test(lonTexto) || !RE_NUMERO.test(latTexto)) return null;
  const lon = Number(lonTexto);
  const lat = Number(latTexto);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return { lon, lat };
}

function validarLonLats(valor) {
  if (typeof valor !== 'string' || valor.trim() === '') {
    return { valido: false, erro: 'O parâmetro "lonlats" é obrigatório.' };
  }
  const partes = valor.split('|');
  if (partes.length < 2) {
    return { valido: false, erro: 'Informe pelo menos dois pontos em "lonlats".' };
  }
  if (partes.length > MAX_PONTOS) {
    return { valido: false, erro: `"lonlats" aceita no máximo ${MAX_PONTOS} pontos.` };
  }
  const coordenadas = [];
  for (const parte of partes) {
    const coord = analisarCoordenada(parte);
    if (!coord) {
      return { valido: false, erro: 'Coordenada inválida em "lonlats". Use "lon,lat".' };
    }
    coordenadas.push(coord);
  }
  return {
    valido: true,
    valor: coordenadas.map(({ lon, lat }) => `${lon},${lat}`).join('|'),
  };
}

function normalizarPerfil(perfil) {
  return typeof perfil === 'string' && PERFIS_PERMITIDOS.has(perfil) ? perfil : PERFIL_PADRAO;
}

function validarTermoBusca(termo) {
  if (typeof termo !== 'string') {
    return { valido: false, erro: 'O parâmetro "q" é obrigatório.' };
  }
  const limpo = termo
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpo.length < 2) {
    return { valido: false, erro: 'Informe pelo menos 2 caracteres para a busca.' };
  }
  if (limpo.length > MAX_TERMO_BUSCA) {
    return {
      valido: false,
      erro: `O termo de busca deve ter no máximo ${MAX_TERMO_BUSCA} caracteres.`,
    };
  }
  return { valido: true, valor: limpo };
}

function validarPontosRota(pontos) {
  if (!Array.isArray(pontos)) {
    return { valido: false, erro: 'O corpo deve conter "points" como lista de pares [lat, lng].' };
  }
  if (pontos.length < 2) {
    return { valido: false, erro: 'Informe pelo menos dois pontos em "points".' };
  }
  if (pontos.length > MAX_PONTOS_ROTA) {
    return {
      valido: false,
      erro: `"points" deve ter no máximo ${MAX_PONTOS_ROTA} pontos por requisição.`,
    };
  }
  const normalizados = [];
  for (const ponto of pontos) {
    if (!Array.isArray(ponto) || ponto.length < 2) {
      return { valido: false, erro: 'Cada ponto deve ser um par [lat, lng].' };
    }
    const lat = Number(ponto[0]);
    const lng = Number(ponto[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { valido: false, erro: 'Latitude e longitude devem ser números finitos.' };
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return {
        valido: false,
        erro: 'Latitude deve estar em [-90, 90] e longitude em [-180, 180].',
      };
    }
    normalizados.push([lat, lng]);
  }
  return { valido: true, valor: normalizados };
}

function mapearPerfilRota(perfil) {
  if (typeof perfil !== 'string') return null;
  return PERFIS_ROTA[perfil.trim().toLowerCase()] ?? null;
}

function validarBbox(params) {
  const sRaw = params.get('south');
  const wRaw = params.get('west');
  const nRaw = params.get('north');
  const eRaw = params.get('east');
  const south = sRaw === null || sRaw === '' ? NaN : Number(sRaw);
  const west = wRaw === null || wRaw === '' ? NaN : Number(wRaw);
  const north = nRaw === null || nRaw === '' ? NaN : Number(nRaw);
  const east = eRaw === null || eRaw === '' ? NaN : Number(eRaw);

  if (
    !Number.isFinite(south) ||
    !Number.isFinite(west) ||
    !Number.isFinite(north) ||
    !Number.isFinite(east)
  ) {
    return { valido: false, erro: 'Parâmetros south, west, north e east são obrigatórios.' };
  }
  if (south < -90 || north > 90 || west < -180 || east > 180 || south >= north || west >= east) {
    return { valido: false, erro: 'Bounding box inválida.' };
  }
  if (north - south > MAX_BBOX_GRAUS || east - west > MAX_BBOX_GRAUS) {
    return {
      valido: false,
      erro: 'Área muito grande. Aproxime o zoom antes de carregar esta camada.',
    };
  }
  return {
    valido: true,
    bbox: `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`,
  };
}

async function buscarJson(url, { timeoutMs, headers = {}, signal = null, userAgent }) {
  let resposta;
  const sinalCombinado = signal
    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
    : AbortSignal.timeout(timeoutMs);

  try {
    resposta = await fetch(url, {
      signal: sinalCombinado,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        'User-Agent': userAgent,
        ...headers,
      },
    });
  } catch (erro) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
        causa: erro,
      });
    }
    const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
    throw new ErroUpstream(
      expirou
        ? 'O serviço externo excedeu o tempo limite.'
        : 'Falha de rede ao acessar o serviço externo.',
      { status: expirou ? 504 : 502, causa: erro },
    );
  }

  if (!resposta.ok) {
    const retryAfter =
      resposta.status === 429 ? (resposta.headers?.get?.('retry-after') ?? null) : null;
    throw new ErroUpstream('O serviço externo retornou um erro.', {
      status: resposta.status === 429 ? 503 : 502,
      statusExterno: resposta.status,
      retryAfter,
    });
  }

  const texto = await resposta.text();
  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new ErroUpstream('O serviço externo devolveu uma resposta inválida.', {
      status: 502,
      causa: erro,
    });
  }
}

function construirProvedores(cfg) {
  const provedores = [];
  if (cfg.brouterUrl) {
    provedores.push({ id: 'brouter', tipo: 'brouter', baseUrl: cfg.brouterUrl });
  }
  for (const url of cfg.brouterFallbackUrls) {
    if (url && url !== cfg.brouterUrl) {
      provedores.push({ id: 'brouter-fallback', tipo: 'brouter', baseUrl: url });
    }
  }
  if (cfg.osrmFallbackUrl) {
    provedores.push({ id: 'osrm-fallback', tipo: 'osrm', baseUrl: cfg.osrmFallbackUrl });
  }
  return provedores;
}

function ordenarProvedores(provedores, agora) {
  const saudaveis = [];
  const emCooldown = [];
  for (const provedor of provedores) {
    if ((cooldownAte.get(provedor.baseUrl) ?? 0) > agora) emCooldown.push(provedor);
    else saudaveis.push(provedor);
  }
  return saudaveis.concat(emCooldown);
}

function montarUrlProvedor(provedor, lonlats, perfil) {
  if (provedor.tipo === 'osrm') {
    const modoOsrm = perfil === 'fastbike' || perfil === 'trekking' ? 'bike' : 'foot';
    const baseLimpa = provedor.baseUrl.replace(/\/+$/, '');
    const coordenadas = lonlats.replace(/\|/g, ';');
    const url = new URL(`${baseLimpa}/routed-${modoOsrm}/route/v1/${modoOsrm}/${coordenadas}`);
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    return url;
  }
  const url = new URL(provedor.baseUrl);
  url.searchParams.set('lonlats', lonlats);
  url.searchParams.set('profile', perfil);
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('alternativeidx', '0');
  return url;
}

function converterOsrmParaGeoJson(dados) {
  if (dados?.code === 'NoRoute' || dados?.code === 'NoSegment') {
    throw new ErroUpstream('Nenhuma rota foi encontrada para os pontos informados.', {
      status: 422,
    });
  }
  const rota = dados?.routes?.[0];
  const coordenadas = rota?.geometry?.coordinates;
  if (dados?.code !== 'Ok' || !Array.isArray(coordenadas) || coordenadas.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }
  const distancia = Number(rota.distance);
  const duracao = Number(rota.duration);
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          creator: 'OSRM-fallback',
          'track-length': String(
            Number.isFinite(distancia) && distancia > 0 ? Math.round(distancia) : 0,
          ),
          'total-time': String(Number.isFinite(duracao) && duracao > 0 ? Math.round(duracao) : 0),
        },
        geometry: { type: 'LineString', coordinates: coordenadas },
      },
    ],
  };
}

function erroSemFailover(erro) {
  if (!(erro instanceof ErroUpstream)) return false;
  if (erro.cancelado || erro.status === 422) return true;
  const statusExterno = Number(erro.statusExterno);
  return (
    Number.isFinite(statusExterno) &&
    statusExterno >= 400 &&
    statusExterno < 500 &&
    statusExterno !== 404 &&
    statusExterno !== 429
  );
}

async function buscarGeoJsonRota({ lonlats, perfil, timeoutMs, signal, cfg, contexto }) {
  const provedores = construirProvedores(cfg);
  const inicio = Date.now();
  const fila = ordenarProvedores(provedores, inicio);
  let ultimoErro = null;

  for (let i = 0; i < fila.length; i += 1) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
      });
    }
    const provedor = fila[i];
    const restante = timeoutMs - (Date.now() - inicio);
    if (restante <= 0) {
      throw (
        ultimoErro ?? new ErroUpstream('O serviço externo excedeu o tempo limite.', { status: 504 })
      );
    }
    const temProximo = i < fila.length - 1;
    const timeoutTentativa = temProximo ? Math.min(TIMEOUT_COM_FALLBACK_MS, restante) : restante;

    try {
      const url = montarUrlProvedor(provedor, lonlats, perfil);
      const bruto = await buscarJson(url, {
        timeoutMs: timeoutTentativa,
        signal,
        userAgent: cfg.userAgent,
      });
      const dados = provedor.tipo === 'osrm' ? converterOsrmParaGeoJson(bruto) : bruto;

      if (!dados || !Array.isArray(dados.features) || dados.features.length === 0) {
        throw new ErroUpstream('Nenhuma rota foi encontrada para os pontos informados.', {
          status: 422,
        });
      }
      const geometria = dados.features[0]?.geometry?.coordinates;
      if (!Array.isArray(geometria) || geometria.length < 2) {
        throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
      }
      cooldownAte.delete(provedor.baseUrl);
      return { dados, provider: provedor.id };
    } catch (erro) {
      if (erroSemFailover(erro)) throw erro;
      ultimoErro = erro;
      cooldownAte.set(provedor.baseUrl, Date.now() + COOLDOWN_PROVEDOR_MS);
      if (temProximo) {
        logJson('warn', 'Routing provider failed, trying fallback', {
          context: contexto,
          provider: provedor.id,
          nextProvider: fila[i + 1].id,
          status: erro instanceof ErroUpstream ? erro.status : 500,
          upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
          error: erro?.message ?? String(erro),
        });
      }
    }
  }

  throw (
    ultimoErro ?? new ErroUpstream('Nenhum provedor de roteamento disponível.', { status: 502 })
  );
}

function chaveCachePontos(perfil, pontos) {
  return `${perfil}|${pontos.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(';')}`;
}

function extrairPerna(dados) {
  const feature = dados?.features?.[0];
  const coordenadas = feature?.geometry?.coordinates;
  if (!Array.isArray(coordenadas) || coordenadas.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }
  const pontos = coordenadas
    .map((coord) => [Number(coord?.[1]), Number(coord?.[0])])
    .filter((ponto) => pontoValido(ponto));
  if (pontos.length < 2) {
    throw new ErroUpstream('O roteador devolveu uma geometria inválida.', { status: 502 });
  }
  const propriedades = feature?.properties ?? {};
  const distancia = Number(propriedades['track-length']);
  const duracao = Number(propriedades['total-time']);
  return {
    coordinates: pontos,
    distance: Number.isFinite(distancia) && distancia > 0 ? distancia : totalLength(pontos),
    duration: Number.isFinite(duracao) && duracao > 0 ? duracao : 0,
  };
}

function extrairGeometrias(dados) {
  const elementos = Array.isArray(dados?.elements) ? dados.elements : [];
  const linhas = [];
  for (const el of elementos) {
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const coords = el.geometry
      .map((p) => [Number(p.lat), Number(p.lon)])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
    if (coords.length < 2) continue;
    const item = {
      tipo: el.tags?.waterway
        ? 'waterway'
        : el.tags?.railway
          ? 'railway'
          : el.tags?.highway || 'road',
      coords,
    };
    if (Array.isArray(el.nodes) && el.nodes.length === coords.length) {
      item.nodes = el.nodes.map((n) => String(n));
    }
    linhas.push(item);
  }
  return linhas;
}

async function consultarEndpointOverpass(endpoint, consulta, timeoutMs, cfg, signal) {
  const sinalCombinado = signal
    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
    : AbortSignal.timeout(timeoutMs);

  let resposta;
  try {
    resposta = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': cfg.userAgent,
      },
      body: new URLSearchParams({ data: consulta }).toString(),
      signal: sinalCombinado,
    });
  } catch (erro) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
        causa: erro,
      });
    }
    const expirou = erro?.name === 'TimeoutError' || erro?.name === 'AbortError';
    throw new ErroUpstream(
      expirou ? 'Overpass API excedeu o tempo limite.' : 'Falha de rede ao acessar a Overpass API.',
      { status: expirou ? 504 : 502, causa: erro },
    );
  }

  if (!resposta.ok) {
    const retryAfter =
      resposta.status === 429 ? (resposta.headers?.get?.('retry-after') ?? null) : null;
    throw new ErroUpstream('Overpass API indisponível no momento.', {
      status: resposta.status === 429 ? 503 : 502,
      statusExterno: resposta.status,
      retryAfter,
    });
  }

  const texto = await resposta.text();
  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new ErroUpstream('Overpass API devolveu uma resposta inválida.', {
      status: 502,
      causa: erro,
    });
  }
}

async function consultarOverpass(consulta, cfg, signal, contexto) {
  const endpoints = [cfg.overpassUrl, ...cfg.overpassFallbackUrls].filter(Boolean);
  const inicio = Date.now();
  const saudaveis = [];
  const emCooldown = [];
  for (const ep of endpoints) {
    if ((cooldownOverpassAte.get(ep) ?? 0) > inicio) emCooldown.push(ep);
    else saudaveis.push(ep);
  }
  const fila = saudaveis.concat(emCooldown);
  let ultimoErro = null;

  for (let i = 0; i < fila.length; i += 1) {
    if (signal?.aborted) {
      throw new ErroUpstream('Requisição cancelada pelo cliente.', {
        status: 499,
        cancelado: true,
      });
    }
    const endpoint = fila[i];
    const restante = cfg.upstreamTimeoutMs - (Date.now() - inicio);
    if (restante <= 0) {
      throw ultimoErro ?? new ErroUpstream('Overpass API excedeu o tempo limite.', { status: 504 });
    }
    const temProximo = i < fila.length - 1;
    const timeoutTentativa = temProximo ? Math.min(4_500, restante) : restante;

    try {
      const dados = await consultarEndpointOverpass(
        endpoint,
        consulta,
        timeoutTentativa,
        cfg,
        signal,
      );
      cooldownOverpassAte.delete(endpoint);
      return dados;
    } catch (erro) {
      if (erro instanceof ErroUpstream && erro.cancelado) throw erro;
      ultimoErro = erro;
      cooldownOverpassAte.set(endpoint, Date.now() + COOLDOWN_PROVEDOR_MS);
      if (temProximo) {
        logJson('warn', 'Overpass endpoint failed, trying fallback', {
          context: contexto,
          endpoint,
          nextEndpoint: fila[i + 1],
          status: erro instanceof ErroUpstream ? erro.status : 500,
          upstream: erro instanceof ErroUpstream ? (erro.statusExterno ?? null) : null,
          error: erro?.message ?? String(erro),
        });
      }
    }
  }

  throw ultimoErro ?? new ErroUpstream('Overpass API indisponível no momento.', { status: 502 });
}

async function lerJsonLimitado(request) {
  const tamanhoHeader = Number(request.headers.get('content-length') || 0);
  if (tamanhoHeader > MAX_BODY_BYTES) {
    return { erro: respostaJson({ erro: 'Corpo da requisição demasiado grande.' }, 413) };
  }
  const texto = await request.text();
  if (new TextEncoder().encode(texto).byteLength > MAX_BODY_BYTES) {
    return { erro: respostaJson({ erro: 'Corpo da requisição demasiado grande.' }, 413) };
  }
  try {
    return { valor: JSON.parse(texto) };
  } catch {
    return { erro: respostaJson({ erro: 'Corpo JSON inválido.' }, 400) };
  }
}

async function handleSnap(url, request, cfg) {
  const latRaw = url.searchParams.get('lat');
  const lngRaw = url.searchParams.get('lng');
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    latRaw === null ||
    lngRaw === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return respostaJson({ erro: 'Parâmetros "lat" e "lng" válidos são obrigatórios.' }, 400);
  }

  const perfil = normalizarPerfil(url.searchParams.get('profile'));
  const modoOsrm = perfil === 'fastbike' || perfil === 'trekking' ? 'bike' : 'foot';
  const chave = `snap:${modoOsrm}:${lat.toFixed(5)},${lng.toFixed(5)}`;
  const emCache = cacheRota.get(chave);
  if (emCache) {
    return respostaJson(emCache.dados, 200, {
      'X-Cache': 'HIT',
      'X-Routing-Provider': 'osrm-nearest',
      'Cache-Control': 'public, max-age=3600',
    });
  }

  if (!cfg.osrmFallbackUrl) {
    return respostaJson({ erro: 'Serviço de snap indisponível.' }, 503);
  }

  const baseLimpa = cfg.osrmFallbackUrl.replace(/\/+$/, '');
  const destino = new URL(`${baseLimpa}/routed-${modoOsrm}/nearest/v1/${modoOsrm}/${lng},${lat}`);
  destino.searchParams.set('number', '1');

  try {
    const dados = await buscarJson(destino, {
      timeoutMs: 4_000,
      signal: request.signal,
      userAgent: cfg.userAgent,
    });
    const loc = dados?.waypoints?.[0]?.location;
    if (dados?.code !== 'Ok' || !Array.isArray(loc) || loc.length < 2) {
      throw new ErroUpstream('Nenhum ponto de via próximo encontrado.', { status: 422 });
    }
    const ponto = {
      lat: Number(loc[1]),
      lng: Number(loc[0]),
      distance_m: Math.round(Number(dados.waypoints[0].distance) || 0),
    };
    cacheRota.set(chave, { dados: ponto, provider: 'osrm-nearest' });
    return respostaJson(ponto, 200, {
      'X-Cache': 'MISS',
      'X-Routing-Provider': 'osrm-nearest',
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (erro) {
    if (erro instanceof ErroUpstream && erro.cancelado) return new Response(null, { status: 499 });
    return respostaErroUpstream(erro, 'snap OSRM');
  }
}

async function handleRota(url, request, cfg) {
  const validacao = validarLonLats(url.searchParams.get('lonlats'));
  if (!validacao.valido) return respostaJson({ erro: validacao.erro }, 400);

  const perfil = normalizarPerfil(url.searchParams.get('profile'));
  const chave = `${perfil}:${validacao.valor}`;
  const emCache = cacheRota.get(chave);
  if (emCache) {
    return respostaJson(emCache.dados, 200, {
      'X-Cache': 'HIT',
      'X-Routing-Provider': emCache.provider,
      'Cache-Control': 'public, max-age=3600',
    });
  }

  try {
    const resultado = await buscarGeoJsonRota({
      lonlats: validacao.valor,
      perfil,
      timeoutMs: cfg.upstreamTimeoutMs,
      signal: request.signal,
      cfg,
      contexto: 'roteamento',
    });
    cacheRota.set(chave, resultado);
    return respostaJson(resultado.dados, 200, {
      'X-Cache': 'MISS',
      'X-Routing-Provider': resultado.provider,
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (erro) {
    if (erro instanceof ErroUpstream && erro.cancelado) return new Response(null, { status: 499 });
    return respostaErroUpstream(erro, 'roteamento');
  }
}

async function handleRoutePoints(request, cfg) {
  const leitura = await lerJsonLimitado(request);
  if (leitura.erro) return leitura.erro;

  const validacao = validarPontosRota(leitura.valor?.points);
  if (!validacao.valido) return respostaJson({ erro: validacao.erro }, 400);

  const perfil = mapearPerfilRota(leitura.valor?.profile ?? 'bike');
  if (!perfil) return respostaJson({ erro: 'Perfil inválido. Use "bike" ou "foot".' }, 400);

  const pontos = validacao.valor;
  for (let i = 1; i < pontos.length; i += 1) {
    const distancia = haversine(pontos[i - 1], pontos[i]);
    if (distancia > MAX_METROS_POR_PERNA) {
      return respostaJson(
        {
          erro: `A perna ${i} tem ${Math.round(distancia)} m; o máximo permitido é ${MAX_METROS_POR_PERNA} m.`,
        },
        422,
      );
    }
  }

  const chave = chaveCachePontos(perfil, pontos);
  const emCache = cachePontos.get(chave);
  if (emCache) {
    return respostaJson(emCache, 200, {
      'X-Cache': 'HIT',
      'Cache-Control': 'public, max-age=3600',
    });
  }

  const inicioExecucao = Date.now();
  try {
    const totalPernas = pontos.length - 1;
    const pernas = new Array(totalPernas);
    let proximoIndice = 0;

    async function executarWorker() {
      while (proximoIndice < totalPernas) {
        const indice = proximoIndice;
        proximoIndice += 1;

        const restante = TIMEOUT_TOTAL_MS - (Date.now() - inicioExecucao);
        if (restante <= 0) {
          throw new ErroUpstream('O roteamento excedeu o tempo limite total.', { status: 504 });
        }
        const inicioPerna = pontos[indice];
        const fimPerna = pontos[indice + 1];
        const chavePerna = `perna|${chaveCachePontos(perfil, [inicioPerna, fimPerna])}`;
        const pernaCache = cachePontos.get(chavePerna);
        if (pernaCache) {
          pernas[indice] = pernaCache;
          continue;
        }

        const lonlats = `${inicioPerna[1]},${inicioPerna[0]}|${fimPerna[1]},${fimPerna[0]}`;
        try {
          const { dados } = await buscarGeoJsonRota({
            lonlats,
            perfil,
            timeoutMs: Math.min(TIMEOUT_PERNA_MS, restante),
            signal: request.signal,
            cfg,
            contexto: 'roteamento multi-ponto',
          });
          const resultado = extrairPerna(dados);
          cachePontos.set(chavePerna, resultado);
          pernas[indice] = resultado;
        } catch (erro) {
          if (
            erro instanceof ErroUpstream &&
            Number(erro.statusExterno) >= 400 &&
            Number(erro.statusExterno) < 500 &&
            Number(erro.statusExterno) !== 429
          ) {
            throw new ErroUpstream('O roteador não encontrou rota para uma das pernas.', {
              status: 422,
              statusExterno: erro.statusExterno,
              causa: erro,
            });
          }
          throw erro;
        }
      }
    }

    const workers = Array.from({ length: Math.min(CONCORRENCIA_PERNAS, totalPernas) }, () =>
      executarWorker(),
    );
    await Promise.all(workers);

    const ultima = pernas[pernas.length - 1];
    const resposta = {
      coordinates: pernas.reduce(
        (acumulado, perna, indice) =>
          acumulado.concat(indice === 0 ? perna.coordinates : perna.coordinates.slice(1)),
        [],
      ),
      distance_m: pernas.reduce((soma, perna) => soma + perna.distance, 0),
      duration_s: pernas.reduce((soma, perna) => soma + perna.duration, 0),
      snapped_waypoints: pernas
        .map((perna) => perna.coordinates[0])
        .concat([ultima.coordinates[ultima.coordinates.length - 1]]),
      legs: pernas.map((perna) => ({
        distance_m: Math.round(perna.distance),
        duration_s: Math.round(perna.duration),
      })),
      profile: perfil,
    };

    cachePontos.set(chave, resposta);
    return respostaJson(resposta, 200, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (erro) {
    if (erro instanceof ErroUpstream && erro.cancelado) return new Response(null, { status: 499 });
    return respostaErroUpstream(erro, 'roteamento multi-ponto');
  }
}

async function handlePesquisa(url, request, cfg) {
  const validacao = validarTermoBusca(url.searchParams.get('q'));
  if (!validacao.valido) return respostaJson({ erro: validacao.erro }, 400);

  const termo = validacao.valor;
  const chave = termo.toLowerCase();
  const emCache = cacheGeocode.get(chave);
  if (emCache) {
    return respostaJson(emCache, 200, {
      'X-Cache': 'HIT',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=3600',
    });
  }

  const destino = new URL('/search', cfg.nominatimUrl);
  destino.searchParams.set('q', termo);
  destino.searchParams.set('format', 'jsonv2');
  destino.searchParams.set('limit', '5');
  destino.searchParams.set('addressdetails', '1');
  destino.searchParams.set('dedupe', '1');

  try {
    const dados = await buscarJson(destino, {
      timeoutMs: cfg.upstreamTimeoutMs,
      headers: { 'User-Agent': `${cfg.userAgent} Nominatim` },
      signal: request.signal,
      userAgent: cfg.userAgent,
    });
    if (!Array.isArray(dados)) {
      return respostaJson({ erro: 'Resposta inválida do serviço de geocodificação.' }, 502);
    }
    const resultados = dados
      .map((local) => ({
        lat: Number(local.lat),
        lon: Number(local.lon),
        display_name: String(local.display_name || ''),
      }))
      .filter(
        (local) =>
          Number.isFinite(local.lat) && Number.isFinite(local.lon) && local.display_name.length > 0,
      );
    cacheGeocode.set(chave, resultados);
    return respostaJson(resultados, 200, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=3600',
    });
  } catch (erro) {
    if (erro instanceof ErroUpstream && erro.cancelado) return new Response(null, { status: 499 });
    return respostaErroUpstream(erro, 'geocodificação');
  }
}

async function handleOverpass(url, request, cfg, tipo) {
  const validacao = validarBbox(url.searchParams);
  if (!validacao.valido) return respostaJson({ erro: validacao.erro }, 400);

  const cache = tipo === 'barriers' ? cacheBarreiras : cacheRuas;
  const emCache = cache.get(validacao.bbox);
  if (emCache) {
    return respostaJson(emCache, 200, {
      'X-Cache': 'HIT',
      'Cache-Control': 'public, max-age=1800',
    });
  }

  const query =
    tipo === 'barriers'
      ? `[out:json][timeout:10];(
        way["waterway"~"river|canal"](${validacao.bbox});
        way["railway"~"rail|subway|light_rail"](${validacao.bbox});
        way["highway"~"motorway|trunk"](${validacao.bbox});
      );out geom 250;`
      : `[out:json][timeout:10];(
        way["highway"~"residential|unclassified|tertiary|secondary|primary|living_street|pedestrian|footway|path|cycleway|service"]["access"!~"^(private|no)$"](${validacao.bbox});
      );out geom 400;`;

  try {
    const contexto = tipo === 'barriers' ? 'barreiras Overpass' : 'ruas Overpass';
    const dados = await consultarOverpass(query, cfg, request.signal, contexto);
    const resposta = { [tipo]: extrairGeometrias(dados) };
    cache.set(validacao.bbox, resposta);
    return respostaJson(resposta, 200, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=1800',
    });
  } catch (erro) {
    if (erro instanceof ErroUpstream && erro.cancelado) return new Response(null, { status: 499 });
    return respostaErroUpstream(erro, tipo === 'barriers' ? 'barreiras Overpass' : 'ruas Overpass');
  }
}

async function handleIconsSearch(url, request, cfg) {
  const qRaw = String(url.searchParams.get('q') ?? '')
    .trim()
    .slice(0, 60);
  if (qRaw.length < 2) {
    return respostaJson({ erro: 'Informe ao menos 2 caracteres para buscar ícones.' }, 400);
  }
  const { query, translated } = traduzirTermoBusca(qRaw);
  const styleRaw = String(url.searchParams.get('style') ?? 'all').toLowerCase();
  const style = styleRaw === 'outline' || styleRaw === 'solid' ? styleRaw : 'all';
  const limitParam = url.searchParams.get('limit');
  const limitBruto = limitParam === null || limitParam === '' ? NaN : Number(limitParam);
  const limit = Number.isFinite(limitBruto)
    ? Math.max(1, Math.min(128, Math.trunc(limitBruto)))
    : 128;
  const upstreamLimit = Math.min(999, style === 'all' ? limit : 128);

  const chave = `${query.toLowerCase()}|${limit}|${style}`;
  const cached = cacheIconesBusca.get(chave);
  if (cached) {
    return respostaJson(cached, 200, {
      'X-Cache': 'HIT',
      'Cache-Control': 'public, max-age=3600',
    });
  }

  const endpoint = `${ICONIFY_BASE}/search?${new URLSearchParams({
    query,
    limit: String(upstreamLimit),
  }).toString()}`;
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: 'application/json', 'User-Agent': cfg.userAgent },
      signal: request.signal
        ? AbortSignal.any([AbortSignal.timeout(5_000), request.signal])
        : AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      throw new ErroUpstream('Iconify API indisponível no momento.', {
        status: res.status === 429 ? 503 : 502,
        statusExterno: res.status,
      });
    }
    const dados = await res.json();
    const validIds = (Array.isArray(dados?.icons) ? dados.icons : []).filter(
      (id) => typeof id === 'string' && REGEX_ICON_ID.test(id),
    );
    const icons = filtrarIconesPorEstilo(validIds, style)
      .slice(0, limit)
      .map((id) => {
        const [prefix, name] = id.split(':');
        return { id, prefix, name };
      });
    const payload = { icons, queryUsed: query, translated };
    cacheIconesBusca.set(chave, payload);
    return respostaJson(payload, 200, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (erro) {
    return respostaErroUpstream(erro, 'busca de ícones');
  }
}

async function handleImagesSearch(url, request, cfg) {
  const qRaw = String(url.searchParams.get('q') ?? '')
    .trim()
    .slice(0, 60);
  if (qRaw.length < 2) {
    return respostaJson({ erro: 'Informe ao menos 2 caracteres para buscar imagens.' }, 400);
  }
  const silhouette = url.searchParams.get('silhouette') !== '0';
  const stylePromptRaw = String(
    url.searchParams.get('stylePrompt') ?? (silhouette ? 'silhouette' : ''),
  )
    .replace(/[^a-z0-9\s-]/gi, '')
    .trim()
    .slice(0, 40);
  const offsetRaw = Number(url.searchParams.get('offset'));
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? Math.trunc(offsetRaw) : 0;
  const limitImgParam = url.searchParams.get('limit');
  const limitBruto = limitImgParam === null || limitImgParam === '' ? NaN : Number(limitImgParam);
  const limit = Number.isFinite(limitBruto)
    ? Math.max(1, Math.min(36, Math.trunc(limitBruto)))
    : 24;
  const { query, translated } = traduzirTermoBusca(qRaw);
  const chave = `${silhouette ? 'sil' : 'all'}|${stylePromptRaw.toLowerCase()}|o${offset}|${query.toLowerCase()}|${limit}`;
  const cached = cacheWikiBusca.get(chave);
  if (cached) {
    return respostaJson(cached, 200, {
      'X-Cache': 'HIT',
      'Cache-Control': 'public, max-age=1800',
    });
  }

  const headers = { Accept: 'application/json', 'User-Agent': cfg.userAgent };
  const sig = request.signal
    ? AbortSignal.any([AbortSignal.timeout(6_000), request.signal])
    : AbortSignal.timeout(6_000);
  try {
    const provider = 'wikimedia';
    let hasMore = false;
    const nextPage = null;
    let nextOffset = null;
    const gsrsearch = silhouette
      ? `${query}${stylePromptRaw ? ` ${stylePromptRaw}` : ''} filemime:svg`
      : `${query}${stylePromptRaw ? ` ${stylePromptRaw}` : ''}`;
    const params = {
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrlimit: String(limit),
      gsrsearch,
      prop: 'imageinfo',
      iiprop: 'url|mime|size',
      iiurlwidth: '280',
      format: 'json',
    };
    if (offset > 0) params.gsroffset = String(offset);
    const endpoint = `${WIKIMEDIA_API}?${new URLSearchParams(params).toString()}`;
    const res = await fetch(endpoint, { headers, signal: sig });
    if (!res.ok) {
      throw new ErroUpstream('Serviço de imagens indisponível no momento.', {
        status: res.status === 429 ? 503 : 502,
        statusExterno: res.status,
      });
    }
    const dados = await res.json();
    if (dados?.error?.code) {
      throw new ErroUpstream('Busca de imagens ocupada no momento. Tente novamente.', {
        status: 503,
        statusExterno: 503,
      });
    }
    const pages = dados?.query?.pages ? Object.values(dados.query.pages) : [];
    const images = pages
      .sort((a, b) => (a.index ?? 999) - (b.index ?? 999))
      .map((pageObj) => {
        const info = pageObj?.imageinfo?.[0];
        if (!info || !MIMES_IMAGEM.has(info.mime)) return null;
        const thumbUrl = urlImagemPermitida(info.thumburl || info.url);
        const fullUrl = urlImagemPermitida(info.mime === 'image/svg+xml' ? info.url : thumbUrl);
        if (!thumbUrl || !fullUrl) return null;
        const title = String(pageObj.title || '')
          .replace(/^File:/i, '')
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/_/g, ' ')
          .slice(0, 60);
        return {
          title: title || 'Image',
          mime: info.mime,
          thumbUrl,
          fullUrl,
          width: Number(info.width) || 0,
          height: Number(info.height) || 0,
        };
      })
      .filter(Boolean)
      .slice(0, limit);
    if (Number.isFinite(Number(dados?.continue?.gsroffset))) {
      nextOffset = Number(dados.continue.gsroffset);
      hasMore = true;
    }

    const payload = {
      images,
      queryUsed: query,
      translated,
      provider,
      hasMore,
      nextPage,
      nextOffset,
    };
    cacheWikiBusca.set(chave, payload);
    return respostaJson(payload, 200, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=1800',
    });
  } catch (erro) {
    return respostaErroUpstream(erro, 'busca imagens');
  }
}

async function handleImagesProxy(url, request, cfg) {
  const target = urlImagemPermitida(url.searchParams.get('url'));
  if (!target) return respostaJson({ erro: 'URL de imagem não permitida.' }, 400);
  const cached = cacheWikiImg.get(target);
  if (cached) {
    return new Response(cached.buf, {
      status: 200,
      headers: {
        ...HEADERS_SEGURANCA,
        'Content-Type': cached.contentType,
        'X-Cache': 'HIT',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }
  try {
    const res = await fetch(target, {
      headers: { 'User-Agent': cfg.userAgent },
      signal: request.signal
        ? AbortSignal.any([AbortSignal.timeout(6_000), request.signal])
        : AbortSignal.timeout(6_000),
    });
    if (!res.ok) {
      throw new ErroUpstream('Imagem indisponível.', {
        status: res.status === 404 ? 404 : 502,
        statusExterno: res.status,
      });
    }
    const ct = String(res.headers.get('content-type') || '')
      .split(';')[0]
      .trim();
    if (!ct.startsWith('image/')) {
      throw new ErroUpstream('Conteúdo retornado não é imagem.', { status: 502 });
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) {
      throw new ErroUpstream('Imagem vazia ou excede limite de 2 MB.', { status: 502 });
    }
    cacheWikiImg.set(target, { buf, contentType: ct });
    return new Response(buf, {
      status: 200,
      headers: {
        ...HEADERS_SEGURANCA,
        'Content-Type': ct,
        'X-Cache': 'MISS',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (erro) {
    return respostaErroUpstream(erro, 'proxy imagem');
  }
}

function estaticizarSvg(svg) {
  if (!svg || !svg.includes('<animate')) return svg;
  let out = svg.replace(
    /<(path|circle|rect|ellipse|polygon|polyline)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
    (_full, tag, attrs, inner) => {
      let nextAttrs = attrs;
      const mFill = inner.match(
        /<animate\b[^>]*attributeName=["']fill-opacity["'][^>]*to=["']([^"']+)["']/i,
      );
      if (mFill) {
        nextAttrs = /\bfill-opacity=/.test(nextAttrs)
          ? nextAttrs.replace(/\bfill-opacity=["'][^"']*["']/, `fill-opacity="${mFill[1]}"`)
          : `${nextAttrs} fill-opacity="${mFill[1]}"`;
      }
      if (/attributeName=["']stroke-dashoffset["']/i.test(inner)) {
        nextAttrs = nextAttrs.replace(/\s+stroke-dash(?:array|offset)=["'][^"']*["']/gi, '');
      }
      const nextInner = inner.replace(/<animate\b[^>]*?(?:\/>|>[\s\S]*?<\/animate>)/gi, '');
      return `<${tag}${nextAttrs}>${nextInner}</${tag}>`;
    },
  );
  if (/attributeName=["']stroke-dashoffset["']/i.test(out)) {
    out = out.replace(/\s+stroke-dash(?:array|offset)=["'][^"']*["']/gi, '');
  }
  return out.replace(/<animate\b[^>]*?(?:\/>|>[\s\S]*?<\/animate>)/gi, '');
}

async function handleIconsSvg(url, request, cfg) {
  const id = String(url.searchParams.get('id') ?? '').trim();
  if (!REGEX_ICON_ID.test(id)) {
    return respostaJson({ erro: 'Identificador de ícone inválido.' }, 400);
  }
  const cached = cacheIconesSvg.get(id);
  if (cached) {
    return new Response(cached, {
      status: 200,
      headers: {
        ...HEADERS_SEGURANCA,
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'X-Cache': 'HIT',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  const [prefix, name] = id.split(':');
  const endpoint = `${ICONIFY_BASE}/${prefix}/${name}.svg?width=100&height=100`;
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: 'image/svg+xml', 'User-Agent': cfg.userAgent },
      signal: request.signal
        ? AbortSignal.any([AbortSignal.timeout(5_000), request.signal])
        : AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      throw new ErroUpstream('Ícone SVG indisponível.', {
        status: res.status === 404 ? 404 : 502,
        statusExterno: res.status,
      });
    }
    const svgBruto = await res.text();
    if (!svgBruto.includes('<svg') || svgBruto.length > MAX_SVG_BYTES) {
      throw new ErroUpstream('Resposta SVG inválida ou muito grande.', { status: 502 });
    }
    const svg = estaticizarSvg(svgBruto);
    cacheIconesSvg.set(id, svg);
    return new Response(svg, {
      status: 200,
      headers: {
        ...HEADERS_SEGURANCA,
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'X-Cache': 'MISS',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (erro) {
    return respostaErroUpstream(erro, 'svg de ícone');
  }
}

async function handleTerrain(match, request, cfg) {
  const z = Number.parseInt(match[1], 10);
  const x = Number.parseInt(match[2], 10);
  const y = Number.parseInt(match[3], 10);
  const maxIdx = 2 ** z;
  if (
    !Number.isInteger(z) ||
    z < 0 ||
    z > MAX_TERRAIN_ZOOM ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x >= maxIdx ||
    y >= maxIdx
  ) {
    return respostaJson({ erro: 'Coordenadas de tile inválidas.' }, 400);
  }
  const endpoint = `${TERRARIUM_BASE}/${z}/${x}/${y}.png`;
  try {
    const res = await fetch(endpoint, {
      headers: { 'User-Agent': cfg.userAgent },
      signal: request.signal
        ? AbortSignal.any([AbortSignal.timeout(6_000), request.signal])
        : AbortSignal.timeout(6_000),
    });
    if (!res.ok) {
      throw new ErroUpstream('Tiles de elevação indisponíveis.', {
        status: res.status === 404 ? 404 : 502,
        statusExterno: res.status,
      });
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_TERRAIN_BYTES) {
      throw new ErroUpstream('Tile de elevação inválido.', { status: 502 });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        ...HEADERS_SEGURANCA,
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=604800',
      },
    });
  } catch (erro) {
    return respostaErroUpstream(erro, 'tile Terrarium');
  }
}

export function resetarCachesWorker() {
  cacheRota.entradas.clear();
  cachePontos.entradas.clear();
  cacheGeocode.entradas.clear();
  cacheBarreiras.entradas.clear();
  cacheRuas.entradas.clear();
  cacheIconesBusca.entradas.clear();
  cacheIconesSvg.entradas.clear();
  cacheWikiBusca.entradas.clear();
  cacheWikiImg.entradas.clear();
  cooldownAte.clear();
  cooldownOverpassAte.clear();
}

const ROTAS_CACHE_EDGE = new Set([
  '/api/snap',
  '/api/rota',
  '/api/pesquisa',
  '/api/barriers',
  '/api/roads',
  '/api/icons/search',
  '/api/icons/svg',
  '/api/images/search',
]);

async function comCacheEdge(request, url, ctx, executar) {
  const cacheApi = typeof caches !== 'undefined' && caches?.default ? caches.default : null;
  const elegivel =
    cacheApi &&
    request.method === 'GET' &&
    (ROTAS_CACHE_EDGE.has(url.pathname) || REGEX_TERRAIN_PATH.test(url.pathname));
  if (!elegivel) return executar();

  const chaveReq = new Request(url.toString(), { method: 'GET' });
  try {
    const hit = await cacheApi.match(chaveReq);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('X-Cache', 'EDGE-HIT');
      return new Response(hit.body, { status: hit.status, headers });
    }
  } catch {
    // Segue sem falhar caso o ambiente de teste simule caches parcialmente.
  }

  const resposta = await executar();
  if (resposta.ok && resposta.headers.get('Cache-Control')?.includes('public')) {
    const copia = resposta.clone();
    const putPromise = cacheApi.put(chaveReq, copia).catch(() => {});
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(putPromise);
  }
  return resposta;
}

export default {
  async fetch(request, env = {}, ctx = null) {
    const url = new URL(request.url);
    const cfg = obterConfig(env);

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not Found', { status: 404 });
    }

    return comCacheEdge(request, url, ctx, async () => {
      if (request.method === 'GET' && url.pathname === '/api/health') {
        return respostaJson({
          status: 'ok',
          versao: cfg.versao,
          ambiente: cfg.ambiente,
          uptimeSegundos: 0,
        });
      }
      if (request.method === 'GET' && url.pathname === '/api/snap') {
        return handleSnap(url, request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/rota') {
        return handleRota(url, request, cfg);
      }
      if (request.method === 'POST' && url.pathname === '/api/route-points') {
        return handleRoutePoints(request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/pesquisa') {
        return handlePesquisa(url, request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/barriers') {
        return handleOverpass(url, request, cfg, 'barriers');
      }
      if (request.method === 'GET' && url.pathname === '/api/roads') {
        return handleOverpass(url, request, cfg, 'roads');
      }
      if (request.method === 'GET' && url.pathname === '/api/icons/search') {
        return handleIconsSearch(url, request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/icons/svg') {
        return handleIconsSvg(url, request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/images/search') {
        return handleImagesSearch(url, request, cfg);
      }
      if (request.method === 'GET' && url.pathname === '/api/images/proxy') {
        return handleImagesProxy(url, request, cfg);
      }
      if (request.method === 'GET') {
        const terrainMatch = REGEX_TERRAIN_PATH.exec(url.pathname);
        if (terrainMatch) return handleTerrain(terrainMatch, request, cfg);
      }

      return respostaJson({ erro: 'Endpoint não encontrado.' }, 404);
    });
  },
};
