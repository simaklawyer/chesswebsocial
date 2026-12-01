# ChessWebSocial

Browser-based chess project built with TypeScript, Vite, chess.js and HTML5 Canvas.

## Current development status

The current feature branch contains:
- responsive Canvas chessboard and local hot-seat play;
- a local training bot running in a Web Worker;
- tournament, puzzle/Storm, quick-chat and UCI adapter foundations;
- platform adapter system with Yandex Games SDK integration selected through `VITE_PLATFORM=yandex`; the default `dev` adapter does not claim a platform login;
- independent pause-reason handling for platform events, tab visibility and ads; local clocks and audio pause together while online clocks remain server-authoritative;
- Canvas-connected Supabase multiplayer flow: anonymous auth, active-game recovery, public matchmaking, private rooms, Realtime snapshots, waiting-room heartbeat, server-authoritative moves, resign, timeout claims and rematches;
- monotonic ordering for RPC and Realtime game snapshots, preventing stale responses from rolling back newer state;
- server-side move validation, server-clock calculation, CAS state commits and ranked-integrity controls;
- ten ordered Supabase SQL migrations, including ranked-integrity controls and server-side rate limits;
- static SQL contract checks plus PostgreSQL 16 migration, RPC runtime and concurrent-session tests in CI.

The local game is functional as a development slice. The online UI and service integration are implemented, but a real Supabase project has not yet been configured or acceptance-tested.

## Backend deployment status

**BLOCKED — DO NOT DEPLOY**

Seven base SQL migrations from the source chess-online-1.0.0 archive are present in timestamp order. Three additional migrations add ranked-integrity controls, the `game-action` rate limiter and database-level room/rematch rate limits. The complete chain contains ten migrations.

Baseline CI run #102 validated the original eight-migration chain and the initial PostgreSQL runtime/concurrency checks.

CI run #122 subsequently applied the complete ten-migration chain to a fresh PostgreSQL 16 database with a minimal Supabase-compatible auth schema/role scaffold. It checked the tables, RPC signatures and privileges, RLS state and Realtime publication membership; exercised matchmaking, private rooms, heartbeat, rematch, CAS and ELO controls; and verified ten simultaneous game-action requests against a five-request limit. The database-level room and rematch thresholds were also covered.

Platform integration was checked separately in CI runs #139–#141: TypeScript, unit tests, production build, Deno check and PostgreSQL migration checks passed. The Yandex adapter tests cover signed-profile handoff, initialization fallback, pause/resume, interstitial/rewarded callbacks, overlapping pause reasons, request serialization and disposal.

This is not a deployment to a real Supabase project. The parallel tests run against PostgreSQL connections and do not simulate two browser clients or actual Supabase Realtime delivery. Before enabling online play:
1. apply the complete migration chain to a clean Supabase staging project;
2. verify RLS and RPC permissions using actual Supabase Auth sessions;
3. run two-client matchmaking, private-room, rematch, timeout/resign, concurrent CAS and reconnect acceptance tests against staging;
4. verify real Edge Function JWT validation and Realtime delivery;
5. verify platform identity assertions server-side, add IP/device-level abuse monitoring and run browser/mobile E2E tests.

Do not run supabase db push and do not deploy game-action before the staging and acceptance checks above.

## Platform builds

The browser build defaults to `VITE_PLATFORM=dev`. To enable the Yandex Games SDK adapter, set `VITE_PLATFORM=yandex` in the build environment and publish the result through Yandex Games so `/sdk.js` is supplied by the platform. `VITE_PLATFORM=vk` is not a supported release target; it currently shows a warning and uses the safe web adapter.

The Yandex adapter is connected to the application lifecycle and has unit/CI coverage for SDK initialization, pause/resume, ad callbacks, overlapping pause reasons and cleanup. It does **not** yet verify the signed profile on a server, and the application does not yet invoke ad placements or grant monetization rewards. VK Bridge is not implemented.

Build a Yandex target with:

~~~bash
VITE_PLATFORM=yandex npm run build:yandex
~~~

CI builds this target separately from the default web bundle and checks that the platform-specific bundle contains the Yandex launch mode.

## Development checks

Requirements: Node.js 22.12+.

~~~bash
npm ci
npm run verify:server-contract
npm run typecheck
npm run test
npm run build
deno check supabase/functions/game-action/index.ts
~~~

For PostgreSQL migration replay and runtime/concurrency smoke tests, provide a disposable PostgreSQL database through DATABASE_URL and run:

~~~bash
bash scripts/verify-postgres-migrations.sh
~~~

GitHub Actions runs the static, frontend and PostgreSQL checks on pull requests. A passing PostgreSQL run confirms that the chain and the covered RPC scenarios work on PostgreSQL 16 under the documented compatibility scaffold; it does not replace a real Supabase staging deployment, Auth integration, network Realtime delivery or two-browser-client acceptance.

## Main documents

- Architecture: docs/ARCHITECTURE.md
- Roadmap: docs/ROADMAP.md
- Source audit and phase status: docs/AUDIT_CORRIGENDUM_AND_PHASE1_STATUS.md
- Supabase hardening and deployment blockers: docs/SUPABASE_PHASE2_HARDENING.md
- Platform SDK plan: docs/PLATFORM_SDK.md
- Moderation checklist: docs/MODERATION_CHECKLIST.md
