export type AdType = 'midgame' | 'rewarded';
export type RewardedPlacement = string;

export interface CrazyGamesAdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error: unknown) => void;
}

export interface CrazyGamesGameSettings {
  muteAudio?: boolean;
  disableChat?: boolean;
}

export interface CrazyGamesDataModule {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear?: () => void;
}

export interface CrazyGamesSDKv3 {
  init: () => Promise<void>;
  environment?: string;
  ad?: {
    requestAd: (type: AdType, callbacks: CrazyGamesAdCallbacks) => void;
  };
  data?: CrazyGamesDataModule;
  game?: {
    settings?: CrazyGamesGameSettings;
    addSettingsChangeListener?: (listener: (settings: CrazyGamesGameSettings) => void) => void;
    removeSettingsChangeListener?: (listener: (settings: CrazyGamesGameSettings) => void) => void;
    gameplayStart?: () => void;
    gameplayStop?: () => void;
    happytime?: () => void;
  };
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK?: CrazyGamesSDKv3;
    };
  }
}

export interface PlatformComplianceHandlers {
  onAdStarted?: (type: AdType, placement?: string) => void;
  onAdFinished?: (type: AdType, placement?: string) => void;
  onAdError?: (type: AdType, error: unknown, placement?: string) => void;
  onPlatformMuteChanged?: (muteAudio: boolean) => void;
}

export interface MockAdConfig {
  outcome: 'reward' | 'error';
  delayMs: number;
  midgameCooldownMs: number;
}

const DEFAULT_MIDGAME_COOLDOWN_MS = 3 * 60 * 1000; // 3 minutes

export class PlatformSDK {
  private sdk: CrazyGamesSDKv3 | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private isCrazyGamesEnv = false;
  private settingsListenerBound = false;
  private platformMuted = false;
  private gameplayActive = false;
  private adInProgress = false;
  private lastMidgameAdAt = 0;
  private lastHappytimeAt = 0;

  private handlers: PlatformComplianceHandlers = {};
  private mockConfig: MockAdConfig = {
    outcome: 'reward',
    delayMs: typeof window === 'undefined' ? 0 : 120,
    midgameCooldownMs: DEFAULT_MIDGAME_COOLDOWN_MS,
  };

  private readonly settingsChangeListener = (settings: CrazyGamesGameSettings): void => {
    if (typeof settings?.muteAudio === 'boolean') {
      this.platformMuted = settings.muteAudio;
      try {
        this.handlers.onPlatformMuteChanged?.(this.platformMuted);
      } catch {
        // ignore listener errors
      }
    }
  };

  // Telemetry counters useful for verification & unit tests
  public stats = {
    gameplayStartCount: 0,
    gameplayStopCount: 0,
    happytimeCount: 0,
    rewardedRequests: 0,
    rewardedCompleted: 0,
    midgameRequests: 0,
    midgameShown: 0,
    adErrors: 0,
    dataGetCount: 0,
    dataSetCount: 0,
    dataRemoveCount: 0,
  };

  public setComplianceHandlers(handlers: PlatformComplianceHandlers): void {
    this.handlers = handlers;
    if (this.isCrazyGamesEnv) {
      try {
        this.handlers.onPlatformMuteChanged?.(this.platformMuted);
      } catch {
        // ignore
      }
    }
  }

  public setMockConfig(partial: Partial<MockAdConfig>): void {
    this.mockConfig = { ...this.mockConfig, ...partial };
  }

  public get isCrazyGames(): boolean {
    return this.isCrazyGamesEnv;
  }

  public get isPlatformMuted(): boolean {
    return this.platformMuted;
  }

  public get isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  public get isAdPlaying(): boolean {
    return this.adInProgress;
  }

  private resolveGlobalSDK(): CrazyGamesSDKv3 | null {
    try {
      const g = globalThis as { CrazyGames?: { SDK?: CrazyGamesSDKv3 }; window?: Window };
      return g.CrazyGames?.SDK ?? g.window?.CrazyGames?.SDK ?? null;
    } catch {
      return null;
    }
  }

  private resolveDataModule(): CrazyGamesDataModule | null {
    if (this.isCrazyGamesEnv && this.sdk?.data) {
      return this.sdk.data;
    }
    const candidate = this.resolveGlobalSDK();
    if (candidate && candidate.environment && candidate.environment !== 'disabled' && candidate.data) {
      return candidate.data;
    }
    return null;
  }

