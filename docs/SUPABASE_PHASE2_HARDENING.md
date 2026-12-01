# Supabase server hardening — Phase 2

Дата обновления: 2026-12-01

## Источник серверной схемы

В исходном архиве chess-online-1.0.0 находятся семь базовых миграций:

1. 20261129000000_chess_online.sql — games, RLS, matchmaking, active-game recovery, server time и CAS RPC.
2. 20261129010000_restore_active_game.sql — восстановление активной/ожидающей партии.
3. 20261129020000_player_profiles_history_elo.sql — профили, история, рейтинг и серверный триггер ELO.
4. 20261129030000_private_rooms.sql — приватные комнаты и приглашения.
5. 20261129040000_public_search_controls.sql — отмена поиска в публичной очереди.
6. 20261129050000_time_controls_rematches.sql — контроль времени и реванши.
7. 20261129060000_final_release_hardening.sql — единый порядок блокировок и heartbeat ожидающих комнат.

Все семь базовых миграций перенесены в supabase/migrations в исходном порядке. Далее добавлены: `20261130000100_ranked_integrity.sql` (серверный ply counter и ограничения начисления ELO), `20261201000100_game_action_rate_limits.sql` (лимит Edge Function) и `20261201000200_game_rpc_rate_limits.sql` (лимиты room lifecycle и rematch writes).

## Изменения в текущей ветке

- Edge Function game-action читает состояние партии с сервера и проверяет участника, сторону хода, UCI-ход и серверное время.
- Входящий API ограничен 2048 байтами; тело читается потоково. Команда, UUID и Content-Length проходят общую валидацию.
- На валидированный ход счётчик ply_count увеличивается ровно на один; resign и timeout сохраняют его.
- serverClock.ts рассчитывает время активной стороны по FEN и updated_at, валидирует timestamps и значения часов.
- RPC commit_game_state использует CAS-версию, принимает только 0 или 1 новый полуход и запрещает изменение FEN/PGN без увеличения счётчика.
- game_rating_awards закрыт от browser roles: максимум одна ELO-награда на неупорядоченную пару игроков за UTC-день.
- Игры короче четырёх полуходов не меняют ELO. Статистика W/D/L учитывает завершённые партии независимо от рейтингового допуска.
- supabase/config.toml включает verify_jwt = true.
- Canvas UI интегрирован с MultiplayerService: anonymous auth, восстановление активной игры, matchmaking, private rooms, Realtime, heartbeat, server actions и rematch.
- RPC/Realtime snapshots проходят монотонную проверку версии/времени, чтобы устаревший ответ не откатывал более новое состояние.
- Edge Function перед чтением тела и обращением к партии проверяет атомарный fixed-window лимит: не более 60 запросов на одну Supabase Auth identity за 60 секунд.
- Счётчик хранится в закрытой RLS-таблице `game_action_rate_limits`; RPC доступен только `service_role`. Запросы сверх лимита возвращают HTTP 429; при ошибке самого limiter endpoint работает fail-closed с HTTP 503.
- На уровне БД добавлены отдельные fixed-window лимиты для изменений `games` от authenticated RPC: 30 операций за 60 секунд. Это включает создание/подключение/отмену комнат и heartbeat; service_role-коммиты Edge Function исключены. Удаление чужих устаревших queue rows при cleanup не списывается.
- Изменения `rematch_offers` ограничены 5 операциями за 600 секунд на пользователя. Оба лимита применяются BEFORE-триггерами, а счётчики находятся в отдельной RLS-таблице `game_rpc_rate_limits` без доступа browser roles.

## Проверки CI

CI run #124, commit d47f9a42013149a8e38e04d42efb89a8ee7c7a22, завершился успешно. Он включает 2 новых unit-теста клиентского отображения rate-limit ошибок, десять параллельных запросов на лимит 5, runtime-тесты лимитов комнат и реваншей и полный прогон PostgreSQL migrations/runtime/concurrency. Предыдущий baseline CI #102, commit e71a59f1850ee4e0f7f13a1e4742fa707c1a006d, также завершился успешно:
- npm ci и npm audit — 0 vulnerabilities;
- 58 static server-contract invariants;
- TypeScript;
- 116 tests / 17 test files;
- production build;
- Deno check Edge Function;
- все восемь миграций на чистом PostgreSQL 16;
- последовательные RPC smoke tests: matchmaking, heartbeat/cancel, private rooms, CAS, rematch и ranked integrity;
- конкурентные PostgreSQL-сессии: matchmaking формирует одну партию, CAS принимает один из двух одновременных коммитов и отклоняет второй как stale.

Latest CI run #124: https://github.com/simaklawyer/chesswebsocial/actions/runs/46588557850

Database rate-limit migration CI #122: https://github.com/simaklawyer/chesswebsocial/actions/runs/46588360847

Baseline CI run #102: https://github.com/simaklawyer/chesswebsocial/actions/runs/46561994577

## Важное ограничение

Это подтверждает применение всех десяти миграций и покрытых RPC/trigger сценариев на чистом PostgreSQL 16 с совместимым тестовым scaffold. Это не означает, что миграции применены к пользовательскому Supabase project или что реальный Supabase Auth/Realtime runtime проверен.

До merge/deploy необходимо:
1. Применить все восемь миграций на отдельном Supabase staging project.
2. Проверить RLS и RPC permissions с реальными Supabase Auth sessions и managed database roles.
3. Проверить Edge Function JWT, серверные часы, timeout/resign и concurrent CAS через сеть.
4. Провести два независимых браузерных клиента через public matchmaking, private rooms, Realtime delivery, reconnect и rematch.
5. Добавить IP/device-level abuse telemetry, reporting tools и мобильные browser E2E tests.

## Ограничения анти-фарминга

Текущая миграция закрывает короткие партии и повторное начисление ELO одной паре за день. Она не является полной античит-системой: не обнаруживает мультиаккаунты, договорные результаты, ботов и аномальные игровые паттерны. Добавленные лимиты покрывают `game-action` (60/60), изменения комнат (30/60) и предложения реванша (5/600). Они привязаны к Supabase Auth identity, не являются IP/device-лимитами и не заменяют abuse monitoring, инструменты жалоб или полноценную античит-систему.

PR #1 остаётся Draft. main не изменялась. Реальный Supabase staging deployment и двухклиентское acceptance testing ещё не выполнены.
