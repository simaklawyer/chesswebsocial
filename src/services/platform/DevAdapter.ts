import type { AdapterHooks, PlatformAdapter, PlatformIdentityAssertion, PlatformProfile } from './types';

/** Safe local adapter: no fake payment, no fake rewarded-ad success, no identity claim. */
export class DevAdapter implements PlatformAdapter {
  readonly name = 'web' as const;
  private hooks: AdapterHooks | null = null;

  async initialize(hooks: AdapterHooks): Promise<PlatformProfile> {
    this.hooks = hooks;
    return { externalPlayerId: null, displayName: 'Локальный игрок', authorized: false };
  }

  async getIdentityAssertion(): Promise<PlatformIdentityAssertion | null> {
    return null;
  }

  ready(): void {
    // Standalone web build has no platform loading API.
  }

  gameplayStart(): void {
    // No platform lifecycle API is required in standalone mode.
  }

  gameplayStop(): void {
    // No platform lifecycle API is required in standalone mode.
  }

  async showInterstitial(): Promise<void> {
    // Ads are not configured in development mode.
  }

  async showRewarded(): Promise<boolean> {
    // Never grant a reward when there was no verified ad session.
    return false;
  }

  async share(url: string): Promise<boolean> {
    if (!/^https?:\/\//i.test(url)) return false;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ url });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  dispose(): void {
    this.hooks = null;
  }

  /** Exposed for tests of nested pause reasons; production adapters call hooks from SDK callbacks. */
  simulatePlatformPause(paused: boolean): void {
    if (paused) this.hooks?.pause('platform');
    else this.hooks?.resume('platform');
  }
}
