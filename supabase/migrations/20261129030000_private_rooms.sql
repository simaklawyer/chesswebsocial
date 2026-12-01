-- v0.6: invite-only rooms, isolated from public matchmaking.
alter table public.games
  add column if not exists room_type text not null default 'public',
  add column if not exists invite_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'games_room_type_valid'
  ) then
    alter table public.games
      add constraint games_room_type_valid check (room_type in ('public', 'private'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'games_private_invite_code_shape'
  ) then
    alter table public.games
      add constraint games_private_invite_code_shape check (
        (room_type = 'public' and invite_code is null)
        or (room_type = 'private' and invite_code is not null and invite_code ~ '^[A-HJ-NP-Z2-9]{8}$')
      );
  end if;
end;
$$;

create unique index if not exists games_private_invite_code_uidx
  on public.games (invite_code)
  where invite_code is not null;
create index if not exists games_private_waiting_idx
  on public.games (updated_at)
  where room_type = 'private' and status = 'waiting';

-- Keep private waiting rooms out of the public queue and expire stale waiting rooms by type.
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
  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_player_id, 0));

  delete from public.games
  where status = 'waiting'
    and updated_at < clock_timestamp() - case when room_type = 'private' then interval '30 minutes' else interval '3 minutes' end;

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

  -- A player already waiting in a private room must not silently enter public matchmaking.
  select * into v_existing
  from public.games
  where room_type = 'private'
    and status = 'waiting'
    and white_player_id = v_player_id
  order by updated_at desc
  limit 1;
  if found then
    return next v_existing;
    return;
  end if;

  select * into v_existing
  from public.games
  where room_type = 'public'
    and status = 'waiting'
    and black_player_id is null
    and white_player_id = v_player_id
  order by updated_at desc
  limit 1;

  select id into v_game_id
  from public.games
  where room_type = 'public'
    and status = 'waiting'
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
    white_player_id, status, room_type, invite_code, fen,
    white_time_left, black_time_left, white_time_ms, black_time_ms, pgn, version
  ) values (
    v_player_id, 'waiting', 'public', null,
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    300, 300, 300000, 300000, '', 0
  ) returning * into v_result;

  return next v_result;
end;
$$;

revoke all on function public.find_or_create_game() from public, anon;
grant execute on function public.find_or_create_game() to authenticated;

create or replace function public.create_private_game()
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_result public.games%rowtype;
  v_attempt integer := 0;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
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

    if exists (select 1 from public.games where invite_code = v_code) then
      if v_attempt >= 10 then
        raise exception 'INVITE_CODE_GENERATION_FAILED' using errcode = '54000';
      end if;
      continue;
    end if;

    begin
      insert into public.games (
        white_player_id, status, room_type, invite_code, fen,
        white_time_left, black_time_left, white_time_ms, black_time_ms, pgn, version
      ) values (
        v_user_id::text, 'waiting', 'private', v_code,
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        300, 300, 300000, 300000, '', 0
      ) returning * into v_result;
      exit;
    exception when unique_violation then
      if v_attempt >= 10 then
        raise exception 'INVITE_CODE_GENERATION_FAILED' using errcode = '54000';
      end if;
    end;
  end loop;

  return next v_result;
end;
$$;

revoke all on function public.create_private_game() from public, anon;
grant execute on function public.create_private_game() to authenticated;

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

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  select * into v_room
  from public.games
  where invite_code = v_code
    and room_type = 'private'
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
  where id = v_room.id
    and status = 'waiting'
    and black_player_id is null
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

-- Private rooms live longer than public matchmaking queue entries.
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
  select * from public.games
  where status in ('waiting', 'playing')
    and (white_player_id = v_player_id or black_player_id = v_player_id)
    and (
      status = 'playing'
      or (room_type = 'public' and updated_at > clock_timestamp() - interval '3 minutes')
      or (room_type = 'private' and updated_at > clock_timestamp() - interval '30 minutes')
    )
  order by case when status = 'playing' then 0 else 1 end, updated_at desc
  limit 1;
end;
$$;

revoke all on function public.get_my_active_game() from public, anon;
grant execute on function public.get_my_active_game() to authenticated;
