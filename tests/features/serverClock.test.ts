import { describe, expect, it } from 'vitest';
import { calculateElapsedClock, nextCommittedPlyCount } from '../../src/services/multiplayer/serverClock';

const base = {
  fen: 'start w KQkq - 0 1',
  white_time_ms: 300_000,
  black_time_ms: 300_000,
  updated_at: '2026-11-30T12:00:00.000Z',
};

describe('server-authoritative clock calculation', () => {
  it('charges only the side to move using the server timestamp', () => {
    expect(calculateElapsedClock(base, Date.parse('2026-11-30T12:00:12.500Z'))).toEqual({
      activeColor: 'white', elapsedMs: 12_500, remainingMs: 287_500, expired: false,
    });
  });

  it('charges Black when the FEN side-to-move token is b', () => {
    expect(calculateElapsedClock({ ...base, fen: 'start b - - 0 1' }, Date.parse(base.updated_at)).activeColor).toBe('black');
  });

  it('marks a flag fall at the exact remaining-time boundary', () => {
    const result = calculateElapsedClock({ ...base, white_time_ms: 10_000 }, Date.parse(base.updated_at) + 10_000);
    expect(result).toMatchObject({ remainingMs: 0, expired: true });
  });

  it('does not charge negative elapsed time if the timestamp is slightly in the future', () => {
    expect(calculateElapsedClock(base, Date.parse(base.updated_at) - 5_000)).toMatchObject({
      elapsedMs: 0, remainingMs: 300_000, expired: false,
    });
  });

  it('rejects invalid timestamps, FEN turn tokens and negative clocks', () => {
    expect(() => calculateElapsedClock({ ...base, updated_at: 'invalid' }, Date.now())).toThrow(RangeError);
    expect(() => calculateElapsedClock({ ...base, fen: 'start x - - 0 1' }, Date.now())).toThrow(RangeError);
    expect(() => calculateElapsedClock({ ...base, white_time_ms: -1 }, Date.now())).toThrow(RangeError);
  });
});

describe('committed ply count', () => {
  it('increments only for a server-validated move', () => {
    expect(nextCommittedPlyCount(0, true)).toBe(1);
    expect(nextCommittedPlyCount(17, true)).toBe(18);
    expect(nextCommittedPlyCount(17, false)).toBe(17);
  });

  it('rejects corrupt or overflowing counters', () => {
    for (const value of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER, 2_147_483_647]) {
      expect(() => nextCommittedPlyCount(value, true)).toThrow(RangeError);
    }
  });
});
