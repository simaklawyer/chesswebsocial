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
  private initializationPromise: Promise<PlatformManagerState> | null = null;
  private gameplayRequested = false;
  private lifecycleGeneration = 0;

  constructor(readonly adapter: PlatformAdapter) {}

  async initialize(): Promise<PlatformManagerState> {
    if (this.initialized) return this.state;
    if (this.initializationPromise) return this.initializationPromise;

    const generation = ++this.lifecycleGeneration;
    const pending = this.adapter.initialize({
      pause: (reason) => this.pause(reason),
      resume: (reason) => this.resume(reason),
    }).then((profile) => {
      if (generation !== this.lifecycleGeneration) {
        throw new Error('PlatformManager initialization was cancelled.');
      }
      this.profile = profile;
      this.initialized = true;
      if (this.gameplayRequested && !this.pauses.paused) this.adapter.gameplayStart();
      return this.state;
    });

    this.initializationPromise = pending;
    try {
      return await pending;
    } finally {
      if (this.initializationPromise === pending) this.initializationPromise = null;
    }
  }

  pause(reason: Parameters<PauseController['pause']>[0]): void {
    const wasPaused = this.pauses.paused;
    this.pauses.pause(reason);
    if (!wasPaused && this.pauses.paused && this.gameplayRequested) this.adapter.gameplayStop();
  }

  resume(reason: Parameters<PauseController['resume']>[0]): void {
    const wasPaused = this.pauses.paused;
    this.pauses.resume(reason);
    if (wasPaused && !this.pauses.paused && this.gameplayRequested && this.initialized) {
      this.adapter.gameplayStart();
    }
  }

  dispose(): void {
    this.lifecycleGeneration++;
    this.gameplayRequested = false;
    this.adapter.gameplayStop();
    this.adapter.dispose?.();
    this.pauses.clear();
    this.profile = null;
    this.initialized = false;
    this.initializationPromise = null;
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
    this.gameplayRequested = true;
    if (this.initialized && !this.pauses.paused) this.adapter.gameplayStart();
  }

  gameplayStop(): void {
    this.gameplayRequested = false;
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
