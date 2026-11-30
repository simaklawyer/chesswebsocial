import { describe, expect, it } from 'vitest';
import { winnerAfterTimeout } from '../../src/services/multiplayer/timeoutRules';

describe('timeout result', () => {
  it('awards a timeout win to Black when White flag falls and Black can mate', () => {
    expect(winnerAfterTimeout('white', true, false)).toBe('black');
  });

  it('awards a timeout win to White when Black flag falls and White can mate', () => {
    expect(winnerAfterTimeout('black', true, false)).toBe('white');
  });

  it('draws when the opponent has only a king', () => {
    expect(winnerAfterTimeout('white', false, false)).toBe('draw');
  });

  it('draws when the position is insufficient material', () => {
    expect(winnerAfterTimeout('black', true, true)).toBe('draw');
  });
});
