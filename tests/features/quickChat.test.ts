import { describe, expect, it } from 'vitest';
import { isPhraseId, PhraseLimiter, PHRASE_IDS, phraseText } from '../../src/features/chat/quickChat';

describe('fixed-phrase chat', () => {
  it('accepts only known phrase IDs, including protection from prototype keys', () => {
    for (const id of PHRASE_IDS) expect(isPhraseId(id)).toBe(true);
    for (const value of ['toString', '__proto__', 'constructor', 'hello ', '', 5, null, undefined, {}]) {
      expect(isPhraseId(value)).toBe(false);
    }
  });

  it('provides a translation for every phrase', () => {
    for (const id of PHRASE_IDS) {
      for (const lang of ['ru', 'en', 'tr'] as const) {
        expect(phraseText(id, lang).length).toBeGreaterThan(0);
      }
    }
  });

  it('enforces interval and per-game limits independently per player', () => {
    let now = 0;
    const limiter = new PhraseLimiter(3000, 3, () => now);
    expect(limiter.take('g1', 'a')).toEqual({ ok: true });
    now = 1000;
    expect(limiter.take('g1', 'a')).toEqual({ ok: false, reason: 'too_fast', retryInMs: 2000 });
    expect(limiter.take('g1', 'b')).toEqual({ ok: true });
    now = 4000;
    expect(limiter.take('g1', 'a').ok).toBe(true);
    now = 8000;
    expect(limiter.take('g1', 'a').ok).toBe(true);
    now = 12000;
    expect(limiter.take('g1', 'a')).toEqual({ ok: false, reason: 'game_limit' });
    limiter.forgetGame('g1');
    expect(limiter.take('g1', 'a').ok).toBe(true);
  });
});
