export type ActionBody =
  | { action: 'move'; gameId: string; moveUci: string }
  | { action: 'resign'; gameId: string }
  | { action: 'claim_timeout'; gameId: string };

export class ActionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionValidationError';
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseActionBody(input: unknown): ActionBody {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ActionValidationError('Некорректный JSON запроса.');
  }

  const value = input as Record<string, unknown>;
  if (typeof value.gameId !== 'string' || !UUID_PATTERN.test(value.gameId)) {
    throw new ActionValidationError('Некорректный идентификатор партии.');
  }

  if (value.action === 'move') {
    if (typeof value.moveUci !== 'string' || value.moveUci.length > 5) {
      throw new ActionValidationError('Ход не указан или имеет неверный формат.');
    }
    return { action: 'move', gameId: value.gameId, moveUci: value.moveUci };
  }

  if (value.action === 'resign' || value.action === 'claim_timeout') {
    return { action: value.action, gameId: value.gameId };
  }

  throw new ActionValidationError('Неизвестное действие.');
}

/** Accepts only a decimal byte count that can be represented safely in JavaScript. */
export function isValidContentLength(value: string): boolean {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
}
