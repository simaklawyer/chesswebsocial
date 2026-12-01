import { describe, expect, it, vi } from 'vitest';
import { DevAdapter } from '../../src/services/platform/DevAdapter';
import { PauseController } from '../../src/services/platform/PauseController';
import { PlatformManager } from '../../src/services/platform/PlatformManager';

import { YandexAdapter } from '../../src/services/platform/YandexAdapter';

function createYandexSdk(options: { signature?: string; authorized?: boolean; rejectSignedPlayer?: boolean } = {}) {
  const handlers = new Map<string, () => void>();
  let interstitialCallbacks: {
    onOpen?: () => void;
    onClose?: (wasShown: boolean) => void;
    onError?: (error: unknown) => void;
  } | undefined;
  let rewardedCallbacks: {
    onOpen?: () => void;
    onClose?: (wasShown: boolean) => void;
    onError?: (error: unknown) => void;
    onRewarded?: () => void;
  } | undefined;
  const player = {
    signature: options.signature,
    isAuthorized: vi.fn(() => options.authorized ?? true),
    getUniqueID: vi.fn(() => 'yandex-player-42'),
    getName: vi.fn(() => 'Chess Player'),
    getPhoto: vi.fn(() => 'https://example.com/avatar.png'),
  };
  const sdk = {
    getPlayer: vi.fn(async (request?: { signed?: boolean }) => {
      if (request?.signed && options.rejectSignedPlayer) throw new Error('signed profile unavailable');
      return player;
    }),
    features: {
      LoadingAPI: { ready: vi.fn() },
      GameplayAPI: { start: vi.fn(), stop: vi.fn() },
    },
    adv: {
      showFullscreenAdv: vi.fn((input: { callbacks?: typeof interstitialCallbacks }) => {
        interstitialCallbacks = input.callbacks;
      }),
      showRewardedVideo: vi.fn((input: { callbacks?: typeof rewardedCallbacks }) => {
        rewardedCallbacks = input.callbacks;
      }),
    },
    on: vi.fn((event: string, callback: () => void) => handlers.set(event, callback)),
    off: vi.fn((event: string) => handlers.delete(event)),
  };
  return {
    sdk,
    player,
    handlers,
    getInterstitialCallbacks: () => interstitialCallbacks,
    getRewardedCallbacks: () => rewardedCallbacks,
  };
}

