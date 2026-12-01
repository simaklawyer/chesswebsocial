/**
 * Puzzle validation, guided puzzle session and the local Storm timer.
 * The client-side score is gameplay UI only; authoritative leaderboards must
 * validate records server-side or use a platform's trusted leaderboard API.
 */
import { Chess, type PieceSymbol, type Square } from 'chess.js';

export interface Puzzle {
  id: string;
  fen: string;
  /** UCI sequence: opponent's first move, then alternating player/opponent moves. */
  moves: string[];
  themes?: string[];
}

interface ParsedUci {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
}

const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

function parseUci(uci: string): ParsedUci | null {
  const match = UCI.exec(uci);
  if (!match) return null;
  return {
    from: match[1] as Square,
    to: match[2] as Square,
    ...(match[3] ? { promotion: match[3] as PieceSymbol } : {}),
  };
}

function isPuzzleShape(value: unknown): value is Puzzle {
  if (typeof value !== 'object' || value === null) return false;
  const puzzle = value as Record<string, unknown>;
  return (
    typeof puzzle.id === 'string' &&
    puzzle.id.trim().length > 0 &&
    typeof puzzle.fen === 'string' &&
    Array.isArray(puzzle.moves) &&
    puzzle.moves.every((move) => typeof move === 'string') &&
    (puzzle.themes === undefined ||
      (Array.isArray(puzzle.themes) && puzzle.themes.every((theme) => typeof theme === 'string')))
  );
}

/** Empty array means that the supplied puzzle passes the structural and move-line checks. */
export function lintPuzzle(input: Puzzle): string[] {
  const problems: string[] = [];
  if (!isPuzzleShape(input)) return ['Некорректная структура задачи'];

  let chess: Chess;
  try {
    chess = new Chess(input.fen);
  } catch {
    return ['FEN не загружается'];
  }

  // The king of the side that just moved may not be left in check.
  try {
    const fen = input.fen.trim().split(/\s+/);
    if (fen.length >= 4) {
      fen[1] = chess.turn() === 'w' ? 'b' : 'w';
      fen[3] = '-'; // en-passant target is irrelevant to attack validation
      if (new Chess(fen.join(' ')).isCheck()) {
        problems.push('нелегальная позиция: король стороны, не имеющей хода, под шахом');
      }
    }
  } catch {
    problems.push('не удалось проверить легальность позиции');
  }

  if (input.moves.length < 2) problems.push('нужно минимум 2 хода (ход соперника и решение)');
  if (input.moves.length % 2 !== 0) problems.push('число ходов должно быть чётным: последний ход делает игрок');

  for (let index = 0; index < input.moves.length; index++) {
    const parsed = parseUci(input.moves[index]);
    if (!parsed) {
      problems.push(`ход ${index + 1}: неверный формат «${input.moves[index]}»`);
      break;
    }
    try {
      chess.move(parsed);
    } catch {
      problems.push(`ход ${index + 1} (${input.moves[index]}) нелегален`);
      break;
    }
  }

  if (
    problems.length === 0 &&
    input.themes?.some((theme) => theme.toLowerCase().includes('mate')) &&
    !chess.isCheckmate()
  ) {
    problems.push('тема «мат», но решение не заканчивается матом');
  }
  return problems;
}

export type TryResult =
  | { kind: 'wrong' }
  | { kind: 'correct'; reply: string | null; solved: boolean };

export class PuzzleSession {
  private chess: Chess;
  private index = 0;
  private readonly moves: string[];
  readonly playerColor: 'w' | 'b';
  readonly openingMove: string;

  constructor(puzzle: Puzzle) {
    const problems = lintPuzzle(puzzle);
    if (problems.length) {
      throw new Error(`Некорректная задача ${puzzle.id}: ${problems.join('; ')}`);
    }

    // Keep an immutable snapshot so data changed by a caller cannot change a live session.
    this.moves = [...puzzle.moves];
    this.chess = new Chess(puzzle.fen);
    this.openingMove = this.moves[0];
    const opening = parseUci(this.moves[0]);
    if (!opening) throw new Error('Некорректный начальный ход задачи');
    this.chess.move(opening);
    this.index = 1;
    this.playerColor = this.chess.turn();
  }

  get fen(): string {
    return this.chess.fen();
  }

  get solved(): boolean {
    return this.index >= this.moves.length;
  }

  tryMove(uci: string): TryResult {
    if (this.solved) return { kind: 'wrong' };
    const parsed = parseUci(uci);
    if (!parsed) return { kind: 'wrong' };

    const trial = new Chess(this.chess.fen());
    try {
      trial.move(parsed);
    } catch {
      return { kind: 'wrong' };
    }

    const expected = this.moves[this.index];
    if (uci !== expected && !trial.isCheckmate()) return { kind: 'wrong' };

    this.chess = trial;
    if (uci !== expected) {
      this.index = this.moves.length;
      return { kind: 'correct', reply: null, solved: true };
    }

    this.index++;
    if (this.solved) return { kind: 'correct', reply: null, solved: true };

    const reply = this.moves[this.index];
    const parsedReply = parseUci(reply);
    if (!parsedReply) throw new Error('Некорректный ответ соперника в задаче');
    this.chess.move(parsedReply);
    this.index++;
    return { kind: 'correct', reply, solved: this.solved };
  }
}

export type StormEvent = 'solved' | 'wrong' | 'skip';

/** +1 for a solve, −0.5 for a mistake/skip; score never drops below zero. */
export function stormScore(score: number, event: StormEvent): number {
  if (!Number.isFinite(score) || score < 0) throw new Error('score must be a finite non-negative number');
  if (event === 'solved') return score + 1;
  return Math.max(0, score - 0.5);
}

export class StormRun {
  score = 0;
  private startedAt: number | null = null;

  constructor(
    private readonly durationMs = 3 * 60_000,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error('durationMs must be > 0');
  }

  start(): void {
    this.startedAt = this.now();
    this.score = 0;
  }

  get remainingMs(): number {
    if (this.startedAt === null) return this.durationMs;
    return Math.max(0, this.durationMs - (this.now() - this.startedAt));
  }

  get over(): boolean {
    return this.startedAt !== null && this.remainingMs === 0;
  }

  record(event: StormEvent): void {
    if (this.startedAt === null || this.over) return;
    this.score = stormScore(this.score, event);
  }
}
