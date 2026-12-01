import { describe, expect, it } from 'vitest';
import { shouldApplyGameSnapshot } from '../../src/services/multiplayer/snapshotOrdering';

const current = {
  id: 'game-1',
  version: 7,
  updated_at: '2026-12-01T10:00:00.000Z',
};

describe('online game snapshot ordering', () => {
  it('accepts the first snapshot and a snapshot for a different game', () => {
    expect(shouldApplyGameSnapshot(null, current)).toBe(true);
    expect(shouldApplyGameSnapshot(current, { ...current, id: 'game-2', version: 0 })).toBe(true);
  });

  it('accepts a higher version even if its timestamp is not later', () => {
    expect(shouldApplyGameSnapshot(current, {
      ...current, version: 8, updated_at: '2026-12-01T09:59:59.000Z',
    })).toBe(true);
  });

  it('rejects an older version returned after a newer Realtime update', () => {
    expect(shouldApplyGameSnapshot(current, {
      ...current, version: 6, updated_at: '2026-12-01T10:00:01.000Z',
    })).toBe(false);
  });

  it('orders same-version heartbeat snapshots by updated_at', () => {
    expect(shouldApplyGameSnapshot(current, {
      ...current, updated_at: '2026-12-01T10:00:01.000Z',
    })).toBe(true);
    expect(shouldApplyGameSnapshot(current, {
      ...current, updated_at: current.updated_at,
    })).toBe(false);
  });

  it('rejects same-version snapshots with invalid timestamps or versions', () => {
    expect(shouldApplyGameSnapshot(current, { ...current, updated_at: 'invalid' })).toBe(false);
    expect(shouldApplyGameSnapshot(current, { ...current, version: Number.NaN })).toBe(false);
  });
});
