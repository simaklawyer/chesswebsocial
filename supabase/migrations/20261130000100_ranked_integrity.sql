-- Server-authoritative ply counting and daily anti-farming for ELO.
-- Requires the seven chess-online-1.0.0 migrations in chronological order.

alter table public.games
  add column if not exists ply_count integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'games_ply_count_nonnegative'
  ) then
    alter table public.games
      add constraint games_ply_count_nonnegative check (ply_count >= 0);
  end if;
end;
$$;

-- Remove the previous RPC signature so no stale commit path remains available.
drop function if exists public.commit_game_state(
  uuid, bigint, text, text, text, bigint, bigint, text, text
);

create function public.commit_game_state(
  p_game_id uuid,
  p_expected_version bigint,
  p_fen text,
  p_pgn text,
  p_last_move text,
  p_white_time_ms bigint,
  p_black_time_ms bigint,
  p_ply_count integer,
  p_status text,
  p_winner text
)
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current public.games%rowtype;
  v_result public.games%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;

  if p_white_time_ms < 0 or p_black_time_ms < 0 or p_ply_count < 0 then
    raise exception 'INVALID_GAME_STATE' using errcode = '22023';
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
  if length(coalesce(p_fen, '')) > 256 or length(coalesce(p_pgn, '')) > 20000 then
    raise exception 'GAME_STATE_TOO_LARGE' using errcode = '22023';
  end if;

  select * into v_current
  from public.games
  where id = p_game_id
    and version = p_expected_version
    and status = 'playing'
  for update;

  if not found then
    raise exception 'STALE_GAME_STATE' using errcode = '40001';
  end if;

  if p_ply_count = v_current.ply_count + 1 then
    if p_fen is not distinct from v_current.fen
      or p_pgn is not distinct from v_current.pgn
      or p_last_move is null then
      raise exception 'INVALID_PLY_INCREMENT' using errcode = '22023';
    end if;
  elsif p_ply_count = v_current.ply_count then
    if p_fen is distinct from v_current.fen
      or p_pgn is distinct from v_current.pgn
      or p_last_move is distinct from v_current.last_move then
      raise exception 'POSITION_CHANGED_WITHOUT_MOVE' using errcode = '22023';
    end if;
  else
    raise exception 'INVALID_PLY_INCREMENT' using errcode = '22023';
  end if;

  update public.games
  set fen = p_fen,
      pgn = p_pgn,
      last_move = p_last_move,
      white_time_ms = p_white_time_ms,
      black_time_ms = p_black_time_ms,
      white_time_left = ceil(p_white_time_ms / 1000.0)::integer,
      black_time_left = ceil(p_black_time_ms / 1000.0)::integer,
      ply_count = p_ply_count,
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

revoke all on function public.commit_game_state(
  uuid, bigint, text, text, text, bigint, bigint, integer, text, text
) from public, anon, authenticated;
grant execute on function public.commit_game_state(
  uuid, bigint, text, text, text, bigint, bigint, integer, text, text
) to service_role;

-- One rated result per unordered player pair per UTC day. Every completed game
-- still contributes to win/draw/loss statistics; repeated same-day pairings
-- and games shorter than four plies do not change ELO.
create table if not exists public.game_rating_awards (
  game_id uuid primary key references public.games(id) on delete cascade,
  pair_key text not null,
  awarded_on date not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint game_rating_awards_pair_day_unique unique (pair_key, awarded_on)
);

alter table public.game_rating_awards enable row level security;
revoke all on public.game_rating_awards from public, anon, authenticated;
grant all on public.game_rating_awards to service_role;

create or replace function public.apply_finished_game_rating()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_white_id uuid;
  v_black_id uuid;
  v_white_rating integer;
  v_black_rating integer;
  v_white_score numeric;
  v_white_delta integer := 0;
  v_awarded_game_id uuid;
  v_pair_key text;
  v_awarded_on date;
begin
  if old.status <> 'playing' or new.status <> 'finished' or new.black_player_id is null then
    return new;
  end if;

  if new.white_player_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or new.black_player_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return new;
  end if;

  v_white_id := new.white_player_id::uuid;
  v_black_id := new.black_player_id::uuid;

  insert into public.player_profiles (user_id, display_name)
  values
    (v_white_id, 'Игрок ' || upper(substr(replace(v_white_id::text, '-', ''), 1, 4))),
    (v_black_id, 'Игрок ' || upper(substr(replace(v_black_id::text, '-', ''), 1, 4)))
  on conflict (user_id) do nothing;

  perform 1
  from public.player_profiles
  where user_id in (v_white_id, v_black_id)
  order by user_id
  for update;

  select rating into v_white_rating from public.player_profiles where user_id = v_white_id;
  select rating into v_black_rating from public.player_profiles where user_id = v_black_id;

  v_pair_key := least(v_white_id::text, v_black_id::text) || ':' ||
                greatest(v_white_id::text, v_black_id::text);
  v_awarded_on := (new.updated_at at time zone 'utc')::date;

  if new.ply_count >= 4 then
    insert into public.game_rating_awards (game_id, pair_key, awarded_on)
    values (new.id, v_pair_key, v_awarded_on)
    on conflict do nothing
    returning game_id into v_awarded_game_id;

    if v_awarded_game_id is not null then
      v_white_score := case new.winner
        when 'white' then 1::numeric
        when 'black' then 0::numeric
        else 0.5::numeric
      end;
      v_white_delta := floor(32 * (
        v_white_score - 1 / (1 + power(10::numeric, (v_black_rating - v_white_rating) / 400.0))
      ) + 0.5)::integer;
    end if;
  end if;

  update public.player_profiles
  set rating = rating + v_white_delta,
      games_played = games_played + 1,
      wins = wins + case when new.winner = 'white' then 1 else 0 end,
      draws = draws + case when new.winner = 'draw' then 1 else 0 end,
      losses = losses + case when new.winner = 'black' then 1 else 0 end
  where user_id = v_white_id;

  update public.player_profiles
  set rating = rating - v_white_delta,
      games_played = games_played + 1,
      wins = wins + case when new.winner = 'black' then 1 else 0 end,
      draws = draws + case when new.winner = 'draw' then 1 else 0 end,
      losses = losses + case when new.winner = 'white' then 1 else 0 end
  where user_id = v_black_id;

  return new;
end;
$$;

comment on table public.game_rating_awards is
  'Server-only ledger: at most one ELO-awarding game per unordered player pair per UTC day.';
comment on column public.games.ply_count is
  'Server-maintained number of committed half-moves; only games with at least four plies are ELO eligible.';
