-- v0.8: selectable blitz clocks and consent-based rematches.

alter table public.games
  add column if not exists time_control text not null default '5+0';

update public.games
set time_control = '5+0'
where time_control not in ('3+0', '5+0', '10+0') or time_control is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'games_time_control_valid'
  ) then
    alter table public.games
      add constraint games_time_control_valid check (time_control in ('3+0', '5+0', '10+0'));
  end if;
end;
$$;

create index if not exists games_public_queue_time_control_idx
  on public.games (time_control, updated_at)
  where room_type = 'public' and status = 'waiting' and black_player_id is null;

-- A player can keep only one waiting public room; each queue is isolated by its clock.
drop function if exists public.find_or_create_game();
create function public.find_or_create_game(p_time_control text default '5+0')
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_player_id text;
  v_game_id uuid;
  v_initial_seconds integer;
  v_existing public.games%rowtype;
  v_result public.games%rowtype;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if coalesce(p_time_control, '') not in ('3+0', '5+0', '10+0') then
    raise exception 'INVALID_TIME_CONTROL' using errcode = '22023';
  end if;

  v_player_id := auth.uid()::text;
  v_initial_seconds := case p_time_control when '3+0' then 180 when '10+0' then 600 else 300 end;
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

  -- A private waiting room must never be silently converted into public matchmaking.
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

  -- Changing the selected clock replaces the player's own stale queue entry.
  delete from public.games
  where room_type = 'public'
    and status = 'waiting'
    and black_player_id is null
    and white_player_id = v_player_id
    and time_control <> p_time_control;

  select * into v_existing
  from public.games
  where room_type = 'public'
    and status = 'waiting'
    and black_player_id is null
    and white_player_id = v_player_id
    and time_control = p_time_control
  order by updated_at desc
  limit 1;

  select id into v_game_id
  from public.games
  where room_type = 'public'
    and status = 'waiting'
    and black_player_id is null
    and white_player_id <> v_player_id
    and time_control = p_time_control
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
    white_player_id, status, room_type, invite_code, time_control, fen,
    white_time_left, black_time_left, white_time_ms, black_time_ms, pgn, version
  ) values (
    v_player_id, 'waiting', 'public', null, p_time_control,
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    v_initial_seconds, v_initial_seconds, v_initial_seconds::bigint * 1000,
    v_initial_seconds::bigint * 1000, '', 0
  ) returning * into v_result;

  return next v_result;
end;
$$;

revoke all on function public.find_or_create_game(text) from public, anon;
grant execute on function public.find_or_create_game(text) to authenticated;

-- Private rooms inherit the creator's selected time control when the opponent joins.
drop function if exists public.create_private_game();
create function public.create_private_game(p_time_control text default '5+0')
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

  v_initial_seconds := case p_time_control when '3+0' then 180 when '10+0' then 600 else 300 end;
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
  end loop;

  return next v_result;
end;
$$;

revoke all on function public.create_private_game(text) from public, anon;
grant execute on function public.create_private_game(text) to authenticated;

create table if not exists public.rematch_offers (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null unique references public.games(id) on delete cascade,
  from_player_id text not null,
  to_player_id text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'expired')),
  new_game_id uuid references public.games(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint rematch_offers_distinct_players check (from_player_id <> to_player_id)
);

create index if not exists rematch_offers_recipient_pending_idx
  on public.rematch_offers (to_player_id, created_at desc)
  where status = 'pending';

alter table public.rematch_offers enable row level security;
alter table public.rematch_offers replica identity full;
drop policy if exists "participants can read rematch offers" on public.rematch_offers;
create policy "participants can read rematch offers"
on public.rematch_offers
for select
to authenticated
using (auth.uid()::text in (from_player_id, to_player_id));

revoke all on public.rematch_offers from public, anon, authenticated;
grant select on public.rematch_offers to authenticated;
grant all on public.rematch_offers to service_role;

create or replace function public.request_rematch(p_game_id uuid)
returns setof public.rematch_offers
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id text;
  v_opponent_id text;
  v_game public.games%rowtype;
  v_offer public.rematch_offers%rowtype;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  v_user_id := auth.uid()::text;

  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  perform pg_advisory_xact_lock(hashtextextended(v_user_id, 0));

  select * into v_game
  from public.games
  where id = p_game_id and status = 'finished'
    and (white_player_id = v_user_id or black_player_id = v_user_id);
  if not found then
    raise exception 'REMATCH_NOT_AVAILABLE' using errcode = '55000';
  end if;
  if v_game.black_player_id is null then
    raise exception 'REMATCH_NOT_AVAILABLE' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.games
    where status in ('waiting', 'playing')
      and (white_player_id = v_user_id or black_player_id = v_user_id)
  ) then
    raise exception 'ACTIVE_GAME_EXISTS' using errcode = '55000';
  end if;

  v_opponent_id := case when v_game.white_player_id = v_user_id then v_game.black_player_id else v_game.white_player_id end;
  update public.rematch_offers
  set status = 'expired', updated_at = clock_timestamp()
  where game_id = p_game_id and status = 'pending'
    and created_at < clock_timestamp() - interval '10 minutes';

  select * into v_offer from public.rematch_offers where game_id = p_game_id;
  if found then
    if v_offer.status = 'pending' and v_offer.from_player_id = v_user_id then
      return next v_offer;
      return;
    end if;
    if v_offer.status = 'pending' then
      raise exception 'REMATCH_ALREADY_OFFERED' using errcode = '55000';
    end if;
    if v_offer.status = 'accepted' then
      raise exception 'REMATCH_ALREADY_USED' using errcode = '55000';
    end if;

    update public.rematch_offers
    set from_player_id = v_user_id,
        to_player_id = v_opponent_id,
        status = 'pending',
        new_game_id = null,
        created_at = clock_timestamp(),
        updated_at = clock_timestamp()
    where id = v_offer.id
    returning * into v_offer;
  else
    insert into public.rematch_offers (game_id, from_player_id, to_player_id)
    values (p_game_id, v_user_id, v_opponent_id)
    returning * into v_offer;
  end if;

  return next v_offer;
