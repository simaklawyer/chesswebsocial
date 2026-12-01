export type PlatformName = 'web' | 'yandex' | 'vk';

export type PauseReason = 'ad' | 'platform' | 'hidden' | 'manual';

export interface AdapterHooks {
  pause(reason: PauseReason): void;
  resume(reason: PauseReason): void;
}

export interface PlatformProfile {
  /** External ID is display metadata only; it is not an authenticated game user ID. */
  externalPlayerId: string | null;
  displayName: string | null;
  authorized: boolean;
}

export type PlatformIdentityAssertion =
  | { platform: 'yandex'; payload: Record<string, unknown>; signature: string }
  | { platform: 'vk'; launchParams: Record<string, string>; signature: string };

export interface PlatformAdapter {
  readonly name: PlatformName;
  initialize(hooks: AdapterHooks): Promise<PlatformProfile>;
  /** Return signed provider data for server-side verification; never trust an external ID alone. */
  getIdentityAssertion(): Promise<PlatformIdentityAssertion | null>;
  ready(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  showInterstitial(): Promise<void>;
  /** True only when the platform confirms that the rewarded-ad reward was actually earned. */
  showRewarded(): Promise<boolean>;
  share(url: string): Promise<boolean>;
  dispose?(): void;
}

export interface PlatformManagerState {
  name: PlatformName;
  profile: PlatformProfile | null;
  initialized: boolean;
}
