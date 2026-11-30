import { describe, expect, it } from 'vitest';
import {
  blackAdvancesOnDraw,
  createBracket,
  readyMatches,
  reportResult,
  seedOrder,
  type Entrant,
} from '../../src/features/tournaments/bracket';

const players = (n: number): Entrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, rating: 2000 - i * 100 }));

describe('single elimination bracket', () => {
  it('creates deterministic 8-player seed order', () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('rejects invalid bracket sizes and duplicate entrant IDs', () => {
    expect(() => seedOrder(6)).toThrow();
    expect(() => createBracket(players(6))).toThrow();
    expect(() => createBracket([{ id: 'same', rating: 1000 }, { id: 'same', rating: 900 }])).toThrow();
  });

  it('seeds strongest against weakest and promotes winners immediately', () => {
    let bracket = createBracket(players(8));
    expect(bracket.rounds[0].map((m) => [m.white, m.black])).toEqual([
      ['p1', 'p8'], ['p4', 'p5'], ['p2', 'p7'], ['p3', 'p6'],
    ]);
    bracket = reportResult(bracket, 0, 0, 'white');
    expect(bracket.rounds[1][0].white).toBe('p1');
    expect(readyMatches(bracket).map((m) => `${m.round}:${m.slot}`)).toContain('0:1');
  });

  it('uses rating for a drawn match rather than automatically advancing White', () => {
    let bracket = createBracket(players(8));
    bracket = reportResult(bracket, 0, 0, 'black');
    bracket = reportResult(bracket, 0, 1, 'white');
    expect(bracket.rounds[1][0]).toMatchObject({ white: 'p8', black: 'p4' });
    bracket = reportResult(bracket, 1, 0, 'draw');
    expect(bracket.rounds[1][0].winner).toBe('p4');
    expect(bracket.rounds[2][0].white).toBe('p4');
  });

  it('supports a separate Armageddon draw policy', () => {
    const bracket = reportResult(createBracket(players(4)), 0, 0, 'draw', blackAdvancesOnDraw);
    expect(bracket.rounds[0][0].winner).toBe('p4');
  });

  it('completes a full bracket and does not mutate prior snapshots', () => {
    let bracket = createBracket(players(8));
    const before = JSON.stringify(bracket);
    bracket = reportResult(bracket, 0, 0, 'white');
    expect(JSON.stringify(createBracket(players(8)))).toBe(before);
    for (let round = 0; round < bracket.rounds.length; round++) {
      for (let slot = 0; slot < bracket.rounds[round].length; slot++) {
        if (bracket.rounds[round][slot].result === null) {
          bracket = reportResult(bracket, round, slot, 'white');
        }
      }
    }
    expect(bracket.champion).toBe('p1');
  });

  it('rejects duplicate or premature results', () => {
    let bracket = createBracket(players(4));
    expect(() => reportResult(bracket, 1, 0, 'white')).toThrow();
    bracket = reportResult(bracket, 0, 0, 'white');
    expect(() => reportResult(bracket, 0, 0, 'black')).toThrow();
  });
});
