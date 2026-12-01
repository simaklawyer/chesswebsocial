import type {
  AdapterHooks,
  PlatformAdapter,
  PlatformIdentityAssertion,
  PlatformProfile,
} from './types';

type YandexPauseEvent = 'game_api_pause' | 'game_api_resume';

interface YandexPlayer {
  isAuthorized(): boolean;
  getUniqueID(): string;
  getName(): string;
  getPhoto(size: 'small' | 'medium' | 'large'): string;
  signature?: string;
}

interface YandexAdCallbacks {
  onOpen?: () => void;
  onClose?: (wasShown: boolean) => void;
  onError?: (error: unknown) => void;
  onRewarded?: () => void;
}

interface YandexSdk {
  getPlayer(options?: { signed?: boolean }): Promise<YandexPlayer>;
  features?: {
    LoadingAPI?: { ready(): void };
    GameplayAPI?: { start(): void; stop(): void };
  };
  adv?: {
    showFullscreenAdv(options?: { callbacks?: YandexAdCallbacks }): void;
    showRewardedVideo(options?: { callbacks?: YandexAdCallbacks }): void;
  };
  on(event: YandexPauseEvent, callback: () => void): void;
  off(event: YandexPauseEvent, callback: () => void): void;
}

interface YaGamesGlobal {
  init(): Promise<YandexSdk>;
}

interface YandexWindow extends Window {
  YaGames?: YaGamesGlobal;
}

export interface YandexAdapterOptions {
  /** Injection point for tests; production uses the platform's /sdk.js loader. */
  loadSdk?: () => Promise<YandexSdk>;
  share?: (url: string) => Promise<boolean>;
}

async function loadYandexSdk(): Promise<YandexSdk> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Yandex Games SDK доступен только в браузере платформы.');
  }

  const host = window as YandexWindow;
  if (!host.YaGames) {
    await new Promise<void>((resolve, reject) => {
      const current = document.querySelector<HTMLScriptElement>('script[data-yandex-games-sdk]');
      if (current) {
        current.addEventListener('load', () => resolve(), { once: true });
        current.addEventListener('error', () => reject(new Error('Не удалось загрузить Yandex Games SDK.')), { once: true });
        if (host.YaGames) resolve();
        return;
      }

      const script = document.createElement('script');
      script.src = '/sdk.js';
      script.async = true;
      script.dataset.yandexGamesSdk = 'true';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Не удалось загрузить Yandex Games SDK по адресу /sdk.js.'));
      document.head.append(script);
    });
  }

  if (!host.YaGames) {
    throw new Error('Yandex Games SDK загрузился, но YaGames.init() недоступен.');
  }
  return host.YaGames.init();
}

async function shareUrl(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ url: parsed.toString() });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Yandex Games adapter.
 *
 * The external player ID is presentation metadata only. The optional signed
 * profile is forwarded unchanged so a trusted server can verify it with the
 * platform secret. This adapter does not treat the browser profile as login.
 */
export class YandexAdapter implements PlatformAdapter {
  readonly name = 'yandex' as const;

  private readonly loadSdk: () => Promise<YandexSdk>;
  private readonly shareUrl: (url: string) => Promise<boolean>;
  private sdk: YandexSdk | null = null;
  private hooks: AdapterHooks | null = null;
  private profile: PlatformProfile | null = null;
  private signedProfile: string | null = null;
  private platformPaused = false;
  private gameplayActive = false;
  private adPauseActive = false;
  private adRequestPending = false;
  private disposed = false;
  private lifecycleGeneration = 0;

  private readonly handlePlatformPause = (): void => {
    if (this.platformPaused) return;
    this.platformPaused = true;
    this.hooks?.pause('platform');
  };

  private readonly handlePlatformResume = (): void => {
    if (!this.platformPaused) return;
    this.platformPaused = false;
    this.hooks?.resume('platform');
  };

  constructor(options: YandexAdapterOptions = {}) {
    this.loadSdk = options.loadSdk ?? loadYandexSdk;
    this.shareUrl = options.share ?? shareUrl;
  }

