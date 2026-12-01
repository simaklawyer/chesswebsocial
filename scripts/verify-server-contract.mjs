import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const readMigration = (name) => read(`../supabase/migrations/${name}`);
const includes = (source, fragment, description) => {
  assert.ok(source.includes(fragment), description);
};

const migration = readMigration('20261130000100_ranked_integrity.sql');
const rateLimitMigration = readMigration('20261201000100_game_action_rate_limits.sql');
const rpcRateLimitMigration = readMigration('20261201000200_game_rpc_rate_limits.sql');
const edge = read('../supabase/functions/game-action/index.ts');
const clock = read('../src/services/multiplayer/serverClock.ts');
const config = read('../supabase/config.toml');
const actionValidation = read('../src/services/multiplayer/actionValidation.ts');
const runtimeSmoke = read('../scripts/smoke-postgres-multiplayer.sql');
const concurrencySmoke = read('../scripts/smoke-postgres-concurrency.sh');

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
  .filter((name) => name.startsWith('20261129') && name.endsWith('.sql'))
  .sort();
assert.deepEqual(
  actualBaseMigrations,
  baseMigrations,
  'all seven source migrations must exist in chronological order',
);

const sourceContracts = [
  ['20261129000000_chess_online.sql', [
    'create table if not exists public.games',
    'create policy "participants can read their games"',
    'auth.uid()::text in (white_player_id, black_player_id)',
    'create or replace function public.game_server_time()',
    'grant execute on function public.game_server_time() to service_role',
    'grant execute on function public.commit_game_state(',
    'to service_role;',
    'alter publication supabase_realtime add table public.games',
  ]],
  ['20261129010000_restore_active_game.sql', [
    'create or replace function public.get_my_active_game()',
    'grant execute on function public.get_my_active_game() to authenticated',
  ]],
  ['20261129020000_player_profiles_history_elo.sql', [
    'create table if not exists public.player_profiles',
    'create or replace function public.update_my_display_name(p_display_name text)',
    'create or replace function public.apply_finished_game_rating()',
    'create trigger games_apply_finished_game_rating',
  ]],
  ['20261129030000_private_rooms.sql', [
    "room_type text not null default 'public'",
    'create or replace function public.create_private_game()',
    'create or replace function public.join_private_game(p_invite_code text)',
    'create or replace function public.cancel_private_game(p_game_id uuid)',
  ]],
  ['20261129040000_public_search_controls.sql', [
    'create or replace function public.cancel_public_search(p_game_id uuid)',
    'grant execute on function public.cancel_public_search(uuid) to authenticated',
  ]],
  ['20261129050000_time_controls_rematches.sql', [
    "time_control in ('3+0', '5+0', '10+0')",
    'create table if not exists public.rematch_offers',
    'create or replace function public.request_rematch(p_game_id uuid)',
    'create or replace function public.respond_rematch(p_offer_id uuid, p_accept boolean)',
    'alter publication supabase_realtime add table public.rematch_offers',
  ]],
  ['20261129060000_final_release_hardening.sql', [
    'add column if not exists queue_started_at timestamptz',
    'create or replace function public.heartbeat_my_waiting_game()',
    'create or replace function public.join_private_game(p_invite_code text)',
    "perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));",
    'grant execute on function public.heartbeat_my_waiting_game() to authenticated',
  ]],
];

let sourceInvariantCount = 0;
for (const [file, fragments] of sourceContracts) {
  const source = readMigration(file);
  for (const fragment of fragments) {
    includes(source, fragment, `${file}: missing SQL contract: ${fragment}`);
    sourceInvariantCount += 1;
  }
}

const rankedContracts = [
  'add column if not exists ply_count integer not null default 0',
  'drop function if exists public.commit_game_state',
  'p_ply_count integer',
  'p_ply_count = v_current.ply_count + 1',
  'POSITION_CHANGED_WITHOUT_MOVE',
  'new.ply_count >= 4',
  'unique (pair_key, awarded_on)',
  "at time zone 'utc'",
  'revoke all on public.game_rating_awards from public, anon, authenticated',
  'references public.games(id)',
  'public.player_profiles',
];
for (const fragment of rankedContracts) {
  includes(migration, fragment, `ranked-integrity migration: missing SQL contract: ${fragment}`);
}

