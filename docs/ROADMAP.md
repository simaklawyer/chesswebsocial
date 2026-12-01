# Roadmap

A checkbox is marked complete only where the current branch contains implementation and automated evidence. A checked database migration item does not imply Supabase staging deployment.

## Phase 0 — repository bootstrap
- [x] Public repository initialized.
- [x] Codex instructions and Vite/TypeScript scaffold.
- [x] Existing project variants imported and audited.
- [x] Target architecture boundaries and trade-offs documented.

## Phase 1 — playable core
- [x] Chess domain tests and complete local game-state handling through chess.js.
- [x] Canvas board renderer with responsive pointer/touch input.
- [x] Move history, promotion UI, local clocks, sound, and accessibility foundations.
- [x] Training bot in a Web Worker with deterministic regression tests.
- [ ] Browser E2E tests on physical/mobile viewports and orientation changes.

## Phase 2 — online foundation
- [x] Server-authoritative game-action Edge Function draft with legal-move, server-clock and CAS checks.
- [x] Ordered Supabase schema migrations for matchmaking, profiles, private rooms, time controls, rematches and ranked-integrity controls.
- [x] CI migration replay on a fresh PostgreSQL 16 database, plus RPC runtime smoke coverage for matchmaking, private rooms, heartbeat, CAS, rematch and ELO eligibility.
- [x] PostgreSQL parallel-session race tests: matchmaking produces one paired game and competing same-version CAS commits yield one accepted update.
- [x] Static SQL contract checks covering source migrations and sequential/concurrent runtime smoke scenarios.
- [x] Supabase Auth client integration and persistent anonymous sessions.
- [x] Connect Canvas gameplay UI to matchmaking, private rooms, RPC actions and Realtime updates.
- [ ] Reconnect/recovery and two-browser-client acceptance against a real Supabase staging project.
- [ ] Ratings and history UI.
- [x] Per-user server-side fixed-window rate limit for the `game-action` Edge Function (60 requests per 60 seconds).
- [x] Database-level rate limits for authenticated room lifecycle writes (30/minute) and rematch-offer writes (5/10 minutes).
- [ ] Add IP/device-level abuse monitoring, broader abuse telemetry and reporting tools.

## Phase 3 — platform adapters
- [x] Verify current official Yandex Games SDK documentation and implement a typed Yandex adapter with lifecycle, signed-profile handoff and ad callbacks.
- [ ] Verify current VK Bridge documentation; assess OK support separately.
- [ ] Implement VK Bridge adapter and platform-specific release builds; connect Yandex adapter to release configuration and acceptance tests.
- [ ] Verify signed platform launch assertions on the server.
- [ ] Test lifecycle events, ads, purchases, leaderboards, and invitations.

## Phase 4 — release readiness
- [x] Automated typecheck, unit tests, production builds, dependency audit and PostgreSQL migration/runtime/concurrency checks.
- [ ] Mobile performance and cross-browser testing.
- [ ] Privacy, moderation, monetization, and platform compliance review.
- [ ] Staged rollout and production monitoring.

A phase is complete only with implementation and test evidence. PostgreSQL CI does not count as a real Supabase staging deployment or two-browser-client acceptance.
