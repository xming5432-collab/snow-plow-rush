export type UpgradeType = 'blade' | 'capacity' | 'speed';

export type ZoneId = 1 | 2 | 3;

export interface UpgradeLevels {
  blade: number;
  capacity: number;
  speed: number;
}

export interface GameSaveData {
  version: number;
  coins: number;
  highScore: number;
  totalSnowCleared: number;
  zonesCleared: number;
  unlockedZones: number; // 1..3
  currentZone: ZoneId;
  sessionsPlayed: number;
  lastSavedAt: number;
  upgrades: UpgradeLevels;
}

export interface MovementInput {
  x: number;
  z: number;
}
