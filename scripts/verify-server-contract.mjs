import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const readMigration = (name) => read(`../supabase/migrations/${name}`);

const migration = readMigration('20261130000100_ranked_integrity.sql');
const edge = read('../supabase/functions/game-action/index.ts');
const clock = read('../src/services/multiplayer/serverClock.ts');
const config = read('../supabase/config.toml');
const actionValidation = read('../src/services/multiplayer/actionValidation.ts');

const baseMigrations = [
  '20261129000000_chess_online.sql',
  '20261129010000_restore_active_game.sql',
  '20261129020000_player_profiles_history_elo.sql',
  '20261129030000_private_rooms.sql',
  '20261129040000_public_search_controls.sql',
  '20261129050000_time_controls_rematches.sql',
  '20261129060000_final_release_hardening.sql',
];
const migrationDirectory = new URL('../supabase/migrations/', import.meta.url);
const actualBaseMigrations = readdirSync(migrationDirectory)
  .filter((name) => /^20261129\\d{6}_.+\\.sql$/.test(name))
  .sort();
assert.deepEqual(actualBaseMigrations, baseMigrations, 'all seven source migrations must exist in chronological order');

const sourceContracts = [
  ['20261129000000_chess_online.sql', [
    [/create table if not exists public\\.games/i, 'creates the games table'],
    [/create policy "participants can read their games"/i, 'limits game reads to participants'],
    [/auth\\.uid\\(\\)::text in \\(white_player_id, black_player_id\\)/i, 'ties reads to authenticated players'],
    [/create or replace function public\\.game_server_time\\(\\)[\\s\\S]*?grant execute on function public\\.game_server_time\\(\\) to service_role/i, 'keeps server clock RPC service-role only'],
    [/grant execute on function public\\.commit_game_state[\\s\\S]*?to service_role/i, 'keeps game-state commit RPC service-role only'],
    [/alter publication supabase_realtime add table public\\.games/i, 'publishes game changes to Realtime'],
  ]],
  ['20261129010000_restore_active_game.sql', [
    [/create or replace function public\\.get_my_active_game\\(\\)/i, 'restores active-game lookup'],
    [/grant execute on function public\\.get_my_active_game\\(\\) to authenticated/i, 'exposes restore only to authenticated users'],
  ]],
  ['20261129020000_player_profiles_history_elo.sql', [
    [/create table if not exists public\\.player_profiles/i, 'creates player profile and rating storage'],
    [/create or replace function public\\.update_my_display_name\\(p_display_name text\\)/i, 'provides validated display-name update'],
    [/create or replace function public\\.apply_finished_game_rating\\(\\)/i, 'installs completed-game rating trigger function'],
    [/create trigger games_apply_finished_game_rating/i, 'attaches rating updates to completed games'],
  ]],
  ['20261129030000_private_rooms.sql', [
    [/room_type text not null default 'public'/i, 'distinguishes public and private rooms'],
    [/create or replace function public\\.create_private_game\\(\\)/i, 'creates private rooms'],
    [/create or replace function public\\.join_private_game\\(p_invite_code text\\)/i, 'joins private rooms by invite code'],
    [/create or replace function public\\.cancel_private_game\\(p_game_id uuid\\)/i, 'allows owners to cancel waiting private rooms'],
  ]],
  ['20261129040000_public_search_controls.sql', [
    [/create or replace function public\\.cancel_public_search\\(p_game_id uuid\\)/i, 'supports public queue cancellation'],
    [/grant execute on function public\\.cancel_public_search\\(uuid\\) to authenticated/i, 'limits public queue cancellation RPC to authenticated users'],
  ]],
  ['20261129050000_time_controls_rematches.sql', [
    [/time_control in \\(\\x273\\+0\\x27, \\x275\\+0\\x27, \\x2710\\+0\\x27\\)/i, 'restricts selectable time controls'],
    [/create table if not exists public\\.rematch_offers/i, 'stores rematch offers'],
    [/create or replace function public\\.request_rematch\\(p_game_id uuid\\)/i, 'supports rematch requests'],
    [/create or replace function public\\.respond_rematch\\(p_offer_id uuid, p_accept boolean\\)/i, 'supports accepting or declining rematches'],
    [/alter publication supabase_realtime add table public\\.rematch_offers/i, 'publishes rematch offer updates'],
  ]],
  ['20261129060000_final_release_hardening.sql', [
    [/add column if not exists queue_started_at timestamptz/i, 'preserves queue start time separately from heartbeat'],
    [/create or replace function public\\.heartbeat_my_waiting_game\\(\\)/i, 'supports waiting-room heartbeat'],
    [/create or replace function public\\.join_private_game\\(p_invite_code text\\)[\\s\\S]*?chess-online:matchmaking[\\s\\S]*?v_user_id/i, 'uses global-then-player lock ordering when joining rooms'],
    [/create or replace function public\\.cancel_private_game\\(p_game_id uuid\\)[\\s\\S]*?chess-online:matchmaking[\\s\\S]*?v_user_id/i, 'uses global-then-player lock ordering when cancelling rooms'],
    [/grant execute on function public\\.heartbeat_my_waiting_game\\(\\) to authenticated/i, 'limits heartbeat RPC to authenticated users'],
  ]],
];

