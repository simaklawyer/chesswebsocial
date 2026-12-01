import { describe, expect, it } from 'vitest';
import { lintPuzzle, PuzzleSession, StormRun, stormScore, type Puzzle } from '../../src/features/puzzles/puzzles';

const twoMates: Puzzle = {
  id: 't1',
  fen: 'n5k1/5ppp/8/8/8/8/5PPP/3RR1K1 b - - 0 1',
  moves: ['a8b6', 'd1d8'],
  themes: ['mateIn1'],
};

describe('puzzle linting', () => {
  it('accepts a valid position and a legal solution line', () => {
    expect(lintPuzzle(twoMates)).toEqual([]);
  });

  it('rejects an illegal position where the king of the side not to move is in check', () => {
    const illegal: Puzzle = {
      id: 'bad8',
      fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 3',
      moves: ['h4e1', 'a2a3'],
    };
    expect(lintPuzzle(illegal).join(' ')).toMatch(/нелегальная позиция/);
  });

  it('rejects invalid line length, UCI notation, illegal moves and false mate labels', () => {
    const falseMate: Puzzle = {
      id: 'fake',
      fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
      moves: ['f2f3', 'g8f8'],
      themes: ['mate'],
    };
    expect(lintPuzzle(falseMate).join(' ')).toMatch(/не заканчивается матом/);
    expect(lintPuzzle({ ...twoMates, moves: ['a8b6'] }).length).toBeGreaterThan(0);
    expect(lintPuzzle({ ...twoMates, moves: ['a8b6', 'd1'] }).join(' ')).toMatch(/формат/);
    expect(lintPuzzle({ ...twoMates, moves: ['a8b6', 'd1d9'] }).join(' ')).toMatch(/формат/);
    expect(lintPuzzle({ ...twoMates, moves: ['a8b6', 'd1a4'] }).join(' ')).toMatch(/нелегален/);
    expect(lintPuzzle({ ...twoMates, fen: 'not a fen' })).toEqual(['FEN не загружается']);
  });
});

describe('puzzle sessions', () => {
  it('applies the opponent opening move and assigns the player side', () => {
    const session = new PuzzleSession(twoMates);
    expect(session.openingMove).toBe('a8b6');
    expect(session.playerColor).toBe('w');
  });

  it('accepts the expected solution and an alternative legal mate', () => {
    expect(new PuzzleSession(twoMates).tryMove('d1d8')).toEqual({
      kind: 'correct', reply: null, solved: true,
    });
    expect(new PuzzleSession(twoMates).tryMove('e1e8')).toEqual({
      kind: 'correct', reply: null, solved: true,
    });
  });

  it('does not change position for a wrong or illegal move', () => {
    const session = new PuzzleSession(twoMates);
    const before = session.fen;
    expect(session.tryMove('d1d7')).toEqual({ kind: 'wrong' });
    expect(session.tryMove('zzzz')).toEqual({ kind: 'wrong' });
    expect(session.tryMove('d1a4')).toEqual({ kind: 'wrong' });
    expect(session.fen).toBe(before);
  });

  it('automatically applies the opponent reply in a multi-move puzzle', () => {
    const puzzle: Puzzle = {
      id: 'm2',
      fen: '6k1/5p1p/6p1/8/8/8/5PPP/3R2K1 b - - 0 1',
      moves: ['g6g5', 'd1d7', 'g8f8', 'd7f7'],
    };
    expect(lintPuzzle(puzzle)).toEqual([]);
    const session = new PuzzleSession(puzzle);
    expect(session.tryMove('d1d7')).toEqual({
      kind: 'correct', reply: 'g8f8', solved: false,
    });
    expect(session.tryMove('d7f7')).toEqual({
      kind: 'correct', reply: null, solved: true,
    });
  });

  it('refuses to create a session from invalid puzzle data', () => {
    expect(() => new PuzzleSession({ ...twoMates, moves: ['a8b6'] })).toThrow(/Некорректная/);
  });
});

describe('Storm scoring', () => {
  it('adds one for a solve and subtracts half a point for a mistake or skip', () => {
    expect(stormScore(0, 'solved')).toBe(1);
    expect(stormScore(1, 'wrong')).toBe(0.5);
    expect(stormScore(0.5, 'skip')).toBe(0);
    expect(stormScore(0, 'wrong')).toBe(0);
  });

  it('does not record a score before start or after the timer expires', () => {
    let now = 1000;
    const run = new StormRun(180_000, () => now);
    run.record('solved');
    expect(run.score).toBe(0);
    run.start();
    run.record('solved');
    now += 60_000;
    run.record('solved');
    expect(run.score).toBe(2);
    now += 120_000;
    expect(run.over).toBe(true);
    run.record('solved');
    expect(run.score).toBe(2);
    expect(run.remainingMs).toBe(0);
  });
});
