# Architecture

This document describes the current implementation boundaries and the remaining integration work.

## Client

- Vite + TypeScript.
- `chess.js` is the client-side chess rules engine.
- `CanvasChessRenderer` renders the board and pieces; rendering does not own chess rules.
- The current `src/main.ts` wires a local hot-seat game and a training bot Worker to the Canvas screen.
- Platform lifecycle and audio are behind separate service abstractions.

## Chess domain

- Local game legality and terminal outcomes are delegated to `chess.js`.
- Move history uses SAN/PGN representations.
- The local clock is a development/playability feature; online clocks are authoritative only when derived and committed by the server.
- The training bot is an offline development feature and cannot submit rated game actions.

## Online play — implemented backend foundation

The repository contains:
1. Supabase migrations for games, player profiles, public matchmaking, private rooms, time controls, rematches and final lock-order hardening.
2. A ranked-integrity migration adding server-maintained ply count, minimum-ply eligibility and a pair/day rating-award ledger.
3. `game-action` Edge Function for authenticated participant checks, legal UCI validation, server-time clock calculations and compare-and-swap state commits.
4. Static SQL contract checks and a PostgreSQL 16 CI job which replays every migration and executes sequential runtime smoke cases against matchmaking, queue heartbeat/cancel, private rooms, CAS commits, stale state, rematch and ELO restrictions.
5. A separate PostgreSQL multi-session regression script that races two matchmaking transactions and two same-version CAS commits.

The frontend remains local-only. There is no Supabase browser client or persistent anonymous auth flow wired into `src/main.ts`; the Canvas controls do not yet call matchmaking RPCs or the Edge Function. Realtime subscriptions, reconnect UX and two-browser-client flows are not yet integrated.

Supabase staging is not configured in this branch. PostgreSQL CI uses a minimal compatibility scaffold to exercise SQL migration order, selected RPC execution paths, permissions and database-level transaction serialization. It cannot prove Supabase-managed Auth behaviour, project settings or actual network Realtime delivery.

## Platform bridge

The platform-neutral interface defines lifecycle hooks, profile metadata and a separate signed identity assertion shape. External platform identifiers are not Supabase user identifiers. Concrete Yandex/VK adapters and server-side assertion verification remain unimplemented.

## Trust boundaries

- Online move legality, clocks, outcomes, CAS versioning and rating eligibility belong on the server.
- Browser input, local storage, bot output and platform profile metadata are untrusted.
- Platform identity must be verified from signed provider data before it can be associated with an authenticated game account.
- Ads and purchases must be confirmed by platform/server evidence; the development adapter never fabricates rewarded-ad success or payment entitlements.
