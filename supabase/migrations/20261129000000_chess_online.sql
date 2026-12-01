create extension if not exists pgcrypto;

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'waiting'
    check (status in ('waiting', 'playing', 'finished')),
  white_player_id text not null,
  black_player_id text,
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  last_move text,
  winner text check (winner in ('white', 'black', 'draw')),
  white_time_left integer not null default 300 check (white_time_left >= 0),
  black_time_left integer not null default 300 check (black_time_left >= 0),
  white_time_ms bigint not null default 300000,
  black_time_ms bigint not null default 300000,
  updated_at timestamptz not null default clock_timestamp(),
  pgn text not null default '',
  version bigint not null default 0 check (version >= 0),
  constraint games_distinct_players check (black_player_id is null or black_player_id <> white_player_id),
  constraint games_finished_has_winner check (status <> 'finished' or winner is not null)
);

alter table public.games add column if not exists pgn text not null default '';
alter table public.games add column if not exists version bigint not null default 0 check (version >= 0);
alter table public.games add column if not exists white_time_ms bigint;
alter table public.games add column if not exists black_time_ms bigint;
update public.games
set white_time_ms = white_time_left::bigint * 1000
where white_time_ms is null;
update public.games
set black_time_ms = black_time_left::bigint * 1000
where black_time_ms is null;
alter table public.games alter column white_time_ms set default 300000;
alter table public.games alter column black_time_ms set default 300000;
alter table public.games alter column white_time_ms set not null;
alter table public.games alter column black_time_ms set not null;

 do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'games_white_time_ms_nonnegative') then
    alter table public.games add constraint games_white_time_ms_nonnegative check (white_time_ms >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_black_time_ms_nonnegative') then
    alter table public.games add constraint games_black_time_ms_nonnegative check (black_time_ms >= 0);
  end if;
end;
$$;

create index if not exists games_open_waiting_idx
  on public.games (updated_at)
  where status = 'waiting' and black_player_id is null;

create index if not exists games_white_player_idx on public.games (white_player_id);
create index if not exists games_black_player_idx on public.games (black_player_id);

create or replace function public.touch_game_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists games_updated_at_trigger on public.games;
drop trigger if exists games_touch_updated_at on public.games;
drop function if exists public.update_game_timestamp();
create trigger games_touch_updated_at
before update on public.games
for each row execute function public.touch_game_updated_at();

alter table public.games enable row level security;
alter table public.games replica identity full;

drop policy if exists "Public can read games" on public.games;
drop policy if exists "Prototype game updates" on public.games;
drop policy if exists "participants can read their games" on public.games;
create policy "participants can read their games"
on public.games
for select
to authenticated
using (
  auth.uid() is not null
  and auth.uid()::text in (white_player_id, black_player_id)
);

revoke all on public.games from public, anon, authenticated;
grant select on public.games to authenticated;
grant all on public.games to service_role;

drop function if exists public.find_or_create_game(text);

-- Anonymous authentication must be enabled in Supabase Auth settings.
-- The caller's identity is always taken from auth.uid(), never from a client-supplied ID.
create or replace function public.find_or_create_game()
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_player_id text;
  v_game_id uuid;
  v_existing public.games%rowtype;
  v_result public.games%rowtype;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  v_player_id := auth.uid()::text;

  -- Serialize the tiny matchmaking transaction so two first-time searches cannot
  -- both observe an empty queue and create orphan waiting rooms.
  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_player_id, 0));

  -- Discard stale, unjoined queue entries so a returning player is not trapped in an old room.
  delete from public.games
  where status = 'waiting'
    and black_player_id is null
    and updated_at < clock_timestamp() - interval '3 minutes';

  select * into v_existing
  from public.games
  where status = 'playing'
    and (white_player_id = v_player_id or black_player_id = v_player_id)
  order by updated_at desc
  limit 1;

  if found then
    return next v_existing;
    return;
  end if;

  -- Keep this player's existing waiting room as a fallback, but still try to
  -- match it with another waiting player. This repairs simultaneous empty-queue races.
  select * into v_existing
  from public.games
  where status = 'waiting'
    and black_player_id is null
    and white_player_id = v_player_id
  order by updated_at desc
  limit 1;

  select id into v_game_id
  from public.games
  where status = 'waiting'
    and black_player_id is null
    and white_player_id <> v_player_id
    and (v_existing.id is null or id <> v_existing.id)
    and updated_at > clock_timestamp() - interval '3 minutes'
  order by updated_at asc
  limit 1
  for update skip locked;

  if v_game_id is not null then
    update public.games
    set black_player_id = v_player_id,
        status = 'playing',
        winner = null,
        version = version + 1
    where id = v_game_id
    returning * into v_result;

    if v_existing.id is not null then
      delete from public.games where id = v_existing.id;
    end if;

    return next v_result;
    return;
  end if;

  if v_existing.id is not null then
    return next v_existing;
    return;
  end if;

  insert into public.games (
    white_player_id,
    status,
    fen,
    white_time_left,
    black_time_left,
    white_time_ms,
    black_time_ms,
    pgn,
    version
  ) values (
    v_player_id,
    'waiting',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    300,
    300,
    300000,
    300000,
    '',
    0
  ) returning * into v_result;

  return next v_result;
