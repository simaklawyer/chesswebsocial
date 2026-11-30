/**
 * Heuristic move classification from engine evaluations.
 *
 * UCI scores are interpreted from the side-to-move perspective. Evaluations before
 * and after a move are normalized to White's perspective, then compared from the
 * mover's perspective. This is a product heuristic, not an official FIDE/Lichess grade.
 */
export type Side = 'w' | 'b';

export interface UciScore {
  cp?: number;
  mate?: number;
}

const MATE_CP = 100_000;

export function toWhiteCp(score: UciScore, sideToMove: Side): number {
  let cp: number;
  if (score.mate !== undefined) {
    if (!Number.isFinite(score.mate)) throw new Error('mate score must be finite');
    cp = score.mate === 0 ? -MATE_CP : Math.sign(score.mate) * (MATE_CP - Math.abs(score.mate));
  } else {
    cp = score.cp ?? 0;
  }
  if (!Number.isFinite(cp)) throw new Error('centipawn score must be finite');
  return sideToMove === 'w' ? cp : -cp;
}

export function winPercent(whiteCp: number): number {
  if (!Number.isFinite(whiteCp)) throw new Error('whiteCp must be finite');
  const clamped = Math.max(-MATE_CP, Math.min(MATE_CP, whiteCp));
  return 100 / (1 + Math.exp(-0.00368208 * clamped));
}

export type MoveClass = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface MoveEval {
  before: UciScore;
  after: UciScore;
  mover: Side;
  playedUci?: string;
  bestUci?: string;
}

export interface MoveVerdict {
  cls: MoveClass;
  winLoss: number;
  accuracy: number;
}

export function classifyMove(evaluation: MoveEval): MoveVerdict {
  const beforeWhite = winPercent(toWhiteCp(evaluation.before, evaluation.mover));
  const nextSide: Side = evaluation.mover === 'w' ? 'b' : 'w';
  const afterWhite = winPercent(toWhiteCp(evaluation.after, nextSide));
  const moverWin = (whiteWin: number): number => (evaluation.mover === 'w' ? whiteWin : 100 - whiteWin);
  const winLoss = Math.max(0, moverWin(beforeWhite) - moverWin(afterWhite));

  let cls: MoveClass;
  if (evaluation.playedUci !== undefined && evaluation.playedUci === evaluation.bestUci) cls = 'best';
  else if (winLoss >= 30) cls = 'blunder';
  else if (winLoss >= 20) cls = 'mistake';
  else if (winLoss >= 10) cls = 'inaccuracy';
  else if (winLoss < 2) cls = 'best';
  else cls = 'good';

  const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * winLoss) - 3.1669));
  return { cls, winLoss, accuracy };
}

export function formatScore(score: UciScore, sideToMove: Side): string {
  if (score.mate !== undefined) {
    if (!Number.isFinite(score.mate)) throw new Error('mate score must be finite');
    if (score.mate === 0) return sideToMove === 'w' ? '0-1' : '1-0';
    const white = sideToMove === 'w' ? score.mate : -score.mate;
    return white > 0 ? `#${white}` : `#-${Math.abs(white)}`;
  }
  const cp = toWhiteCp(score, sideToMove);
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}
