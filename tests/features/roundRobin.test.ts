import { describe, expect, it } from 'vitest';
import { schedule, standings, type RRResult } from '../../src/features/tournaments/roundRobin';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe('round-robin schedule', () => {
  for (let n = 2; n <= 16; n++) {
    it(`n=${n}: every pair plays once, no player has two games in a round, colours are balanced`, () => {
      const result = schedule(ids(n));
      const pairs = new Map<string, number>();
      const perRound = new Map<number, Set<string>>();
      const whites: Record<string, number> = {};
      const games: Record<string, number> = {};
      for (const id of ids(n)) { whites[id] = 0; games[id] = 0; }
      for (const match of result.matches) {
        const pair = [match.white, match.black].sort().join('-');
        pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
        const roundPlayers = perRound.get(match.round) ?? new Set<string>();
        expect(roundPlayers.has(match.white)).toBe(false);
        expect(roundPlayers.has(match.black)).toBe(false);
        roundPlayers.add(match.white);
        roundPlayers.add(match.black);
        perRound.set(match.round, roundPlayers);
        whites[match.white]++;
        games[match.white]++;
        games[match.black]++;
      }
      expect(pairs.size).toBe((n * (n - 1)) / 2);
      expect([...pairs.values()].every((count) => count === 1)).toBe(true);
      for (const id of ids(n)) {
        expect(Math.abs(whites[id] - games[id] / 2)).toBeLessThanOrEqual(1);
      }
    });
  }

  it('assigns exactly one bye to every player with an odd field', () => {
    const result = schedule(ids(5));
    const byes: Record<string, number> = {};
    for (const bye of result.byes) byes[bye.player] = (byes[bye.player] ?? 0) + 1;
    expect(Object.values(byes).sort()).toEqual([1, 1, 1, 1, 1]);
    expect(result.rounds).toBe(5);
  });

  it('rejects invalid player lists', () => {
    expect(() => schedule(['a'])).toThrow();
    expect(() => schedule(['a', 'a'])).toThrow();
    expect(() => schedule(['a', ''])).toThrow();
  });
});

describe('round-robin standings', () => {
  it('calculates results and sorts points', () => {
    const result = schedule(['a', 'b', 'c', 'd']);
    const rating: Record<string, number> = { a: 4, b: 3, c: 2, d: 1 };
    const results: RRResult[] = result.matches.map((match) => {
      const diff = rating[match.white] - rating[match.black];
      const isBc = [match.white, match.black].sort().join('') === 'bc';
      return { round: match.round, board: match.board, result: isBc ? 'draw' : diff > 0 ? 'white' : 'black' };
    });
    const table = standings(result, results);
    expect(table.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(table[0]).toMatchObject({ points: 3, wins: 3, losses: 0 });
    expect(table[1]).toMatchObject({ points: 1.5, wins: 1, draws: 1, losses: 1 });
    expect(table[3].points).toBe(0);
  });

  it('rejects results for unknown matches and duplicate submissions', () => {
    const result = schedule(['a', 'b', 'c']);
    expect(() => standings(result, [{ round: 99, board: 0, result: 'white' }])).toThrow();
    const [match] = result.matches;
    const duplicate: RRResult[] = [
      { round: match.round, board: match.board, result: 'white' },
      { round: match.round, board: match.board, result: 'black' },
    ];
    expect(() => standings(result, duplicate)).toThrow();
  });
});
