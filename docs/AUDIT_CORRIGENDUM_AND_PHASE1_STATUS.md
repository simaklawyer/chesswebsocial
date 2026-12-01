# Дополнение к аудиту: Claude / deepseek-reworked

Дата: 2026-11-30

Этот документ уточняет разделы предыдущего аудита ChessWebSocial. Первоначальная формулировка о том, что DeepSeek содержит только идеи, была неполной: новый архив пользователя содержит отдельный пакет `deepseek-reworked` с шестью реальными TypeScript-модулями и шестью наборами тестов.

## 1. Что подтверждено в новом архиве

В `deepseek-reworked.zip` присутствуют:

- `src/tournaments/bracket.ts` — посев и продвижение по сетке single elimination, политика определения победителя при ничьей.
- `src/tournaments/roundRobin.ts` — круговой календарь, bye, балансировка цветов, таблица результатов и Sonneborn–Berger.
- `src/chat/quickChat.ts` — фиксированные фразы и локальный rate limiter.
- `src/puzzles/puzzles.ts` — проверка FEN и UCI-линии, puzzle session, Storm.
- `src/analysis/classify.ts` — нормализация оценки Stockfish и эвристическая классификация хода.
- `src/analysis/uciEngine.ts` — UCI Worker adapter, очередь запросов и watchdog.

README архива заявляет 57 тестов для команды `npm run check`. В этой среде установка зависимостей nested-пакета не завершилась по тайм-ауту, поэтому этот результат не считается независимо воспроизведённым. Отдельные регрессионные тесты перенесены в основной репозиторий и выполняются его CI.

## 2. Что добавлено в ChessWebSocial

В ветке `integration/phase-1-verified-core` появились адаптированные модули:

| Файл | Статус |
|---|---|
| `src/features/tournaments/bracket.ts` | Добавлен чистый алгоритм сетки с детерминированным tie-break и валидацией результата |
| `src/features/tournaments/roundRobin.ts` | Добавлено расписание и таблица результатов с проверкой дубликатов |
| `src/features/chat/quickChat.ts` | Добавлены только фиксированные фразы; свободный текст не предусмотрен |
| `src/features/puzzles/puzzles.ts` | Добавлены lint задачи, сессия решения и Storm timer |
| `src/features/analysis/classify.ts` | Добавлена нормализация оценок; классификация явно обозначена эвристикой, а не официальной оценкой |
| `src/features/analysis/uciEngine.ts` | Добавлен изолированный UCI Worker adapter без включённого движка и без загрузки с CDN |
| `src/services/multiplayer/timeoutRules.ts` | Добавлено чистое правило победителя по флагу |
| `supabase/functions/game-action/index.ts` | Добавлен server-authoritative обработчик игры; исправлено преобразование цвета в допустимое значение winner |
| `tests/features/*` | Добавлены регрессионные тесты для новых модулей и timeout mapping |

Алгоритмы турниров, тактика, Storm и чат пока не подключены к UI и не включают таблицы/лидерборды. Это изолированные модули для контролируемого дальнейшего включения.

## 3. Корректировки архитектурного решения

- `chess-online-1.0.0` остаётся источником онлайн-архитектуры, но её SQL migrations ещё должны быть добавлены в репозиторий и проверены на чистой тестовой базе.
- Тайм-аутный баг в версии 1.0.0 был реальным: chess.js использует `w/b`, а SQL enum-like check ожидает `white/black/draw`. В новой Edge Function преобразование сделано через отдельный типизированный helper.
- Риск накрутки ELO остаётся открытым. До публичного рейтинга нужно добавить `ply_count`, порог минимум четыре полухода (не менее двух ходов каждого игрока), а затем рассмотреть лимит повторных партий одной пары. Ни один клиентский параметр не должен определять допуск партии к начислению рейтинга.
- Платформенная идентичность должна быть подтверждена сервером. `getUniqueID()`, VK profile ID и localStorage не заменяют проверку подписанных launch/player payloads.
- У старого Yandex adapter из исходника обнаружен потенциально опасный общий путь подтверждения покупок: нельзя без разбора consume все товары. Для non-consumable no-ads надо реализовать корректную проверку и восстановление по актуальной документации; entitlement должен подтверждаться сервером.
- `shahmaty` renderer и AI остаются следующими кандидатами на перенос. Перед переносом нужен отдельный compatibility review `CanvasRenderingContext2D.roundRect`, DPR, ориентации доски и touch/pointer handling.

