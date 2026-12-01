#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the disposable CI PostgreSQL database}"
command -v psql >/dev/null 2>&1 || {
  echo "psql is required to validate PostgreSQL concurrency" >&2
  exit 1
}

user1="00000000-0000-4000-8000-000000000101"
user2="00000000-0000-4000-8000-000000000102"
rate_user="00000000-0000-4000-8000-000000000103"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<SQL
insert into auth.users(id)
values ('$user1'), ('$user2'), ('$rate_user')
on conflict (id) do nothing;
SQL

run_matchmaking() {
  local user_id="$1"
  local output="$2"

  psql "$DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align >"$output" 2>&1 <<SQL
begin;
select set_config('request.jwt.claim.sub', '$user_id', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select pg_sleep(0.25);
select id || '|' || status
from public.find_or_create_game('5+0');
commit;
SQL
}

echo "Starting two independent public matchmaking transactions..."
run_matchmaking "$user1" "$tmpdir/match-1.log" &
match_pid_1=$!
run_matchmaking "$user2" "$tmpdir/match-2.log" &
match_pid_2=$!
wait "$match_pid_1"
wait "$match_pid_2"

match_count="$(psql "$DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 --command="
  select count(*)
  from public.games
  where status = 'playing'
    and white_player_id in ('$user1', '$user2')
    and black_player_id in ('$user1', '$user2')
    and white_player_id <> black_player_id;
")"
waiting_count="$(psql "$DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 --command="
  select count(*)
  from public.games
  where status = 'waiting'
    and white_player_id in ('$user1', '$user2');
")"

[[ "$match_count" == "1" ]] || {
  echo "Expected exactly one paired game after concurrent matchmaking; found $match_count" >&2
  cat "$tmpdir/match-1.log" "$tmpdir/match-2.log" >&2
  exit 1
}
[[ "$waiting_count" == "0" ]] || {
  echo "Concurrent matchmaking left $waiting_count orphan waiting room(s)" >&2
  exit 1
}

game_id="$(psql "$DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 --command="
  select id
  from public.games
  where status = 'playing'
    and white_player_id in ('$user1', '$user2')
    and black_player_id in ('$user1', '$user2')
    and white_player_id <> black_player_id
  limit 1;
")"

run_cas_commit() {
  local output="$1"

  psql "$DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align >"$output" 2>&1 <<SQL
begin;
select set_config('request.jwt.claim.role', 'service_role', true);
select pg_sleep(0.25);
select id
from public.commit_game_state(
  '$game_id',
  1,
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  '1. e4',
  'e2e4',
  300000,
  300000,
  1,
  'playing',
  null
);
commit;
SQL
}

echo "Starting two simultaneous CAS commits against the same game version..."
run_cas_commit "$tmpdir/cas-1.log" &
cas_pid_1=$!
run_cas_commit "$tmpdir/cas-2.log" &
cas_pid_2=$!

cas_status_1=0
cas_status_2=0
if wait "$cas_pid_1"; then cas_status_1=0; else cas_status_1=$?; fi
if wait "$cas_pid_2"; then cas_status_2=0; else cas_status_2=$?; fi

success_count=0
failure_count=0
[[ "$cas_status_1" -eq 0 ]] && success_count=$((success_count + 1)) || failure_count=$((failure_count + 1))
[[ "$cas_status_2" -eq 0 ]] && success_count=$((success_count + 1)) || failure_count=$((failure_count + 1))

[[ "$success_count" -eq 1 && "$failure_count" -eq 1 ]] || {
  echo "Expected exactly one successful CAS and one rejected stale CAS; statuses: $cas_status_1, $cas_status_2" >&2
  cat "$tmpdir/cas-1.log" "$tmpdir/cas-2.log" >&2
  exit 1
}

if ! grep -q "STALE_GAME_STATE" "$tmpdir/cas-1.log" "$tmpdir/cas-2.log"; then
  echo "The losing CAS request did not report STALE_GAME_STATE" >&2
  cat "$tmpdir/cas-1.log" "$tmpdir/cas-2.log" >&2
  exit 1
fi

cas_state="$(psql "$DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 --command="
  select version || '|' || ply_count
  from public.games
  where id = '$game_id';
")"
[[ "$cas_state" == "2|1" ]] || {
  echo "Expected one version and one ply increment after CAS race; found '$cas_state'" >&2
  exit 1
}

echo "Starting ten concurrent requests against a five-request per-user rate limit..."
run_rate_limit() {
  local output="$1"

  psql "$DATABASE_URL" --no-psqlrc --set ON_ERROR_STOP=1 --tuples-only --no-align >"$output" 2>&1 <<SQL
select set_config('request.jwt.claim.role', 'service_role', false);
select public.consume_game_action_rate_limit('$rate_user', 5, 60);
SQL
}

rate_pids=()
for index in $(seq 1 10); do
  run_rate_limit "$tmpdir/rate-$index.log" &
  rate_pids+=("$!")
done
for pid in "${rate_pids[@]}"; do
  wait "$pid"
done

allowed_count="$(grep -hxc 't' "$tmpdir"/rate-*.log | awk '{sum += $1} END {print sum + 0}')"
denied_count="$(grep -hxc 'f' "$tmpdir"/rate-*.log | awk '{sum += $1} END {print sum + 0}')"
stored_count="$(psql "$DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 --command="
  select request_count from public.game_action_rate_limits where user_id = '$rate_user';
")"

[[ "$allowed_count" == "5" && "$denied_count" == "5" && "$stored_count" == "10" ]] || {
  echo "Expected exactly five allowed and five denied requests with ten persisted attempts; got allowed=$allowed_count denied=$denied_count stored=$stored_count" >&2
  cat "$tmpdir"/rate-*.log >&2
  exit 1
}

echo "PostgreSQL concurrency smoke tests passed: matchmaking, CAS and atomic per-user rate limiting."
