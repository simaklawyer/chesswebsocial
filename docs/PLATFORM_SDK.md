# Platform SDK integration

Platform SDK APIs change. Verify every method and lifecycle requirement against current official documentation before implementation.

## Planned adapter contract
The core application should depend on a typed platform-neutral interface for SDK initialization, player identity, authorization, interstitial and rewarded ads, purchases, leaderboards, invitations, deep links, and pause/resume lifecycle.

## Planned build targets
- dev: local browser development without platform SDKs.
- yandex: Yandex Games adapter.
- vk: VK Play / VK Mini Apps adapter as appropriate to the target distribution.
- OK support requires a separate compatibility and distribution assessment; do not assume VK APIs are interchangeable.

## Security and policy
- Never trust client-side purchase success without platform/server verification.
- Pause gameplay and audio appropriately during ads and when the page is hidden.
- Handle SDK initialization failure gracefully.
- Do not claim moderation approval is guaranteed.
