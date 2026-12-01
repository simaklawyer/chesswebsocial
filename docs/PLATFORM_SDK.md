# Platform SDK integration

SDK APIs change; every adapter must be checked against current official documentation before implementation.

## Yandex Games

The Yandex adapter is implemented in `src/services/platform/YandexAdapter.ts` and is wired into `src/main.ts` through `VITE_PLATFORM=yandex`. The default `dev` mode uses `DevAdapter`; `VITE_PLATFORM=vk` currently shows an explicit warning and falls back to the safe web adapter.

- Loads the platform-provided `/sdk.js` script before calling `YaGames.init()`.
- Calls `ysdk.getPlayer({ signed: true })` first and falls back to the unsigned profile only when signed-profile initialization is unavailable.
- Treats `getUniqueID()`, display name and `isAuthorized()` as profile metadata, not as the application's authenticated user identity.
- Forwards the opaque signed profile string unchanged through `getIdentityAssertion()`. A backend must verify the signature with a server-held Yandex secret before accepting the assertion. No secret is included in the client.
- Calls `LoadingAPI.ready()` when the game shell is ready and balances `GameplayAPI.start()` / `stop()`.
- Handles `game_api_pause` and `game_api_resume` using independent pause reasons.
- Wraps fullscreen and rewarded ads. A rewarded result is true only after `onRewarded` and a successful shown close callback.
- Uses the browser share sheet as a fallback; unsupported or invalid URLs return false.
- The application wires SDK initialization, `LoadingAPI.ready()`, `GameplayAPI.start()/stop()`, aggregate pause reasons, local clock pausing and audio muting through `PlatformManager`. Online clocks continue to use server time while the client is paused.
- Ads are exposed through the adapter and tested with mocked SDK callbacks. No ad placement is currently triggered by the application UI, and no monetization reward is granted by a game flow yet.
- Signed profile data is returned by `getIdentityAssertion()` as unverified input. It is not connected to Supabase identity or trusted for authorization until a server-side Yandex signature verifier is implemented and tested.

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

- `dev`: default local browser adapter without external platform claims.
- `yandex`: wired Yandex Games adapter; configure `VITE_PLATFORM=yandex` and publish through Yandex Games to provide `/sdk.js`. Build with `VITE_PLATFORM=yandex npm run build:yandex`; CI builds and inspects this target independently.
- `vk`: not implemented. Selecting `VITE_PLATFORM=vk` currently logs a warning and uses the safe web adapter; do not publish this as a VK build.

## Security and policy

- A platform player ID is display metadata only; it is not a Supabase identity.
- Platform signatures and launch parameters must be verified server-side using platform-specific secrets.
- Never put a platform secret or Supabase service-role key in the browser bundle.
- Never grant a reward based only on ad open/close; require the provider's reward callback.
- Pause gameplay and audio appropriately during ads and platform focus changes.
- SDK initialization failure must not silently convert an unverified platform account into an authenticated user.
