import { PauseController } from './PauseController';
import type {
  PlatformAdapter,
  PlatformIdentityAssertion,
  PlatformManagerState,
  PlatformProfile,
} from './types';

export class PlatformManager {
  readonly pauses = new PauseController();
  private profile: PlatformProfile | null = null;
  private initialized = false;

  constructor(readonly adapter: PlatformAdapter) {}

  async initialize(): Promise<PlatformManagerState> {
    if (this.initialized) return this.state;
    const profile = await this.adapter.initialize({
      pause: (reason) => this.pauses.pause(reason),
      resume: (reason) => this.pauses.resume(reason),
    });
    this.profile = profile;
    this.initialized = true;
    return this.state;
  }

  get state(): PlatformManagerState {
    return {
      name: this.adapter.name,
      profile: this.profile ? { ...this.profile } : null,
      initialized: this.initialized,
    };
  }

  /** This is an assertion to verify on the server, not a local login token. */
  async identityAssertion(): Promise<PlatformIdentityAssertion | null> {
    if (!this.initialized) throw new Error('PlatformManager is not initialized');
    return this.adapter.getIdentityAssertion();
  }

  ready(): void {
    this.adapter.ready();
  }

  gameplayStart(): void {
    this.adapter.gameplayStart();
  }

  gameplayStop(): void {
    this.adapter.gameplayStop();
  }

  async showInterstitial(): Promise<void> {
    if (!this.initialized) throw new Error('PlatformManager is not initialized');
    if (this.pauses.paused) throw new Error('Cannot open an ad while another pause is active');
    await this.adapter.showInterstitial();
  }

  async showRewarded(): Promise<boolean> {
    if (!this.initialized) throw new Error('PlatformManager is not initialized');
    if (this.pauses.paused) return false;
    return this.adapter.showRewarded();
  }

  async share(url: string): Promise<boolean> {
    if (!this.initialized) throw new Error('PlatformManager is not initialized');
    return this.adapter.share(url);
  }
}