## 4. Что намеренно не включено

- Stockfish binary / WASM: только UCI adapter. Решение о GPL-3.0 и распространении исходного кода остаётся за владельцем продукта.
- Свободный текстовый чат и фильтр подстрок.
- WebSocket/Redis-сервер DeepSeek, peerjs, клиентские токены и хранение партий в памяти процесса.
- PWA service worker для сборок Яндекс/VK.
- Непроверенные задачи Gemini.
- Рейтинг, часы и результат партии, вычисляемые или подтверждаемые браузером.

## 5. Неподтверждённое состояние

На момент этого дополнения изменения находятся в feature-ветке. До успешного CI нельзя утверждать, что основной TypeScript проект собирается с новыми модулями. До добавления/применения Supabase migrations нельзя считать Edge Function развёртываемой. Живой матч двух сессий, восстановление после reconnect и platform identity ещё не тестировались в staging.


## 6. Дальнейшая интеграция после первого CI-green

После исправления source audit и добавления первых алгоритмов проект получил полноценный Canvas-экран локальной игры.

### Canvas и UI

Добавлены:
- `src/render/CanvasChessRenderer.ts` — собственные векторные контуры фигур, тёплая палитра, подсветки последнего хода/выбранной клетки/шаха, допустимые ходы и захват, анимация хода.
- `src/render/scene.ts` — безопасное преобразование позиции chess.js в renderer snapshot; renderer не содержит шахматных правил.
- Обработка pointer input, touch и drag-and-drop с единым coordinate mapper; есть корректная ориентация White/Black и fallback для Canvas roundRect.
- Модальное окно превращения пешки, журнал ходов, undo/restart/flip, история SAN.
- Локальные часы 10+0, включая завершение по флагу и ничью при недостаточном материале; история часов откатывается вместе с ходами.
- Responsive mobile-first экран; внешние Google Fonts удалены — сборка не зависит от удалённой типографики.

**Ограничение на момент первоначального Canvas-переноса:** это была локальная hot-seat партия на одном устройстве. В разделе 7 зафиксировано последующее подключение локального тренировочного бота. Матчмейкинг, авторизация и realtime по-прежнему не подключены к экрану.

### Platform и sound foundation

Добавлены:
- `PlatformAdapter` с отдельным типом signed identity assertion. External platform ID — только UI metadata, не Supabase user ID.
- `DevAdapter`, который не имитирует подтверждённую rewarded-рекламу и не обещает покупки.
- `PlatformManager` и `PauseController` с независимыми причинами паузы.
- `SoundManager` с короткими WebAudio cues; звук создаётся программно, не загружается с CDN.

В локальный экран подключены звуковые cues ход/взятие/шах/мат и mute при скрытой вкладке. Настоящие Yandex/VK SDK adapters, серверная проверка внешней идентичности и покупки всё ещё не подключены.

### Зависимости и CI

npm audit обнаружил 3 advisories в тестовой зависимости:
- `vitest` — critical;
- `tinypool` — critical;
- `@vitest/mocker` — moderate.

Root зависимости обновлены: Vite `^6.4.0`, Vitest `^5.1.2`. В CI отчёт npm audit после обновления показал 0 vulnerabilities. Node 22 на GitHub Actions удовлетворяет требованиям текущего Vitest 5; проект должен сохранять Node не ниже 22.12.

Последний подтверждённый полный прогон кода — CI run #24, commit `0c897ecc8f80e12fb33a9f83799d71d945374355`: typecheck успешен, **76 тестов из 12 файлов прошли**, production build успешен, Deno check Edge Function успешен. Отчёт `npm audit` показал **0 vulnerabilities**. Более поздний run #25 для документального commit `4ac6a5931a040d7f8ab99b2c3f93a91e88d568dd` также завершился успешно.

### Что ещё не выполнено

