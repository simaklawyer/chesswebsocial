import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  new URL('../../supabase/migrations/20261130000100_ranked_integrity.sql', import.meta.url),
  'utf8',
);

describe('ranked integrity migration contract (static)', () => {
  it('stores a non-negative server-side ply count and removes the old commit RPC signature', () => {
    expect(migration).toMatch(/add column if not exists ply_count integer not null default 0/i);
    expect(migration).toMatch(/drop function if exists public\.commit_game_state/i);
    expect(migration).toMatch(/p_ply_count integer/i);
    expect(migration).toMatch(/p_ply_count = v_current\.ply_count \+ 1/i);
  });

  it('requires a changed position for a move and forbids position changes without a ply', () => {
    expect(migration).toMatch(/INVALID_PLY_INCREMENT/);
    expect(migration).toMatch(/POSITION_CHANGED_WITHOUT_MOVE/);
    expect(migration).toMatch(/p_fen is distinct from v_current\.fen/i);
    expect(migration).toMatch(/p_pgn is distinct from v_current\.pgn/i);
  });

  it('limits ELO awards to four plies and one unordered pair per UTC day', () => {
    expect(migration).toMatch(/new\.ply_count >= 4/i);
    expect(migration).toMatch(/unique \(pair_key, awarded_on\)/i);
    expect(migration).toMatch(/at time zone 'utc'/i);
    expect(migration).toMatch(/on conflict do nothing/i);
  });

  it('keeps game statistics independent from the ELO award gate', () => {
    expect(migration).toMatch(/games_played = games_played \+ 1/i);
    expect(migration).toMatch(/wins = wins \+ case when new\.winner/i);
    expect(migration).toMatch(/draws = draws \+ case when new\.winner/i);
    expect(migration).toMatch(/losses = losses \+ case when new\.winner/i);
  });

  it('does not grant the rating ledger to browser roles', () => {
    expect(migration).toMatch(/revoke all on public\.game_rating_awards from public, anon, authenticated/i);
  });
});
