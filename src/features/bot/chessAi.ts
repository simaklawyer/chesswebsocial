import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';

export interface AiMove {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
}

const VALUE: Record<PieceSymbol, number> = {
  p: 100, n: 320, b: 330, r: 500, q: 900, k: 0,
};

const PAWN = [
  0,0,0,0,0,0,0,0,
  50,50,50,50,50,50,50,50,
  10,10,20,30,30,20,10,10,
  5,5,10,25,25,10,5,5,
  0,0,0,20,20,0,0,0,
  5,-5,-10,0,0,-10,-5,5,
  5,10,10,-20,-20,10,10,5,
  0,0,0,0,0,0,0,0,
];

const KNIGHT = [
  -50,-40,-30,-30,-30,-30,-40,-50,
  -40,-20,0,0,0,0,-20,-40,
  -30,0,10,15,15,10,0,-30,
  -30,5,15,20,20,15,5,-30,
  -30,0,15,20,20,15,0,-30,
  -30,5,10,15,15,10,5,-30,
  -40,-20,0,5,5,0,-20,-40,
  -50,-40,-30,-30,-30,-30,-40,-50,
];

const CENTER = [
  -20,-10,-10,-10,-10,-10,-10,-20,
  -10,0,0,0,0,0,0,-10,
  -10,0,6,8,8,6,0,-10,
  -10,0,8,12,12,8,0,-10,
  -10,0,8,12,12,8,0,-10,
  -10,0,6,8,8,6,0,-10,
  -10,0,0,0,0,0,0,-10,
  -20,-10,-10,-10,-10,-10,-10,-20,
];

const OPENING_BOOK: ReadonlyArray<{ line: string[]; replies: string[] }> = [
  { line: [], replies: ['e2e4', 'd2d4', 'g1f3', 'c2c4'] },
  { line: ['e2e4'], replies: ['e7e5', 'c7c5', 'e7e6', 'c7c6'] },
  { line: ['d2d4'], replies: ['d7d5', 'g8f6', 'e7e6'] },
  { line: ['g1f3'], replies: ['d7d5', 'g8f6', 'c7c5'] },
  { line: ['e2e4','e7e5'], replies: ['g1f3','f1c4','b1c3'] },
  { line: ['e2e4','c7c5'], replies: ['g1f3','b1c3','c2c3'] },
  { line: ['e2e4','e7e6'], replies: ['d2d4','b1c3'] },
  { line: ['d2d4','d7d5'], replies: ['c2c4','g1f3','c1f4'] },
  { line: ['d2d4','g8f6'], replies: ['c2c4','g1f3'] },
  { line: ['e2e4','e7e5','g1f3'], replies: ['b8c6','g8f6'] },
  { line: ['e2e4','e7e5','g1f3','b8c6'], replies: ['f1b5','f1c4','b1c3'] },
];

const MAX_MATE = 100_000;
const MAX_DEPTH = 4;
const DEFAULT_BUDGET_MS = 220;

function asUci(move: Pick<Move, 'from' | 'to' | 'promotion'>): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function fromUci(uci: string): AiMove {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    ...(uci[4] ? { promotion: uci[4] as PieceSymbol } : {}),
  };
}

function openingReply(chess: Chess): AiMove | null {
  const history = chess.history({ verbose: true }).map(asUci);
  const entry = OPENING_BOOK.find((item) =>
    item.line.length === history.length && item.line.every((move, i) => move === history[i]),
  );
  if (!entry) return null;
  const legal = new Set(chess.moves({ verbose: true }).map(asUci));
  const move = entry.replies.find((reply) => legal.has(reply));
  return move ? fromUci(move) : null;
}

