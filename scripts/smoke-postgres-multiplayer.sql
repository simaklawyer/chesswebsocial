-- Runtime smoke tests for the SQL RPC contracts on a disposable PostgreSQL database.
-- The caller creates minimal auth.users rows and runs this after all migrations.

do $$
declare
  v_user1 constant uuid := '00000000-0000-4000-8000-000000000001';
  v_user2 constant uuid := '00000000-0000-4000-8000-000000000002';
  v_user3 constant uuid := '00000000-0000-4000-8000-000000000003';
  v_user4 constant uuid := '00000000-0000-4000-8000-000000000004';
  v_rate_user constant uuid := '00000000-0000-4000-8000-000000000005';
  v_rate_peer constant uuid := '00000000-0000-4000-8000-000000000006';
  v_match public.games%rowtype;
  v_committed public.games%rowtype;
  v_queue public.games%rowtype;
  v_heartbeat public.games%rowtype;
  v_private public.games%rowtype;
  v_joined public.games%rowtype;
  v_offer public.rematch_offers%rowtype;
  v_pending public.rematch_offers%rowtype;
  v_rematch public.games%rowtype;
  v_white_rating integer;
  v_award_count integer;
  v_rate_game_id uuid;
  v_rate_message text;
  v_index integer;
  v_fens text[] := array[
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
    'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
  ];
  v_pgns text[] := array[
    '1. e4',
    '1. e4 e5',
    '1. e4 e5 2. Nf3',
    '1. e4 e5 2. Nf3 Nc6'
  ];
  v_uci text[] := array['e2e4', 'e7e5', 'g1f3', 'b8c6'];
