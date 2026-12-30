import { describe, expect, it } from 'vitest';
import {
  codificarRota,
  decodificarRota,
  gerarLinkCompartilhavel,
  lerRotaDaUrl,
} from '../../public/js/core/share.js';

const estadoValido = {
  nomeRota: 'Coração FURG',
  perfilRota: 'bike',
  coordenadasNiveis: [
    { lat: -32.0332, lng: -52.0986 },
    { lat: -32.035, lng: -52.101 },
  ],
  segmentosRota: [
    [[-32.0332, -52.0986]],
    [
      [-32.0332, -52.0986],
      [-32.034, -52.1],
      [-32.035, -52.101],
    ],
  ],
  modosTraco: ['rua', 'livre'],
};

describe('share (URL Base64URL)', () => {
  it('codifica e decodifica preservando nome, perfil, pontos e modos', () => {
    const link = gerarLinkCompartilhavel(estadoValido, 'https://draw.example/');
    expect(link).toMatch(/^https:\/\/draw\.example\/#r=/);

    const hash = `#${link.split('#')[1]}`;
    const restaurado = lerRotaDaUrl(hash);
    expect(restaurado).not.toBeNull();
    expect(restaurado.nomeRota).toBe('Coração FURG');
    expect(restaurado.perfilRota).toBe('bike');
    expect(restaurado.coordenadasNiveis).toHaveLength(2);
    expect(restaurado.modosTraco).toEqual(['rua', 'livre']);
  });

  it('preserva trechos de pausa na codificação/decodificação', () => {
    const comPausa = {
      ...estadoValido,
      modosTraco: ['rua', 'pausa'],
    };
    const codigo = codificarRota(comPausa);
    const restaurado = decodificarRota(codigo);
    expect(restaurado.modosTraco).toEqual(['rua', 'pausa']);
  });

  it('retorna null para menos de 2 pontos ou hash inválido', () => {
    expect(codificarRota({ coordenadasNiveis: [{ lat: 1, lng: 2 }] })).toBeNull();
    expect(decodificarRota('invalido!!!')).toBeNull();
    expect(lerRotaDaUrl('#outro=123')).toBeNull();
  });
});
