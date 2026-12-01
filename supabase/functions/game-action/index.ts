import { withSupabase } from 'npm:@supabase/server@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { Chess, type PieceSymbol, type Square } from 'npm:chess.js@1.4.0';
import { winnerAfterTimeout as getTimeoutWinner } from '../../../src/services/multiplayer/timeoutRules.ts';
import { calculateElapsedClock, nextCommittedPlyCount } from '../../../src/services/multiplayer/serverClock.ts';
import { ActionValidationError, isValidContentLength, parseActionBody, type ActionBody } from '../../../src/services/multiplayer/actionValidation.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type GameRow = {
  id: string;
  status: 'waiting' | 'playing' | 'finished';
  room_type: 'public' | 'private';
  invite_code: string | null;
  time_control: '3+0' | '5+0' | '10+0';
  white_player_id: string;
  black_player_id: string | null;
  fen: string;
  pgn: string;
  last_move: string | null;
  winner: 'white' | 'black' | 'draw' | null;
  white_time_left: number;
  black_time_left: number;
  white_time_ms: number;
  black_time_ms: number;
  updated_at: string;
  version: number;
  ply_count: number;
};

const UCI_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

const MAX_ACTION_BODY_BYTES = 2048;

async function readActionBody(request: Request): Promise<ActionBody> {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    if (!isValidContentLength(declaredLength)) {
      throw new HttpError('Некорректный размер запроса.', 400);
    }
    if (Number(declaredLength) > MAX_ACTION_BODY_BYTES) {
      throw new HttpError('Запрос превышает допустимый размер.', 413);
    }
  }

  const reader = request.body?.getReader();
  if (!reader) throw new HttpError('Тело запроса отсутствует.', 400);

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_ACTION_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new HttpError('Запрос превышает допустимый размер.', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError('Некорректный JSON запроса.', 400);
  }

  try {
    return parseActionBody(parsed);
  } catch (error) {
    if (error instanceof ActionValidationError) throw new HttpError(error.message, 400);
    throw error;
  }
}

function parseUci(value: string): { from: Square; to: Square; promotion?: PieceSymbol } {
  const match = UCI_PATTERN.exec(value.toLowerCase());
  if (!match) throw new HttpError('Некорректный UCI-ход.', 400);
  return {
    from: match[1] as Square,
    to: match[2] as Square,
    ...(match[3] ? { promotion: match[3] as PieceSymbol } : {}),
  };
}

function opposite(color: 'white' | 'black'): 'white' | 'black' {
  return color === 'white' ? 'black' : 'white';
}

/**
 * Converts chess.js's w/b colours to the database's white/black enum.
 * Keeping this in a separately tested function prevents timeout claims from
 * passing the invalid values 'w' or 'b' into commit_game_state.
 */
export function timeoutWinnerForPosition(
  game: Pick<GameRow, 'fen'>,
  expiredColor: 'white' | 'black',
): 'white' | 'black' | 'draw' {
  const position = new Chess(game.fen);
  const opponentColor = opposite(expiredColor) === 'white' ? 'w' : 'b';
  const opponentHasNonKingMaterial = position.board().some((rank) =>
    rank.some((piece) => piece?.color === opponentColor && piece.type !== 'k')
  );
  return getTimeoutWinner(expiredColor, opponentHasNonKingMaterial, position.isInsufficientMaterial());
}

