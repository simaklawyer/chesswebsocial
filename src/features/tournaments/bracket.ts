/**
 * Pure single-elimination tournament logic.
 *
 * The module deliberately contains no persistence or authorization. The server must
 * authorize participants and persist results; clients must never be authoritative.
 */
export type Result = 'white' | 'black' | 'draw';

export interface Entrant {
  id: string;
  rating: number;
}

export interface Match {
  round: number;
  slot: number;
  white: string | null;
  black: string | null;
  result: Result | null;
  winner: string | null;
}

export interface Bracket {
  size: number;
  rounds: Match[][];
  entrants: Record<string, Entrant>;
  champion: string | null;
}

export type DrawResolver = (
  white: Entrant,
  black: Entrant,
  match: { round: number; slot: number },
) => string;

export const higherRatingWins: DrawResolver = (white, black) => {
  if (white.rating !== black.rating) return white.rating > black.rating ? white.id : black.id;
  return white.id < black.id ? white.id : black.id;
};

/** Optional Armageddon policy: Black advances on a draw. */
export const blackAdvancesOnDraw: DrawResolver = (_white, black) => black.id;

function assertPowerOfTwo(size: number): void {
  if (!Number.isSafeInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
    throw new Error(`Размер сетки должен быть степенью двойки ≥ 2, получено ${size}`);
  }
}

/** seedOrder(8) = [1, 8, 4, 5, 2, 7, 3, 6]. */
export function seedOrder(size: number): number[] {
  assertPowerOfTwo(size);
  let order = [1];
  while (order.length < size) {
    const total = order.length * 2;
    order = order.flatMap((seed) => [seed, total + 1 - seed]);
  }
  return order;
}

export function createBracket(entrants: Entrant[]): Bracket {
  assertPowerOfTwo(entrants.length);

  const ids = new Set<string>();
  for (const entrant of entrants) {
    if (!entrant || typeof entrant.id !== 'string' || entrant.id.trim() === '') {
      throw new Error('У каждого игрока должен быть непустой id');
    }
    if (!Number.isFinite(entrant.rating)) throw new Error(`Некорректный рейтинг игрока ${entrant.id}`);
    if (ids.has(entrant.id)) throw new Error('id игроков должны быть уникальны');
    ids.add(entrant.id);
  }

  const seeded = entrants
    .map((entrant) => ({ ...entrant }))
    .sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const order = seedOrder(entrants.length);

  const first: Match[] = [];
  for (let slot = 0; slot < order.length / 2; slot++) {
    const a = seeded[order[slot * 2] - 1];
    const b = seeded[order[slot * 2 + 1] - 1];
    first.push({ round: 0, slot, white: a.id, black: b.id, result: null, winner: null });
  }

  const rounds: Match[][] = [first];
  for (let size = first.length / 2, round = 1; size >= 1; size /= 2, round++) {
    rounds.push(
      Array.from({ length: size }, (_, slot) => ({
        round,
        slot,
        white: null,
        black: null,
        result: null,
        winner: null,
      })),
    );
  }

  return {
    size: entrants.length,
    rounds,
    entrants: Object.fromEntries(entrants.map((entrant) => [entrant.id, { ...entrant }])),
    champion: null,
  };
}

export function reportResult(
  bracket: Bracket,
  round: number,
  slot: number,
  result: Result,
  resolveDraw: DrawResolver = higherRatingWins,
): Bracket {
  if (!['white', 'black', 'draw'].includes(result)) throw new Error('Некорректный результат матча');
  const match = bracket.rounds[round]?.[slot];
  if (!match) throw new Error(`Нет матча ${round}:${slot}`);
  if (match.white === null || match.black === null) throw new Error('В матче ещё нет обоих игроков');
  if (match.result !== null) throw new Error('Результат матча уже записан');

  const white = bracket.entrants[match.white];
  const black = bracket.entrants[match.black];
  if (!white || !black) throw new Error('В матче обнаружен неизвестный игрок');

  let winner: string;
  if (result === 'white') winner = white.id;
  else if (result === 'black') winner = black.id;
  else {
    winner = resolveDraw(white, black, { round, slot });
    if (winner !== white.id && winner !== black.id) {
      throw new Error('DrawResolver вернул id не из этой пары');
    }
  }

  const rounds = bracket.rounds.map((items) => items.map((item) => ({ ...item })));
  rounds[round][slot] = { ...rounds[round][slot], result, winner };

  if (round === rounds.length - 1) {
    return { ...bracket, rounds, entrants: { ...bracket.entrants }, champion: winner };
  }

  const next = rounds[round + 1][Math.floor(slot / 2)];
  if (slot % 2 === 0) next.white = winner;
  else next.black = winner;
  return { ...bracket, rounds, entrants: { ...bracket.entrants } };
}

export function readyMatches(bracket: Bracket): Match[] {
  return bracket.rounds
    .flat()
    .filter((match) => match.white !== null && match.black !== null && match.result === null)
    .map((match) => ({ ...match }));
}
