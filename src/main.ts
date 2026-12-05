import * as THREE from 'three';
import './ui/styles.css';
import {
  DOUBLE_CASH_DURATION_SEC,
  getCargoCapacity,
  getUpgradeCost,
  GOLDEN_PLOW_DURATION_SEC,
  ICE_REQUIRED_BLADE_LEVEL,
  MAX_UPGRADE_LEVEL,
  UPGRADE_DEFINITIONS,
  ZONE_DEFINITIONS,
  ZONE_ORDER,
} from './config/gameConfig.ts';
import { PlowTruck } from './entities/PlowTruck.ts';
import { loadSaveData, resetSaveData, saveSaveData } from './state/SaveManager.ts';
import { AudioManager, type AudioSettingsSnapshot } from './systems/AudioManager.ts';
import { platformSDK } from './systems/PlatformSDK.ts';
import type { GameSaveData, UpgradeType, ZoneId } from './types/index.ts';
import { TouchControls } from './ui/TouchControls.ts';
import { EffectsSystem } from './world/EffectsSystem.ts';
import { InteractiveZones } from './world/InteractiveZones.ts';
import { SnowField } from './world/SnowField.ts';
import { WinterEnvironment } from './world/WinterEnvironment.ts';

interface FloatingCoinText {
  el: HTMLDivElement;
  worldX: number;
  worldY: number;
  worldZ: number;
  age: number;
  life: number;
  offsetX: number;
}

class SnowPlowRushApp {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly audio = AudioManager.getInstance();
  private readonly platform = platformSDK;
  private readonly touchControls: TouchControls;

  private readonly environment: WinterEnvironment;
  private readonly snowField: SnowField;
  private readonly effects: EffectsSystem;
  private readonly zones: InteractiveZones;
  private readonly truck = new PlowTruck();

  private readonly camBaseOffset = new THREE.Vector3(0, 16.5, 15.8);
  private readonly camTargetPos = new THREE.Vector3();
  private readonly camLookTarget = new THREE.Vector3();
  private readonly camSmoothedLook = new THREE.Vector3(0, 0.5, 4);
  private readonly projVec = new THREE.Vector3();

  private readonly keysDown = new Set<string>();
  private saveData: GameSaveData = loadSaveData(this.platform);
  private activeZoneId: ZoneId = 1;

  private running = false;
  private hasStartedOnce = false;
  private adPlaying = false;
  private zoneCompleteAwarded = false;
  private wasFullAlerted = false;
  private lastIceHintAt = 0;

  // Rewarded Boost timers
  private goldenPlowRemaining = 0;
  private doubleCashRemaining = 0;

  // Live cargo & coin state
  private currentSnow = 0;
  private maxCapacity = getCargoCapacity(1);
  private displayedCoins = 0;
  private fractionalCoinCarry = 0;
  private meltUnloadTimer = 0;
  private autosaveTimer = 0;
  private titleOrbitAngle = 0;
  private lastTime = performance.now();

  // DOM HUD references
  private readonly hudEl: HTMLElement;
  private readonly boostDockEl: HTMLElement;
  private readonly coinPillEl: HTMLElement;
  private readonly coinValueEl: HTMLElement;
  private readonly cargoPillEl: HTMLElement;
  private readonly cargoFillEl: HTMLElement;
  private readonly cargoTextEl: HTMLElement;
  private readonly zoneTabs: Map<ZoneId, HTMLButtonElement> = new Map();
  private readonly menuZoneBtns: Map<ZoneId, HTMLButtonElement> = new Map();
  private readonly zoneNameEl: HTMLElement;
  private readonly zoneFillEl: HTMLElement;
  private readonly zonePctEl: HTMLElement;
  private readonly heroBadgeEl: HTMLElement;
  private readonly goldenTimerEl: HTMLElement;
  private readonly goldenTimerFillEl: HTMLElement;
  private readonly goldenTimerTextEl: HTMLElement;
  private readonly cashTimerEl: HTMLElement;
  private readonly cashTimerFillEl: HTMLElement;
  private readonly cashTimerTextEl: HTMLElement;
  private readonly goldenAdBtnEl: HTMLButtonElement;
  private readonly goldenAdSubEl: HTMLElement;
  private readonly cashAdBtnEl: HTMLButtonElement;
  private readonly cashAdSubEl: HTMLElement;
  private readonly fullBannerEl: HTMLElement;
  private readonly clearBannerEl: HTMLElement;
  private readonly clearTitleEl: HTMLElement;
  private readonly nextZoneBtnEl: HTMLButtonElement;
  private readonly titleOverlayEl: HTMLElement;
  private readonly playBtnEl: HTMLButtonElement;
  private readonly muteBtnEl: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private readonly floatingLayerEl: HTMLElement;
  private readonly floatingTexts: FloatingCoinText[] = [];
  private toastTimeout: number | null = null;

  constructor() {
    const canvasWrap = document.getElementById('game-canvas-wrap') ?? document.body;
    const uiRoot = document.getElementById('ui-root') ?? document.body;

    // 1) WebGLRenderer with ACESFilmicToneMapping & PCFSoftShadowMap
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvasWrap.appendChild(this.renderer.domElement);

    // 2) 45° Isometric Follow Camera
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / Math.max(1, window.innerHeight), 0.5, 175);

    // 3) 3D World, Multi-Zone Snow Field, Particle FX, Interactive Zones & Truck
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.environment = new WinterEnvironment(this.scene, maxAniso);
    this.snowField = new SnowField(this.scene);
    this.effects = new EffectsSystem(this.scene);
    this.zones = new InteractiveZones(this.scene);
    this.scene.add(this.truck.root);

    // 4) Mobile Virtual Joystick
    this.touchControls = new TouchControls(uiRoot);
    this.touchControls.setForceVisible(false);