const runtimeContracts = [
  "public.find_or_create_game('5+0')",
  'public.heartbeat_my_waiting_game()',
  'public.cancel_public_search(v_queue.id)',
  "public.create_private_game('3+0')",
  'public.join_private_game(v_private.invite_code)',
  'public.commit_game_state(',
  'public.request_rematch(v_match.id)',
  'public.get_my_pending_rematch()',
  'public.respond_rematch(v_offer.id, true)',
  'public.game_rating_awards',
  'ply_count = 3',
  'public.consume_game_action_rate_limit(v_user4, 2, 60)',
  'The rate limiter did not persist the denied attempt',
  'GAME_RPC_RATE_LIMIT_EXCEEDED: game_lifecycle',
  'GAME_RPC_RATE_LIMIT_EXCEEDED: rematch',
  'Room lifecycle rate limit did not remain at its threshold',
  'Rematch rate limit did not remain at its threshold',
];
for (const fragment of runtimeContracts) {
  includes(runtimeSmoke, fragment, `PostgreSQL runtime smoke test is missing: ${fragment}`);
}

const concurrencyContracts = [
  'run_matchmaking',
  "from public.find_or_create_game('5+0')",
  'run_cas_commit',
  'STALE_GAME_STATE',
  '[[ "$success_count" -eq 1',
  "select version || '|' || ply_count",
  'run_rate_limit',
  'public.consume_game_action_rate_limit',
  'allowed_count',
  'stored_count',
];
for (const fragment of concurrencyContracts) {
  includes(concurrencySmoke, fragment, `PostgreSQL concurrency smoke test is missing: ${fragment}`);
}

includes(edge, 'p_ply_count: values.plyCount', 'Edge Function passes server ply count');
includes(edge, 'nextCommittedPlyCount(row.ply_count, true)', 'only a validated move increments the count');
includes(edge, 'nextCommittedPlyCount(row.ply_count, false)', 'terminal actions preserve the count');
includes(clock, 'Number.isSafeInteger(current)', 'ply counter input is validated');
includes(config, 'verify_jwt = true', 'Edge Function JWT verification is enabled');
includes(edge, 'MAX_ACTION_BODY_BYTES = 2048', 'Edge Function has a bounded action body size');
includes(edge, 'isValidContentLength(declaredLength)', 'Edge Function validates decimal Content-Length safely');
includes(rateLimitMigration, 'create table if not exists public.game_action_rate_limits', 'rate-limit counters are stored server-side');
includes(rateLimitMigration, 'return v_request_count <= p_limit', 'rate limiter returns a committed allow/deny result');
includes(rateLimitMigration, "coalesce(auth.role(), '') <> 'service_role'", 'rate-limit RPC is restricted to service role');
includes(edge, "'consume_game_action_rate_limit'", 'Edge Function checks the server-side rate limit');
includes(edge, "p_limit: 60", 'game-action rate limit is 60 requests per window');
const rateLimitCallIndex = edge.indexOf("'consume_game_action_rate_limit'");
const bodyReadIndex = edge.indexOf('const body = await readActionBody(request);');
assert.ok(rateLimitCallIndex >= 0 && rateLimitCallIndex < bodyReadIndex, 'rate limit must run before parsing the request body');
includes(rpcRateLimitMigration, 'create table if not exists public.game_rpc_rate_limits', 'room RPC rate-limit counters are stored server-side');
includes(rpcRateLimitMigration, "'game_lifecycle'", 'room lifecycle writes use a distinct rate-limit scope');
includes(rpcRateLimitMigration, "'rematch'", 'rematch writes use a distinct rate-limit scope');
includes(rpcRateLimitMigration, 'before insert or update or delete on public.games', 'room lifecycle writes are guarded at the database boundary');
includes(rpcRateLimitMigration, 'before insert or update or delete on public.rematch_offers', 'rematch writes are guarded at the database boundary');
includes(rpcRateLimitMigration, "auth.role(), '') <> 'authenticated'", 'service-role game actions are excluded from RPC limits');

includes(edge, 'reader.read()', 'request body is read incrementally with a size cap');
includes(actionValidation, 'export function parseActionBody', 'action payload validation is shared and testable');
includes(actionValidation, 'UUID_PATTERN', 'game IDs are validated before database access');
includes(actionValidation, 'export function isValidContentLength', 'Content-Length parsing is shared and unit-tested');

console.log(
  `Server contract passed: ${sourceInvariantCount + rankedContracts.length + runtimeContracts.length + concurrencyContracts.length} SQL invariants across source migrations and runtime smoke tests; seven source migrations are present in order. PostgreSQL/staging apply and two-client acceptance are still required before deployment.`,
);