end;
$$;

revoke all on function public.find_or_create_game() from public, anon;
grant execute on function public.find_or_create_game() to authenticated;

-- Restore the caller's most recent waiting or active game after reload/reconnect.
create or replace function public.get_my_active_game()
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_player_id text;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  v_player_id := auth.uid()::text;

  return query
  select *
  from public.games
  where status in ('waiting', 'playing')
    and (white_player_id = v_player_id or black_player_id = v_player_id)
    and (status = 'playing' or updated_at > clock_timestamp() - interval '3 minutes')
  order by
    case when status = 'playing' then 0 else 1 end,
    updated_at desc
  limit 1;
end;
$$;

revoke all on function public.get_my_active_game() from public, anon;
grant execute on function public.get_my_active_game() to authenticated;

-- The Edge Function asks PostgreSQL for time so client and edge-host clocks cannot decide flags.
create or replace function public.game_server_time()
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  return clock_timestamp();
end;
$$;

revoke all on function public.game_server_time() from public, anon, authenticated;
grant execute on function public.game_server_time() to service_role;

-- Only the trusted Edge Function, using the service-role key, may commit a validated state.
-- The version check makes simultaneous moves race-safe: only one update can win.
drop function if exists public.commit_game_state(uuid, bigint, text, text, text, integer, integer, text, text);

create or replace function public.commit_game_state(
  p_game_id uuid,
  p_expected_version bigint,
  p_fen text,
  p_pgn text,
  p_last_move text,
  p_white_time_ms bigint,
  p_black_time_ms bigint,
  p_status text,
  p_winner text
)
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result public.games%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;

  if p_white_time_ms < 0 or p_black_time_ms < 0 then
    raise exception 'INVALID_CLOCK' using errcode = '22023';
  end if;

  if p_status not in ('playing', 'finished') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;

  if p_winner is not null and p_winner not in ('white', 'black', 'draw') then
    raise exception 'INVALID_WINNER' using errcode = '22023';
  end if;

  if (p_status = 'finished') <> (p_winner is not null) then
    raise exception 'INVALID_RESULT_STATE' using errcode = '22023';
  end if;

  update public.games
  set fen = p_fen,
      pgn = p_pgn,
      last_move = p_last_move,
      white_time_ms = p_white_time_ms,
      black_time_ms = p_black_time_ms,
      white_time_left = ceil(p_white_time_ms / 1000.0)::integer,
      black_time_left = ceil(p_black_time_ms / 1000.0)::integer,
      status = p_status,
      winner = p_winner,
      version = version + 1
  where id = p_game_id
    and version = p_expected_version
    and status = 'playing'
  returning * into v_result;

  if not found then
    raise exception 'STALE_GAME_STATE' using errcode = '40001';
  end if;

  return next v_result;
end;
$$;

revoke all on function public.commit_game_state(uuid, bigint, text, text, text, bigint, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.commit_game_state(uuid, bigint, text, text, text, bigint, bigint, text, text)
  to service_role;

-- Enable the games table in Realtime publication once.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'games'
  ) then
    alter publication supabase_realtime add table public.games;
  end if;
end;
$$;
