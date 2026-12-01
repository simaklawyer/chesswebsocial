/**
 * Round-robin scheduling and standings.
 *
 * This is deterministic, pure tournament logic. Persisted results and standings
 * must be produced/validated by a trusted server, not accepted from the browser.
 */
import type { Result } from './bracket';

export interface RRMatch {
  round: number;
  board: number;
  white: string;
  black: string;
}

export interface RRBye {
  round: number;
  player: string;
}

export interface RRSchedule {
  matches: RRMatch[];
  byes: RRBye[];
  rounds: number;
}

export function schedule(playerIds: string[]): RRSchedule {
  if (playerIds.length < 2) throw new Error('Нужно минимум 2 игрока');
  if (playerIds.some((id) => typeof id !== 'string' || id.trim() === '')) {
    throw new Error('id игроков должны быть непустыми строками');
  }
  if (new Set(playerIds).size !== playerIds.length) throw new Error('id игроков должны быть уникальны');

  const list: (string | null)[] = [...playerIds];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const fixed = list[0];
  const rotating = list.slice(1);

  const whiteCount: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));
  const lastWhiteRound: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));
  const matches: RRMatch[] = [];
  const byes: RRBye[] = [];

  for (let roundIndex = 0; roundIndex < n - 1; roundIndex++) {
    const current = [fixed, ...rotating];
    let board = 0;

    for (let i = 0; i < n / 2; i++) {
      const a = current[i];
      const b = current[n - 1 - i];
      if (a === null || b === null) {
        const player = a ?? b;
        if (player !== null) byes.push({ round: roundIndex + 1, player });
        continue;
      }

      const diff = whiteCount[a] - whiteCount[b];
      const aWhite = diff !== 0 ? diff < 0 : lastWhiteRound[a] <= lastWhiteRound[b];
      const white = aWhite ? a : b;
      const black = aWhite ? b : a;
      whiteCount[white]++;
      lastWhiteRound[white] = roundIndex + 1;
      matches.push({ round: roundIndex + 1, board: board++, white, black });
    }

    rotating.unshift(rotating.pop() as string | null);
  }

  return { matches, byes, rounds: n - 1 };
}

export interface RRResult {
  round: number;
  board: number;
  result: Result;
}

export interface Standing {
  id: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  sonnebornBerger: number;
}

export function standings(
  sched: RRSchedule,
  results: RRResult[],
  ratings: Record<string, number> = {},
): Standing[] {
  const matchKeys = new Set(sched.matches.map((match) => `${match.round}:${match.board}`));
  const byKey = new Map<string, Result>();
  for (const item of results) {
    const key = `${item.round}:${item.board}`;
    if (!matchKeys.has(key)) throw new Error(`Результат относится к неизвестному матчу ${key}`);
    if (byKey.has(key)) throw new Error(`Результат матча ${key} передан повторно`);
    if (!['white', 'black', 'draw'].includes(item.result)) throw new Error(`Некорректный результат матча ${key}`);
    byKey.set(key, item.result);
  }

  const table = new Map<string, Standing>();
  const ensure = (id: string): Standing => {
    let standing = table.get(id);
    if (!standing) {
      standing = { id, played: 0, wins: 0, draws: 0, losses: 0, points: 0, sonnebornBerger: 0 };
      table.set(id, standing);
    }
    return standing;
  };

  for (const match of sched.matches) {
    ensure(match.white);
    ensure(match.black);
  }

  const pointsOf = (result: Result, color: 'white' | 'black'): number =>
    result === 'draw' ? 0.5 : result === color ? 1 : 0;
  const played: { match: RRMatch; result: Result }[] = [];

  for (const match of sched.matches) {
    const result = byKey.get(`${match.round}:${match.board}`);
    if (!result) continue;
    played.push({ match, result });

    const white = ensure(match.white);
    const black = ensure(match.black);
    white.played++;
    black.played++;
    white.points += pointsOf(result, 'white');
    black.points += pointsOf(result, 'black');

    if (result === 'draw') {
      white.draws++;
      black.draws++;
    } else if (result === 'white') {
      white.wins++;
      black.losses++;
    } else {
      black.wins++;
      white.losses++;
    }
  }

  // Sonneborn–Berger: opponents' final points weighted by the game result.
  for (const { match, result } of played) {
    const white = ensure(match.white);
    const black = ensure(match.black);
    if (result === 'white') white.sonnebornBerger += black.points;
    else if (result === 'black') black.sonnebornBerger += white.points;
    else {
      white.sonnebornBerger += black.points / 2;
      black.sonnebornBerger += white.points / 2;
    }
  }

  return [...table.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.sonnebornBerger - a.sonnebornBerger ||
      b.wins - a.wins ||
      (ratings[b.id] ?? 0) - (ratings[a.id] ?? 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
