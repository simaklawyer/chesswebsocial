# Architecture — initial direction

This document records constraints and candidate boundaries, not a final technology decision. It will be revised after the maintainer supplies existing project variants.

## Client
- Vite + TypeScript.
- HTML5 Canvas is the intended board renderer. The current bootstrap board uses DOM buttons temporarily as a playable rules smoke test; it is not the final renderer.
- chess.js is the client-side rules implementation.
- Separate UI, application state, chess domain, transport, persistence, and platform integration.

## Chess domain
- Model game state transitions explicitly.
- Cover promotion, castling, en passant, check, checkmate, stalemate, repetition, fifty-move rule, and insufficient material.
- Keep clocks deterministic and testable. Online clock authority belongs on the server.

## Online play
Candidate progression:
1. Local play and bot mode with a clean domain boundary.
2. Authenticated matchmaking and server-authoritative game sessions.
3. Reconnect, rematch, invitations, anti-abuse, ratings, and persistence.

Supabase Realtime may fit an early prototype. A dedicated WebSocket service with PostgreSQL and Redis may be more appropriate at scale. Decide after reviewing the supplied variants, cost constraints, expected concurrency, and operational requirements.

## Platform bridge
Define a typed platform-neutral interface for initialization, player identity, ads, purchases, leaderboards, and invitations. Keep SDK imports out of the chess domain. Build-time platform selection must not break local development.

## Trust boundaries
The server owns move validation for online games, clocks, outcomes, ratings, matchmaking, and purchase verification. Browser input and client storage are untrusted.