for (const [file, contracts] of sourceContracts) {
  const source = readMigration(file);
  for (const [pattern, description] of contracts) {
    assert.match(source, pattern, `${file}: ${description}`);
  }
}

const rankedContracts = [
  [/add column if not exists ply_count integer not null default 0/i, 'database stores a server-maintained ply counter'],
  [/drop function if exists public\\.commit_game_state/i, 'legacy RPC signature is removed'],
  [/p_ply_count integer/i, 'new RPC accepts the server ply counter'],
  [/p_ply_count = v_current\\.ply_count \\+ 1/i, 'RPC allows only a single-ply increment'],
  [/POSITION_CHANGED_WITHOUT_MOVE/i, 'RPC prevents board changes without a move'],
  [/new\\.ply_count >= 4/i, 'short games are not ELO eligible'],
  [/unique \\(pair_key, awarded_on\\)/i, 'pair/day rating award is unique'],
  [/at time zone 'utc'/i, 'daily pair limit uses UTC day boundaries'],
  [/revoke all on public\\.game_rating_awards from public, anon, authenticated/i, 'browser roles cannot access the award ledger'],
];
for (const [pattern, description] of rankedContracts) {
  assert.match(migration, pattern, description);
}
assert.match(migration, /references public\\.games\\(id\\)/i, 'ranked-integrity migration depends on the base games table');
assert.match(migration, /public\\.player_profiles/i, 'ranked-integrity migration depends on the base player profile table');

assert.match(edge, /p_ply_count: values\\.plyCount/, 'Edge Function passes server ply count');
assert.match(edge, /nextCommittedPlyCount\\(row\\.ply_count, true\\)/, 'only a validated move increments the count');
assert.match(edge, /nextCommittedPlyCount\\(row\\.ply_count, false\\)/, 'terminal actions preserve the count');
assert.match(clock, /Number\\.isSafeInteger\\(current\\)/, 'ply counter input is validated');
assert.match(config, /\\[functions\\.game-action\\][\\s\\S]*verify_jwt = true/, 'Edge Function JWT verification is enabled');
assert.match(edge, /MAX_ACTION_BODY_BYTES = 2048/, 'Edge Function has a bounded action body size');
assert.match(edge, /reader\\.read\\(\\)/, 'request body is read incrementally with a size cap');
assert.match(actionValidation, /export function parseActionBody/, 'action payload validation is shared and testable');
assert.match(actionValidation, /UUID_PATTERN/, 'game IDs are validated before database access');

console.log(
  `Server contract passed: ${sourceContracts.reduce((sum, [, items]) => sum + items.length, 0) + rankedContracts.length} SQL invariants; seven source migrations are present in order. PostgreSQL/staging apply and two-client acceptance are still required before deployment.`,
);