function createChess(game: GameRow): Chess {
  const chess = new Chess();
  try {
    if (game.pgn.trim()) {
      chess.loadPgn(game.pgn);
      if (chess.fen() !== game.fen) {
        throw new HttpError('История партии не совпадает с текущей позицией.', 409);
      }
    } else {
      chess.load(game.fen);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('Сохранённая позиция партии повреждена.', 500);
  }
  return chess;
}

async function commit(
  admin: Pick<SupabaseClient, 'rpc'>,
  game: GameRow,
  values: {
    fen: string;
    pgn: string;
    lastMove: string | null;
    whiteTimeMs: number;
    blackTimeMs: number;
    plyCount: number;
    status: 'playing' | 'finished';
    winner: 'white' | 'black' | 'draw' | null;
  },
): Promise<GameRow> {
  const { data, error } = await admin.rpc('commit_game_state', {
    p_game_id: game.id,
    p_expected_version: game.version,
    p_fen: values.fen,
    p_pgn: values.pgn,
    p_last_move: values.lastMove,
    p_white_time_ms: values.whiteTimeMs,
    p_black_time_ms: values.blackTimeMs,
    p_ply_count: values.plyCount,
    p_status: values.status,
    p_winner: values.winner,
  });

  if (error) {
    if (error.message.includes('STALE_GAME_STATE')) {
      throw new HttpError('Позиция уже изменилась. Получите обновление и повторите ход.', 409);
    }
    throw new HttpError(`Не удалось сохранить партию: ${error.message}`, 500);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new HttpError('Сервер не вернул сохранённую партию.', 500);
  return row as GameRow;
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (request, ctx) => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    try {
      const userId = ctx.userClaims?.id;
      if (!userId) throw new HttpError('Требуется авторизованная сессия.', 401);
      const admin = ctx.supabaseAdmin;

      // Count all authenticated action attempts, including malformed payloads.
      // Fail closed if the rate-limit store is unavailable.
      const { data: rateLimitAllowed, error: rateLimitError } = await admin.rpc(
        'consume_game_action_rate_limit',
        {
          p_user_id: userId,
          p_limit: 60,
          p_window_seconds: 60,
        },
      );
      if (rateLimitError) {
        console.error('[game-action] rate-limit check failed', rateLimitError.message);
        throw new HttpError('Не удалось проверить ограничение частоты запросов.', 503);
      }
      if (rateLimitAllowed !== true) {
        throw new HttpError('Лимит запросов исчерпан. Подождите немного и повторите попытку.', 429);
      }

      const body = await readActionBody(request);

      const { data: game, error: gameError } = await admin
        .from('games')
        .select('*')
        .eq('id', body.gameId)
        .single();

      if (gameError || !game) throw new HttpError('Партия не найдена.', 404);
      const row = game as GameRow;

      let playerColor: 'white' | 'black';
      if (row.white_player_id === userId) playerColor = 'white';
      else if (row.black_player_id === userId) playerColor = 'black';
      else throw new HttpError('Вы не являетесь участником этой партии.', 403);

      if (row.status !== 'playing') throw new HttpError('Партия уже не активна.', 409);

      const { data: databaseTime, error: timeError } = await admin.rpc('game_server_time');
      if (timeError || !databaseTime) throw new HttpError('Не удалось получить серверное время.', 500);
      const now = Date.parse(String(databaseTime));
      if (!Number.isFinite(now)) throw new HttpError('Сервер вернул некорректное время.', 500);

      const clock = calculateElapsedClock(row, now);
      let whiteTimeMs = row.white_time_ms;
      let blackTimeMs = row.black_time_ms;
      if (clock.activeColor === 'white') whiteTimeMs = clock.remainingMs;
      else blackTimeMs = clock.remainingMs;

      if (body.action === 'claim_timeout') {
        if (!clock.expired) throw new HttpError('Серверное время ещё не истекло.', 409);
        const finished = await commit(admin, row, {
          fen: row.fen, pgn: row.pgn, lastMove: row.last_move,
          whiteTimeMs, blackTimeMs, plyCount: nextCommittedPlyCount(row.ply_count, false), status: 'finished',
          winner: timeoutWinnerForPosition(row, clock.activeColor),
        });
        return json({ game: finished });
      }

      if (body.action === 'resign') {
        const finished = await commit(admin, row, {
          fen: row.fen, pgn: row.pgn, lastMove: row.last_move,
          whiteTimeMs, blackTimeMs, plyCount: nextCommittedPlyCount(row.ply_count, false), status: 'finished',
          winner: clock.expired ? timeoutWinnerForPosition(row, clock.activeColor) : opposite(playerColor),
        });
        return json({ game: finished });
      }

      if (clock.expired) {
        const finished = await commit(admin, row, {
          fen: row.fen, pgn: row.pgn, lastMove: row.last_move,
          whiteTimeMs, blackTimeMs, plyCount: nextCommittedPlyCount(row.ply_count, false), status: 'finished',
          winner: timeoutWinnerForPosition(row, clock.activeColor),
        });
        return json({ game: finished });
      }

      if (clock.activeColor !== playerColor) throw new HttpError('Сейчас ход соперника.', 403);
      const uci = parseUci(body.moveUci);
      const chess = createChess(row);
      let moved: ReturnType<Chess['move']>;
      try {
        moved = chess.move(uci);
      } catch {
        throw new HttpError('Этот ход недопустим по правилам шахмат.', 400);
      }

      const canonicalUci = `${moved.from}${moved.to}${moved.promotion ?? ''}`;
      if (canonicalUci !== body.moveUci.toLowerCase()) {
        throw new HttpError('Ход не соответствует правилам шахмат.', 400);
      }

      if (playerColor === 'white') whiteTimeMs = clock.remainingMs;
      else blackTimeMs = clock.remainingMs;

      const isFinished = chess.isGameOver();
      const winner = isFinished ? (chess.isCheckmate() ? playerColor : 'draw') : null;
      const updated = await commit(admin, row, {
        fen: chess.fen(), pgn: chess.pgn(), lastMove: canonicalUci,
        whiteTimeMs, blackTimeMs, plyCount: nextCommittedPlyCount(row.ply_count, true), status: isFinished ? 'finished' : 'playing', winner,
      });

      return json({ game: updated });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      const message = error instanceof Error ? error.message : 'Unknown server error';
      console.error('[game-action]', message);
      return json({ error: message }, 500);
    }
  }),
};
