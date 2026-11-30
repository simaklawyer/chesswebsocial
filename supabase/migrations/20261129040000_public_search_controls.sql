-- v0.7: allow the owner to leave the public matchmaking queue safely.
-- Use the same lock order as find_or_create_game() so cancellation cannot race
-- a second player's join and accidentally delete an active game.
create or replace function public.cancel_public_search(p_game_id uuid)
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
    and room_type = 'public'
    and status = 'waiting'
    and black_player_id is null
    and white_player_id = v_user_id::text;

  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

revoke all on function public.cancel_public_search(uuid) from public, anon;
grant execute on function public.cancel_public_search(uuid) to authenticated;
