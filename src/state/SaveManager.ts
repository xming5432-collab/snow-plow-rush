import { MAX_UPGRADE_LEVEL } from '../config/gameConfig.ts';
import { platformSDK, type PlatformSDK } from '../systems/PlatformSDK.ts';
import type { GameSaveData, UpgradeLevels, ZoneId } from '../types/index.ts';

export const SAVE_STORAGE_KEY = 'snow_plow_rush_save_v1';
export const SAVE_VERSION = 2;

let memoryFallbackStore: string | null = null;

function getSafeStorage(): Storage | null {
  try {
    const g = globalThis as { localStorage?: Storage; window?: { localStorage?: Storage } };
    if (g.localStorage && typeof g.localStorage.getItem === 'function') {
      return g.localStorage;
    }
    if (g.window?.localStorage && typeof g.window.localStorage.getItem === 'function') {
      return g.window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function getDefaultUpgrades(): UpgradeLevels {
  return {
    blade: 1,
    capacity: 1,
    speed: 1,
  };
}

export function getDefaultSaveData(): GameSaveData {
  return {
    version: SAVE_VERSION,
    coins: 0,
    highScore: 0,
    totalSnowCleared: 0,
    zonesCleared: 0,
    unlockedZones: 1,
    currentZone: 1,
    sessionsPlayed: 0,
    lastSavedAt: 0,
    upgrades: getDefaultUpgrades(),
  };
}

function asNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function asUpgradeLevel(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(MAX_UPGRADE_LEVEL, Math.floor(value)));
}

function asZoneCount(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(3, Math.floor(value)));
}

function sanitizeSaveData(raw: unknown): GameSaveData {
  const def = getDefaultSaveData();
  if (!raw || typeof raw !== 'object') {
    return def;
  }
  const obj = raw as Record<string, unknown>;
  const rawUpgrades =
    obj.upgrades && typeof obj.upgrades === 'object'
      ? (obj.upgrades as Record<string, unknown>)
      : {};

  const unlockedZones = asZoneCount(obj.unlockedZones, def.unlockedZones);
  const rawCurrent = asZoneCount(obj.currentZone, def.currentZone);
  const currentZone = Math.min(rawCurrent, unlockedZones) as ZoneId;

  return {
    version: SAVE_VERSION,
    coins: asNonNegInt(obj.coins, def.coins),
    highScore: asNonNegInt(obj.highScore, def.highScore),
    totalSnowCleared: asNonNegInt(obj.totalSnowCleared, def.totalSnowCleared),
    zonesCleared: asNonNegInt(obj.zonesCleared, def.zonesCleared),
    unlockedZones,
    currentZone,
    sessionsPlayed: asNonNegInt(obj.sessionsPlayed, def.sessionsPlayed),
    lastSavedAt: asNonNegInt(obj.lastSavedAt, def.lastSavedAt),
    upgrades: {
      blade: asUpgradeLevel(rawUpgrades.blade, def.upgrades.blade),
      capacity: asUpgradeLevel(rawUpgrades.capacity, def.upgrades.capacity),
      speed: asUpgradeLevel(rawUpgrades.speed, def.upgrades.speed),
    },
  };
}

export function loadSaveData(sdk: PlatformSDK = platformSDK): GameSaveData {
  const storage = getSafeStorage();
  try {
    // 1) Prefer CrazyGames Data Module cloud save when available
    const cloudRead = sdk.dataGetItem(SAVE_STORAGE_KEY);
    if (cloudRead.fromCloud && cloudRead.value) {
      const parsedCloud: unknown = JSON.parse(cloudRead.value);
      const sanitizedCloud = sanitizeSaveData(parsedCloud);
      const serializedCloud = JSON.stringify(sanitizedCloud);
      // Mirror cloud copy to localStorage as local fallback
      try {
        if (storage) storage.setItem(SAVE_STORAGE_KEY, serializedCloud);
        else memoryFallbackStore = serializedCloud;
      } catch {
        memoryFallbackStore = serializedCloud;
      }
      return sanitizedCloud;
    }

    // 2) Fallback to localStorage (or in-memory store) and backfill cloud if SDK Data Module is active
    const rawJson = storage ? storage.getItem(SAVE_STORAGE_KEY) : memoryFallbackStore;
    if (!rawJson) {
      return getDefaultSaveData();
    }
    const parsed: unknown = JSON.parse(rawJson);
    const sanitized = sanitizeSaveData(parsed);
    const serialized = JSON.stringify(sanitized);
    if (sdk.hasCloudData()) {
      sdk.dataSetItem(SAVE_STORAGE_KEY, serialized);
    }
    return sanitized;
  } catch {
    return getDefaultSaveData();
  }
}

export function saveSaveData(data: GameSaveData, sdk: PlatformSDK = platformSDK): GameSaveData {
  const sanitized = sanitizeSaveData({ ...data, lastSavedAt: Date.now() });
  const serialized = JSON.stringify(sanitized);
  // Write to CrazyGames Cloud Data Module first when available
  sdk.dataSetItem(SAVE_STORAGE_KEY, serialized);
  // Always mirror to localStorage as fallback
  const storage = getSafeStorage();
  try {
    if (storage) {
      storage.setItem(SAVE_STORAGE_KEY, serialized);
    } else {
      memoryFallbackStore = serialized;
    }
  } catch {
    memoryFallbackStore = serialized;
  }
  return sanitized;
}

export function resetSaveData(sdk: PlatformSDK = platformSDK): GameSaveData {
  const def = getDefaultSaveData();
  const storage = getSafeStorage();
  memoryFallbackStore = null;
  sdk.dataRemoveItem(SAVE_STORAGE_KEY);
  try {
    if (storage) {
      storage.removeItem(SAVE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage removal errors in restricted environments
  }
  return def;
}
