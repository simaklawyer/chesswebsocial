import { describe, expect, it } from 'vitest';
import { classifyMove, formatScore, toWhiteCp, winPercent } from '../../src/features/analysis/classify';

describe('engine score perspective', () => {
  it('normalizes side-to-move scores to White perspective', () => {
    expect(toWhiteCp({ cp: 50 }, 'w')).toBe(50);
    expect(toWhiteCp({ cp: 50 }, 'b')).toBe(-50);
    expect(toWhiteCp({ mate: 3 }, 'b')).toBeLessThan(-90_000);
  });

  it('maps centipawns to a symmetric, monotonic win percentage', () => {
    expect(winPercent(0)).toBeCloseTo(50, 5);
    expect(winPercent(200)).toBeGreaterThan(winPercent(100));
    expect(winPercent(300) + winPercent(-300)).toBeCloseTo(100, 5);
  });

  it('formats centipawn and mate scores from White perspective', () => {
    expect(formatScore({ cp: 34 }, 'w')).toBe('+0.34');
    expect(formatScore({ cp: 120 }, 'b')).toBe('-1.20');
    expect(formatScore({ mate: 2 }, 'b')).toBe('#-2');
    expect(formatScore({ mate: 0 }, 'b')).toBe('1-0');
  });
});

describe('move classification heuristic', () => {
  it('does not mark an objectively equal best White move as an inaccuracy', () => {
    const verdict = classifyMove({ before: { cp: 50 }, after: { cp: -50 }, mover: 'w' });
    expect(verdict.cls).toBe('best');
    expect(verdict.winLoss).toBeLessThan(2);
  });

  it('classifies severe eval losses correctly', () => {
    expect(classifyMove({ before: { cp: 50 }, after: { cp: 250 }, mover: 'w' }).cls).toBe('mistake');
    const blunder = classifyMove({ before: { cp: 50 }, after: { cp: 500 }, mover: 'w' });
    expect(blunder.cls).toBe('blunder');
    expect(blunder.winLoss).toBeGreaterThan(30);
  });

  it('is symmetric for Black and recognizes forced mate outcomes', () => {
    expect(classifyMove({ before: { cp: 50 }, after: { cp: -50 }, mover: 'b' }).cls).toBe('best');
    expect(classifyMove({ before: { cp: 50 }, after: { cp: 500 }, mover: 'b' }).cls).toBe('blunder');
    expect(classifyMove({ before: { mate: 2 }, after: { cp: 0 }, mover: 'w' }).cls).toBe('blunder');
    expect(classifyMove({ before: { mate: 1 }, after: { mate: 0 }, mover: 'w' }).cls).toBe('best');
  });

  it('keeps accuracy in 0..100 and matches the engine best move', () => {
    const best = classifyMove({ before: { cp: 0 }, after: { cp: 80 }, mover: 'w', playedUci: 'e2e4', bestUci: 'e2e4' });
    const worse = classifyMove({ before: { cp: 0 }, after: { cp: 300 }, mover: 'w' });
    expect(best.cls).toBe('best');
    expect(worse.accuracy).toBeGreaterThanOrEqual(0);
    expect(worse.accuracy).toBeLessThanOrEqual(100);
    expect(best.accuracy).toBeGreaterThan(worse.accuracy);
  });
});