describe('YandexAdapter', () => {
  it('initializes the SDK, reads the player profile and requests a signed profile', async () => {
    const fake = createYandexSdk({ signature: 'signed-profile-token', authorized: true });
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const hooks = { pause: vi.fn(), resume: vi.fn() };

    await expect(adapter.initialize(hooks)).resolves.toEqual({
      externalPlayerId: 'yandex-player-42',
      displayName: 'Chess Player',
      authorized: true,
    });
    expect(fake.sdk.getPlayer).toHaveBeenCalledWith({ signed: true });
    expect(fake.sdk.on).toHaveBeenCalledWith('game_api_pause', expect.any(Function));
    expect(fake.sdk.on).toHaveBeenCalledWith('game_api_resume', expect.any(Function));
  });

  it('cancels a pending player-profile initialization when disposed', async () => {
    const fake = createYandexSdk();
    let resolvePlayer!: (player: typeof fake.player) => void;
    fake.sdk.getPlayer.mockImplementation(() => new Promise((resolve) => {
      resolvePlayer = resolve;
    }));
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const pending = adapter.initialize({ pause: vi.fn(), resume: vi.fn() });

    await Promise.resolve();
    await Promise.resolve();
    expect(fake.sdk.getPlayer).toHaveBeenCalledOnce();
    adapter.dispose();
    resolvePlayer(fake.player);

    await expect(pending).rejects.toThrow('initialization was cancelled');
    await expect(adapter.getIdentityAssertion()).rejects.toThrow('not initialized');
    expect(fake.sdk.off).toHaveBeenCalledWith('game_api_pause', expect.any(Function));
    expect(fake.sdk.off).toHaveBeenCalledWith('game_api_resume', expect.any(Function));
  });

  it('forwards the signed profile unchanged but returns no assertion without a signature', async () => {
    const signed = createYandexSdk({ signature: 'opaque.signed.profile' });
    const signedAdapter = new YandexAdapter({ loadSdk: async () => signed.sdk as never });
    await signedAdapter.initialize({ pause: vi.fn(), resume: vi.fn() });
    await expect(signedAdapter.getIdentityAssertion()).resolves.toEqual({
      platform: 'yandex',
      payload: { playerId: 'yandex-player-42', authorized: true },
      signature: 'opaque.signed.profile',
    });

    const unsigned = createYandexSdk();
    const unsignedAdapter = new YandexAdapter({ loadSdk: async () => unsigned.sdk as never });
    await unsignedAdapter.initialize({ pause: vi.fn(), resume: vi.fn() });
    await expect(unsignedAdapter.getIdentityAssertion()).resolves.toBeNull();
  });

  it('falls back to profile-only mode when signed player initialization is unavailable', async () => {
    const fake = createYandexSdk({ rejectSignedPlayer: true });
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    await expect(adapter.initialize({ pause: vi.fn(), resume: vi.fn() })).resolves.toMatchObject({
      externalPlayerId: 'yandex-player-42',
      authorized: true,
    });
    expect(fake.sdk.getPlayer).toHaveBeenNthCalledWith(1, { signed: true });
    expect(fake.sdk.getPlayer).toHaveBeenNthCalledWith(2);
    await expect(adapter.getIdentityAssertion()).resolves.toBeNull();
  });

  it('forwards platform pause/resume while balancing gameplay lifecycle calls', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const manager = new PlatformManager(adapter);
    await manager.initialize();

    manager.ready();
    manager.gameplayStart();
    expect(fake.sdk.features.LoadingAPI.ready).toHaveBeenCalledOnce();
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledOnce();

    fake.handlers.get('game_api_pause')?.();
    fake.handlers.get('game_api_pause')?.();
    expect(manager.pauses.paused).toBe(true);
    expect(fake.sdk.features.GameplayAPI.stop).toHaveBeenCalledOnce();

    fake.handlers.get('game_api_resume')?.();
    fake.handlers.get('game_api_resume')?.();
    expect(manager.pauses.paused).toBe(false);
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledTimes(2);
  });

  it('pauses and resumes gameplay around fullscreen ads', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const manager = new PlatformManager(adapter);
    await manager.initialize();
    manager.gameplayStart();

    const pending = manager.showInterstitial();
    fake.getInterstitialCallbacks()?.onOpen?.();
    expect(manager.pauses.activeReasons.has('ad')).toBe(true);
    expect(fake.sdk.features.GameplayAPI.stop).toHaveBeenCalledOnce();
    fake.getInterstitialCallbacks()?.onClose?.(true);

    await expect(pending).resolves.toBeUndefined();
    expect(manager.pauses.paused).toBe(false);
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledTimes(2);
  });

  it('rejects fullscreen ads that were not shown and restores pause state after errors', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const hooks = { pause: vi.fn(), resume: vi.fn() };
    await adapter.initialize(hooks);

    const pending = adapter.showInterstitial();
    fake.getInterstitialCallbacks()?.onOpen?.();
    fake.getInterstitialCallbacks()?.onError?.(new Error('ad error'));
    await expect(pending).rejects.toThrow('Yandex Games не смог показать');
    expect(hooks.resume).toHaveBeenCalledWith('ad');
  });

  it('does not resume gameplay while a platform pause overlaps an ad pause', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    const manager = new PlatformManager(adapter);
    await manager.initialize();
    manager.gameplayStart();

    const pending = manager.showInterstitial();
    fake.getInterstitialCallbacks()?.onOpen?.();
    fake.handlers.get('game_api_pause')?.();
    expect(manager.pauses.activeReasons).toEqual(new Set(['ad', 'platform']));
    fake.getInterstitialCallbacks()?.onClose?.(true);

    await expect(pending).resolves.toBeUndefined();
    expect(manager.pauses.activeReasons).toEqual(new Set(['platform']));
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledOnce();

    fake.handlers.get('game_api_resume')?.();
    expect(manager.pauses.paused).toBe(false);
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledTimes(2);
  });

  it('serializes ad requests and rejects an interstitial while already platform-paused', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    await adapter.initialize({ pause: vi.fn(), resume: vi.fn() });

    const pending = adapter.showInterstitial();
    expect(await adapter.showRewarded()).toBe(false);
    fake.getInterstitialCallbacks()?.onClose?.(true);
    await expect(pending).resolves.toBeUndefined();

    fake.handlers.get('game_api_pause')?.();
    await expect(adapter.showInterstitial()).rejects.toThrow(/приостановлена платформой/);
    fake.handlers.get('game_api_resume')?.();
  });

  it('grants rewarded-ad success only after onRewarded and a shown close callback', async () => {
    const fake = createYandexSdk();
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never });
    await adapter.initialize({ pause: vi.fn(), resume: vi.fn() });

    const unearned = adapter.showRewarded();
    fake.getRewardedCallbacks()?.onOpen?.();
    fake.getRewardedCallbacks()?.onClose?.(true);
    await expect(unearned).resolves.toBe(false);

    const earned = adapter.showRewarded();
    fake.getRewardedCallbacks()?.onOpen?.();
    fake.getRewardedCallbacks()?.onRewarded?.();
    fake.getRewardedCallbacks()?.onClose?.(true);
    await expect(earned).resolves.toBe(true);
  });

  it('uses the share fallback only for valid HTTP(S) URLs', async () => {
    const fake = createYandexSdk();
    const share = vi.fn(async () => true);
    const adapter = new YandexAdapter({ loadSdk: async () => fake.sdk as never, share });
    await adapter.initialize({ pause: vi.fn(), resume: vi.fn() });

    await expect(adapter.share('javascript:alert(1)')).resolves.toBe(false);
    await expect(adapter.share('https://example.com/game')).resolves.toBe(true);
    expect(share).toHaveBeenCalledOnce();
  });
});