function evaluateWhite(chess: Chess): number {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -MAX_MATE : MAX_MATE;
  if (chess.isDraw()) return 0;

  const board = chess.board();
  let queens = 0;
  let nonPawnMaterial = 0;
  let whiteBishops = 0;
  let blackBishops = 0;

  for (const row of board) {
    for (const piece of row) {
      if (!piece) continue;
      if (piece.type === 'q') queens++;
      if (piece.type !== 'k' && piece.type !== 'p') nonPawnMaterial += VALUE[piece.type];
      if (piece.type === 'b') {
        if (piece.color === 'w') whiteBishops++;
        else blackBishops++;
      }
    }
  }

  const endgame = queens === 0 || nonPawnMaterial < 1500;
  let score = 0;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = board[row]?.[col];
      if (!piece) continue;
      const relativeRow = piece.color === 'w' ? 7 - row : row;
      let positional = 0;

      if (piece.type === 'p') positional = PAWN[relativeRow * 8 + col] ?? 0;
      else if (piece.type === 'n') positional = KNIGHT[relativeRow * 8 + col] ?? 0;
      else if (piece.type === 'k') {
        positional = endgame
          ? 28 - (Math.abs(3.5 - row) + Math.abs(3.5 - col)) * 8
          : relativeRow === 7 ? 18 : relativeRow === 6 ? 0 : -28;
      } else {
        positional = (CENTER[relativeRow * 8 + col] ?? 0) * (piece.type === 'q' ? 0.4 : 0.7);
      }

      const value = VALUE[piece.type] + positional;
      score += piece.color === 'w' ? value : -value;
    }
  }

  if (whiteBishops >= 2) score += 30;
  if (blackBishops >= 2) score -= 30;
  return score;
}

function evaluateForTurn(chess: Chess): number {
  return evaluateWhite(chess) * (chess.turn() === 'w' ? 1 : -1);
}

function moveOrder(move: Move): number {
  let score = 0;
  if (move.captured) score += 40 + (VALUE[move.captured] ?? 0) / 10;
  if (move.promotion === 'q') score += 900;
  else if (move.promotion) score += 400;
  if (move.san.includes('+')) score += 25;
  if (move.san.includes('#')) score += 100_000;
  return score;
}

function orderedMoves(chess: Chess): Move[] {
  return chess.moves({ verbose: true }).sort((a, b) => moveOrder(b) - moveOrder(a));
}

interface SearchState {
  deadline: number;
  stopped: boolean;
  nodes: number;
}

function negamax(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  state: SearchState,
): number {
  state.nodes++;
  if ((state.nodes & 63) === 0 && performance.now() >= state.deadline) {
    state.stopped = true;
    return evaluateForTurn(chess);
  }

  if (chess.isCheckmate()) return -MAX_MATE + ply;
  if (chess.isDraw()) return 0;
  if (depth <= 0) return evaluateForTurn(chess);

  const moves = orderedMoves(chess);
  if (moves.length === 0) return chess.isCheck() ? -MAX_MATE + ply : 0;

  let best = -Infinity;
  for (const move of moves) {
    chess.move(move);
    const score = -negamax(chess, depth - 1, -beta, -alpha, ply + 1, state);
    chess.undo();

    if (state.stopped) return best === -Infinity ? score : best;
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Casual training bot ported from shahmaty and hardened for Worker execution.
 * It is not a tournament-strength engine and must not affect ranked ELO.
 */
export function chooseMove(fen: string, budgetMs = DEFAULT_BUDGET_MS): AiMove | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    throw new Error('Некорректная позиция для шахматного бота');
  }
  if (chess.isGameOver()) return null;

  const bookMove = openingReply(chess);
  if (bookMove) return bookMove;

  const moves = orderedMoves(chess);
  const first = moves[0];
  if (!first) return null;

  const budget = Math.max(25, Math.min(750, Number.isFinite(budgetMs) ? budgetMs : DEFAULT_BUDGET_MS));
  const state: SearchState = {
    deadline: performance.now() + budget,
    stopped: false,
    nodes: 0,
  };

  let best = first;
  for (let depth = 1; depth <= MAX_DEPTH; depth++) {
    const ordered = orderedMoves(chess);
    let depthBest: Move | null = null;
    let alpha = -Infinity;
    let complete = true;

    for (const move of ordered) {
      if (performance.now() >= state.deadline) {
        state.stopped = true;
        complete = false;
        break;
      }
      chess.move(move);
      const score = -negamax(chess, depth - 1, -Infinity, -alpha, 1, state);
      chess.undo();

      if (state.stopped) {
        complete = false;
        break;
      }
      if (depthBest === null || score > alpha) {
        alpha = score;
        depthBest = move;
      }
    }

    if (complete && depthBest) best = depthBest;
    if (!complete) break;
  }

  return { from: best.from, to: best.to, ...(best.promotion ? { promotion: best.promotion } : {}) };
}
