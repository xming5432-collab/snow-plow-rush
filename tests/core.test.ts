import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDefaultSaveData,
  loadSaveData,
  resetSaveData,
  saveSaveData,
  SAVE_STORAGE_KEY,
  SAVE_VERSION,
} from '../src/state/SaveManager.ts';
import { getBladeWidth, getCargoCapacity, getTruckSpeed, getUpgradeCost, MAX_UPGRADE_LEVEL } from '../src/config/gameConfig.ts';
import { AudioManager } from '../src/systems/AudioManager.ts';
import { PlatformSDK, type CrazyGamesGameSettings } from '../src/systems/PlatformSDK.ts';

test('SaveManager persists, sanitizes, and resets starter save data locally', () => {
  const base = resetSaveData();
  assert.equal(base.version, SAVE_VERSION);
  assert.equal(base.coins, 0);

  base.coins = 50;
  base.highScore = 1200;
  base.sessionsPlayed = 3;
  saveSaveData(base);

  const loaded = loadSaveData();
  assert.equal(loaded.version, SAVE_VERSION);
  assert.equal(loaded.coins, 50);
  assert.equal(loaded.highScore, 1200);
  assert.equal(loaded.sessionsPlayed, 3);
  assert.ok(loaded.lastSavedAt > 0);

  // Invalid negative / NaN fields are sanitized safely
  const dirty = saveSaveData({
    ...getDefaultSaveData(),
    coins: -25,
    highScore: Number.NaN,
    sessionsPlayed: 4.9,
  });
  assert.equal(dirty.coins, 0);
  assert.equal(dirty.highScore, 0);
  assert.equal(dirty.sessionsPlayed, 4);

  const cleared = resetSaveData();
  assert.equal(cleared.coins, 0);
  assert.equal(loadSaveData().coins, 0);
  assert.deepEqual(cleared.upgrades, { blade: 1, capacity: 1, speed: 1 });

  // Upgrade levels & unlocked zones are clamped cleanly
  const upgraded = saveSaveData({
    ...getDefaultSaveData(),
    coins: 120,
    totalSnowCleared: 1850,
    zonesCleared: 2,
    unlockedZones: 3,
    currentZone: 3,
    upgrades: { blade: 99, capacity: -3, speed: 4 },
  });
  assert.equal(upgraded.upgrades.blade, MAX_UPGRADE_LEVEL);
  assert.equal(upgraded.upgrades.capacity, 1);
  assert.equal(upgraded.upgrades.speed, 4);
  assert.equal(upgraded.unlockedZones, 3);
  assert.equal(upgraded.currentZone, 3);
  assert.ok(getBladeWidth(MAX_UPGRADE_LEVEL) > getBladeWidth(1));
  assert.ok(getCargoCapacity(MAX_UPGRADE_LEVEL) > getCargoCapacity(1));
  assert.ok(getTruckSpeed(MAX_UPGRADE_LEVEL) > getTruckSpeed(1));
  assert.ok(getUpgradeCost('blade', 1) > 0);
  assert.equal(getUpgradeCost('blade', MAX_UPGRADE_LEVEL), 0);
  resetSaveData();
});

