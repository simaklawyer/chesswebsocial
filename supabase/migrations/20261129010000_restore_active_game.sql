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
