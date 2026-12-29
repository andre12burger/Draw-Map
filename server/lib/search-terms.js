'use strict';

/**
 * @file server/lib/search-terms.js
 * @description Tradução local instantânea PT→EN (zero chave, zero latência) para
 * buscas de ícones no Iconify (que indexa apenas tags em inglês).
 */

const DICIONARIO_PT_EN = Object.freeze({
  abacaxi: 'pineapple',
  abelha: 'bee',
  abobora: 'pumpkin',
  aguia: 'eagle',
  amor: 'love',
  ancora: 'anchor',
  anel: 'ring',
  anjo: 'angel',
  aranha: 'spider',
  arco: 'bow',
  arvore: 'tree',
  aviao: 'airplane',
  baleia: 'whale',
  banana: 'banana',
  bandeira: 'flag',
  barco: 'boat',
  basquete: 'basketball',
  beijo: 'kiss',
  bicicleta: 'bicycle',
  boca: 'lips',
  bola: 'ball',
  bolo: 'cake',
  bomba: 'bomb',
  boneco: 'snowman',
  borboleta: 'butterfly',
  bota: 'boot',
  bussola: 'compass',
  cacto: 'cactus',
  cadeado: 'lock',
  cachorro: 'dog',
  cafe: 'coffee',
  camera: 'camera',
  caminhao: 'truck',
  camisa: 'shirt',
  canguru: 'kangaroo',
  cao: 'dog',
  caracol: 'snail',
  carro: 'car',
  casa: 'house',
  castelo: 'castle',
  cavalo: 'horse',
  caveira: 'skull',
  cereja: 'cherry',
  chapeu: 'hat',
  chave: 'key',
  ciclista: 'cyclist',
  circulo: 'circle',
  cisne: 'swan',
  cobra: 'snake',
  coelho: 'rabbit',
  cogumelo: 'mushroom',
  cometa: 'comet',
  concha: 'shell',
  coracao: 'heart',
  coroa: 'crown',
  corredor: 'runner',
  coruja: 'owl',
  cruz: 'cross',
  cupcake: 'cupcake',
  dado: 'dice',
  diamante: 'diamond',
  dino: 'dinosaur',
  dinossauro: 'dinosaur',
  dragao: 'dragon',
  elefante: 'elephant',
  escudo: 'shield',
  espada: 'sword',
  estrela: 'star',
  fantasma: 'ghost',
  familia: 'family',
  flamingo: 'flamingo',
  floco: 'snowflake',
  flor: 'flower',
  foca: 'seal',
  fogo: 'fire',
  foguete: 'rocket',
  folha: 'leaf',
  fone: 'headphone',
  formiga: 'ant',
  frango: 'chicken',
  futebol: 'soccer',
  galinha: 'chicken',
  galo: 'rooster',
  gato: 'cat',
  girafa: 'giraffe',
  girassol: 'sunflower',
  globo: 'globe',
  golfinho: 'dolphin',
  guitarra: 'guitar',
  helicoptero: 'helicopter',
  hexagono: 'hexagon',
  hipopotamo: 'hippo',
  igreja: 'church',
  infinito: 'infinity',
  jacare: 'alligator',
  joaninha: 'ladybug',
  lampada: 'bulb',
  lapis: 'pencil',
  leao: 'lion',
  livro: 'book',
  lobo: 'wolf',
  losango: 'diamond',
  lua: 'moon',
  macaco: 'monkey',
  maca: 'apple',
  mao: 'hand',
  mapa: 'map',
  mariposa: 'moth',
  martelo: 'hammer',
  medalha: 'medal',
  microfone: 'microphone',
  montanha: 'mountain',
  morango: 'strawberry',
  morcego: 'bat',
  moto: 'motorcycle',
  musica: 'music',
  natal: 'christmas',
  navio: 'ship',
  neve: 'snow',
  nota: 'music',
  nuvem: 'cloud',
  oculos: 'glasses',
  olho: 'eye',
  onibus: 'bus',
  osso: 'bone',
  ovelha: 'sheep',
  panda: 'panda',
  passaro: 'bird',
  pata: 'paw',
  patins: 'skate',
  pato: 'duck',
  paz: 'peace',
  pe: 'foot',
  peixe: 'fish',
  pena: 'feather',
  pessoa: 'person',
  piano: 'piano',
  pinguim: 'penguin',
  pizza: 'pizza',
  planeta: 'planet',
  polvo: 'octopus',
  ponte: 'bridge',
  porco: 'pig',
  praia: 'beach',
  quadrado: 'square',
  raio: 'lightning',
  raposa: 'fox',
  rato: 'mouse',
  relogio: 'clock',
  rinoceronte: 'rhinoceros',
  robo: 'robot',
  rosa: 'rose',
  rosto: 'face',
  sapato: 'shoe',
  sapo: 'frog',
  sereia: 'mermaid',
  seta: 'arrow',
  sino: 'bell',
  sol: 'sun',
  sorriso: 'smile',
  sorvete: 'ice cream',
  tartaruga: 'turtle',
  teia: 'web',
  telefone: 'phone',
  tenis: 'shoe',
  tesoura: 'scissors',
  tigre: 'tiger',
  tiranossauro: 't-rex',
  torre: 'tower',
  trem: 'train',
  trevo: 'clover',
  triangulo: 'triangle',
  trofeu: 'trophy',
  tubarao: 'shark',
  tulipa: 'tulip',
  unicornio: 'unicorn',
  urso: 'bear',
  uva: 'grape',
  vaca: 'cow',
  vela: 'candle',
  violao: 'guitar',
  xadrez: 'chess',
  zebra: 'zebra',
});

function removerAcentos(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Converte palavras comuns PT→EN preservando termos já em inglês.
 * @param {string} termo
 * @returns {{query:string, translated:boolean}}
 */
function traduzirTermoBusca(termo) {
  const limpo = removerAcentos(termo).trim();
  if (!limpo) return { query: '', translated: false };
  if (DICIONARIO_PT_EN[limpo]) {
    return { query: DICIONARIO_PT_EN[limpo], translated: true };
  }
  const tokens = limpo.split(/\s+/);
  let mudou = false;
  const saida = tokens.map((tok) => {
    if (DICIONARIO_PT_EN[tok]) {
      mudou = true;
      return DICIONARIO_PT_EN[tok];
    }
    return tok;
  });
  return { query: saida.join(' '), translated: mudou };
}

/**
 * Filtra/prioriza IDs do Iconify conforme estilo desejado (`all` | `outline` | `solid`).
 * @param {string[]} ids
 * @param {string} style
 * @returns {string[]}
 */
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

module.exports = {
  DICIONARIO_PT_EN,
  traduzirTermoBusca,
  filtrarIconesPorEstilo,
};
