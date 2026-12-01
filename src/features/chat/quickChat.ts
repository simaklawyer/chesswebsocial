/**
 * Fixed-phrase chat. The transport should send only PhraseId, never arbitrary text.
 *
 * PhraseLimiter is a local UX guard only. Production rate limits must be enforced
 * atomically on the trusted server and tied to the authenticated game participant.
 */
export const QUICK_PHRASES = {
  hello: { ru: 'Привет! 👋', en: 'Hi! 👋', tr: 'Merhaba! 👋' },
  good_luck: { ru: 'Удачи!', en: 'Good luck!', tr: 'İyi şanslar!' },
  good_move: { ru: 'Хороший ход!', en: 'Nice move!', tr: 'Güzel hamle!' },
  good_game: { ru: 'Хорошая партия! 👏', en: 'Good game! 👏', tr: 'İyi oyundu! 👏' },
  thanks: { ru: 'Спасибо!', en: 'Thanks!', tr: 'Teşekkürler!' },
  rematch: { ru: 'Сыграем ещё?', en: 'Rematch?', tr: 'Rövanş?' },
} as const;

export type PhraseId = keyof typeof QUICK_PHRASES;
export type Lang = 'ru' | 'en' | 'tr';
export const PHRASE_IDS = Object.keys(QUICK_PHRASES) as PhraseId[];

export function isPhraseId(value: unknown): value is PhraseId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(QUICK_PHRASES, value);
}

export function phraseText(id: PhraseId, lang: Lang): string {
  return QUICK_PHRASES[id][lang] || QUICK_PHRASES[id].en;
}

export type LimitDecision =
  | { ok: true }
  | { ok: false; reason: 'too_fast'; retryInMs: number }
  | { ok: false; reason: 'game_limit' };

export class PhraseLimiter {
  private last = new Map<string, number>();
  private count = new Map<string, number>();

  constructor(
    private readonly minIntervalMs = 3000,
    private readonly maxPerGame = 20,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) throw new Error('minIntervalMs must be >= 0');
    if (!Number.isSafeInteger(maxPerGame) || maxPerGame < 1) throw new Error('maxPerGame must be >= 1');
  }

  take(gameId: string, playerId: string): LimitDecision {
    if (!gameId || !playerId) throw new Error('gameId and playerId are required');
    const key = JSON.stringify([gameId, playerId]);
    const used = this.count.get(key) ?? 0;
    if (used >= this.maxPerGame) return { ok: false, reason: 'game_limit' };

    const timestamp = this.now();
    const previous = this.last.get(key);
    if (previous !== undefined && timestamp - previous < this.minIntervalMs) {
      return {
        ok: false,
        reason: 'too_fast',
        retryInMs: Math.max(0, this.minIntervalMs - (timestamp - previous)),
      };
    }

    this.last.set(key, timestamp);
    this.count.set(key, used + 1);
    return { ok: true };
  }

  forgetGame(gameId: string): void {
    for (const map of [this.last, this.count]) {
      for (const key of [...map.keys()]) {
        try {
          const parsed = JSON.parse(key) as unknown;
          if (Array.isArray(parsed) && parsed[0] === gameId) map.delete(key);
        } catch {
          map.delete(key);
        }
      }
    }
  }
}