begin
  insert into auth.users(id)
  values (v_user1), (v_user2), (v_user3), (v_user4), (v_rate_user), (v_rate_peer)
  on conflict (id) do nothing;

  -- The server-only rate limiter commits denied attempts and enforces a fixed window.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  if not public.consume_game_action_rate_limit(v_user4, 2, 60) then
    raise exception 'The first rate-limited action was rejected';
  end if;
  if not public.consume_game_action_rate_limit(v_user4, 2, 60) then
    raise exception 'The second rate-limited action was rejected';
  end if;
  if public.consume_game_action_rate_limit(v_user4, 2, 60) then
    raise exception 'The rate limiter accepted an action above the configured limit';
  end if;
  if (select request_count from public.game_action_rate_limits where user_id = v_user4) <> 3 then
    raise exception 'The rate limiter did not persist the denied attempt';
  end if;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform public.consume_game_action_rate_limit(v_user4, 2, 60);
    raise exception 'An authenticated browser role unexpectedly called the rate limiter';
  exception
    when sqlstate '42501' then
      null;
  end;

  -- An expired fixed window resets atomically instead of carrying the old count forward.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.game_action_rate_limits
  set window_started_at = clock_timestamp() - interval '61 seconds'
  where user_id = v_user4;
  if not public.consume_game_action_rate_limit(v_user4, 2, 60) then
    raise exception 'An expired rate-limit window was not reset';
  end if;
  if (select request_count from public.game_action_rate_limits where user_id = v_user4) <> 1 then
    raise exception 'The expired rate-limit window did not reset its request count';
  end if;

  -- Room lifecycle writes are limited at the database boundary. The first
  -- matchmaking insert plus 29 heartbeats reaches the 30/minute threshold.
  perform set_config('request.jwt.claim.sub', v_rate_user::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  select * into v_queue from public.find_or_create_game('5+0');
  if v_queue.status <> 'waiting' then
    raise exception 'Rate-limit test user did not enter the waiting queue';
  end if;
  for v_index in 1..29 loop
    select * into v_heartbeat from public.heartbeat_my_waiting_game();
    if v_heartbeat.id <> v_queue.id then
      raise exception 'Rate-limited heartbeat changed the queue identity';
    end if;
  end loop;
  begin
    perform public.heartbeat_my_waiting_game();
    raise exception 'The room lifecycle rate limit accepted request 31';
  exception
    when sqlstate 'P0001' then
      get stacked diagnostics v_rate_message = message_text;
      if v_rate_message <> 'GAME_RPC_RATE_LIMIT_EXCEEDED: game_lifecycle' then
        raise;
      end if;
  end;
  if (select request_count from public.game_rpc_rate_limits
      where user_id = v_rate_user and scope = 'game_lifecycle') <> 30 then
    raise exception 'Room lifecycle rate limit did not remain at its threshold';
  end if;

  -- Remove the synthetic queue entry with service_role so later matchmaking
  -- assertions exercise an empty queue, not the rate-limit fixture.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  delete from public.games where id = v_queue.id;

  -- Rematch offer writes have a separate, lower five-per-ten-minute limit.
  for v_index in 1..6 loop
    insert into public.games (white_player_id, black_player_id, status, winner)
    values (v_rate_user::text, v_rate_peer::text, 'finished', 'white')
    returning id into v_rate_game_id;

    perform set_config('request.jwt.claim.role', 'authenticated', true);
    if v_index <= 5 then
      insert into public.rematch_offers (game_id, from_player_id, to_player_id)
      values (v_rate_game_id, v_rate_user::text, v_rate_peer::text);
    else
      begin
        insert into public.rematch_offers (game_id, from_player_id, to_player_id)
        values (v_rate_game_id, v_rate_user::text, v_rate_peer::text);
        raise exception 'The rematch rate limit accepted request 6';
      exception
        when sqlstate 'P0001' then
          get stacked diagnostics v_rate_message = message_text;
          if v_rate_message <> 'GAME_RPC_RATE_LIMIT_EXCEEDED: rematch' then
            raise;
          end if;
      end;
    end if;
    perform set_config('request.jwt.claim.role', 'service_role', true);
  end loop;

  if (select request_count from public.game_rpc_rate_limits
      where user_id = v_rate_user and scope = 'rematch') <> 5 then
    raise exception 'Rematch rate limit did not remain at its threshold';
  end if;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  -- Two independent authenticated users must be paired into one public game.
  perform set_config('request.jwt.claim.sub', v_user1::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  select * into v_match from public.find_or_create_game('5+0');
  if v_match.status <> 'waiting' or v_match.time_control <> '5+0' then
    raise exception 'Public matchmaking did not create the expected waiting room';
  end if;

  perform set_config('request.jwt.claim.sub', v_user2::text, true);
  select * into v_match from public.find_or_create_game('5+0');
  if v_match.status <> 'playing'
    or v_match.white_player_id <> v_user1::text
    or v_match.black_player_id <> v_user2::text then
    raise exception 'Public matchmaking did not pair the two users';
  end if;

  -- A separate user can heartbeat and cancel their own waiting queue entry.
  perform set_config('request.jwt.claim.sub', v_user3::text, true);
  select * into v_queue from public.find_or_create_game('10+0');
  select * into v_heartbeat from public.heartbeat_my_waiting_game();
  if v_heartbeat.id <> v_queue.id
    or v_heartbeat.queue_started_at is distinct from v_queue.queue_started_at then
    raise exception 'Waiting-room heartbeat changed identity or original queue start time';
  end if;
  if not public.cancel_public_search(v_queue.id) then
    raise exception 'Owner could not cancel their public matchmaking search';
  end if;

  -- Private room code creation and second-player join must produce a live game.
  select * into v_private from public.create_private_game('3+0');
  if v_private.status <> 'waiting' or v_private.room_type <> 'private'
    or v_private.time_control <> '3+0' or v_private.invite_code is null then
    raise exception 'Private-room creation returned an invalid room';
  end if;

  perform set_config('request.jwt.claim.sub', v_user4::text, true);
  select * into v_joined from public.join_private_game(v_private.invite_code);
  if v_joined.status <> 'playing'
    or v_joined.white_player_id <> v_user3::text
    or v_joined.black_player_id <> v_user4::text then
    raise exception 'Private-room join did not create a two-player game';
  end if;

  -- The game-state RPC rejects browser-role calls before changing state.
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform public.commit_game_state(
      v_match.id, v_match.version, v_fens[1], v_pgns[1], v_uci[1],
      300000, 300000, 1, 'playing', null
    );
    raise exception 'Authenticated role unexpectedly committed game state';
  exception
    when sqlstate '42501' then
      null;
  end;

  -- Four valid server commits increment ply_count exactly once each.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  for v_index in 1..4 loop
    select * into v_committed
    from public.commit_game_state(
      v_match.id,
      v_match.version,
      v_fens[v_index],
      v_pgns[v_index],
      v_uci[v_index],
      300000,
      300000,
      v_index,
      'playing',
      null
    );
    v_match := v_committed;
  end loop;

  if v_match.ply_count <> 4 or v_match.version <> 5 then
    raise exception 'CAS commit did not advance version and ply_count as expected';
  end if;

  -- A changed position without a ply increment is rejected.
  begin
    perform public.commit_game_state(
      v_match.id,
      v_match.version,
      '8/8/8/8/8/8/8/K6k w - - 0 1',
      v_match.pgn,
      v_match.last_move,
      300000,
      300000,
      v_match.ply_count,
      'playing',
      null
    );
    raise exception 'Position change without a ply increment was accepted';
  exception
    when sqlstate '22023' then
      null;
  end;

  -- Reusing an old version is rejected as a stale compare-and-swap.
  begin
    perform public.commit_game_state(
      v_match.id,
      v_match.version - 1,
      v_match.fen,
      v_match.pgn,
      v_match.last_move,
      300000,
      300000,
      v_match.ply_count,
      'playing',
      null
    );
    raise exception 'Stale game version was accepted';
  exception
    when serialization_failure then
      null;
  end;

  -- Finish the game through the same privileged RPC; this should issue the first ELO award.
  select * into v_committed
  from public.commit_game_state(
    v_match.id,
    v_match.version,
    v_match.fen,
    v_match.pgn,
    v_match.last_move,
    300000,
    300000,
    v_match.ply_count,
    'finished',
    'white'
  );
  select rating into v_white_rating
  from public.player_profiles
  where user_id = v_user1;

  if not exists (
    select 1 from public.game_rating_awards where game_id = v_match.id
  ) then
    raise exception 'A game with four plies did not receive an ELO award';
  end if;

  -- Request and accept a rematch through the authenticated RPCs.
  perform set_config('request.jwt.claim.sub', v_user1::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  select * into v_offer from public.request_rematch(v_match.id);
  if v_offer.status <> 'pending' or v_offer.to_player_id <> v_user2::text then
    raise exception 'Rematch request did not target the opponent';
  end if;

  perform set_config('request.jwt.claim.sub', v_user2::text, true);
  select * into v_pending from public.get_my_pending_rematch();
  if v_pending.id <> v_offer.id then
    raise exception 'Opponent could not retrieve the pending rematch';
  end if;
  select * into v_rematch from public.respond_rematch(v_offer.id, true);
  if v_rematch.status <> 'playing'
    or v_rematch.white_player_id <> v_user2::text
    or v_rematch.black_player_id <> v_user1::text then
    raise exception 'Accepted rematch did not create the expected game';
  end if;

  -- A second same-day game between the same pair updates W/D/L but not ELO.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.games
  set ply_count = 4,
      status = 'finished',
      winner = 'black'
  where id = v_rematch.id;

  if (select rating from public.player_profiles where user_id = v_user1) <> v_white_rating then
    raise exception 'A second same-day game for the pair changed ELO';
  end if;
  select count(*) into v_award_count
  from public.game_rating_awards
  where pair_key = least(v_user1::text, v_user2::text) || ':' ||
                   greatest(v_user1::text, v_user2::text);
  if v_award_count <> 1 then
    raise exception 'Daily pair award limit was not enforced';
  end if;

  -- A short game still contributes to W/D/L but must not receive ELO.
  update public.games
  set ply_count = 3,
      status = 'finished',
      winner = 'draw'
  where id = v_joined.id;

  if exists (
    select 1 from public.game_rating_awards where game_id = v_joined.id
  ) then
    raise exception 'A game shorter than four plies received an ELO award';
  end if;

  if (select games_played from public.player_profiles where user_id = v_user3) <> 1
    or (select games_played from public.player_profiles where user_id = v_user4) <> 1 then
    raise exception 'Short-game W/D/L statistics were not recorded';
  end if;
end;
$$;

select 'matchmaking, private rooms, heartbeat, CAS, rematch and ranked-integrity runtime smoke tests passed'
  as postgres_runtime_smoke_test;