test('PlatformSDK degrades safely offline, tracks lifecycle, and enforces ad pause/mute & midgame cooldown', async () => {
  const sdk = new PlatformSDK();
  sdk.setMockConfig({ outcome: 'reward', delayMs: 0, midgameCooldownMs: 180_000 });
  await sdk.init();
  assert.equal(sdk.isCrazyGames, false);

  // Idempotent gameplayStart / gameplayStop
  sdk.gameplayStart();
  sdk.gameplayStart();
  assert.equal(sdk.stats.gameplayStartCount, 1);
  assert.equal(sdk.isGameplayActive, true);

  const events: string[] = [];
  sdk.setComplianceHandlers({
    onAdStarted: (type, placement) => events.push(`start:${type}:${placement}`),
    onAdFinished: (type, placement) => events.push(`finish:${type}:${placement}`),
    onAdError: (type, _err, placement) => events.push(`error:${type}:${placement}`),
  });

  // 1) Rewarded ad stops gameplay, fires start -> finish, and delivers reward
  let rewarded = false;
  const r1 = await sdk.requestRewardedAd('demo_reward', {
    onReward: () => {
      rewarded = true;
    },
  });
  assert.equal(r1.rewarded, true);
  assert.equal(rewarded, true);
  assert.equal(sdk.isGameplayActive, false);
  assert.deepEqual(events, ['start:rewarded:demo_reward', 'finish:rewarded:demo_reward']);

  // 2) Simulated adError restores cleanly without granting reward
  sdk.setMockConfig({ outcome: 'error', delayMs: 0 });
  let errorCalled = false;
  const r2 = await sdk.requestRewardedAd('bonus_coins', {
    onError: () => {
      errorCalled = true;
    },
  });
  assert.equal(r2.rewarded, false);
  assert.equal(errorCalled, true);
  assert.equal(sdk.isAdPlaying, false);

  // 3) Midgame interstitial respects 3-minute cooldown
  sdk.setMockConfig({ outcome: 'reward', delayMs: 0, midgameCooldownMs: 180_000 });
  sdk.resetMidgameCooldownForTest();
  const m1 = await sdk.requestMidgameAd();
  assert.equal(m1.shown, true);
  const m2 = await sdk.requestMidgameAd();
  assert.equal(m2.shown, false);
  assert.equal(m2.skippedReason, 'cooldown');
});

test('PlatformSDK strictly invokes official CrazyGames SDK v3 callbacks when CrazyGames.SDK is present', async () => {
  const sdkCalls: string[] = [];
  let shouldFailNextAd = false;

  const g = globalThis as unknown as {
    CrazyGames?: {
      SDK?: {
        environment: string;
        init: () => Promise<void>;
        game: {
          gameplayStart: () => void;
          gameplayStop: () => void;
          happytime: () => void;
        };
        ad: {
          requestAd: (
            type: 'midgame' | 'rewarded',
            cbs: { adStarted?: () => void; adFinished?: () => void; adError?: (e: unknown) => void },
          ) => void;
        };
      };
    };
  };

  g.CrazyGames = {
    SDK: {
      environment: 'crazygames',
      init: async () => {
        sdkCalls.push('sdk.init');
      },
      game: {
        gameplayStart: () => sdkCalls.push('sdk.gameplayStart'),
        gameplayStop: () => sdkCalls.push('sdk.gameplayStop'),
        happytime: () => sdkCalls.push('sdk.happytime'),
      },
      ad: {
        requestAd: (type, cbs) => {
          sdkCalls.push(`sdk.requestAd:${type}`);
          cbs.adStarted?.();
          if (shouldFailNextAd) {
            cbs.adError?.({ code: 'adblock' });
          } else {
            cbs.adFinished?.();
          }
        },
      },
    },
  };

  try {
    const platform = new PlatformSDK();
    platform.setMockConfig({ outcome: 'error', delayMs: 0 });
    await platform.init();
    assert.equal(platform.isCrazyGames, true);

    platform.gameplayStart();
    platform.happytime();

    const complianceLog: string[] = [];
    platform.setComplianceHandlers({
      onAdStarted: (type) => complianceLog.push(`adStarted:${type}`),
      onAdFinished: (type) => complianceLog.push(`adFinished:${type}`),
      onAdError: (type) => complianceLog.push(`adError:${type}`),
    });

    let rewardGranted = false;
    const okRes = await platform.requestRewardedAd('demo_reward', {
      onReward: () => {
        rewardGranted = true;
      },
    });
    assert.equal(okRes.rewarded, true);
    assert.equal(rewardGranted, true);

    shouldFailNextAd = true;
    let rewardOnError = false;
    const errRes = await platform.requestRewardedAd('demo_retry', {
      onReward: () => {
        rewardOnError = true;
      },
    });
    assert.equal(errRes.rewarded, false);
    assert.equal(rewardOnError, false);

    // Synchronous "Throw SDK Error" exception inside requestAd is caught cleanly without hanging
    g.CrazyGames!.SDK!.ad.requestAd = () => {
      throw new Error('CrazyGames QA Throw SDK Error');
    };
    const thrownRes = await platform.requestRewardedAd('qa_throw_test');
    assert.equal(thrownRes.rewarded, false);
    assert.equal(platform.isAdPlaying, false);

    assert.deepEqual(sdkCalls, [
      'sdk.init',
      'sdk.gameplayStart',
      'sdk.happytime',
      'sdk.gameplayStop',
      'sdk.requestAd:rewarded',
      'sdk.requestAd:rewarded',
    ]);
    assert.deepEqual(complianceLog, [
      'adStarted:rewarded',
      'adFinished:rewarded',
      'adStarted:rewarded',
      'adError:rewarded',
      'adError:rewarded',
    ]);
  } finally {
    delete g.CrazyGames;
  }
});

