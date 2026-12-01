-- Rate-limit authenticated room lifecycle and rematch writes at the database boundary.
-- Service-role game-action commits are intentionally excluded: they have their own
-- Edge Function limiter in 20261201000100_game_action_rate_limits.sql.

create table if not exists public.game_rpc_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null check (scope in ('game_lifecycle', 'rematch')),
  window_started_at timestamptz not null default clock_timestamp(),
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, scope)
);

alter table public.game_rpc_rate_limits enable row level security;
revoke all on public.game_rpc_rate_limits from public, anon, authenticated;
grant all on public.game_rpc_rate_limits to service_role;

create or replace function public.guard_game_rpc_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_scope text;
  v_limit integer;
  v_window_seconds integer;
  v_request_count integer;
  v_now timestamptz := clock_timestamp();
begin
  -- Edge Function commits use service_role and are metered separately.
  if coalesce(auth.role(), '') <> 'authenticated' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  if tg_table_name = 'games' then
    -- Do not charge a caller for garbage-collecting another player's stale queue row.
    if tg_op = 'DELETE'
      and old.white_player_id <> v_user_id::text
      and coalesce(old.black_player_id, '') <> v_user_id::text then
      return old;
    end if;
    v_scope := 'game_lifecycle';
    v_limit := 30;
    v_window_seconds := 60;
  elsif tg_table_name = 'rematch_offers' then
    v_scope := 'rematch';
    v_limit := 5;
    v_window_seconds := 600;
  else
    raise exception 'UNSUPPORTED_RATE_LIMIT_TABLE' using errcode = '22023';
  end if;

  insert into public.game_rpc_rate_limits (
    user_id, scope, window_started_at, request_count, updated_at
  ) values (
    v_user_id, v_scope, v_now, 1, v_now
  )
  on conflict (user_id, scope) do update
  set window_started_at = case
        when public.game_rpc_rate_limits.window_started_at
          <= v_now - make_interval(secs => v_window_seconds)
        then v_now
        else public.game_rpc_rate_limits.window_started_at
      end,
      request_count = case
        when public.game_rpc_rate_limits.window_started_at
          <= v_now - make_interval(secs => v_window_seconds)
        then 1
        else public.game_rpc_rate_limits.request_count + 1
      end,
      updated_at = v_now
  returning request_count into v_request_count;

  if v_request_count > v_limit then
    -- The exception rolls back the attempted write and counter increment; the
    -- persisted counter remains at the threshold until the fixed window expires.
    raise exception 'GAME_RPC_RATE_LIMIT_EXCEEDED: %', v_scope using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.guard_game_rpc_rate_limit() from public, anon, authenticated;
grant execute on function public.guard_game_rpc_rate_limit() to service_role;

drop trigger if exists games_rpc_rate_limit_guard on public.games;
create trigger games_rpc_rate_limit_guard
before insert or update or delete on public.games
for each row execute function public.guard_game_rpc_rate_limit();

drop trigger if exists rematch_offers_rpc_rate_limit_guard on public.rematch_offers;
create trigger rematch_offers_rpc_rate_limit_guard
before insert or update or delete on public.rematch_offers
for each row execute function public.guard_game_rpc_rate_limit();

comment on table public.game_rpc_rate_limits is
  'Server-only fixed-window counters for authenticated room lifecycle and rematch writes.';
