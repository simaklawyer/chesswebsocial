import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const migration = read('../supabase/migrations/20261130000100_ranked_integrity.sql');
const edge = read('../supabase/functions/game-action/index.ts');
const clock = read('../src/services/multiplayer/serverClock.ts');
const config = read('../supabase/config.toml');
const actionValidation = read('../src/services/multiplayer/actionValidation.ts');

const contracts = [
  [/add column if not exists ply_count integer not null default 0/i, 'database stores a non-negative server ply counter'],
  [/drop function if exists public\.commit_game_state/i, 'legacy RPC signature is removed'],
  [/p_ply_count integer/i, 'new RPC accepts the server ply counter'],
  [/p_ply_count = v_current\.ply_count \+ 1/i, 'RPC allows only a single-ply increment'],
  [/POSITION_CHANGED_WITHOUT_MOVE/i, 'RPC prevents board changes without a move'],
  [/new\.ply_count >= 4/i, 'short games are not ELO eligible'],
  [/unique \(pair_key, awarded_on\)/i, 'pair/day rating award is unique'],
  [/at time zone 'utc'/i, 'daily pair limit uses UTC day boundaries'],
  [/revoke all on public\.game_rating_awards from public, anon, authenticated/i, 'browser roles cannot access the award ledger'],
];
for (const [pattern, description] of contracts) {
  assert.match(migration, pattern, description);
}
assert.match(edge, /p_ply_count: values\.plyCount/, 'Edge Function passes server ply count');
assert.match(edge, /nextCommittedPlyCount\(row\.ply_count, true\)/, 'only a validated move increments the count');
assert.match(edge, /nextCommittedPlyCount\(row\.ply_count, false\)/, 'terminal actions preserve the count');
assert.match(clock, /Number\.isSafeInteger\(current\)/, 'ply counter input is validated');
assert.match(config, /\[functions\.game-action\][\s\S]*verify_jwt = true/, 'Edge Function JWT verification is enabled');
assert.match(edge, /MAX_ACTION_BODY_BYTES = 2048/, 'Edge Function has a bounded action body size');
assert.match(edge, /reader\.read\(\)/, 'request body is read incrementally with a size cap');
assert.match(actionValidation, /export function parseActionBody/, 'action payload validation is shared and testable');
assert.match(actionValidation, /UUID_PATTERN/, 'game IDs are validated before database access');

const baseMigrations = [
  '20261129000000_chess_online.sql',
  '20261129010000_restore_active_game.sql',
  '20261129020000_player_profiles_history_elo.sql',
  '20261129030000_private_rooms.sql',
  '20261129040000_public_search_controls.sql',
  '20261129050000_time_controls_rematches.sql',
  '20261129060000_final_release_hardening.sql',
];
const missing = baseMigrations.filter((file) => !existsSync(new URL(`../supabase/migrations/${file}`, import.meta.url)));
if (missing.length) {
  console.warn(`Backend deployment remains blocked; source migrations not yet ported: ${missing.join(', ')}`);
}
console.log(`Ranked integrity contract passed (${contracts.length} SQL invariants). Deployment readiness: ${missing.length ? 'BLOCKED' : 'base migrations present'}.`);
