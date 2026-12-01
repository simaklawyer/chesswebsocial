# Platform SDK integration

SDK APIs change; every adapter must be checked against current official documentation before implementation.

## Yandex Games

The current adapter is implemented in `src/services/platform/YandexAdapter.ts`.

- Loads the platform-provided `/sdk.js` script before calling `YaGames.init()`.
- Calls `ysdk.getPlayer({ signed: true })` first and falls back to the unsigned profile only when signed-profile initialization is unavailable.
- Treats `getUniqueID()`, display name and `isAuthorized()` as profile metadata, not as the application's authenticated user identity.
- Forwards the opaque signed profile string unchanged through `getIdentityAssertion()`. A backend must verify the signature with a server-held Yandex secret before accepting the assertion. No secret is included in the client.
- Calls `LoadingAPI.ready()` when the game shell is ready and balances `GameplayAPI.start()` / `stop()`.
- Handles `game_api_pause` and `game_api_resume` using independent pause reasons.
- Wraps fullscreen and rewarded ads. A rewarded result is true only after `onRewarded` and a successful shown close callback.
- Uses the browser share sheet as a fallback; unsupported or invalid URLs return false.

Official documentation checked on 2026-12-01:
- Connection and usage: https://yandex.com/dev/games/doc/en/sdk/sdk-about
- Player data and signed profiles: https://yandex.com/dev/games/doc/en/sdk/sdk-player
- Pause and resume events: https://yandex.com/dev/games/doc/en/sdk/sdk-events
- Gameplay markup: https://yandex.com/dev/games/doc/en/sdk/sdk-game-events
- Advertising callbacks: https://yandex.ru/dev/games/doc/ru/sdk/sdk-adv

## VK Mini Apps

VK Bridge adapter is not implemented yet. Do not select `VITE_PLATFORM=vk` for a release build until the official VK Bridge integration, launch-parameter verification and ad lifecycle tests are complete.

Official project: https://github.com/VKCOM/vk-bridge

## Build targets

- `dev`: local browser adapter without external platform claims.
- `yandex`: Yandex Games adapter.
- `vk`: planned; must fail closed until the VK adapter is implemented.

## Security and policy

- A platform player ID is display metadata only; it is not a Supabase identity.
- Platform signatures and launch parameters must be verified server-side using platform-specific secrets.
- Never put a platform secret or Supabase service-role key in the browser bundle.
- Never grant a reward based only on ad open/close; require the provider's reward callback.
- Pause gameplay and audio appropriately during ads and platform focus changes.
- SDK initialization failure must not silently convert an unverified platform account into an authenticated user.
