# ChessWebSocial

Browser-based chess project built with TypeScript, Vite, `chess.js` and HTML5 Canvas.

## Current development status

The current feature branch contains:
- responsive Canvas chessboard and local hot-seat play;
- a local training bot running in a Web Worker;
- extracted tournament, puzzle/Storm, quick-chat and UCI adapter modules;
- platform and audio foundations;
- a Supabase Edge Function draft for authoritative move validation and server clocks;
- the full ordered Supabase SQL migration chain, including ranked-integrity hardening;
- static SQL contract checks plus PostgreSQL 16 migration, RPC runtime and concurrent-session tests in CI.

The local game is functional as a development slice. The online game flow is **not yet connected to the Canvas screen**.

## Backend deployment status

**BLOCKED — DO NOT DEPLOY**

All seven base SQL migrations from `chess-online-1.0.0.zip` are now present in this repository in timestamp order. The eighth migration, `20261130000100_ranked_integrity.sql`, depends on them. Git object hashes for the seven transferred files were checked against the source archive.

CI run #74 successfully:
- applied all eight migrations to a fresh PostgreSQL 16 database with a minimal Supabase-compatible auth schema/role scaffold;
- checked tables, RPC signatures and privileges, RLS state and Realtime publication membership;
- executed sequential SQL runtime cases for public matchmaking, queue heartbeat/cancel, private-room create/join, privileged CAS commits, stale version rejection, no-ply board mutation rejection, rematch request/acceptance, and the ELO pair/day and minimum-ply rules;
- opened two independent PostgreSQL sessions concurrently: two matchmaking requests formed exactly one game without an orphan waiting room, and two commits using the same game version produced one success and one `STALE_GAME_STATE` rejection.

The frontend CI in the same run passed npm ci, npm audit (0 vulnerabilities), 58 static SQL contract checks, TypeScript, 95 tests across 15 files, production build and Deno type checking.

This is not a deployment to a real Supabase project. The parallel tests run against PostgreSQL connections and do not simulate two browser clients or actual Supabase Realtime delivery. Before enabling online play:
1. apply the complete migration chain to a clean Supabase staging project;
2. verify RLS and RPC permissions using actual Supabase Auth sessions;
3. run two-client matchmaking, private-room, rematch, timeout/resign, concurrent CAS and reconnect acceptance tests against staging;
4. connect the Canvas UI to Supabase Auth, RPC, Edge Function and Realtime;
5. add rate limiting, abuse monitoring and browser E2E tests.

Do not run `supabase db push` and do not deploy `game-action` before the staging and acceptance checks above.

See [docs/SUPABASE_PHASE2_HARDENING.md](docs/SUPABASE_PHASE2_HARDENING.md).

## Development checks

Requirements: Node.js 22.12+.

```bash
npm ci
npm run verify:server-contract
npm run typecheck
npm run test
npm run build
deno check supabase/functions/game-action/index.ts
```

For PostgreSQL migration replay and runtime/concurrency smoke tests, provide a disposable PostgreSQL database through `DATABASE_URL` and run:

```bash
bash scripts/verify-postgres-migrations.sh
```

GitHub Actions runs the static, frontend and PostgreSQL checks on pull requests. A passing PostgreSQL run confirms that the chain and the covered RPC scenarios work on PostgreSQL 16 under the documented compatibility scaffold; it does not replace a real Supabase staging deployment, Auth integration, network Realtime delivery or two-browser-client acceptance.

## Main documents

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Source audit and phase status](docs/AUDIT_CORRIGENDUM_AND_PHASE1_STATUS.md)
- [Supabase hardening and deployment blockers](docs/SUPABASE_PHASE2_HARDENING.md)
- [Platform SDK plan](docs/PLATFORM_SDK.md)
- [Moderation checklist](docs/MODERATION_CHECKLIST.md)