    // 5) Build Responsive HUD, Rewarded Boost Dock & Title Overlay
    const ui = this.buildUI(uiRoot);
    this.hudEl = ui.hudEl;
    this.boostDockEl = ui.boostDockEl;
    this.coinPillEl = ui.coinPillEl;
    this.coinValueEl = ui.coinValueEl;
    this.cargoPillEl = ui.cargoPillEl;
    this.cargoFillEl = ui.cargoFillEl;
    this.cargoTextEl = ui.cargoTextEl;
    this.zoneNameEl = ui.zoneNameEl;
    this.zoneFillEl = ui.zoneFillEl;
    this.zonePctEl = ui.zonePctEl;
    this.heroBadgeEl = ui.heroBadgeEl;
    this.goldenTimerEl = ui.goldenTimerEl;
    this.goldenTimerFillEl = ui.goldenTimerFillEl;
    this.goldenTimerTextEl = ui.goldenTimerTextEl;
    this.cashTimerEl = ui.cashTimerEl;
    this.cashTimerFillEl = ui.cashTimerFillEl;
    this.cashTimerTextEl = ui.cashTimerTextEl;
    this.goldenAdBtnEl = ui.goldenAdBtnEl;
    this.goldenAdSubEl = ui.goldenAdSubEl;
    this.cashAdBtnEl = ui.cashAdBtnEl;
    this.cashAdSubEl = ui.cashAdSubEl;
    this.fullBannerEl = ui.fullBannerEl;
    this.clearBannerEl = ui.clearBannerEl;
    this.clearTitleEl = ui.clearTitleEl;
    this.nextZoneBtnEl = ui.nextZoneBtnEl;
    this.titleOverlayEl = ui.titleOverlayEl;
    this.playBtnEl = ui.playBtnEl;
    this.muteBtnEl = ui.muteBtnEl;
    this.toastEl = ui.toastEl;
    this.floatingLayerEl = ui.floatingLayerEl;

    // 6) Restore saved zone, upgrades, coins & SDK compliance
    this.displayedCoins = this.saveData.coins;
    this.switchToZone(this.saveData.currentZone, false);
    this.applySavedUpgrades(false);
    this.setupPlatformIntegration();
    this.bindEvents();
    this.syncAudioUI(this.audio.getSnapshot());
    this.syncHUD();
    this.exposeDebugApi();

    this.camera.position.set(
      this.truck.root.position.x,
      this.camBaseOffset.y,
      this.truck.root.position.z + this.camBaseOffset.z,
    );

