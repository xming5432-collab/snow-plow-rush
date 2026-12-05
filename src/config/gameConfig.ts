import type { UpgradeType, ZoneId } from '../types/index.ts';

export const MAX_UPGRADE_LEVEL = 10;
export const ICE_REQUIRED_BLADE_LEVEL = 4;
export const GOLDEN_PLOW_DURATION_SEC = 30;
export const DOUBLE_CASH_DURATION_SEC = 60;

export interface UpgradeDefinition {
  id: UpgradeType;
  label: string;
  subtitle: string;
  accentHex: string;
  accentColor: number;
  padOffset: { x: number; z: number };
  baseCost: number;
  costMultiplier: number;
}

export const UPGRADE_DEFINITIONS: Record<UpgradeType, UpgradeDefinition> = {
  blade: {
    id: 'blade',
    label: 'BLADE',
    subtitle: 'Wider Plow & Ice Power',
    accentHex: '#f59e0b',
    accentColor: 0xf59e0b,
    padOffset: { x: -1.6, z: 0 },
    baseCost: 35,
    costMultiplier: 1.56,
  },
  capacity: {
    id: 'capacity',
    label: 'CAPACITY',
    subtitle: 'Bigger Dump Bed',
    accentHex: '#0ea5e9',
    accentColor: 0x0ea5e9,
    padOffset: { x: 3.1, z: 0 },
    baseCost: 40,
    costMultiplier: 1.56,
  },
  speed: {
    id: 'speed',
    label: 'SPEED',
    subtitle: 'Faster Engine',
    accentHex: '#10b981',
    accentColor: 0x10b981,
    padOffset: { x: 7.8, z: 0 },
    baseCost: 40,
    costMultiplier: 1.54,
  },
};

export const UPGRADE_ORDER: UpgradeType[] = ['blade', 'capacity', 'speed'];

export interface ZoneDefinition {
  id: ZoneId;
  name: string;
  shortTitle: string;
  halfWidth: number;
  halfDepth: number;
  snowCols: number;
  snowRows: number;
  snowMinX: number;
  snowMaxX: number;
  snowMinZ: number;
  snowMaxZ: number;
  serviceRowZ: number;
  meltZone: {
    x: number;
    z: number;
    triggerRadius: number;
    furnaceMouth: { x: number; y: number; z: number };
  };
  playerSpawn: { x: number; z: number };
  coinsPerSnowBlock: number;
  clearBonusCoins: number;
  chestCount: number;
  chestRewardCoins: number;
  hasHardIce: boolean;
  skyTopHex: string;
  skyMidHex: string;
  brickPalette: string[];
  asphaltHex: string;
}

export const ZONE_DEFINITIONS: Record<ZoneId, ZoneDefinition> = {
  1: {
    id: 1,
    name: 'Zone 1 · Cozy Driveway',
    shortTitle: 'Cozy Driveway',
    halfWidth: 13.6,
    halfDepth: 11.6,
    snowCols: 54,
    snowRows: 38,
    snowMinX: -12.8,
    snowMaxX: 12.8,
    snowMinZ: -10.8,
    snowMaxZ: 6.2,
    serviceRowZ: 9.0,
    meltZone: {
      x: -8.6,
      z: 8.6,
      triggerRadius: 2.85,
      furnaceMouth: { x: -10.3, y: 1.15, z: 8.6 },
    },
    playerSpawn: { x: -4.8, z: 8.4 },
    coinsPerSnowBlock: 0.35,
    clearBonusCoins: 150,
    chestCount: 0,
    chestRewardCoins: 0,
    hasHardIce: false,
    skyTopHex: '#60b6ff',
    skyMidHex: '#a8dcff',
    brickPalette: ['#d87a52', '#cf6d46', '#e08b63', '#c2603c', '#dca06d'],
    asphaltHex: '#2b3342',
  },
  2: {
    id: 2,
    name: 'Zone 2 · Village Square',
    shortTitle: 'Village Square',
    halfWidth: 16.4,
    halfDepth: 13.8,
    snowCols: 62,
    snowRows: 44,
    snowMinX: -15.5,
    snowMaxX: 15.5,
    snowMinZ: -12.8,
    snowMaxZ: 8.2,
    serviceRowZ: 11.1,
    meltZone: {
      x: -10.6,
      z: 10.8,
      triggerRadius: 3.0,
      furnaceMouth: { x: -12.4, y: 1.15, z: 10.8 },
    },
    playerSpawn: { x: -5.6, z: 10.6 },
    coinsPerSnowBlock: 0.48,
    clearBonusCoins: 320,
    chestCount: 4,
    chestRewardCoins: 140,
    hasHardIce: false,
    skyTopHex: '#4ea8ff',
    skyMidHex: '#9fd8ff',
    brickPalette: ['#c97b58', '#b86846', '#d88c65', '#d49a6a', '#a85a3a'],
    asphaltHex: '#283244',
  },
  3: {
    id: 3,
    name: 'Zone 3 · Alpine Plaza',
    shortTitle: 'Alpine Plaza',
    halfWidth: 18.2,
    halfDepth: 15.0,
    snowCols: 68,
    snowRows: 48,
    snowMinX: -17.2,
    snowMaxX: 17.2,
    snowMinZ: -14.0,
    snowMaxZ: 9.4,
    serviceRowZ: 12.3,
    meltZone: {
      x: -11.8,
      z: 12.0,
      triggerRadius: 3.1,
      furnaceMouth: { x: -13.6, y: 1.15, z: 12.0 },
    },
    playerSpawn: { x: -6.0, z: 11.8 },
    coinsPerSnowBlock: 0.62,
    clearBonusCoins: 600,
    chestCount: 3,
    chestRewardCoins: 200,
    hasHardIce: true,
    skyTopHex: '#3b9eff',
    skyMidHex: '#93d5ff',
    brickPalette: ['#7c93b0', '#6b829e', '#8da4c0', '#9ab0ca', '#5c738f'],
    asphaltHex: '#222c3c',
  },
};

export const ZONE_ORDER: ZoneId[] = [1, 2, 3];

export function getUpgradeCost(type: UpgradeType, currentLevel: number): number {
  if (currentLevel >= MAX_UPGRADE_LEVEL) return 0;
  const def = UPGRADE_DEFINITIONS[type];
  const raw = def.baseCost * Math.pow(def.costMultiplier, Math.max(0, currentLevel - 1));
  return Math.round(raw / 5) * 5;
}

export function getBladeWidth(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, level));
  // 2.4m at Lv.1 up to 6.18m at Lv.10
  return Number((2.4 + (clamped - 1) * 0.42).toFixed(2));
}

export function getCargoCapacity(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, level));
  // 145 blocks at Lv.1 up to 1,120 at Lv.10
  return Math.round(145 + (clamped - 1) * 90 + Math.max(0, clamped - 3) * 24);
}

export function getTruckSpeed(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, level));
  // 8.4 m/s at Lv.1 up to 14.7 m/s at Lv.10
  return Number((8.4 + (clamped - 1) * 0.7).toFixed(2));
}

export function getTurnResponse(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, level));
  return 10.5 + (clamped - 1) * 0.85;
}
