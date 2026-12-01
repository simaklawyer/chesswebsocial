import { Chess, type Square } from 'chess.js';
import type { BoardCell, ChessScene } from './CanvasChessRenderer';

export interface SceneOptions {
  orientation?: 'white' | 'black';
  selected?: Square | null;
  hint?: { from: Square; to: Square } | null;
}

/** Convert the canonical chess.js state into a renderer-only scene snapshot. */
export function createChessScene(game: Chess, options: SceneOptions = {}): ChessScene {
  const orientation = options.orientation ?? 'white';
  const selected = options.selected ?? null;
  const grid: (BoardCell | null)[][] = game.board().map((rank) =>
    rank.map((piece) => piece ? ({ type: piece.type, color: piece.color }) : null)
  );

  const legal = selected && game.get(selected)?.color === game.turn()
    ? game.moves({ square: selected, verbose: true }).map((move) => ({
        square: move.to,
        capture: Boolean(move.captured),
      }))
    : [];

  let check: Square | null = null;
  if (game.isCheck()) {
    const king = game.turn();
    for (let row = 0; row < grid.length && check === null; row += 1) {
      for (let col = 0; col < (grid[row]?.length ?? 0); col += 1) {
        const piece = grid[row]?.[col];
        if (piece?.type === 'k' && piece.color === king) {
          check = `${'abcdefgh'[col]}${8 - row}` as Square;
          break;
        }
      }
    }
  }

  const history = game.history({ verbose: true });
  const last = history.at(-1);

  return {
    grid,
    orientation,
    lastMove: last ? { from: last.from, to: last.to } : null,
    selected,
    legal,
    check,
    hint: options.hint ? { from: options.hint.from, to: options.hint.to } : null,
  };
}
