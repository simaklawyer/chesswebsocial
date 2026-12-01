import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { chooseMove } from '../../src/features/bot/chessAi';

describe('casual chess AI', () => {
  it('returns a legal opening reply from the built-in book', () => {
    const game = new Chess();
    const move = chooseMove(game.fen());
    expect(move).not.toBeNull();
    expect(game.moves({ verbose: true }).some((item) => item.from === move?.from && item.to === move?.to)).toBe(true);
  });

  it('returns a legal move in a non-book position', () => {
    const game = new Chess();
    game.move('e4');
    game.move('c5');
    game.move('Nf3');
    game.move('d6');
    game.move('d4');
    game.move('cxd4');
    const move = chooseMove(game.fen(), 60);
    expect(move).not.toBeNull();
    expect(game.moves({ verbose: true }).some((item) =>
      item.from === move?.from && item.to === move?.to && item.promotion === move?.promotion
    )).toBe(true);
  });

  it('returns null for a terminal checkmate position', () => {
    const game = new Chess();
    game.move('f3');
    game.move('e5');
    game.move('g4');
    game.move('Qh4#');
    expect(chooseMove(game.fen())).toBeNull();
  });

  it('does not throw on extreme budgets; input is clamped', () => {
    const game = new Chess();
    expect(chooseMove(game.fen(), -100)).not.toBeNull();
    expect(() => chooseMove(game.fen(), Number.NaN)).not.toThrow();
  });

  it('rejects invalid FEN', () => {
    expect(() => chooseMove('not a fen')).toThrow(/Некорректная позиция/);
  });
});
