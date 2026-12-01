export type ChessColor = 'white' | 'black';

export interface ClockInput {
  fen: string;
  white_time_ms: number;
  black_time_ms: number;
  updated_at: string;
}

export interface ClockSnapshot {
  activeColor: ChessColor;
  elapsedMs: number;
  remainingMs: number;
  expired: boolean;
}

export function calculateElapsedClock(game: ClockInput, nowMs: number): ClockSnapshot {
  const updatedAtMs = Date.parse(game.updated_at);
  if (!Number.isFinite(updatedAtMs) || !Number.isFinite(nowMs)) {
    throw new RangeError('Некорректное серверное время партии.');
  }
  if (
    !Number.isSafeInteger(game.white_time_ms) || game.white_time_ms < 0 ||
    !Number.isSafeInteger(game.black_time_ms) || game.black_time_ms < 0
  ) {
    throw new RangeError('Некорректное значение шахматных часов.');
  }

  const activeToken = game.fen.split(' ')[1];
  if (activeToken !== 'w' && activeToken !== 'b') {
    throw new RangeError('В FEN отсутствует корректная сторона хода.');
  }

  const activeColor: ChessColor = activeToken === 'w' ? 'white' : 'black';
  const activeRemainingMs = activeColor === 'white' ? game.white_time_ms : game.black_time_ms;
  const elapsedMs = Math.max(0, nowMs - updatedAtMs);
  const remainingMs = Math.max(0, activeRemainingMs - elapsedMs);

  return {
    activeColor,
    elapsedMs,
    remainingMs,
    expired: elapsedMs >= activeRemainingMs,
  };
}

export function nextCommittedPlyCount(current: number, isMove: boolean): number {
  if (!Number.isSafeInteger(current) || current < 0 || current >= 2_147_483_647) {
    throw new RangeError('Некорректный счётчик полуходов.');
  }
  return current + (isMove ? 1 : 0);
}