- Root package-lock и переход на npm ci были открытыми задачами на момент первого отчёта; закрыты в разделе 8.
- Supabase migrations из исходного 1.0.0 не перенесены в репозиторий и не применены к чистой staging базе.
- Edge Function прошла Deno typecheck, но без migrations нельзя развёртывать её в Supabase.
- `ply_count`, ranked eligibility, защита от farming и rate limit пар игроков пока не реализованы.
- Realtime reconnect, two-client staging acceptance, concurrent write race tests не выполнены.
- Stockfish binary не включён; решение по GPL-3.0 остаётся открытым.
- Yandex/VK SDK adapters и proof verification на сервере не реализованы.
- Canvas screen ещё требует browser/E2E тестов на реальном mobile viewport, touch, devicePixelRatio и orientation.


## 7. Локальный бот из shahmaty перенесён в Worker

Ветка дополнена тренировочным AI:
- `src/features/bot/chessAi.ts` — адаптированный negamax/minimax до глубины 4, alpha-beta pruning, оценка материала и позиционных факторов, небольшая дебютная книга.
- `src/features/bot/bot.worker.ts` — отдельный Vite Worker. Поиск не блокирует UI.
- `tests/features/chessAi.test.ts` — легальность ответа, стартовая дебютная линия, терминальная позиция, некорректный FEN и граничный бюджет поиска.
- Экран получил переключатель «Играть с ботом». Игрок играет белыми, бот — чёрными.
- Ответ Worker принимается только при совпадении request ID и FEN текущей позиции; после undo/new game/flag fall старый ответ игнорируется.
- В режиме бота undo откатывает полную пару ходов, если бот уже ответил.

Бот помечен как **базовый тренировочный**, не имеет доступа к рейтингу и не является заменой Stockfish. Stockfish binary/WASM не включён по лицензионной причине.

### Последняя проверка после переноса бота

CI run #31, commit `2fdebeeaf64cb9332654a6a0b8dd1a75e1237440`:
- typecheck — success;
- **81 tests / 13 test files — passed**;
- production build — success;
- Deno check `game-action` — success;
- `npm audit` — 0 vulnerabilities.

Новый код всё ещё ожидает браузерные E2E-проверки. CI не запускает полноценный браузер и не доказывает удобство drag/touch на физическом телефоне.


## 8. Lockfile и воспроизводимая установка

После последнего этапа CI:
- package-lock.json v3 добавлен в корень репозитория и соответствует текущему package.json.
- Workflow использует npm ci, а не npm install.
- Временно использовавшийся artifact/auto-commit этап удалён из финального workflow.
- Node 22 используется для CI; Vitest 5.1.2 требует Node 22.12+.

### Последний подтверждённый воспроизводимый прогон

CI run #36, commit 2fd5c91585da1838c7c4f4d9a2eea9dd769b1920:
- npm ci — success;
- npm audit — 0 vulnerabilities (0 info/low/moderate/high/critical);
- npm run typecheck — success;
- **81 tests / 13 test files — passed**;
- npm run build — success;
- deno check supabase/functions/game-action/index.ts — success.

Таким образом, ранее отмеченные проблемы с отсутствием lock-файла и использованием npm install закрыты.

## 9. Актуальный остаток работ

- Перенести, проаудировать и применить Supabase migrations на чистую staging базу; затем проверить реальный двухпользовательский матч.
- До включения ELO добавить серверное ply_count, ranked eligibility и pair anti-farming limit.
- Протестировать CAS conflict, duplicate request, concurrent moves, timeout, resign, reconnect и восстановление часов.
- Реализовать production-подтверждение Yandex/VK identity assertion; не связывать внешний platform ID с Supabase user без проверки подписи.
- Реализовать конкретные Yandex/VK SDK adapters и отдельно проверить возможности ОК.
- Принять отдельное лицензионное решение по Stockfish GPL-3.0; пока движок не входит в bundle.
- Провести браузерные E2E-проверки Canvas/Worker на мобильных viewport, touch/pointercancel, DPR, ориентации и доступности.
- UI турниров, задач, Storm, чата и анализа пока не подключён; эти модули остаются изолированными библиотеками.


## 10. Server hardening — ranked eligibility and clock contract

