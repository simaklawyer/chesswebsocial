#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the disposable CI PostgreSQL database}"

command -v psql >/dev/null 2>&1 || {
  echo "psql is required to validate SQL migrations" >&2
  exit 1
}

echo "Preparing minimal Supabase-compatible PostgreSQL test environment..."
psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key
);

create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create function auth.role()
returns text
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.role', true), '');
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant select on auth.users to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;

create publication supabase_realtime;
SQL

echo "Applying Supabase migrations in filename order..."
for migration in supabase/migrations/*.sql; do
  echo "Applying $migration"
  psql "$DATABASE_URL" --set ON_ERROR_STOP=1 --file "$migration"
done

echo "Checking final schema, RPC grants, RLS and Realtime publication..."
psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if to_regclass('public.games') is null then
    raise exception 'Missing public.games';
  end if;
  if to_regclass('public.player_profiles') is null then
    raise exception 'Missing public.player_profiles';
  end if;
  if to_regclass('public.rematch_offers') is null then
    raise exception 'Missing public.rematch_offers';
  end if;
  if to_regclass('public.game_rating_awards') is null then
    raise exception 'Missing public.game_rating_awards';
  end if;
  if to_regclass('public.game_action_rate_limits') is null then
    raise exception 'Missing public.game_action_rate_limits';
  end if;
  if to_regclass('public.game_rpc_rate_limits') is null then
    raise exception 'Missing public.game_rpc_rate_limits';
  end if;
  if to_regprocedure('public.guard_game_rpc_rate_limit()') is null then
    raise exception 'Missing game RPC rate-limit trigger function';
  end if;
  if to_regprocedure('public.consume_game_action_rate_limit(uuid,integer,integer)') is null then
    raise exception 'Missing game-action rate-limit RPC';
  end if;

  if to_regprocedure('public.find_or_create_game(text)') is null then
    raise exception 'Missing time-control matchmaking RPC';
  end if;
  if to_regprocedure('public.create_private_game(text)') is null then
    raise exception 'Missing private-room creation RPC';
  end if;
  if to_regprocedure('public.join_private_game(text)') is null then
    raise exception 'Missing private-room join RPC';
  end if;
  if to_regprocedure('public.cancel_public_search(uuid)') is null then
    raise exception 'Missing public-search cancellation RPC';
  end if;
  if to_regprocedure('public.heartbeat_my_waiting_game()') is null then
    raise exception 'Missing waiting-room heartbeat RPC';
  end if;
  if to_regprocedure('public.request_rematch(uuid)') is null
    or to_regprocedure('public.respond_rematch(uuid,boolean)') is null then
    raise exception 'Missing rematch RPC';
  end if;
  if to_regprocedure('public.commit_game_state(uuid,bigint,text,text,text,bigint,bigint,integer,text,text)') is null then
    raise exception 'Missing ranked-integrity commit RPC signature';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.games'::regclass) then
    raise exception 'RLS is disabled for public.games';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.player_profiles'::regclass) then
    raise exception 'RLS is disabled for public.player_profiles';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.rematch_offers'::regclass) then
    raise exception 'RLS is disabled for public.rematch_offers';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.game_action_rate_limits'::regclass) then
    raise exception 'RLS is disabled for public.game_action_rate_limits';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.game_rpc_rate_limits'::regclass) then
    raise exception 'RLS is disabled for public.game_rpc_rate_limits';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgname = 'games_rpc_rate_limit_guard'
      and tgrelid = 'public.games'::regclass
      and not tgisinternal
  ) then
    raise exception 'Game lifecycle rate-limit trigger is missing';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgname = 'rematch_offers_rpc_rate_limit_guard'
      and tgrelid = 'public.rematch_offers'::regclass
      and not tgisinternal
  ) then
    raise exception 'Rematch rate-limit trigger is missing';
  end if;

  if not has_function_privilege('authenticated', 'public.find_or_create_game(text)', 'EXECUTE') then
    raise exception 'authenticated cannot execute matchmaking RPC';
  end if;
  if has_function_privilege('anon', 'public.find_or_create_game(text)', 'EXECUTE') then
    raise exception 'anon unexpectedly can execute matchmaking RPC';
  end if;
  if not has_function_privilege('service_role', 'public.commit_game_state(uuid,bigint,text,text,text,bigint,bigint,integer,text,text)', 'EXECUTE') then
    raise exception 'service_role cannot execute game-state commit RPC';
  end if;
  if has_function_privilege('authenticated', 'public.commit_game_state(uuid,bigint,text,text,text,bigint,bigint,integer,text,text)', 'EXECUTE') then
    raise exception 'authenticated unexpectedly can execute game-state commit RPC';
  end if;
  if has_function_privilege('authenticated', 'public.game_server_time()', 'EXECUTE') then
    raise exception 'authenticated unexpectedly can execute server clock RPC';
  end if;
  if not has_function_privilege('service_role', 'public.consume_game_action_rate_limit(uuid,integer,integer)', 'EXECUTE') then
    raise exception 'service_role cannot execute game-action rate-limit RPC';
  end if;
  if has_function_privilege('authenticated', 'public.consume_game_action_rate_limit(uuid,integer,integer)', 'EXECUTE') then
    raise exception 'authenticated unexpectedly can execute game-action rate-limit RPC';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'games'
  ) then
    raise exception 'public.games is missing from supabase_realtime';
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rematch_offers'
  ) then
    raise exception 'public.rematch_offers is missing from supabase_realtime';
  end if;
end;
$$;

select
  (select count(*) from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public') as realtime_tables,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public') as public_functions;
SQL

echo "Running multiplayer and ranked-integrity RPC smoke tests..."
psql "$DATABASE_URL" --set ON_ERROR_STOP=1 --file scripts/smoke-postgres-multiplayer.sql

echo "Running parallel-session matchmaking and CAS race tests..."
bash scripts/smoke-postgres-concurrency.sh

echo "PostgreSQL migration replay, RPC runtime smoke tests and concurrency checks passed."
