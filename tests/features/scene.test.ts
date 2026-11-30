import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { createChessScene } from '../../src/render/scene';

describe('Chess scene mapping', () => {
  it('maps the initial chess.js board without changing orientation or pieces', () => {
    const game = new Chess();
    const scene = createChessScene(game);
    expect(scene.orientation).toBe('white');
    expect(scene.grid).toHaveLength(8);
    expect(scene.grid[7]?.[4]).toEqual({ type: 'k', color: 'w' });
    expect(scene.grid[7]?.[3]).toEqual({ type: 'q', color: 'w' });
    expect(scene.grid[0]?.[4]).toEqual({ type: 'k', color: 'b' });
    expect(scene.grid[0]?.[3]).toEqual({ type: 'q', color: 'b' });
    expect(scene.lastMove).toBeNull();
  });

  it('maps legal destinations for only the selected side-to-move piece', () => {
    const game = new Chess();
    const scene = createChessScene(game, { selected: 'e2' });
    expect(scene.legal.map((item) => item.square).sort()).toEqual(['e3', 'e4']);
    expect(scene.legal.every((item) => !item.capture)).toBe(true);
    expect(createChessScene(game, { selected: 'e7' }).legal).toEqual([]);
  });

  it('marks captures and retains the most recent move', () => {
    const game = new Chess();
    game.move('e4');
    game.move('d5');
    game.move('exd5');
    const scene = createChessScene(game, { selected: 'd8' });
    expect(scene.lastMove).toEqual({ from: 'e4', to: 'd5' });
    expect(scene.legal.some((item) => item.square === 'd5' && item.capture)).toBe(true);
  });

  it('finds the side-to-move king square when in check', () => {
    const game = new Chess();
    game.load('4r1k1/8/8/8/8/8/8/4K3 w - - 0 1');
    const scene = createChessScene(game);
    expect(scene.check).toBe('e1');
  });

  it('honours the flipped orientation without changing the piece matrix', () => {
    const game = new Chess();
    const white = createChessScene(game, { orientation: 'white' });
    const black = createChessScene(game, { orientation: 'black' });
    expect(black.orientation).toBe('black');
    expect(black.grid).toEqual(white.grid);
  });
});