В архиве `Shahmatyall.zip` повторно проверен вложенный `chess-online-1.0.0.zip`: он содержит семь исходных SQL migrations, `schema.sql`, `supabase/config.toml`, Edge Function и тесты. Перечень и назначение миграций зафиксированы в `docs/SUPABASE_PHASE2_HARDENING.md`.

В текущую ветку добавлено:
- `src/services/multiplayer/serverClock.ts` — валидация серверной отметки времени, стороны хода из FEN, неотрицательных часов и безопасный подсчёт следующего полухода.
- Edge Function теперь передаёт `p_ply_count`: +1 только для валидированного шахматного хода, без увеличения при resign/timeout.
- `supabase/migrations/20261130000100_ranked_integrity.sql` — расширенная CAS RPC с серверным ply counter; ELO начисляется только после 4+ полуходов и не более одного раза для одной пары игроков за UTC-день. W/D/L статистика сохраняется и для коротких/повторных партий.
- `supabase/config.toml` — включена обязательная JWT-проверка Edge Function.
- Добавлены unit-тесты часов и счётчика полуходов.

Последняя проверка после этих изменений — CI run #45, commit `70de652adaaa3d9d57d0e17cac7d31d6521950f8`:
- `npm ci` — success;
- `npm audit` — 0 vulnerabilities;
- TypeScript — success;
- **88 tests / 14 test files — passed**;
- production build — success;
- Deno check Edge Function — success.

**Ограничение:** исходные семь SQL migrations пока не перенесены в репозиторий. Новая ranked-integrity migration зависит от них и не должна применяться отдельно. Edge Function не развёртывать до переноса исходных миграций, чистого staging apply и двухклиентского acceptance. CI подтверждает TypeScript/build/unit tests/Deno typing, но не исполняет PostgreSQL migration и не доказывает runtime корректность SQL.


## 11. Проверка контракта в CI и актуальный README

- Добавлен `scripts/verify-server-contract.mjs`: статически проверяет девять SQL-инвариантов ranked-integrity migration, передачу `p_ply_count` из Edge Function, использование helper и `verify_jwt=true`.
- Скрипт явно выводит `Deployment readiness: BLOCKED`, пока семь базовых миграций не присутствуют в репозитории. Это предупреждение, а не утверждение, что SQL применён.
- CI запускает `npm run verify:server-contract` перед TypeScript и unit tests.
- README заменён с первоначального scaffold-описания на фактическое состояние и явный запрет на `supabase db push` / deploy до staging acceptance.

CI run #48, commit `19bab0b49b59d4e6552978c05d643e8e480bf4dc`:
- static server contract — success (9 invariants; deployment blocked as expected);
- npm ci — success;
- npm audit — 0 vulnerabilities;
- typecheck — success;
- **88 tests / 14 test files — passed**;
- production build — success;
- Deno check — success.

Static verification does not execute PostgreSQL. SQL runtime and the seven base migrations remain the deployment blocker.


## 12. CI повторно пройден после обновления README и verifier

CI run #51, commit `300dd89965923524ac8a5e9db26b17cb2005aecb`:
- `npm ci` — success;
- `npm run verify:server-contract` — success (9 SQL invariants; deployment readiness remains explicitly BLOCKED because base migrations are absent);
- `npm audit` — 0 vulnerabilities;
- TypeScript — success;
- **88 tests / 14 test files — passed**;
- production build — success;
- Deno check — success.

README now explicitly warns not to run `supabase db push` or deploy `game-action` before the seven source migrations are ported and staging acceptance is complete.


## 13. Ограничение входящего запроса game-action

- Добавлен `src/services/multiplayer/actionValidation.ts`: единая allow-list команд `move`, `resign`, `claim_timeout`; проверка UUID; неизвестные поля не переносятся в команду.
- Добавлены unit-тесты для валидных команд, некорректных payload, невалидных UUID и попыток передать лишние поля.
- Edge Function теперь читает request body потоково, ограничивает тело 2048 байтами и проверяет как объявленный Content-Length, так и фактический размер. JSON декодируется в UTF-8 с fatal-режимом.
- Это уменьшает риск исчерпания памяти крупным JSON и сужает поверхность входного API. Rate limiting и защита от автоматизированного перебора всё ещё требуют отдельного слоя.

