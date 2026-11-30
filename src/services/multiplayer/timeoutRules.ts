export type PlayerColor = 'white' | 'black';
export type GameWinner = PlayerColor | 'draw';

/**
 * Determines the result when one clock expires.
 * The claimant does not win automatically: if the opponent has no mating material
 * or the position is insufficient material, the result is a draw.
 */
export function winnerAfterTimeout(
  expiredColor: PlayerColor,
  opponentHasNonKingMaterial: boolean,
  insufficientMaterial: boolean,
): GameWinner {
  if (!opponentHasNonKingMaterial || insufficientMaterial) return 'draw';
  return expiredColor === 'white' ? 'black' : 'white';
}
