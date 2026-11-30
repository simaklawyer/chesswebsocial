# ChessWebSocial

Browser-based chess project built with TypeScript, Vite, `chess.js` and HTML5 Canvas.

## Current development status

The current feature branch contains:
- Canvas chessboard and local hot-seat play;
- a local training bot running in a Web Worker;
- extracted tournament, puzzle/Storm, quick-chat and UCI adapter modules;
- platform and audio foundations;
- a Supabase Edge Function draft for authoritative move validation and server clocks;
- server-side ply-count and ELO anti-farming hardening draft.

The local game is functional as a development slice. The online game flow is **not yet connected to the Canvas screen**.

## Backend deployment status

<badge>BLOCKED — DO NOT DEPLOY</badge>

The source archive `chess-online-1.0.0.zip` contains seven base SQL migrations. They have been audited but are not yet all present in this repository. The current `20261130000100_ranked_integrity.sql` migration depends on those base migrations and must not be applied by itself.

Do not run `supabase db push` and do not deploy `game-action` until:
1. all seven source migrations have been ported in order;
2. the complete migration chain has been applied to a clean staging project;
3. RLS/RPC permissions and two-player matchmaking have passed staging tests;
4. clock, timeout, resign, CAS race, rematch and reconnect behavior have passed integration tests.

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

GitHub Actions runs these checks on the feature branch. Passing CI confirms static checks, TypeScript, unit tests and production build; it does not replace PostgreSQL migration execution or staging acceptance.

## Main documents

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Source audit and phase status](docs/AUDIT_CORRIGENDUM_AND_PHASE1_STATUS.md)
- [Supabase hardening and deployment blockers](docs/SUPABASE_PHASE2_HARDENING.md)
- [Platform SDK plan](docs/PLATFORM_SDK.md)
- [Moderation checklist](docs/MODERATION_CHECKLIST.md)