Проверка CI run #55, commit `622173dfd347430c4839ec9590fd5f3385d5dfa5`:
- static server contract — success;
- npm ci — success;
- npm audit — 0 vulnerabilities;
- TypeScript — success;
- **95 tests / 15 test files — passed**;
- production build — success;
- Deno check Edge Function — success.

Отдельно запущен `node scripts/verify-release.mjs` в распакованном исходном `chess-online-1.0.0.zip`: source package verifier passed (10 required files, 43 HTML IDs, 42 selectors, 7 SQL migrations). Это проверяет целостность исходного архива, а не применение его SQL в Supabase.


## 14. Финальная проверка после обновления документации

CI run #57, commit `93de82ca5934e93b7e4f0ab05f3eb46b05684c51`:
- static server contract — success;
- npm ci — success;
- npm audit — 0 vulnerabilities;
- TypeScript — success;
- **95 tests / 15 test files — passed**;
- production build — success;
- Deno check Edge Function — success.


## 15. Базовые миграции перенесены; PostgreSQL 16 replay подтверждён

Этот раздел supersedes более ранние пункты документа, где говорилось, что семь исходных миграций отсутствуют в репозитории и PostgreSQL replay ещё не выполнялся.

### Что изменилось

- Все семь SQL migrations из вложенного `chess-online-1.0.0.zip` добавлены в `supabase/migrations/` в исходном timestamp-порядке.
- Git blob SHA каждого из семи файлов сверены с Git SHA исходного SQL-файла из распакованного архива; все совпали.
- Ветка содержит восьмую миграцию `20261130000100_ranked_integrity.sql`, которая зависит от базовых таблиц `games` и `player_profiles`.
- `scripts/verify-server-contract.mjs` теперь проверяет наличие и порядок всех семи базовых файлов и 41 SQL-инвариант.

### PostgreSQL CI

Добавлен `scripts/verify-postgres-migrations.sh` и отдельный CI job `verify-postgres-migrations` на PostgreSQL 16. Скрипт создаёт одноразовую БД, минимальную Supabase-совместимую основу (роли `anon`, `authenticated`, `service_role`; схема `auth`; функции `auth.uid()` и `auth.role()`; публикация `supabase_realtime`), затем применяет все восемь файлов по порядку.

CI run #63, commit `4fc71e610245c5248d447f854b716f6eb7bcecbb`, завершился успешно:
- frontend/contract job — success;
- PostgreSQL migration replay job — success;
- все 8 миграций применены с нуля;
- прошли проверки таблиц `games`, `player_profiles`, `rematch_offers`, `game_rating_awards`;
- прошли проверки RPC signatures и разделения EXECUTE прав между `authenticated`, `anon` и `service_role`;
- RLS включён на ключевых таблицах;
- `games` и `rematch_offers` присутствуют в `supabase_realtime`.

### Текущий статус и ограничения

Это подтверждает применение цепочки на чистом PostgreSQL 16 с совместимым тестовым scaffold. Это **не** означает, что migrations применены к пользовательскому Supabase project или что реальный Supabase Auth/Reatime runtime проверен.

По-прежнему необходимо:
- применить миграции на отдельном Supabase staging project и проверить managed Auth/RLS/RPC;
- запустить два независимых клиента и проверить matchmaking races, приватные комнаты, rematch, heartbeat, timeout/resign, concurrent CAS и reconnect;
- подключить Supabase Auth, RPC, Edge Function и Realtime к текущему Canvas UI;
- добавить rate limiting, abuse monitoring и мобильные браузерные E2E тесты.

PR #1 остаётся Draft; `main` не изменялась. Backend не развёртывался.


## 16. PostgreSQL runtime smoke tests — выполнены

Раздел уточняет предыдущий результат CI #63. Одного успешного DDL replay недостаточно, поэтому добавлены:
- `scripts/smoke-postgres-multiplayer.sql` — исполняемый набор проверок RPC и триггеров на чистой тестовой PostgreSQL базе;
- вызов этого набора из `scripts/verify-postgres-migrations.sh` после применения всех миграций и проверки схемы;
- расширение `scripts/verify-server-contract.mjs`: статически проверяется наличие основных сценариев smoke-набора.

