# Roadmap

## Phase 0 — repository bootstrap
- [x] Public repository initialized.
- [x] Codex instructions and initial Vite/TypeScript scaffold.
- [ ] Import and audit the maintainer's existing project variants.
- [ ] Select the target architecture and document trade-offs.

## Phase 1 — playable core
- [ ] Chess domain tests and complete game-state handling.
- [ ] Canvas board renderer with responsive pointer/touch input.
- [ ] Move history, promotion UI, clocks, settings, sound, and accessibility.
- [ ] Bot difficulty and deterministic engine tests.

## Phase 2 — online foundation
- [ ] Authentication and player profiles.
- [ ] Server-authoritative game sessions and legal move validation.
- [ ] Matchmaking, reconnect, rematch, invitations, and anti-abuse.
- [ ] Ratings, history, and persistence.

## Phase 3 — platform adapters
- [ ] Verify current official Yandex Games SDK documentation.
- [ ] Verify current VK Bridge documentation; assess OK support separately.
- [ ] Implement isolated adapters and platform-specific builds.
- [ ] Test lifecycle events, ads, purchases, leaderboards, and invitations.

## Phase 4 — release readiness
- [ ] Automated typecheck, unit tests, and production builds.
- [ ] Mobile performance and cross-browser testing.
- [ ] Privacy, moderation, monetization, and platform compliance review.
- [ ] Staged rollout and production monitoring.

A phase is complete only with implementation and test evidence.