describe('PauseController', () => {
  it('keeps the game paused until every independent reason has resumed', () => {
    const pauses = new PauseController();
    const listener = vi.fn();
    pauses.subscribe(listener);
    pauses.pause('hidden');
    pauses.pause('ad');
    pauses.resume('ad');
    expect(pauses.paused).toBe(true);
    expect([...pauses.activeReasons]).toEqual(['hidden']);
    pauses.resume('hidden');
    expect(pauses.paused).toBe(false);
    expect(listener).toHaveBeenLastCalledWith(false, new Set());
  });

  it('is idempotent and can clear all reasons', () => {
    const pauses = new PauseController();
    const listener = vi.fn();
    pauses.subscribe(listener);
    pauses.pause('manual');
    pauses.pause('manual');
    expect(listener).toHaveBeenCalledTimes(2);
    pauses.clear();
    expect(pauses.paused).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('PlatformManager and DevAdapter', () => {
  it('deduplicates concurrent platform initialization', async () => {
    const fake = createYandexSdk();
    let releaseSdk!: (sdk: typeof fake.sdk) => void;
    const loadSdk = vi.fn(() => new Promise<typeof fake.sdk>((resolve) => {
      releaseSdk = resolve;
    }));
    const manager = new PlatformManager(new YandexAdapter({ loadSdk: loadSdk as never }));

    const first = manager.initialize();
    const second = manager.initialize();
    expect(loadSdk).toHaveBeenCalledOnce();
    releaseSdk(fake.sdk);
    const [firstState, secondState] = await Promise.all([first, second]);
    expect(firstState).toEqual(secondState);
    expect(fake.sdk.getPlayer).toHaveBeenCalledOnce();
  });

  it('does not restore initialized state when disposed during adapter initialization', async () => {
    const adapter = new DevAdapter();
    let resolveProfile!: (profile: Awaited<ReturnType<DevAdapter['initialize']>>) => void;
    vi.spyOn(adapter, 'initialize').mockImplementation(() => new Promise((resolve) => {
      resolveProfile = resolve;
    }));
    const manager = new PlatformManager(adapter);
    const pending = manager.initialize();

    manager.dispose();
    resolveProfile({ externalPlayerId: 'stale-player', displayName: 'Stale', authorized: true });

    await expect(pending).rejects.toThrow('initialization was cancelled');
    expect(manager.state.initialized).toBe(false);
    expect(manager.state.profile).toBeNull();
  });

  it('does not start gameplay until requested and waits for startup pauses to clear', async () => {
    const fake = createYandexSdk();
    const manager = new PlatformManager(new YandexAdapter({ loadSdk: async () => fake.sdk as never }));
    await manager.initialize();

    manager.pause('hidden');
    manager.gameplayStart();
    expect(fake.sdk.features.GameplayAPI.start).not.toHaveBeenCalled();

    manager.resume('hidden');
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledOnce();
  });

  it('disposes Yandex event handlers when the manager is disposed', async () => {
    const fake = createYandexSdk();
    const manager = new PlatformManager(new YandexAdapter({ loadSdk: async () => fake.sdk as never }));
    await manager.initialize();
    manager.gameplayStart();
    manager.dispose();

    expect(fake.sdk.off).toHaveBeenCalledWith('game_api_pause', expect.any(Function));
    expect(fake.sdk.off).toHaveBeenCalledWith('game_api_resume', expect.any(Function));
    expect(manager.state.initialized).toBe(false);
  });

  it('coordinates lifecycle calls with independent manager pause reasons', async () => {
    const fake = createYandexSdk();
    const manager = new PlatformManager(new YandexAdapter({ loadSdk: async () => fake.sdk as never }));
    await manager.initialize();
    manager.gameplayStart();
    manager.pause('hidden');
    manager.pause('ad');
    manager.resume('ad');
    expect(manager.pauses.paused).toBe(true);
    expect(fake.sdk.features.GameplayAPI.stop).toHaveBeenCalledOnce();
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledOnce();
    manager.resume('hidden');
    expect(manager.pauses.paused).toBe(false);
    expect(fake.sdk.features.GameplayAPI.start).toHaveBeenCalledTimes(2);
  });

  it('initializes without claiming external identity or login', async () => {
    const manager = new PlatformManager(new DevAdapter());
    const state = await manager.initialize();
    expect(state).toMatchObject({
      name: 'web',
      initialized: true,
      profile: { externalPlayerId: null, displayName: 'Локальный игрок', authorized: false },
    });
    expect(await manager.identityAssertion()).toBeNull();
    expect((await manager.initialize()).initialized).toBe(true);
  });

  it('does not simulate a rewarded-ad success or payment capability', async () => {
    const adapter = new DevAdapter();
    const manager = new PlatformManager(adapter);
    await manager.initialize();
    expect(await manager.showRewarded()).toBe(false);
    expect(await manager.share('javascript:alert(1)')).toBe(false);
  });

  it('keeps pause reasons independent while receiving adapter lifecycle hooks', async () => {
    const adapter = new DevAdapter();
    const manager = new PlatformManager(adapter);
    await manager.initialize();
    adapter.simulatePlatformPause(true);
    manager.pauses.pause('hidden');
    adapter.simulatePlatformPause(false);
    expect(manager.pauses.paused).toBe(true);
    expect([...manager.pauses.activeReasons]).toEqual(['hidden']);
  });

  it('prevents an interstitial from opening while the game is already paused', async () => {
    const adapter = new DevAdapter();
    const manager = new PlatformManager(adapter);
    await manager.initialize();
    manager.pauses.pause('hidden');
    await expect(manager.showInterstitial()).rejects.toThrow(/another pause/);
  });

  it('requires initialization before identity, ads or sharing operations', async () => {
    const manager = new PlatformManager(new DevAdapter());
    await expect(manager.identityAssertion()).rejects.toThrow(/not initialized/);
    await expect(manager.showInterstitial()).rejects.toThrow(/not initialized/);
    await expect(manager.showRewarded()).rejects.toThrow(/not initialized/);
    await expect(manager.share('https://example.com')).rejects.toThrow(/not initialized/);
  });
});
