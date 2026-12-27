import { afterEach, describe, expect, it, vi } from 'vitest';
import logger from '../../server/lib/logger.js';

describe('server/lib/logger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('impede que meta sobrescreva campos fixos (ts, level, service, msg)', () => {
    let linha = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      linha += String(chunk);
      return true;
    });

    logger.error('Falha real', {
      level: 'debug',
      service: 'outro',
      msg: 'forjado',
      ts: '1970-01-01',
      context: 'osm',
    });

    const parsed = JSON.parse(linha);
    expect(parsed.level).toBe('error');
    expect(parsed.service).toBe('draw-map');
    expect(parsed.msg).toBe('Falha real');
    expect(parsed.ts).not.toBe('1970-01-01');
    expect(parsed.context).toBe('osm');
  });
});
