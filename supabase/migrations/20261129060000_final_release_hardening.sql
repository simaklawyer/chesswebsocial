-- v1.0.0: resilient waiting rooms and serialized room lifecycle operations.
-- The original creation time is separate from updated_at so queue heartbeats
-- can renew the waiting-room TTL without resetting the displayed wait counter.

alter table public.games
  add column if not exists queue_started_at timestamptz;

update public.games
set queue_started_at = updated_at
where queue_started_at is null;

alter table public.games
  alter column queue_started_at set default clock_timestamp(),
  alter column queue_started_at set not null;

-- Keep a single lock order across public matchmaking, private-room operations,
-- rematch requests and rematch acceptance: global matchmaking lock, then user lock(s).
create or replace function public.create_private_game(p_time_control text default '5+0')
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_initial_seconds integer;
  v_result public.games%rowtype;
  v_attempt integer := 0;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if coalesce(p_time_control, '') not in ('3+0', '5+0', '10+0') then
    raise exception 'INVALID_TIME_CONTROL' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  v_initial_seconds := case p_time_control when '3+0' then 180 when '10+0' then 600 else 300 end;
  delete from public.games
  where status = 'waiting'
    and updated_at < clock_timestamp() - case when room_type = 'private' then interval '30 minutes' else interval '3 minutes' end;

  if exists (
    select 1 from public.games
    where status in ('waiting', 'playing')
      and (white_player_id = v_user_id::text or black_player_id = v_user_id::text)
  ) then
    raise exception 'ACTIVE_GAME_EXISTS' using errcode = '55000';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(gen_random_bytes(1), 0) % length(v_alphabet)), 1);
    end loop;

    begin
      insert into public.games (
        white_player_id, status, room_type, invite_code, time_control, fen,
        white_time_left, black_time_left, white_time_ms, black_time_ms, pgn, version
      ) values (
        v_user_id::text, 'waiting', 'private', v_code, p_time_control,
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        v_initial_seconds, v_initial_seconds, v_initial_seconds::bigint * 1000,
        v_initial_seconds::bigint * 1000, '', 0
      ) returning * into v_result;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then
        raise exception 'INVITE_CODE_GENERATION_FAILED' using errcode = '54000';
      end if;
    end;

    if v_attempt >= 10 then
      raise exception 'INVITE_CODE_GENERATION_FAILED' using errcode = '54000';
    end if;
  end loop;

  return next v_result;
end;
$$;

revoke all on function public.create_private_game(text) from public, anon;
grant execute on function public.create_private_game(text) to authenticated;

create or replace function public.join_private_game(p_invite_code text)
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_code text;
  v_room public.games%rowtype;
  v_result public.games%rowtype;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  v_code := upper(regexp_replace(btrim(coalesce(p_invite_code, '')), '[[:space:]-]', '', 'g'));
  if v_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'INVALID_INVITE_CODE' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  select * into v_room
  from public.games
  where invite_code = v_code and room_type = 'private'
  for update;

  if not found then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_room.white_player_id = v_user_id::text then
    raise exception 'CANNOT_JOIN_OWN_ROOM' using errcode = '22023';
  end if;
  if v_room.status <> 'waiting' or v_room.black_player_id is not null then
    raise exception 'ROOM_ALREADY_TAKEN' using errcode = '55000';
  end if;
  if v_room.updated_at < clock_timestamp() - interval '30 minutes' then
    raise exception 'ROOM_EXPIRED' using errcode = '55000';
  end if;

  delete from public.games
  where status = 'waiting'
    and (white_player_id = v_user_id::text or black_player_id = v_user_id::text)
    and updated_at < clock_timestamp() - case when room_type = 'private' then interval '30 minutes' else interval '3 minutes' end;

  if exists (
    select 1 from public.games
    where status in ('waiting', 'playing')
      and (white_player_id = v_user_id::text or black_player_id = v_user_id::text)
  ) then
    raise exception 'ACTIVE_GAME_EXISTS' using errcode = '55000';
  end if;

  update public.games
  set black_player_id = v_user_id::text,
      status = 'playing',
      winner = null,
      version = version + 1
  where id = v_room.id and status = 'waiting' and black_player_id is null
  returning * into v_result;

  if not found then
    raise exception 'ROOM_ALREADY_TAKEN' using errcode = '55000';
  end if;

  return next v_result;
end;
$$;

revoke all on function public.join_private_game(text) from public, anon;
grant execute on function public.join_private_game(text) to authenticated;

create or replace function public.cancel_private_game(p_game_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_deleted integer;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  delete from public.games
  where id = p_game_id
    and room_type = 'private'
    and status = 'waiting'
    and white_player_id = v_user_id::text;

  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

revoke all on function public.cancel_private_game(uuid) from public, anon;
grant execute on function public.cancel_private_game(uuid) to authenticated;

-- Refresh only the authenticated player's own waiting room. The games trigger
-- advances updated_at, which renews the queue TTL; queue_started_at is stable.
create or replace function public.heartbeat_my_waiting_game()
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id text;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  v_user_id := auth.uid()::text;
  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_user_id, 0));

  return query
  update public.games
  set updated_at = clock_timestamp()
  where status = 'waiting'
    and black_player_id is null
    and white_player_id = v_user_id
  returning *;
end;
$$;

revoke all on function public.heartbeat_my_waiting_game() from public, anon;
grant execute on function public.heartbeat_my_waiting_game() to authenticated;
