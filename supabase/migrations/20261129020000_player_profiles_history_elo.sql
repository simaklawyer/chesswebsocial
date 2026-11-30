-- Player identity, public profile cards and server-authoritative ELO/statistics.
create table if not exists public.player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  rating integer not null default 1200,
  games_played integer not null default 0,
  wins integer not null default 0,
  draws integer not null default 0,
  losses integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint player_profiles_name_length check (char_length(display_name) between 2 and 24),
  constraint player_profiles_stats_nonnegative check (
    rating >= 0 and games_played >= 0 and wins >= 0 and draws >= 0 and losses >= 0
  ),
  constraint player_profiles_stats_sum check (games_played = wins + draws + losses)
);

create index if not exists player_profiles_rating_idx on public.player_profiles (rating desc);

alter table public.player_profiles enable row level security;
drop policy if exists "authenticated users can read player profiles" on public.player_profiles;
create policy "authenticated users can read player profiles"
on public.player_profiles
for select
to authenticated
using (true);

revoke all on public.player_profiles from public, anon, authenticated;
grant select on public.player_profiles to authenticated;
grant all on public.player_profiles to service_role;

create or replace function public.touch_player_profile_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists player_profiles_updated_at_trigger on public.player_profiles;
create trigger player_profiles_updated_at_trigger
before update on public.player_profiles
for each row execute function public.touch_player_profile_updated_at();

create or replace function public.get_my_profile()
returns setof public.player_profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  insert into public.player_profiles (user_id, display_name)
  values (v_user_id, 'Игрок ' || upper(substr(replace(v_user_id::text, '-', ''), 1, 4)))
  on conflict (user_id) do nothing;

  return query
  select * from public.player_profiles where user_id = v_user_id;
end;
$$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

create or replace function public.update_my_display_name(p_display_name text)
returns setof public.player_profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_display_name text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  v_display_name := regexp_replace(btrim(coalesce(p_display_name, '')), '\s+', ' ', 'g');
  if char_length(v_display_name) < 2 or char_length(v_display_name) > 24 then
    raise exception 'DISPLAY_NAME_LENGTH' using errcode = '22023';
  end if;

  insert into public.player_profiles (user_id, display_name)
  values (v_user_id, 'Игрок ' || upper(substr(replace(v_user_id::text, '-', ''), 1, 4)))
  on conflict (user_id) do nothing;

  update public.player_profiles
  set display_name = v_display_name
  where user_id = v_user_id;

  return query
  select * from public.player_profiles where user_id = v_user_id;
end;
$$;

revoke all on function public.update_my_display_name(text) from public, anon;
grant execute on function public.update_my_display_name(text) to authenticated;

-- Profiles for users who already participated before this migration.
insert into public.player_profiles (user_id, display_name)
select distinct parsed.user_id::uuid,
       'Игрок ' || upper(substr(replace(parsed.user_id, '-', ''), 1, 4))
from (
  select white_player_id as user_id from public.games
  union
  select black_player_id as user_id from public.games where black_player_id is not null
) as parsed
where parsed.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and exists (select 1 from auth.users u where u.id = parsed.user_id::uuid)
on conflict (user_id) do nothing;

-- Backfill statistics and ratings for completed games once, in chronological order.
do $$
declare
  v_game record;
  v_white_rating integer;
  v_black_rating integer;
  v_white_score numeric;
  v_white_delta integer;
begin
  for v_game in
    select white_player_id::uuid as white_id,
           black_player_id::uuid as black_id,
           winner
    from public.games
    where status = 'finished'
      and black_player_id is not null
      and white_player_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and black_player_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and exists (select 1 from public.player_profiles p where p.user_id = public.games.white_player_id::uuid)
      and exists (select 1 from public.player_profiles p where p.user_id = public.games.black_player_id::uuid)
    order by updated_at asc, id asc
  loop
    select rating into v_white_rating
    from public.player_profiles where user_id = v_game.white_id;
    select rating into v_black_rating
    from public.player_profiles where user_id = v_game.black_id;

    v_white_score := case v_game.winner
      when 'white' then 1::numeric
      when 'black' then 0::numeric
      else 0.5::numeric
    end;
    v_white_delta := floor(32 * (
      v_white_score - 1 / (1 + power(10::numeric, (v_black_rating - v_white_rating) / 400.0))
    ) + 0.5)::integer;

    update public.player_profiles
    set rating = rating + v_white_delta,
        games_played = games_played + 1,
        wins = wins + case when v_game.winner = 'white' then 1 else 0 end,
        draws = draws + case when v_game.winner = 'draw' then 1 else 0 end,
        losses = losses + case when v_game.winner = 'black' then 1 else 0 end
    where user_id = v_game.white_id;

    update public.player_profiles
    set rating = rating - v_white_delta,
        games_played = games_played + 1,
        wins = wins + case when v_game.winner = 'black' then 1 else 0 end,
        draws = draws + case when v_game.winner = 'draw' then 1 else 0 end,
        losses = losses + case when v_game.winner = 'white' then 1 else 0 end
    where user_id = v_game.black_id;
  end loop;
end;
$$;

-- The trigger runs in the same transaction as the first playing -> finished update.
-- Repeated updates cannot award a second result because OLD.status must be playing.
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
  v_white_delta integer;
begin
  if old.status <> 'playing' or new.status <> 'finished' or new.black_player_id is null then
    return new;
  end if;

  v_white_id := new.white_player_id::uuid;
  v_black_id := new.black_player_id::uuid;

  insert into public.player_profiles (user_id, display_name)
  values
    (v_white_id, 'Игрок ' || upper(substr(replace(v_white_id::text, '-', ''), 1, 4))),
    (v_black_id, 'Игрок ' || upper(substr(replace(v_black_id::text, '-', ''), 1, 4)))
  on conflict (user_id) do nothing;

  -- Lock both rows in a deterministic order so two simultaneous results cannot deadlock.
  perform 1
  from public.player_profiles
  where user_id in (v_white_id, v_black_id)
  order by user_id
  for update;

  select rating into v_white_rating from public.player_profiles where user_id = v_white_id;
  select rating into v_black_rating from public.player_profiles where user_id = v_black_id;

  v_white_score := case new.winner
    when 'white' then 1::numeric
    when 'black' then 0::numeric
    else 0.5::numeric
  end;
  v_white_delta := floor(32 * (
    v_white_score - 1 / (1 + power(10::numeric, (v_black_rating - v_white_rating) / 400.0))
  ) + 0.5)::integer;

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

revoke all on function public.apply_finished_game_rating() from public, anon, authenticated;
drop trigger if exists games_apply_finished_game_rating on public.games;
create trigger games_apply_finished_game_rating
after update of status on public.games
for each row
when (old.status = 'playing' and new.status = 'finished')
execute function public.apply_finished_game_rating();