    requestAnimationFrame(this.tick);
  }

  private buildUI(root: HTMLElement) {
    const floatingLayerEl = document.createElement('div');
    floatingLayerEl.className = 'sp-floating-layer';

    // Top HUD
    const hudEl = document.createElement('div');
    hudEl.className = 'sp-hud is-dimmed';

    // Left: Coins + Cargo Meter
    const leftEl = document.createElement('div');
    leftEl.className = 'sp-hud-left';

    const coinPillEl = document.createElement('div');
    coinPillEl.className = 'sp-coin-pill';
    const coinIcon = document.createElement('span');
    coinIcon.className = 'sp-coin-icon';
    coinIcon.textContent = '$';
    const coinValueEl = document.createElement('span');
    coinValueEl.className = 'sp-coin-value';
    coinValueEl.textContent = '0';
    coinPillEl.append(coinIcon, coinValueEl);

    const cargoPillEl = document.createElement('div');
    cargoPillEl.className = 'sp-cargo-pill';
    const cargoLabel = document.createElement('span');
    cargoLabel.className = 'sp-cargo-label';
    cargoLabel.textContent = 'LOAD';
    const cargoTrack = document.createElement('div');
    cargoTrack.className = 'sp-cargo-track';
    const cargoFillEl = document.createElement('div');
    cargoFillEl.className = 'sp-cargo-fill';
    cargoTrack.appendChild(cargoFillEl);
    const cargoTextEl = document.createElement('span');
    cargoTextEl.className = 'sp-cargo-text';
    cargoTextEl.textContent = '0 / 145';
    cargoPillEl.append(cargoLabel, cargoTrack, cargoTextEl);

    leftEl.append(coinPillEl, cargoPillEl);

    // Center: Zone Switcher + Progress Bar + Active Boost Countdown Bars
    const centerEl = document.createElement('div');
    centerEl.className = 'sp-hud-center';

    const zoneCard = document.createElement('div');
    zoneCard.className = 'sp-zone-card';

    const tabsWrap = document.createElement('div');
    tabsWrap.className = 'sp-zone-tabs';
    for (const zId of ZONE_ORDER) {
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.className = 'sp-zone-tab';
      tabBtn.textContent = `Z${zId}`;
      tabBtn.addEventListener('click', () => {
        this.audio.unlock();
        if (zId > this.saveData.unlockedZones) {
          this.audio.playClick();
          this.showToast(`Clear Zone ${zId - 1} to unlock ${ZONE_DEFINITIONS[zId].shortTitle}!`);
          return;
        }
        if (zId !== this.activeZoneId) {
          this.audio.playStart();
          this.switchToZone(zId, true);
        }
      });
      this.zoneTabs.set(zId, tabBtn);
      tabsWrap.appendChild(tabBtn);
    }

    const zoneInfo = document.createElement('div');
    zoneInfo.className = 'sp-zone-info';
    const zoneNameEl = document.createElement('span');
    zoneNameEl.className = 'sp-zone-name';
    zoneNameEl.textContent = 'Cozy Driveway';
    const zoneTrack = document.createElement('div');
    zoneTrack.className = 'sp-zone-track';
    const zoneFillEl = document.createElement('div');
    zoneFillEl.className = 'sp-zone-fill';
    zoneTrack.appendChild(zoneFillEl);
    const zonePctEl = document.createElement('span');
    zonePctEl.className = 'sp-zone-pct';
    zonePctEl.textContent = '0%';
    zoneInfo.append(zoneNameEl, zoneTrack, zonePctEl);

    zoneCard.append(tabsWrap, zoneInfo);

    // Active Boost Countdown Bars
    const buffBars = document.createElement('div');
    buffBars.className = 'sp-buff-bars';

    const goldenTimerEl = document.createElement('div');
    goldenTimerEl.className = 'sp-buff-Timer';
    const goldenTimerTextEl = document.createElement('span');
    goldenTimerTextEl.textContent = 'GOLDEN PLOW · 30s';
    const goldenBarTrack = document.createElement('div');
    goldenBarTrack.className = 'sp-buff-bar-track';
    const goldenTimerFillEl = document.createElement('div');
    goldenTimerFillEl.className = 'sp-buff-bar-fill';
    goldenBarTrack.appendChild(goldenTimerFillEl);
    goldenTimerEl.append(goldenTimerTextEl, goldenBarTrack);

    const cashTimerEl = document.createElement('div');
    cashTimerEl.className = 'sp-buff-Timer is-cash';
    const cashTimerTextEl = document.createElement('span');
    cashTimerTextEl.textContent = '2X CASH · 60s';
    const cashBarTrack = document.createElement('div');
    cashBarTrack.className = 'sp-buff-bar-track';
    const cashTimerFillEl = document.createElement('div');
    cashTimerFillEl.className = 'sp-buff-bar-fill';
    cashBarTrack.appendChild(cashTimerFillEl);
    cashTimerEl.append(cashTimerTextEl, cashBarTrack);

    buffBars.append(goldenTimerEl, cashTimerEl);
    centerEl.append(zoneCard, buffBars);

    // Right: Sound + Menu
    const rightEl = document.createElement('div');
    rightEl.className = 'sp-hud-right';

    const muteBtnEl = document.createElement('button');
    muteBtnEl.type = 'button';
    muteBtnEl.className = 'cg-btn';

    const menuBtnEl = document.createElement('button');
    menuBtnEl.type = 'button';
    menuBtnEl.className = 'cg-btn';
    menuBtnEl.textContent = 'Menu';

    rightEl.append(muteBtnEl, menuBtnEl);
    hudEl.append(leftEl, centerEl, rightEl);

    // Right-Edge Non-Intrusive Rewarded Ad Boost Buttons
    const boostDockEl = document.createElement('div');
    boostDockEl.className = 'sp-boost-dock is-hidden';

    const goldenAdBtnEl = document.createElement('button');
    goldenAdBtnEl.type = 'button';
    goldenAdBtnEl.className = 'sp-boost-btn';
    const gTop = document.createElement('div');
    gTop.className = 'sp-boost-top';
    const gAdTag = document.createElement('span');
    gAdTag.className = 'sp-ad-tag';
    gAdTag.textContent = 'AD';
    const gTitle = document.createElement('span');
    gTitle.className = 'sp-boost-title';
    gTitle.textContent = 'Golden Mega Plow';
    gTop.append(gAdTag, gTitle);
    const goldenAdSubEl = document.createElement('span');
    goldenAdSubEl.className = 'sp-boost-sub';
    goldenAdSubEl.textContent = '30s Giant Blade + Speed';
    goldenAdBtnEl.append(gTop, goldenAdSubEl);

    const cashAdBtnEl = document.createElement('button');
    cashAdBtnEl.type = 'button';
    cashAdBtnEl.className = 'sp-boost-btn is-cash';
    const cTop = document.createElement('div');
    cTop.className = 'sp-boost-top';
    const cAdTag = document.createElement('span');
    cAdTag.className = 'sp-ad-tag';
    cAdTag.textContent = 'AD';
    const cTitle = document.createElement('span');
    cTitle.className = 'sp-boost-title';
    cTitle.textContent = '2x Cash';
    cTop.append(cAdTag, cTitle);
    const cashAdSubEl = document.createElement('span');
    cashAdSubEl.className = 'sp-boost-sub';
    cashAdSubEl.textContent = '60s Double Melt Coins';
    cashAdBtnEl.append(cTop, cashAdSubEl);

    boostDockEl.append(goldenAdBtnEl, cashAdBtnEl);

    goldenAdBtnEl.addEventListener('click', () => {
      void this.triggerRewardedBoost('golden');
    });
    cashAdBtnEl.addEventListener('click', () => {
      void this.triggerRewardedBoost('cash');
    });

    // FULL Cargo Alert Banner
    const fullBannerEl = document.createElement('div');
    fullBannerEl.className = 'sp-full-banner';
    fullBannerEl.textContent = 'FULL! Return to Melt Zone';

    // Zone 100% Complete Banner + Next Zone Unlock CTA
    const clearBannerEl = document.createElement('div');
    clearBannerEl.className = 'sp-clear-banner';
    const clearTitleEl = document.createElement('span');
    clearTitleEl.className = 'sp-clear-title';
    clearTitleEl.textContent = 'ZONE CLEARED!';

    const nextZoneBtnEl = document.createElement('button');
    nextZoneBtnEl.type = 'button';
    nextZoneBtnEl.className = 'sp-next-zone-btn';
    nextZoneBtnEl.textContent = 'Unlock Next Zone';
    nextZoneBtnEl.addEventListener('click', () => {
      void this.handleNextZoneAction();
    });

    const snowfallBtn = document.createElement('button');
    snowfallBtn.type = 'button';
    snowfallBtn.className = 'sp-snowfall-btn';
    snowfallBtn.textContent = 'Fresh Snowfall';
    snowfallBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playStart();
      this.zoneCompleteAwarded = false;
      this.clearBannerEl.classList.remove('is-visible');
      this.snowField.respawnSnowfall();
      this.syncHUD();
    });

    clearBannerEl.append(clearTitleEl, nextZoneBtnEl, snowfallBtn);

    // Opening / Pause Live-3D Title Overlay
    const titleOverlayEl = document.createElement('div');
    titleOverlayEl.className = 'sp-title-overlay';

    const header = document.createElement('div');
    header.className = 'sp-hero-header';
    const heroBadgeEl = document.createElement('div');
    heroBadgeEl.className = 'sp-hero-badge';
    heroBadgeEl.textContent = 'ZONE 1 • COZY DRIVEWAY';
    const title = document.createElement('h1');
    title.className = 'sp-hero-title';
    title.textContent = 'SNOW PLOW RUSH';
    const sub = document.createElement('p');
    sub.className = 'sp-hero-sub';
    sub.textContent = 'Plow deep snow, uncover golden chests & upgrade your rig!';
    header.append(heroBadgeEl, title, sub);

    const playPanel = document.createElement('div');
    playPanel.className = 'sp-play-panel';

    // Zone selector row on Menu
    const menuZones = document.createElement('div');
    menuZones.className = 'sp-menu-zones';
    for (const zId of ZONE_ORDER) {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'sp-menu-zone-btn';
      mBtn.addEventListener('click', () => {
        this.audio.unlock();
        if (zId > this.saveData.unlockedZones) {
          this.showToast(`Clear Zone ${zId - 1} to unlock ${ZONE_DEFINITIONS[zId].shortTitle}`);
          return;
        }
        this.audio.playClick();
        this.switchToZone(zId, true);
      });
      this.menuZoneBtns.set(zId, mBtn);
      menuZones.appendChild(mBtn);
    }

    const playBtnEl = document.createElement('button');
    playBtnEl.type = 'button';
    playBtnEl.className = 'sp-play-btn';
    playBtnEl.textContent = 'PLAY';
    playBtnEl.addEventListener('click', () => this.startGame());

    const controlsRow = document.createElement('div');
    controlsRow.className = 'sp-controls-row';
    for (const label of ['WASD / Arrows', 'Touch Joystick', 'Stand or Click Upgrade Rings']) {
      const chip = document.createElement('span');
      chip.className = 'sp-control-chip';
      chip.textContent = label;
      controlsRow.appendChild(chip);
    }

    playPanel.append(menuZones, playBtnEl, controlsRow);
    titleOverlayEl.append(header, playPanel);

    const toastEl = document.createElement('div');
    toastEl.className = 'cg-toast';

    root.append(floatingLayerEl, hudEl, boostDockEl, fullBannerEl, clearBannerEl, titleOverlayEl, toastEl);

    muteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      if (this.audio.isPlatformMuted()) {
        this.showToast('Audio is muted by CrazyGames');
        return;
      }
      const muted = this.audio.toggleMute();
      if (!muted) this.audio.playClick();
    });

    menuBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.pauseToMenu();
    });

    return {
      hudEl,
      boostDockEl,
      coinPillEl,
      coinValueEl,
      cargoPillEl,
      cargoFillEl,
      cargoTextEl,
      zoneNameEl,
      zoneFillEl,
      zonePctEl,
      heroBadgeEl,
      goldenTimerEl,
      goldenTimerFillEl,
      goldenTimerTextEl,
      cashTimerEl,
      cashTimerFillEl,
      cashTimerTextEl,
      goldenAdBtnEl,
      goldenAdSubEl,
      cashAdBtnEl,
      cashAdSubEl,
      fullBannerEl,
      clearBannerEl,
      clearTitleEl,
      nextZoneBtnEl,
      titleOverlayEl,
      playBtnEl,
      muteBtnEl,
      toastEl,
      floatingLayerEl,
    };
  }

  private setupPlatformIntegration(): void {
    this.audio.onChange((snap) => this.syncAudioUI(snap));

    this.platform.setComplianceHandlers({
      onAdStarted: () => {
        this.adPlaying = true;
        this.audio.setAdMuted(true);
        this.keysDown.clear();
        this.touchControls.resetJoystick();
        this.syncBoostButtonsUI();
      },
      onAdFinished: () => {
        this.adPlaying = false;
        this.audio.setAdMuted(false);
        this.syncBoostButtonsUI();
        if (this.running) this.platform.gameplayStart();
      },
      onAdError: () => {
        this.adPlaying = false;
        this.audio.setAdMuted(false);
        this.syncBoostButtonsUI();
        if (this.running) this.platform.gameplayStart();
      },
      onPlatformMuteChanged: (muteAudio) => {
        this.audio.setPlatformMuted(muteAudio);
      },
    });

    void this.platform.init().then(() => {
      this.saveData = loadSaveData(this.platform);
      this.displayedCoins = this.saveData.coins;
      if (this.saveData.currentZone !== this.activeZoneId) {
        this.switchToZone(this.saveData.currentZone, false);
      }
      this.applySavedUpgrades(false);
      this.syncHUD();
    });
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keysDown.add(e.code);
      if (e.code === 'Escape' && this.running && !this.adPlaying) {
        this.pauseToMenu();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keysDown.clear();
      this.touchControls.resetJoystick();
    });

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
    });

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointermove', (e) => {
      if (!this.running || this.adPlaying) {
        canvas.style.cursor = 'default';
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      const hovered = this.zones.updateHover(ndcX, ndcY, this.camera);
      canvas.style.cursor = hovered ? 'pointer' : 'default';
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.running || this.adPlaying) return;
      const rect = canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      const clickedType = this.zones.pickUpgradeAtPointer(ndcX, ndcY, this.camera);
      if (clickedType) {
        this.audio.unlock();
        this.tryPurchaseUpgrade(clickedType, true);
      }
    });
  }

  private switchToZone(zoneId: ZoneId, animateSnowDrop: boolean): void {
    const def = ZONE_DEFINITIONS[zoneId];
    this.activeZoneId = zoneId;
    this.zoneCompleteAwarded = false;
    this.wasFullAlerted = false;
    this.currentSnow = 0;
    this.clearBannerEl.classList.remove('is-visible');

    this.environment.loadZone(zoneId);
    this.snowField.loadZone(def, animateSnowDrop);
    this.zones.repositionForZone(def);
    this.truck.setArenaBounds(def.halfWidth, def.halfDepth);
    this.truck.resetPosition(def.playerSpawn.x, def.playerSpawn.z);
    this.truck.setCargoRatio(0, this.saveData.upgrades.capacity);

    if (this.saveData.currentZone !== zoneId) {
      this.saveData.currentZone = zoneId;
      this.saveData = saveSaveData(this.saveData, this.platform);
    }

    this.syncZoneButtonsUI();
    this.syncHUD();
  }

  private syncZoneButtonsUI(): void {
    const activeDef = ZONE_DEFINITIONS[this.activeZoneId];
    this.zoneNameEl.textContent = activeDef.shortTitle;
    this.heroBadgeEl.textContent = `ZONE ${activeDef.id} • ${activeDef.shortTitle.toUpperCase()}`;

    for (const zId of ZONE_ORDER) {
      const unlocked = zId <= this.saveData.unlockedZones;
      const isCurrent = zId === this.activeZoneId;
      const tab = this.zoneTabs.get(zId);
      if (tab) {
        tab.textContent = unlocked ? `Z${zId}` : `Z${zId} 🔒`;
        tab.classList.toggle('is-active', isCurrent);
        tab.classList.toggle('is-locked', !unlocked);
      }
      const mBtn = this.menuZoneBtns.get(zId);
      if (mBtn) {
        mBtn.textContent = unlocked
          ? `Z${zId}: ${ZONE_DEFINITIONS[zId].shortTitle}`
          : `Z${zId}: ${ZONE_DEFINITIONS[zId].shortTitle} 🔒`;
        mBtn.classList.toggle('is-active', isCurrent);
        mBtn.classList.toggle('is-locked', !unlocked);
      }
    }
  }

  private startGame(): void {
    this.audio.unlock();
    this.audio.playStart();
    this.audio.setBgmActive(true);
    this.running = true;
    this.titleOverlayEl.classList.add('is-hidden');
    this.hudEl.classList.remove('is-dimmed');
    this.boostDockEl.classList.remove('is-hidden');
    this.touchControls.setForceVisible(null);

    if (!this.hasStartedOnce) {
      this.hasStartedOnce = true;
      this.playBtnEl.textContent = 'RESUME';
      this.saveData.sessionsPlayed += 1;
      this.saveData = saveSaveData(this.saveData, this.platform);
    }

    this.platform.gameplayStart();
  }

  private pauseToMenu(): void {
    this.running = false;
    this.audio.setBgmActive(false);
    this.keysDown.clear();
    this.touchControls.resetJoystick();
    this.touchControls.setForceVisible(false);
    this.titleOverlayEl.classList.remove('is-hidden');
    this.hudEl.classList.add('is-dimmed');
    this.boostDockEl.classList.add('is-hidden');
    this.saveData = saveSaveData(this.saveData, this.platform);
    this.platform.gameplayStop();
  }

  private async triggerRewardedBoost(kind: 'golden' | 'cash'): Promise<void> {
    this.audio.unlock();
    if (this.adPlaying) return;

    const placement = kind === 'golden' ? 'golden_mega_plow' : 'double_cash';
    await this.platform.requestRewardedAd(placement, {
      onReward: () => {
        if (kind === 'golden') {
          this.goldenPlowRemaining = GOLDEN_PLOW_DURATION_SEC;
          this.truck.setGoldenMegaPlow(true);
          this.showToast('Golden Mega Plow activated for 30s!');
        } else {
          this.doubleCashRemaining = DOUBLE_CASH_DURATION_SEC;
          this.showToast('2x Cash activated for 60s!');
        }
        this.audio.playBoostStart();
        this.platform.happytime();
        this.syncBoostButtonsUI();
      },
      onError: () => {
        this.showToast('Rewarded ad unavailable right now');
      },
    });
  }

  private async handleNextZoneAction(): Promise<void> {
    this.audio.unlock();
    if (this.adPlaying || this.activeZoneId >= 3) return;

    const nextZone = (this.activeZoneId + 1) as ZoneId;
    const isFirstTimeUnlock = nextZone > this.saveData.unlockedZones;

    if (isFirstTimeUnlock) {
      // Request gentle midgame interstitial ONLY when unlocking a new zone for the first time
      await this.platform.requestMidgameAd();
      this.saveData.unlockedZones = Math.max(this.saveData.unlockedZones, nextZone);
    }

    this.audio.playStart();
    this.switchToZone(nextZone, true);
    this.saveData = saveSaveData(this.saveData, this.platform);
    if (this.running && !this.adPlaying) {
      this.platform.gameplayStart();
    }
    this.showToast(`Welcome to ${ZONE_DEFINITIONS[nextZone].name}!`);
  }

  private applySavedUpgrades(animatePop: boolean): void {
    const { blade, capacity, speed } = this.saveData.upgrades;
    this.maxCapacity = getCargoCapacity(capacity);
    this.truck.applyUpgrades(blade, capacity, speed, animatePop);
    this.truck.setCargoRatio(this.currentSnow / Math.max(1, this.maxCapacity), capacity);
  }

  private tryPurchaseUpgrade(type: UpgradeType, showFeedbackOnFail: boolean): boolean {
    const currentLvl = this.saveData.upgrades[type];
    if (currentLvl >= MAX_UPGRADE_LEVEL) {
      if (showFeedbackOnFail) {
        this.showToast(`${UPGRADE_DEFINITIONS[type].label} is already at MAX level!`);
      }
      return false;
    }

    const cost = getUpgradeCost(type, currentLvl);
    if (this.saveData.coins < cost) {
      if (showFeedbackOnFail) {
        this.audio.playClick();
        this.showToast(`Need ${cost - this.saveData.coins} more coins for ${UPGRADE_DEFINITIONS[type].label}`);
      }
      return false;
    }

    this.saveData.coins -= cost;
    this.saveData.upgrades[type] = currentLvl + 1;
    this.saveData = saveSaveData(this.saveData, this.platform);

    this.applySavedUpgrades(type === 'blade');
    this.zones.triggerUpgradePop(type);
    const padPos = this.zones.getPadWorldPosition(type);
    this.effects.emitGoldBurst(padPos.x, 0.45, padPos.z, 28);
    this.audio.playUpgrade();

    if (this.currentSnow < this.maxCapacity) {
      this.wasFullAlerted = false;
    }

    const nextLvl = this.saveData.upgrades[type];
    this.showToast(`${UPGRADE_DEFINITIONS[type].label} upgraded to Lv.${nextLvl}!`);
    this.syncHUD();
    return true;
  }

  private get cashMultiplier(): number {
    return this.doubleCashRemaining > 0 ? 2 : 1;
  }

  private addCoins(amount: number, popupWorldPos?: { x: number; y: number; z: number; prefix?: string }): void {
    if (amount <= 0) return;
    this.saveData.coins += amount;
    this.coinPillEl.classList.add('is-popping');
    window.setTimeout(() => this.coinPillEl.classList.remove('is-popping'), 150);

    if (popupWorldPos) {
      const label = popupWorldPos.prefix ? `${popupWorldPos.prefix} +$${amount}` : `+$${amount}`;
      this.spawnFloatingCoinText(
        label,
        popupWorldPos.x,
        popupWorldPos.y,
        popupWorldPos.z,
        Boolean(popupWorldPos.prefix),
      );
    }
  }

  private spawnFloatingCoinText(label: string, wx: number, wy: number, wz: number, isBig = false): void {
    const el = document.createElement('div');
    el.className = isBig ? 'sp-coin-float is-big' : 'sp-coin-float';
    el.textContent = label;
    this.floatingLayerEl.appendChild(el);
    this.floatingTexts.push({
      el,
      worldX: wx,
      worldY: wy,
      worldZ: wz,
      age: 0,
      life: isBig ? 1.35 : 0.95,
      offsetX: (Math.random() - 0.5) * 28,
    });
  }

  private updateFloatingTexts(dt: number): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const item = this.floatingTexts[i];
      item.age += dt;
      if (item.age >= item.life) {
        item.el.remove();
        this.floatingTexts.splice(i, 1);
        continue;
      }
      const t = item.age / item.life;
      this.projVec.set(item.worldX, item.worldY + t * 1.75, item.worldZ);
      this.projVec.project(this.camera);

      const sx = (this.projVec.x * 0.5 + 0.5) * w + item.offsetX;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;
      const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      const scale = t < 0.2 ? 0.75 + (t / 0.2) * 0.35 : 1.1 - t * 0.12;

      item.el.style.opacity = alpha.toFixed(2);
      item.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(2)})`;
    }
  }

  private handleMeltZoneUnloading(dt: number): void {
    if (this.currentSnow <= 0) {
      this.meltUnloadTimer = 0;
      return;
    }

    const inside = this.zones.isInsideMeltZone(this.truck.root.position.x, this.truck.root.position.z);
    if (!inside) {
      this.meltUnloadTimer = 0;
      return;
    }

    const zoneDef = ZONE_DEFINITIONS[this.activeZoneId];
    this.meltUnloadTimer += dt;
    const interval = 0.065;
    while (this.meltUnloadTimer >= interval && this.currentSnow > 0) {
      this.meltUnloadTimer -= interval;
      const batch = Math.min(this.currentSnow, Math.max(8, Math.ceil(this.maxCapacity * 0.09)));
      this.currentSnow -= batch;
      this.wasFullAlerted = false;

      const exactCoins = batch * zoneDef.coinsPerSnowBlock * this.cashMultiplier + this.fractionalCoinCarry;
      const awardedCoins = Math.max(1, Math.floor(exactCoins));
      this.fractionalCoinCarry = Math.max(0, exactCoins - awardedCoins);

      const fromPos = this.truck.getDumpBedWorldPosition();
      const mouth = zoneDef.meltZone.furnaceMouth;
      const doubleActive = this.doubleCashRemaining > 0;
      this.effects.spawnMeltingSnowChunk(fromPos, mouth.x, mouth.y, mouth.z, () => {
        this.audio.playCoinPop(doubleActive);
        this.addCoins(awardedCoins, {
          x: mouth.x + 0.65,
          y: mouth.y + 0.85,
          z: mouth.z,
          prefix: doubleActive ? '2X' : undefined,
        });
        this.autosaveTimer = Math.max(this.autosaveTimer, 1.0);
      });
    }

    this.truck.setCargoRatio(this.currentSnow / Math.max(1, this.maxCapacity), this.saveData.upgrades.capacity);
    this.syncHUD();
  }

  private checkZoneCompletion(): void {
    if (this.zoneCompleteAwarded) return;
    if (this.snowField.getClearedCount() >= this.snowField.totalBlocks) {
      this.zoneCompleteAwarded = true;
      const zDef = ZONE_DEFINITIONS[this.activeZoneId];
      const bonus = zDef.clearBonusCoins * this.cashMultiplier;
      this.saveData.zonesCleared += 1;
      this.addCoins(bonus, {
        x: this.truck.root.position.x,
        y: 2.2,
        z: this.truck.root.position.z,
        prefix: 'CLEAR!',
      });
      this.saveData = saveSaveData(this.saveData, this.platform);
      this.audio.playZoneClear();
      this.platform.happytime();

      if (this.activeZoneId === 3) {
        this.effects.launchCelebrationFireworks(zDef.halfWidth, zDef.halfDepth, () =>
          this.audio.playFireworkPop(),
        );
        this.clearTitleEl.textContent = `ALL ZONES MASTERED! +$${bonus} Bonus`;
        this.nextZoneBtnEl.style.display = 'none';
      } else {
        const nextId = (this.activeZoneId + 1) as ZoneId;
        const nextDef = ZONE_DEFINITIONS[nextId];
        const alreadyUnlocked = nextId <= this.saveData.unlockedZones;
        this.clearTitleEl.textContent = `${zDef.shortTitle.toUpperCase()} 100%! +$${bonus}`;
        this.nextZoneBtnEl.style.display = 'inline-block';
        this.nextZoneBtnEl.textContent = alreadyUnlocked
          ? `Go to Zone ${nextId} · ${nextDef.shortTitle} →`
          : `Unlock Zone ${nextId} · ${nextDef.shortTitle} →`;
      }

      this.clearBannerEl.classList.add('is-visible');
      this.syncHUD();
    }
  }

  private syncBoostButtonsUI(): void {
    const goldenActive = this.goldenPlowRemaining > 0;
    const cashActive = this.doubleCashRemaining > 0;

    this.goldenAdBtnEl.disabled = this.adPlaying || goldenActive;
    this.goldenAdSubEl.textContent = goldenActive
      ? `ACTIVE (${Math.ceil(this.goldenPlowRemaining)}s)`
      : '30s Giant Blade + Speed';

    this.cashAdBtnEl.disabled = this.adPlaying || cashActive;
    this.cashAdSubEl.textContent = cashActive
      ? `ACTIVE (${Math.ceil(this.doubleCashRemaining)}s)`
      : '60s Double Melt Coins';

    this.goldenTimerEl.classList.toggle('is-active', goldenActive);
    if (goldenActive) {
      this.goldenTimerTextEl.textContent = `GOLDEN PLOW · ${Math.ceil(this.goldenPlowRemaining)}s`;
      this.goldenTimerFillEl.style.width = `${((this.goldenPlowRemaining / GOLDEN_PLOW_DURATION_SEC) * 100).toFixed(1)}%`;
    }

    this.cashTimerEl.classList.toggle('is-active', cashActive);
    if (cashActive) {
      this.cashTimerTextEl.textContent = `2X CASH · ${Math.ceil(this.doubleCashRemaining)}s`;
      this.cashTimerFillEl.style.width = `${((this.doubleCashRemaining / DOUBLE_CASH_DURATION_SEC) * 100).toFixed(1)}%`;
    }
  }

  private syncAudioUI(snap: AudioSettingsSnapshot): void {
    if (snap.platformMuted) {
      this.muteBtnEl.textContent = 'Sound: Muted';
      this.muteBtnEl.classList.add('cg-btn-muted');
    } else if (snap.effectiveMuted) {
      this.muteBtnEl.textContent = 'Sound: Off';
      this.muteBtnEl.classList.add('cg-btn-muted');
    } else {
      this.muteBtnEl.textContent = 'Sound: On';
      this.muteBtnEl.classList.remove('cg-btn-muted');
    }
  }

  private syncHUD(): void {
    const capRatio = THREE.MathUtils.clamp(this.currentSnow / Math.max(1, this.maxCapacity), 0, 1);
    const isFull = this.currentSnow >= this.maxCapacity;
    this.cargoFillEl.style.width = `${(capRatio * 100).toFixed(1)}%`;
    this.cargoTextEl.textContent = `${this.currentSnow} / ${this.maxCapacity}`;
    this.cargoPillEl.classList.toggle('is-full', isFull);
    this.fullBannerEl.classList.toggle('is-visible', this.running && isFull);

    const progressPct = Math.min(100, Math.floor(this.snowField.getProgressRatio() * 100));
    const displayPct =
      this.snowField.getClearedCount() >= this.snowField.totalBlocks
        ? 100
        : this.snowField.getClearedCount() > 0 && progressPct === 0
          ? 1
          : progressPct;
    this.zoneFillEl.style.width = `${displayPct}%`;
    this.zonePctEl.textContent = `${displayPct}%`;
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimeout = null;
    }, 2300);
  }

  private getMovementInput(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) x -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) x += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) z -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) z += 1;

    const touch = this.touchControls.getMovement();
    x += touch.x;
    z += touch.z;

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Smooth coin ticker
    if (Math.abs(this.displayedCoins - this.saveData.coins) > 0.05) {
      this.displayedCoins = THREE.MathUtils.lerp(this.displayedCoins, this.saveData.coins, Math.min(1, dt * 16));
      if (Math.abs(this.displayedCoins - this.saveData.coins) < 0.45) {
        this.displayedCoins = this.saveData.coins;
      }
      this.coinValueEl.textContent = `${Math.round(this.displayedCoins)}`;
    } else {
      this.coinValueEl.textContent = `${this.saveData.coins}`;
    }

    const activePlay = this.running && !this.adPlaying;

    // Update Rewarded Boost countdown timers
    if (activePlay && (this.goldenPlowRemaining > 0 || this.doubleCashRemaining > 0)) {
      if (this.goldenPlowRemaining > 0) {
        this.goldenPlowRemaining = Math.max(0, this.goldenPlowRemaining - dt);
        if (this.goldenPlowRemaining <= 0) {
          this.truck.setGoldenMegaPlow(false);
          this.showToast('Golden Mega Plow ended');
        }
      }
      if (this.doubleCashRemaining > 0) {
        this.doubleCashRemaining = Math.max(0, this.doubleCashRemaining - dt);
        if (this.doubleCashRemaining <= 0) {
          this.showToast('2x Cash ended');
        }
      }
      this.syncBoostButtonsUI();
    }

    if (!this.adPlaying) {
      this.environment.update(dt);
    }

    const move = activePlay ? this.getMovementInput() : { x: 0, z: 0 };
    const isMoving = Math.hypot(move.x, move.z) > 0.02;

    this.truck.update(dt, move.x, move.z, activePlay);

    const blade = this.truck.getBladeFootprint();
    const availableCap = activePlay ? Math.max(0, this.maxCapacity - this.currentSnow) : 0;
    const canShatterIce =
      this.saveData.upgrades.blade >= ICE_REQUIRED_BLADE_LEVEL || this.goldenPlowRemaining > 0;

    const plowRes = this.snowField.stepPlowAndAnimate(
      dt,
      blade,
      availableCap,
      canShatterIce,
      activePlay && isMoving,
    );

    if (plowRes.hitResistantIce) {
      this.truck.notifyPlowImpact(0, true);
      this.audio.playIceChip();
      if (now - this.lastIceHintAt > 3200) {
        this.lastIceHintAt = now;
        this.showToast(`Hard Ice! Upgrade BLADE to Lv.${ICE_REQUIRED_BLADE_LEVEL}+ to shatter fast`);
      }
    }

    if (plowRes.clearedNow > 0) {
      this.currentSnow = Math.min(this.maxCapacity, this.currentSnow + plowRes.cargoUnitsAdded);
      this.saveData.totalSnowCleared += plowRes.clearedNow;
      if (this.saveData.totalSnowCleared > this.saveData.highScore) {
        this.saveData.highScore = this.saveData.totalSnowCleared;
      }

      this.truck.notifyPlowImpact(plowRes.clearedNow, false);
      this.truck.setCargoRatio(this.currentSnow / Math.max(1, this.maxCapacity), this.saveData.upgrades.capacity);
      this.effects.emitBladeSpray(
        blade,
        plowRes.leftCleared,
        plowRes.rightCleared,
        this.goldenPlowRemaining > 0,
      );

      if (plowRes.iceShatteredNow > 0 && plowRes.firstShatteredIcePos) {
        this.effects.emitIceShatter(plowRes.firstShatteredIcePos.x, plowRes.firstShatteredIcePos.z);
        this.audio.playIceShatter();
      } else {
        this.audio.playSnowCrunch(plowRes.clearedNow);
      }

      if (this.currentSnow >= this.maxCapacity && !this.wasFullAlerted) {
        this.wasFullAlerted = true;
        this.audio.playCargoFull();
      }

      this.syncHUD();
      this.checkZoneCompletion();
    } else if (plowRes.touchedWhileFull > 0 && !this.wasFullAlerted) {
      this.wasFullAlerted = true;
      this.audio.playCargoFull();
      this.syncHUD();
    }

    // Handle newly uncovered Hidden Golden Treasure Chests!
    if (plowRes.openedChests.length > 0) {
      const baseChestCoins = ZONE_DEFINITIONS[this.activeZoneId].chestRewardCoins;
      for (const ch of plowRes.openedChests) {
        const reward = baseChestCoins * this.cashMultiplier;
        this.effects.emitGoldBurst(ch.x, 0.65, ch.z, 34);
        this.audio.playChestOpen();
        this.addCoins(reward, { x: ch.x, y: 1.45, z: ch.z, prefix: 'TREASURE!' });
        this.autosaveTimer = Math.max(this.autosaveTimer, 0.6);
      }
      this.syncHUD();
    }

    if (activePlay) {
      this.handleMeltZoneUnloading(dt);
    }

    this.zones.update(
      dt,
      this.truck.root.position.x,
      this.truck.root.position.z,
      this.currentSnow > 0,
      this.currentSnow >= this.maxCapacity,
      this.saveData.coins,
      this.saveData.upgrades,
      activePlay,
      (upgradeType) => this.tryPurchaseUpgrade(upgradeType, false),
    );

    if (!this.adPlaying) {
      this.effects.update(dt);
      this.updateFloatingTexts(dt);
    }

    if (this.autosaveTimer > 0) {
      this.autosaveTimer -= dt;
      if (this.autosaveTimer <= 0) {
        this.saveData = saveSaveData(this.saveData, this.platform);
      }
    }

    // 45° Isometric Follow Camera (adapts smoothly to portrait & wider zones)
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const portraitScale = aspect < 1 ? Math.min(1.44, 1 / Math.max(0.65, aspect)) : 1;
    const zoneZoom = 1 + (this.activeZoneId - 1) * 0.06;

    if (!this.running && !this.hasStartedOnce) {
      this.titleOrbitAngle += dt * 0.28;
      const swayX = Math.sin(this.titleOrbitAngle) * 3.2;
      this.camTargetPos.set(-1.5 + swayX, 16.2 * portraitScale * zoneZoom, 18.2 * portraitScale * zoneZoom);
      this.camLookTarget.set(-1.5 + swayX * 0.25, 0.6, 1.5);
    } else {
      const lookAheadX = move.x * 1.5;
      const lookAheadZ = move.z * 1.3;
      this.camTargetPos.set(
        this.truck.root.position.x + lookAheadX * 0.45,
        this.camBaseOffset.y * portraitScale * zoneZoom,
        this.truck.root.position.z + this.camBaseOffset.z * portraitScale * zoneZoom + lookAheadZ * 0.35,
      );
      this.camLookTarget.set(
        this.truck.root.position.x + lookAheadX,
        0.55,
        this.truck.root.position.z + lookAheadZ - 0.6,
      );
    }

    this.camera.position.lerp(this.camTargetPos, Math.min(1, dt * 6.5));
    this.camSmoothedLook.lerp(this.camLookTarget, Math.min(1, dt * 8.5));
    this.camera.lookAt(this.camSmoothedLook);

    this.renderer.render(this.scene, this.camera);
  };

  private exposeDebugApi(): void {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__GAME_DEBUG__ = {
      startGame: () => this.startGame(),
      pauseToMenu: () => this.pauseToMenu(),
      addCoins: (amount = 300) => {
        this.addCoins(amount);
        this.saveData = saveSaveData(this.saveData, this.platform);
        this.syncHUD();
      },
      unlockAllZones: () => {
        this.saveData.unlockedZones = 3;
        this.saveData = saveSaveData(this.saveData, this.platform);
        this.syncZoneButtonsUI();
      },
      switchZone: (zoneId: ZoneId) => {
        this.saveData.unlockedZones = Math.max(this.saveData.unlockedZones, zoneId);
        this.switchToZone(zoneId, true);
      },
      clearAllSnow: () => {
        this.snowField.forceClearAllForDebug();
        this.syncHUD();
        this.checkZoneCompletion();
      },
      setMockAdOutcome: (outcome: 'reward' | 'error', delayMs = 120) => {
        this.platform.setMockConfig({ outcome, delayMs });
      },
      resetSave: () => {
        this.saveData = resetSaveData(this.platform);
        this.displayedCoins = 0;
        this.currentSnow = 0;
        this.goldenPlowRemaining = 0;
        this.doubleCashRemaining = 0;
        this.truck.setGoldenMegaPlow(false);
        this.switchToZone(1, false);
        this.applySavedUpgrades(false);
        this.syncBoostButtonsUI();
        this.syncHUD();
      },
      getState: () => ({
        running: this.running,
        adPlaying: this.adPlaying,
        activeZone: this.activeZoneId,
        unlockedZones: this.saveData.unlockedZones,
        coins: this.saveData.coins,
        currentSnow: this.currentSnow,
        maxCapacity: this.maxCapacity,
        goldenPlowRemaining: Number(this.goldenPlowRemaining.toFixed(1)),
        doubleCashRemaining: Number(this.doubleCashRemaining.toFixed(1)),
        totalBlocks: this.snowField.totalBlocks,
        clearedBlocks: this.snowField.getClearedCount(),
        upgrades: { ...this.saveData.upgrades },
        platform: {
          ...this.platform.stats,
          isGameplayActive: this.platform.isGameplayActive,
          isPlatformMuted: this.platform.isPlatformMuted,
        },
      }),
    };
  }
}

new SnowPlowRushApp();
