# AGENTS.md — ChessWebSocial

## Mission
Build a reliable browser-based online chess game for web and Russian game platforms. Prioritize correctness, maintainability, mobile performance, and platform-policy compliance.

## Current stage
This is a bootstrap scaffold. The maintainer will provide several existing project variants for an evidence-based audit. Do not prematurely replace the scaffold with a large implementation or assume every idea in the planning brief is approved.

## Required workflow
1. Inspect existing code and documentation before changing architecture.
2. For non-trivial work, state intended files and acceptance criteria before implementation.
3. Make focused, reviewable changes. Do not rewrite unrelated files.
4. Run npm run typecheck, npm run test, and npm run build when available.
5. Add tests for chess rules, clocks, matchmaking, persistence, and platform adapters when behavior changes.
6. Report exactly what changed, commands run, results, and remaining risks. Never claim a test passed unless it was run.

## Architecture principles
- TypeScript strict mode.
- Vite for development and production builds.
- HTML5 Canvas is the intended board renderer; keep rendering separate from chess rules and application state.
- Use chess.js as the rules authority on the client. Online games must also validate every move on the server.
- Keep platform SDKs behind a typed IPlatform / PlatformBridge boundary. Core gameplay must work without a platform SDK.
- Treat client state as untrusted. Never accept client-reported ratings, clocks, results, purchases, or opponent identity as authoritative.
- Keep network transport behind interfaces so the implementation can evolve from a managed backend to a dedicated WebSocket service.
- Keep secrets out of source control. Never commit service-role keys, signing keys, keystores, access tokens, or real environment files.
- Public client configuration is not a substitute for database Row Level Security and server-side authorization.

## Code standards
- Prefer small modules with explicit types and clear ownership.
- Avoid any; isolate unavoidable third-party typing at boundaries.
- Validate external data at runtime.
- Handle disconnects, reconnects, duplicate messages, stale messages, and timeout races explicitly.
- Use deterministic tests for chess rules and game state transitions.
- Keep accessibility and touch input in scope.

## Platform integration
- Verify current official SDK documentation before implementing Yandex Games, VK, OK, or other platform adapters.
- Do not invent SDK methods or guarantee moderation approval.
- Platform-specific builds must be isolated from development builds.

## Security
- Do not request or print secrets in chat or logs.
- Use GitHub Actions Secrets for CI credentials.
- Never expose Supabase service-role credentials to the browser.
- Design authorization and database policies before enabling public multiplayer writes.

## Definition of done
A change is done only when behavior is implemented, relevant checks are run, tests are added where appropriate, and limitations are reported.
