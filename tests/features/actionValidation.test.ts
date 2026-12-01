import { describe, expect, it } from 'vitest';
import { ActionValidationError, isValidContentLength, parseActionBody } from '../../src/services/multiplayer/actionValidation';

const gameId = '123e4567-e89b-42d3-a456-426614174000';

describe('parseActionBody', () => {
  it('accepts a legal-shaped move command', () => {
    expect(parseActionBody({ action: 'move', gameId, moveUci: 'e2e4' })).toEqual({
      action: 'move', gameId, moveUci: 'e2e4',
    });
  });

  it.each(['resign', 'claim_timeout'] as const)('accepts %s without move data', (action) => {
    expect(parseActionBody({ action, gameId })).toEqual({ action, gameId });
  });

  it('rejects null, arrays and primitive JSON values', () => {
    for (const value of [null, [], 'move', 42, true]) {
      expect(() => parseActionBody(value)).toThrow(ActionValidationError);
    }
  });

  it('rejects malformed or non-RFC UUIDs', () => {
    for (const value of ['not-a-uuid', '00000000-0000-0000-0000-000000000000', '', null]) {
      expect(() => parseActionBody({ action: 'resign', gameId: value })).toThrow(ActionValidationError);
    }
  });

  it('rejects malformed move payloads and unknown actions', () => {
    for (const value of [
      { action: 'move', gameId, moveUci: 7 },
      { action: 'move', gameId, moveUci: 'e2e4q6' },
      { action: 'move', gameId },
      { action: 'offer_draw', gameId },
    ]) {
      expect(() => parseActionBody(value)).toThrow(ActionValidationError);
    }
  });

  it('returns only the allow-listed command fields', () => {
    expect(parseActionBody({
      action: 'resign', gameId, userId: 'attacker', winner: 'white', admin: true,
    })).toEqual({ action: 'resign', gameId });
  });
});

describe('isValidContentLength', () => {
  it.each(['0', '1', '2048', '00042'])('accepts a decimal byte count: %s', (value) => {
    expect(isValidContentLength(value)).toBe(true);
  });

  it.each(['', '-1', '+1', '1.5', '12bytes', '1e3', '9007199254740992'])(
    'rejects malformed or unsafe byte counts: %s',
    (value) => {
      expect(isValidContentLength(value)).toBe(false);
    },
  );
});