Smoke test в CI выполняет:
1. Создание двух пользователей и public matchmaking в одну партию.
2. Создание третьего пользователя в очереди; heartbeat сохраняет исходный `queue_started_at`; отмена поиска удаляет принадлежащую пользователю запись.
3. Создание приватной комнаты и присоединение четвёртого пользователя по коду.
4. Проверку, что роль `authenticated` не может вызвать service-only `commit_game_state`.
5. Четыре последовательных CAS-коммита, каждый с увеличением `ply_count) ровно на один.
6. Отклонение изменения позиции без прироста ply counter и отклонение устаревшей версии состояния.
7. Завершение партии и выдачу первого ELO award.
8. Запрос rematch, получение pending offer оппонентом и принятие с созданием новой партии.
9. Проверку, что повторная партия той же пары в тот же UTC-день не меняет ELO повторно.
10. Проверку, что партия короче четырёх полуходов не получает ELO, но учитывается в W/D/L статистике.

CI run #67, commit `31b8d658b220fb4d6ab9861ff9e2b7726c67223e`, завершился успешно:
- frontend job — success;
- PostgreSQL 16 migration + runtime job — success;
- в логах подтверждено: `matchmaking, private rooms, heartbeat, CAS, rematch and ranked-integrity runtime smoke tests passed`;
- `npm audit` — 0 vulnerabilities;
- static server contract — 41 SQL invariants passed;
- TypeScript — success;
- **95 tests / 15 test files — passed**;
- production build и Deno check — success.

В последующем commit статический verifier усилен до 52 проверок: добавлены проверки того, что smoke SQL файл содержит обязательные сценарии. Для нового verifier требуется отдельный CI run.

### Что всё ещё не покрыто

Это один SQL runtime smoke test внутри одной транзакции и одного PostgreSQL процесса. Он не является двухклиентским сетевым тестом, не моделирует конкурентные транзакции и не проверяет Supabase Realtime доставку по сети. Также не заменяет настоящий Supabase Auth/RLS с двумя независимыми пользовательскими сессиями.

Остаются отдельные staging тесты: две параллельные matchmaking сессии, гонки при join/cancel/rematch, timeout/resign через Edge Function, duplicate request/idempotency, конкурентный CAS от двух клиентов, reconnect, фактическое распространение Realtime событий, а также browser E2E для Canvas UI.

PR #1 остаётся Draft; `main` не изменялась. Backend не развёртывался.


## 17. Параллельные PostgreSQL-сессии: matchmaking и CAS race — проверены

Этот раздел дополняет раздел 16: последовательные RPC smoke-тесты дополнили отдельным shell-сценарием `scripts/smoke-postgres-concurrency.sh`, который использует независимые подключения `psql`.

### Проверенные сценарии

**Одновременный matchmaking**
- Две независимые PostgreSQL-сессии с разными `auth.uid()` одновременно вызывают `find_or_create_game('5+0')`.
- После завершения проверяется, что существует ровно одна общая партия со статусом `playing`.
- Проверяется отсутствие оставшихся waiting-комнат для этих двух пользователей.

**Конкурентный CAS**
- Две независимые сессии одновременно вызывают `commit_game_state` для одной партии с одинаковой ожидаемой версией.
- Одна запись должна успешно завершиться.
- Вторая обязана завершиться `STALE_GAME_STATE` (SQLSTATE 40001).
- После гонки проверяется, что версия увеличилась ровно на один и `ply_count) увеличился ровно на один.

### CI evidence

CI run #74, commit `bd17745aa2c3923edb2c2601d0e460d90d99ee5f`, завершился успешно:
- frontend job — success;
- PostgreSQL migration, sequential RPC and multi-session concurrency job — success;
- в логах подтверждено: `PostgreSQL concurrency smoke tests passed: two matchmaking sessions formed one game; one of two same-version CAS commits was rejected as stale.`;
- frontend checks: npm audit — 0 vulnerabilities; **58 SQL contract checks**; TypeScript — success; **95 tests / 15 test files**; production build; Deno check.

Ожидаемое сообщение `ERROR: STALE_GAME_STATE` в логах второго CAS запроса — это намеренно отклонённая устаревшая запись, которую тест проверяет как успешное поведение CAS, а не падение CI.

### Пределы доказательства