  async initialize(hooks: AdapterHooks): Promise<PlatformProfile> {
    if (this.profile) return { ...this.profile };

    const generation = ++this.lifecycleGeneration;
    this.disposed = false;
    this.hooks = hooks;
    const sdk = await this.loadSdk();
    if (this.disposed || generation !== this.lifecycleGeneration) {
      throw new Error('YandexAdapter initialization was cancelled.');
    }

    this.sdk = sdk;
    // Subscribe before the asynchronous player-profile request: startup ads can
    // pause the game while getPlayer() is still resolving.
    sdk.on('game_api_pause', this.handlePlatformPause);
    sdk.on('game_api_resume', this.handlePlatformResume);

    let player: YandexPlayer;
    try {
      try {
        player = await sdk.getPlayer({ signed: true });
      } catch {
        // Profile display can work even when the project has no signing setup yet.
        player = await sdk.getPlayer();
      }
      if (this.disposed || generation !== this.lifecycleGeneration) {
        throw new Error('YandexAdapter initialization was cancelled.');
      }
    } catch (error) {
      sdk.off('game_api_pause', this.handlePlatformPause);
      sdk.off('game_api_resume', this.handlePlatformResume);
      if (generation === this.lifecycleGeneration && this.sdk === sdk) {
        this.sdk = null;
        this.hooks = null;
        this.platformPaused = false;
      }
      throw error;
    }

    this.signedProfile = typeof player.signature === 'string' && player.signature.length > 0
      ? player.signature
      : null;

    let externalPlayerId: string | null = null;
    let displayName: string | null = null;
    let authorized = false;
    try {
      externalPlayerId = player.getUniqueID() || null;
      displayName = player.getName() || null;
      authorized = player.isAuthorized();
    } catch {
      // Restrictive profile settings may hide some profile fields.
    }

    this.profile = { externalPlayerId, displayName, authorized };
    return { ...this.profile };
  }

  async getIdentityAssertion(): Promise<PlatformIdentityAssertion | null> {
    if (!this.sdk || !this.profile) throw new Error('YandexAdapter is not initialized');
    if (!this.signedProfile) return null;

    return {
      platform: 'yandex',
      payload: {
        playerId: this.profile.externalPlayerId,
        authorized: this.profile.authorized,
      },
      signature: this.signedProfile,
    };
  }

  ready(): void {
    this.sdk?.features?.LoadingAPI?.ready();
  }

  gameplayStart(): void {
    if (!this.sdk || this.disposed || this.platformPaused || this.adPauseActive || this.gameplayActive) return;
    const start = this.sdk.features?.GameplayAPI?.start;
    if (typeof start !== 'function') return;
    start.call(this.sdk.features?.GameplayAPI);
    this.gameplayActive = true;
  }

  gameplayStop(): void {
    if (!this.sdk || !this.gameplayActive) return;
    this.sdk.features?.GameplayAPI?.stop?.();
    this.gameplayActive = false;
  }

  async showInterstitial(): Promise<void> {
    const ads = this.sdk?.adv;
    if (!ads) throw new Error('Полноэкранная реклама недоступна в Yandex Games SDK.');
    if (this.platformPaused) throw new Error('Нельзя открыть рекламу, пока игра приостановлена платформой.');
    if (this.adRequestPending) throw new Error('Рекламный запрос уже выполняется.');

    this.adRequestPending = true;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let opened = false;

      const cleanup = (): void => {
        if (!opened || !this.adPauseActive) return;
        this.adPauseActive = false;
        this.hooks?.resume('ad');
      };
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        this.adRequestPending = false;
        if (error) reject(error);
        else resolve();
      };

      try {
        ads.showFullscreenAdv({
          callbacks: {
            onOpen: () => {
              if (settled || opened) return;
              opened = true;
              this.adPauseActive = true;
              this.hooks?.pause('ad');
            },
            onClose: (wasShown) => {
              finish(wasShown ? undefined : new Error('Рекламный блок не был показан.'));
            },
            onError: () => finish(new Error('Yandex Games не смог показать полноэкранную рекламу.')),
          },
        });
      } catch {
        finish(new Error('Ошибка вызова полноэкранной рекламы Yandex Games.'));
      }
    });
  }

  async showRewarded(): Promise<boolean> {
    const ads = this.sdk?.adv;
    if (!ads || this.platformPaused || this.adRequestPending) return false;

    this.adRequestPending = true;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let opened = false;
      let rewarded = false;

      const cleanup = (): void => {
        if (!opened || !this.adPauseActive) return;
        this.adPauseActive = false;
        this.hooks?.resume('ad');
      };
      const finish = (result: boolean): void => {
        if (settled) return;
        settled = true;
        cleanup();
        this.adRequestPending = false;
        resolve(result);
      };

      try {
        ads.showRewardedVideo({
          callbacks: {
            onOpen: () => {
              if (settled || opened) return;
              opened = true;
              this.adPauseActive = true;
              this.hooks?.pause('ad');
            },
            onRewarded: () => {
              if (!settled) rewarded = true;
            },
            onClose: (wasShown) => finish(wasShown && rewarded),
            onError: () => finish(false),
          },
        });
      } catch {
        finish(false);
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lifecycleGeneration++;

    const sdk = this.sdk;
    sdk?.off('game_api_pause', this.handlePlatformPause);
    sdk?.off('game_api_resume', this.handlePlatformResume);
    this.gameplayStop();

    if (this.adPauseActive) {
      this.adPauseActive = false;
      this.hooks?.resume('ad');
    }
    if (this.platformPaused) {
      this.platformPaused = false;
      this.hooks?.resume('platform');
    }

    this.sdk = null;
    this.hooks = null;
    this.profile = null;
    this.signedProfile = null;
    this.adRequestPending = false;
  }

  async share(url: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return this.shareUrl(parsed.toString());
  }
}
