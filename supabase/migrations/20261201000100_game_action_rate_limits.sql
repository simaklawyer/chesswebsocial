-- Fixed-window, per-authenticated-user rate limit for server-authoritative game actions.
-- The Edge Function calls this RPC with the verified Supabase Auth subject.
-- One row per user keeps the table bounded; expired windows are reset atomically.

create table if not exists public.game_action_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default clock_timestamp(),
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.game_action_rate_limits enable row level security;
revoke all on public.game_action_rate_limits from public, anon, authenticated;
grant all on public.game_action_rate_limits to service_role;

create or replace function public.consume_game_action_rate_limit(
  p_user_id uuid,
  p_limit integer default 60,
  p_window_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_request_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;

  if p_user_id is null
    or p_limit is null or p_limit < 1 or p_limit > 300
    or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'INVALID_RATE_LIMIT_ARGUMENTS' using errcode = '22023';
  end if;

  insert into public.game_action_rate_limits (
    user_id, window_started_at, request_count, updated_at
  ) values (
    p_user_id, v_now, 1, v_now
  )
  on conflict (user_id) do update
  set window_started_at = case
        when public.game_action_rate_limits.window_started_at
          <= v_now - make_interval(secs => p_window_seconds)
        then v_now
        else public.game_action_rate_limits.window_started_at
      end,
      request_count = case
        when public.game_action_rate_limits.window_started_at
          <= v_now - make_interval(secs => p_window_seconds)
        then 1
        else public.game_action_rate_limits.request_count + 1
      end,
      updated_at = v_now
  returning request_count into v_request_count;

  -- Return false rather than raising: the denied request count must commit.
  return v_request_count <= p_limit;
end;
$$;

revoke all on function public.consume_game_action_rate_limit(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_game_action_rate_limit(uuid, integer, integer)
  to service_role;

comment on table public.game_action_rate_limits is
  'Server-only fixed-window counters for game-action Edge Function requests, keyed by Supabase Auth user.';