end;
$$;

revoke all on function public.request_rematch(uuid) from public, anon;
grant execute on function public.request_rematch(uuid) to authenticated;

create or replace function public.get_my_pending_rematch()
returns setof public.rematch_offers
language sql
security definer
set search_path = public, pg_temp
as $$
  select * from public.rematch_offers
  where auth.uid()::text in (to_player_id, from_player_id)
    and status = 'pending'
    and created_at >= clock_timestamp() - interval '10 minutes'
  order by created_at desc
  limit 1;
$$;

revoke all on function public.get_my_pending_rematch() from public, anon;
grant execute on function public.get_my_pending_rematch() to authenticated;

create or replace function public.get_rematch_offer(p_game_id uuid)
returns setof public.rematch_offers
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  return query
  select * from public.rematch_offers
  where game_id = p_game_id
    and auth.uid()::text in (from_player_id, to_player_id);
end;
$$;

revoke all on function public.get_rematch_offer(uuid) from public, anon;
grant execute on function public.get_rematch_offer(uuid) to authenticated;

create or replace function public.respond_rematch(p_offer_id uuid, p_accept boolean)
returns setof public.games
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id text;
  v_offer public.rematch_offers%rowtype;
  v_original public.games%rowtype;
  v_new_game public.games%rowtype;
  v_initial_seconds integer;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  v_user_id := auth.uid()::text;
  if p_accept is null then
    raise exception 'INVALID_REMATCH_RESPONSE' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('chess-online:matchmaking', 0));
  select * into v_offer from public.rematch_offers where id = p_offer_id for update;
  if not found then
    raise exception 'REMATCH_OFFER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_offer.to_player_id <> v_user_id then
    raise exception 'REMATCH_OFFER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'REMATCH_OFFER_NOT_PENDING' using errcode = '55000';
  end if;
  if v_offer.created_at < clock_timestamp() - interval '10 minutes' then
    update public.rematch_offers set status = 'expired', updated_at = clock_timestamp() where id = v_offer.id;
    return;
  end if;

  if not p_accept then
    update public.rematch_offers set status = 'declined', updated_at = clock_timestamp() where id = v_offer.id;
    return;
  end if;

  -- Lock both participants in a stable order after the global matchmaking lock.
  if v_offer.from_player_id < v_offer.to_player_id then
    perform pg_advisory_xact_lock(hashtextextended(v_offer.from_player_id, 0));
    perform pg_advisory_xact_lock(hashtextextended(v_offer.to_player_id, 0));
  else
    perform pg_advisory_xact_lock(hashtextextended(v_offer.to_player_id, 0));
    perform pg_advisory_xact_lock(hashtextextended(v_offer.from_player_id, 0));
  end if;

  select * into v_original from public.games where id = v_offer.game_id and status = 'finished';
  if not found then
    raise exception 'REMATCH_NOT_AVAILABLE' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.games
    where status in ('waiting', 'playing')
      and (white_player_id in (v_offer.from_player_id, v_offer.to_player_id)
        or black_player_id in (v_offer.from_player_id, v_offer.to_player_id))
  ) then
    raise exception 'ACTIVE_GAME_EXISTS' using errcode = '55000';
  end if;

  v_initial_seconds := case v_original.time_control when '3+0' then 180 when '10+0' then 600 else 300 end;
  insert into public.games (
    white_player_id, black_player_id, status, room_type, invite_code, time_control, fen,
    white_time_left, black_time_left, white_time_ms, black_time_ms, pgn, version
  ) values (
    v_offer.to_player_id, v_offer.from_player_id, 'playing', 'public', null, v_original.time_control,
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    v_initial_seconds, v_initial_seconds, v_initial_seconds::bigint * 1000,
    v_initial_seconds::bigint * 1000, '', 0
  ) returning * into v_new_game;

  update public.rematch_offers
  set status = 'accepted', new_game_id = v_new_game.id, updated_at = clock_timestamp()
  where id = v_offer.id;

  return next v_new_game;
end;
$$;

revoke all on function public.respond_rematch(uuid, boolean) from public, anon;
grant execute on function public.respond_rematch(uuid, boolean) to authenticated;

-- Enable realtime delivery for both incoming offers and responses.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'rematch_offers'
    ) then
    execute 'alter publication supabase_realtime add table public.rematch_offers';
  end if;
end;
$$;