  public hasCloudData(): boolean {
    return this.resolveDataModule() !== null;
  }

  public dataGetItem(key: string): { fromCloud: boolean; value: string | null } {
    const dataMod = this.resolveDataModule();
    if (!dataMod || typeof dataMod.getItem !== 'function') {
      return { fromCloud: false, value: null };
    }
    try {
      this.stats.dataGetCount++;
      return { fromCloud: true, value: dataMod.getItem(key) };
    } catch {
      return { fromCloud: false, value: null };
    }
  }

  public dataSetItem(key: string, value: string): boolean {
    const dataMod = this.resolveDataModule();
    if (!dataMod || typeof dataMod.setItem !== 'function') {
      return false;
    }
    try {
      this.stats.dataSetCount++;
      dataMod.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  public dataRemoveItem(key: string): boolean {
    const dataMod = this.resolveDataModule();
    if (!dataMod || typeof dataMod.removeItem !== 'function') {
      return false;
    }
    try {
      this.stats.dataRemoveCount++;
      dataMod.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  private async attachCandidateSDK(candidate: CrazyGamesSDKv3): Promise<void> {
    if (typeof candidate.init !== 'function') return;
    try {
      await Promise.race([
        candidate.init(),
        new Promise<void>((_, reject) => setTimeout(() => reject(new Error('SDK init timeout')), 3000)),
      ]);
      // CrazyGames SDK v3 sets environment to 'disabled' on unauthorized/external domains
      if (candidate.environment !== 'disabled') {
        this.sdk = candidate;
        this.isCrazyGamesEnv = true;

        // 1) Read initial platform muteAudio setting & subscribe to live changes
        const initialMute = Boolean(candidate.game?.settings?.muteAudio);
        this.platformMuted = initialMute;
        try {
          this.handlers.onPlatformMuteChanged?.(initialMute);
        } catch {
          // ignore
        }
        if (!this.settingsListenerBound && typeof candidate.game?.addSettingsChangeListener === 'function') {
          this.settingsListenerBound = true;
          try {
            candidate.game.addSettingsChangeListener(this.settingsChangeListener);
          } catch {
            // ignore
          }
        }

        // 2) Forward gameplayStart if the player already entered combat while SDK was initializing
        if (this.gameplayActive && !this.adInProgress) {
          this.sdk.game?.gameplayStart?.();
        }
      }
    } catch {
      this.sdk = null;
      this.isCrazyGamesEnv = false;
    }
  }

  public init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.performInit();
    return this.initPromise;
  }

  private async performInit(): Promise<void> {
    if (this.initialized) return;

    let candidate = this.resolveGlobalSDK();
    // Wait up to 2s if <script async src*="crazygames-sdk"> is still downloading and hasn't errored
    if (!candidate && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const scriptEl = document.querySelector<HTMLScriptElement>('script[src*="crazygames-sdk"]');
      if (scriptEl && scriptEl.dataset.failed !== '1') {
        for (let i = 0; i < 40 && !candidate && scriptEl.dataset.failed !== '1'; i++) {
          await new Promise((r) => setTimeout(r, 50));
          candidate = this.resolveGlobalSDK();
        }
      }
    }

    if (candidate) {
      await this.attachCandidateSDK(candidate);
    }

    this.initialized = true;
    if (this.lastMidgameAdAt === 0) {
      this.lastMidgameAdAt = Date.now() - Math.floor(this.mockConfig.midgameCooldownMs * 0.5);
    }
  }

  private async ensureSDKReady(): Promise<void> {
    if (!this.initialized) {
      await this.init();
    }
    if (!this.isCrazyGamesEnv) {
      const lateCandidate = this.resolveGlobalSDK();
      if (lateCandidate && lateCandidate.environment !== 'disabled') {
        await this.attachCandidateSDK(lateCandidate);
      }
    }
  }

  public gameplayStart(): void {
    if (this.gameplayActive || this.adInProgress) return;
    this.gameplayActive = true;
    this.stats.gameplayStartCount++;
    try {
      this.sdk?.game?.gameplayStart?.();
    } catch {
      // ignore platform errors
    }
  }

  public gameplayStop(): void {
    if (!this.gameplayActive) return;
    this.gameplayActive = false;
    this.stats.gameplayStopCount++;
    try {
      this.sdk?.game?.gameplayStop?.();
    } catch {
      // ignore platform errors
    }
  }

  public happytime(): void {
    const now = Date.now();
    if (now - this.lastHappytimeAt < 800) return;
    this.lastHappytimeAt = now;
    this.stats.happytimeCount++;
    try {
      this.sdk?.game?.happytime?.();
    } catch {
      // ignore platform errors
    }
  }

  public async requestRewardedAd(
    placement: RewardedPlacement,
    callbacks?: {
      onReward?: () => void;
      onError?: (err: unknown) => void;
    },
  ): Promise<{ rewarded: boolean; error?: unknown }> {
    if (this.adInProgress) {
      return { rewarded: false, error: 'ad_already_in_progress' };
    }
    this.stats.rewardedRequests++;
    await this.ensureSDKReady();
    return this.executeAd('rewarded', placement, callbacks?.onReward, callbacks?.onError);
  }

  public canShowMidgameAd(now = Date.now()): boolean {
    if (this.adInProgress) return false;
    return now - this.lastMidgameAdAt >= this.mockConfig.midgameCooldownMs;
  }

  public async requestMidgameAd(now = Date.now()): Promise<{ shown: boolean; skippedReason?: string }> {
    this.stats.midgameRequests++;
    if (this.adInProgress) {
      return { shown: false, skippedReason: 'busy' };
    }
    if (!this.canShowMidgameAd(now)) {
      return { shown: false, skippedReason: 'cooldown' };
    }
    await this.ensureSDKReady();
    const res = await this.executeAd('midgame', 'run_end_interstitial');
    if (res.rewarded) {
      this.lastMidgameAdAt = Date.now();
      this.stats.midgameShown++;
      return { shown: true };
    }
    return { shown: false, skippedReason: 'error' };
  }

  public resetMidgameCooldownForTest(): void {
    this.lastMidgameAdAt = 0;
  }

  private executeAd(
    type: AdType,
    placement: string,
    onSuccess?: () => void,
    onError?: (err: unknown) => void,
  ): Promise<{ rewarded: boolean; error?: unknown }> {
    this.gameplayStop();
    this.adInProgress = true;

    return new Promise((resolve) => {
      let settled = false;

      const handleStart = () => {
        try {
          this.handlers.onAdStarted?.(type, placement);
        } catch {
          // ignore
        }
      };

      const handleFinish = () => {
        if (settled) return;
        settled = true;
        this.adInProgress = false;
        if (type === 'rewarded') this.stats.rewardedCompleted++;
        try {
          this.handlers.onAdFinished?.(type, placement);
        } catch {
          // ignore
        }
        try {
          onSuccess?.();
        } catch {
          // ignore
        }
        resolve({ rewarded: true });
      };

      const handleError = (err: unknown) => {
        if (settled) return;
        settled = true;
        this.adInProgress = false;
        this.stats.adErrors++;
        try {
          this.handlers.onAdError?.(type, err, placement);
        } catch {
          // ignore
        }
        try {
          onError?.(err);
        } catch {
          // ignore
        }
        resolve({ rewarded: false, error: err });
      };

      // Strict official CrazyGames SDK v3 path — never falls back to simulated rewards on CrazyGames
      if (this.isCrazyGamesEnv) {
        if (!this.sdk?.ad?.requestAd) {
          handleError(new Error('CrazyGames SDK ad module unavailable'));
          return;
        }
        const watchdog = setTimeout(() => {
          handleError(new Error('Ad timeout'));
        }, 45_000);

        try {
          this.sdk.ad.requestAd(type, {
            adStarted: () => handleStart(),
            adFinished: () => {
              clearTimeout(watchdog);
              handleFinish();
            },
            adError: (err) => {
              clearTimeout(watchdog);
              handleError(err);
            },
          });
          return;
        } catch (err) {
          clearTimeout(watchdog);
          handleError(err);
          return;
        }
      }

      // Non-CrazyGames environment (itch.io / standalone / local dev): pass-through simulation
      handleStart();
      const finishMock = () => {
        if (this.mockConfig.outcome === 'error') {
          handleError(new Error('Simulated ad unavailable'));
        } else {
          handleFinish();
        }
      };

      if (this.mockConfig.delayMs <= 0) {
        finishMock();
      } else {
        setTimeout(finishMock, this.mockConfig.delayMs);
      }
    });
  }
}

export const platformSDK = new PlatformSDK();
