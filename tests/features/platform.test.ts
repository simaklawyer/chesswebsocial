import { describe, expect, it, vi } from 'vitest';
import { DevAdapter } from '../../src/services/platform/DevAdapter';
import { PauseController } from '../../src/services/platform/PauseController';
import { PlatformManager } from '../../src/services/platform/PlatformManager';
import type { AdapterHooks, PlatformAdapter, PlatformProfile } from '../../src/services/platform/types';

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