Это подтверждает сериализацию конкурентных транзакций на PostgreSQL 16. Это всё ещё не две браузерные сессии, не сетевой тест Edge Function и не проверка фактической доставки Realtime. В CI используется имитация Supabase Auth через тестовые `auth.uid()`/`auth.role()` на disposable database.

Нужны отдельные staging проверки реальных Supabase Auth tokens, RLS policy evaluation под настоящими database roles, Edge Function timeout/resign, повторных/дублированных запросов, reconnect и Realtime delivery.

PR #1 остаётся Draft; `main) не изменялась. Backend не развёртывался.


## 18. Онлайн Canvas-интеграция и финальная проверка CI #102

### Изменения после CI #74

- Canvas UI подключён к MultiplayerService: анонимная Supabase Auth, восстановление активной партии, публичный matchmaking, приватные комнаты, Realtime обновления, heartbeat waiting-комнат, серверная отправка ходов, resign, claim-timeout и rematch.
- Локальные действия, несовместимые с сетевой партией (undo и переключение бота), блокируются в online mode.
- Добавлен snapshotOrdering.ts: ответы RPC и события Realtime теперь проходят одну монотонную проверку версии/времени. Это не позволяет поздно вернувшемуся старому RPC-ответу перезаписать более новое состояние, уже полученное по Realtime.
- Добавлены unit tests для первого snapshot, смены game ID, повышения/понижения версии, равной версии с более новым timestamp и повреждённых значений.
- Supabase JS закреплён на версии 2.119.2; package-lock.json пересобран под эту версию. Временный CI job с правом записи lockfile удалён после обновления.
- Дополнительный аудит обнаружил неверно экранированную проверку HTTP Content-Length в Edge Function. Проверка вынесена в общий helper isValidContentLength, исправлена и покрыта тестами корректных, malformed и небезопасно больших значений. Static server-contract verifier теперь требует вызов helper из Edge Function.

### CI evidence

CI run #102, commit e71a59f1850ee4e0f7f13a1e4742fa707c1a006d, завершился успешно:
- frontend job — success;
- PostgreSQL 16 migration + sequential RPC smoke + parallel matchmaking/CAS concurrency — success;
- npm ci — success;
- npm audit — 0 vulnerabilities;
- server contract — 58 SQL invariants passed;
- TypeScript — success;
- **116 tests / 17 test files — passed**;
- production build — success;
- Deno check Edge Function — success.

Run: https://github.com/simaklawyer/chesswebsocial/actions/runs/46561994577

### Актуальные ограничения

Успешный CI подтверждает чистую установку зависимостей, frontend build/unit tests, Deno type-check и SQL migration/runtime/concurrency smoke tests на disposable PostgreSQL 16. Он не подтверждает подключение к реальному Supabase project.

До merge/deploy остаются:
- применить восемь миграций на отдельном Supabase staging project;
- проверить реальные Supabase Auth tokens, RLS под managed database roles, Edge Function JWT, серверные часы и Realtime delivery;
- провести два независимых браузерных клиента через matchmaking, private room, reconnect, rematch, timeout/resign и concurrent move;
- добавить abuse/rate-limit monitoring и браузерные E2E тесты на мобильных устройствах;
- реализовать Yandex/VK platform adapters и серверную проверку подписанных launch assertions;
- отдельно решить вопрос лицензирования Stockfish, прежде чем добавлять его binary.

PR #1 остаётся Draft; main не изменялась. Supabase backend не развёртывался.


## 19. Блокировка хода после истечения локально отображаемого времени

В online mode ввод хода теперь блокируется сразу после того, как клиентские часы активной стороны достигают нуля. Это не объявляет результат самостоятельно: игрок может только отправить claim-timeout, а окончательный результат по-прежнему определяет серверная Edge Function по серверному времени.

CI run #105, commit 91c38b4d92010bbfe9be47527065c0ecafcccec4, завершился успешно:
- frontend job — success;
- PostgreSQL 16 migration/runtime/concurrency job — success;
- npm audit — 0 vulnerabilities;
- 58 SQL contract invariants;
- 116 tests / 17 test files;
- TypeScript, production build и Deno check — success.

Run: https://github.com/simaklawyer/chesswebsocial/actions/runs/46562476572