test('CrazyGames Data Module cloud save priority + localStorage fallback and platform muteAudio listener', async () => {
  const cloudStore = new Map<string, string>();
  let settingsListener: ((s: CrazyGamesGameSettings) => void) | null = null;

  const g = globalThis as unknown as {
    CrazyGames?: {
      SDK?: {
        environment: string;
        init: () => Promise<void>;
        data: {
          getItem: (k: string) => string | null;
          setItem: (k: string, v: string) => void;
          removeItem: (k: string) => void;
        };
        game: {
          settings: CrazyGamesGameSettings;
          addSettingsChangeListener: (cb: (s: CrazyGamesGameSettings) => void) => void;
        };
      };
    };
  };

  g.CrazyGames = {
    SDK: {
      environment: 'crazygames',
      init: async () => {},
      data: {
        getItem: (k) => cloudStore.get(k) ?? null,
        setItem: (k, v) => {
          cloudStore.set(k, v);
        },
        removeItem: (k) => {
          cloudStore.delete(k);
        },
      },
      game: {
        settings: { muteAudio: true },
        addSettingsChangeListener: (cb) => {
          settingsListener = cb;
        },
      },
    },
  };

  try {
    const audio = AudioManager.getInstance();
    audio.setVolume(0.75);
    audio.setMuted(false);

    const platform = new PlatformSDK();
    platform.setComplianceHandlers({
      onPlatformMuteChanged: (mute) => audio.setPlatformMuted(mute),
    });
    await platform.init();

    // 1) Initial settings.muteAudio = true mutes globally without altering player's saved volume/muted
    assert.equal(platform.isPlatformMuted, true);
    assert.equal(audio.isPlatformMuted(), true);
    assert.equal(audio.getSnapshot().effectiveMuted, true);
    assert.equal(audio.getVolume(), 0.75);
    assert.equal(audio.isMuted(), false);

    // 2) Live addSettingsChangeListener updates platform mute dynamically
    assert.ok(settingsListener !== null);
    (settingsListener as (s: CrazyGamesGameSettings) => void)({ muteAudio: false });
    assert.equal(platform.isPlatformMuted, false);
    assert.equal(audio.isPlatformMuted(), false);
    assert.equal(audio.getSnapshot().effectiveMuted, false);
    assert.equal(audio.getVolume(), 0.75);

    // 3) SaveManager writes to CrazyGames SDK.data AND reads cloud data with priority
    const base = resetSaveData(platform);
    base.coins = 250;
    base.highScore = 880;
    saveSaveData(base, platform);

    assert.equal(platform.stats.dataSetCount >= 1, true);
    assert.ok(cloudStore.has(SAVE_STORAGE_KEY));

    // Modify cloud copy directly to confirm loadSaveData prioritizes SDK.data over local fallback
    const cloudEdited = JSON.parse(cloudStore.get(SAVE_STORAGE_KEY)!) as typeof base;
    cloudEdited.coins = 999;
    cloudStore.set(SAVE_STORAGE_KEY, JSON.stringify(cloudEdited));

    const loadedFromCloud = loadSaveData(platform);
    assert.equal(loadedFromCloud.coins, 999);
    assert.equal(loadedFromCloud.highScore, 880);

    // 4) Non-CrazyGames SDK instance automatically falls back to pure local store
    delete g.CrazyGames;
    const standalone = new PlatformSDK();
    await standalone.init();
    assert.equal(standalone.hasCloudData(), false);
    const loadedLocalFallback = loadSaveData(standalone);
    assert.equal(loadedLocalFallback.coins, 999);
  } finally {
    delete g.CrazyGames;
    AudioManager.getInstance().setPlatformMuted(false);
  }
});
