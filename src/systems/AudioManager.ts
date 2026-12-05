export const AUDIO_STORAGE_KEY = 'snow_plow_rush_audio_v1';

export interface AudioSettingsSnapshot {
  muted: boolean;
  volume: number; // 0..1
  adMuted: boolean;
  platformMuted: boolean;
  effectiveMuted: boolean;
}

function getSafeStorage(): Storage | null {
  try {
    const g = globalThis as { localStorage?: Storage; window?: { localStorage?: Storage } };
    if (g.localStorage && typeof g.localStorage.getItem === 'function') return g.localStorage;
    if (g.window?.localStorage && typeof g.window.localStorage.getItem === 'function') return g.window.localStorage;
  } catch {
    return null;
  }
  return null;
}

// Gentle winter music-box melody (MIDI-like frequencies, 0 = rest)
const WINTER_MELODY_NOTES: readonly number[] = [
  659.25, 0, 783.99, 659.25, 523.25, 0, 587.33, 0,
  659.25, 783.99, 880.0, 0, 783.99, 0, 0, 0,
  880.0, 0, 783.99, 659.25, 587.33, 0, 523.25, 587.33,
  659.25, 0, 587.33, 0, 523.25, 0, 0, 0,
];

const WINTER_BASS_NOTES: readonly number[] = [
  261.63, 0, 0, 0, 196.0, 0, 0, 0,
  220.0, 0, 0, 0, 174.61, 0, 0, 0,
  174.61, 0, 0, 0, 261.63, 0, 0, 0,
  196.0, 0, 0, 0, 261.63, 0, 0, 0,
];

const COMBO_PENTATONIC: readonly number[] = [
  523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5, 1567.98,
];

export class AudioManager {
  private static instance: AudioManager | null = null;
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private volume = 0.8;
  private adMuted = false;
  private platformMuted = false;
  private tabHidden = false;
  private unlocked = false;
  private bgmRequested = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;

  // Throttling & combo state
  private lastCrunchAt = 0;
  private comboStep = 0;
  private lastIceAt = 0;
  private lastCoinAt = 0;
  private coinPitchStep = 0;

  private readonly listeners = new Set<(state: AudioSettingsSnapshot) => void>();

  private constructor() {
    this.loadSettings();
    this.bindGlobalFirstGestureUnlock();
  }

  public static getInstance(): AudioManager {
    if (!AudioManager.instance) {
      AudioManager.instance = new AudioManager();
    }
    return AudioManager.instance;
  }

  private bindGlobalFirstGestureUnlock(): void {
    if (typeof window === 'undefined') return;
    const onFirstGesture = () => {
      this.unlock();
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.tabHidden = document.hidden;
        this.syncMasterGain();
        this.syncContextSuspendState();
      });
    }
  }

  private loadSettings(): void {
    const storage = getSafeStorage();
    try {
      const raw = storage?.getItem(AUDIO_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { muted?: unknown; volume?: unknown };
      if (typeof parsed.muted === 'boolean') this.muted = parsed.muted;
      if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
        this.volume = Math.max(0, Math.min(1, parsed.volume));
      }
    } catch {
      // ignore storage read errors
    }
  }

  private saveSettings(): void {
    const storage = getSafeStorage();
    try {
      storage?.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({ muted: this.muted, volume: Number(this.volume.toFixed(2)) }),
      );
    } catch {
      // ignore storage write errors
    }
  }

  private emitChange(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  public onChange(listener: (state: AudioSettingsSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getSnapshot(): AudioSettingsSnapshot {
    return {
      muted: this.muted,
      volume: this.volume,
      adMuted: this.adMuted,
      platformMuted: this.platformMuted,
      effectiveMuted: this.muted || this.adMuted || this.platformMuted,
    };
  }

  private ensureContext(): AudioContext | null {
    if (this.audioCtx) return this.audioCtx;
    try {
      if (typeof window === 'undefined') return null;
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) return null;
      this.audioCtx = new AudioCtxClass();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.effectiveVolume;
      this.masterGain.connect(this.audioCtx.destination);
    } catch {
      this.audioCtx = null;
      this.masterGain = null;
    }
    return this.audioCtx;
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const length = Math.floor(ctx.sampleRate * 0.18);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.52));
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private get effectiveVolume(): number {
    if (this.adMuted || this.platformMuted || this.tabHidden || this.muted) return 0;
    return this.volume;
  }

  private syncMasterGain(): void {
    if (this.masterGain && this.audioCtx) {
      try {
        this.masterGain.gain.setValueAtTime(this.effectiveVolume, this.audioCtx.currentTime);
      } catch {
        this.masterGain.gain.value = this.effectiveVolume;
      }
    }
    this.syncBgmLoop();
  }

  private syncContextSuspendState(): void {
    if (!this.audioCtx) return;
    try {
      const externallyMuted = this.adMuted || this.platformMuted || this.tabHidden;
      if (externallyMuted && this.audioCtx.state === 'running') {
        this.audioCtx.suspend().catch(() => {});
      } else if (!externallyMuted && this.unlocked && !this.muted && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
    } catch {
      // ignore
    }
    this.syncBgmLoop();
  }

  public unlock(): void {
    this.unlocked = true;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended' && !this.adMuted && !this.platformMuted) {
      ctx.resume().catch(() => {});
    }
    this.syncMasterGain();
  }

  /** Starts or stops the soothing procedural winter background music loop. */
  public setBgmActive(active: boolean): void {
    this.bgmRequested = active;
    this.syncBgmLoop();
  }

  private syncBgmLoop(): void {
    if (typeof window === 'undefined') return;
    const shouldPlay =
      this.bgmRequested &&
      this.unlocked &&
      !this.muted &&
      !this.adMuted &&
      !this.platformMuted &&
      !this.tabHidden &&
      this.volume > 0.001;

    if (shouldPlay && this.bgmTimer === null) {
      this.bgmTimer = window.setInterval(() => this.tickBgmStep(), 290);
    } else if (!shouldPlay && this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private tickBgmStep(): void {
    if (this.adMuted || this.platformMuted || this.muted || this.volume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const idx = this.bgmStep % WINTER_MELODY_NOTES.length;
    this.bgmStep++;

    const mel = WINTER_MELODY_NOTES[idx];
    if (mel > 0) {
      // Delicate celesta bell note + soft octave shimmer
      this.playTone(mel, 0.42, 'sine', 0.03);
      this.playTone(mel * 2, 0.22, 'sine', 0.009);
    }

    const bass = WINTER_BASS_NOTES[idx];
    if (bass > 0) {
      this.playTone(bass, 0.72, 'triangle', 0.028);
    }
  }

  public setMuted(m: boolean): void {
    this.muted = Boolean(m);
    this.syncMasterGain();
    this.saveSettings();
    this.emitChange();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setVolume(v: number): void {
    if (!Number.isFinite(v)) return;
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0 && this.muted) {
      this.muted = false;
    }
    this.syncMasterGain();
    this.saveSettings();
    this.emitChange();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setAdMuted(adMuted: boolean): void {
    this.adMuted = Boolean(adMuted);
    this.syncMasterGain();
    this.syncContextSuspendState();
    this.emitChange();
  }

  public isAdMuted(): boolean {
    return this.adMuted;
  }

  /** Sync CrazyGames platform muteAudio setting without modifying user's saved volume/mute preference. */
  public setPlatformMuted(platformMuted: boolean): void {
    this.platformMuted = Boolean(platformMuted);
    this.syncMasterGain();
    this.syncContextSuspendState();
    this.emitChange();
  }

  public isPlatformMuted(): boolean {
    return this.platformMuted;
  }

  public playTone(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.1, endFreq?: number): void {
    if (this.adMuted || this.platformMuted || this.tabHidden || this.muted || this.volume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      if (endFreq && endFreq > 20) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, ctx.currentTime + duration);
      }
      const scaledGain = Math.max(0.0002, gainVal * this.volume);
      gain.gain.setValueAtTime(scaledGain, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(this.masterGain ?? ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch {
      // ignore audio errors in headless/test environments
    }
  }

  /**
   * Soft snow-plowing ASMR crunch paired with a gentle combo pitch rise
   * when continuously carving through snow blocks.
   */
  public playSnowCrunch(intensity = 1): void {
    if (this.adMuted || this.platformMuted || this.muted || this.volume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastCrunchAt > 520) {
      this.comboStep = 0;
    }
    if (now - this.lastCrunchAt < 68) return;
    this.lastCrunchAt = now;

    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      // 1) Soft filtered snow swoosh
      const src = ctx.createBufferSource();
      src.buffer = this.ensureNoiseBuffer(ctx);
      src.playbackRate.value = 0.9 + Math.min(0.55, this.comboStep * 0.03);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100 + Math.min(900, this.comboStep * 45);
      filter.Q.value = 0.95;

      const gain = ctx.createGain();
      const g = Math.min(0.06, (0.024 + Math.min(3, intensity) * 0.009) * this.volume);
      gain.gain.setValueAtTime(Math.max(0.0002, g), ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.075);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain ?? ctx.destination);
      src.start();
      src.stop(ctx.currentTime + 0.08);

      // 2) Crisp gentle ascending combo chime
      const noteIdx = Math.min(COMBO_PENTATONIC.length - 1, Math.floor(this.comboStep / 2));
      const pitchShift = 1 + Math.min(0.18, (this.comboStep % 18) * 0.009);
      const chimeFreq = COMBO_PENTATONIC[noteIdx] * pitchShift;
      this.playTone(chimeFreq, 0.075, 'sine', 0.032);
      this.comboStep = Math.min(36, this.comboStep + 1);
    } catch {
      // ignore
    }
  }

  /** Crisp crystalline shatter sound when breaking Zone 3 hard ice blocks. */
  public playIceShatter(): void {
    if (this.adMuted || this.platformMuted || this.muted || this.volume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastIceAt < 80) return;
    this.lastIceAt = now;

    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = this.ensureNoiseBuffer(ctx);
      src.playbackRate.value = 1.65;

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 2100;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.0002, 0.055 * this.volume), ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain ?? ctx.destination);
      src.start();
      src.stop(ctx.currentTime + 0.095);
    } catch {
      // ignore
    }
    this.playTone(1720 + Math.random() * 260, 0.085, 'triangle', 0.055, 2450);
  }

  /** Dull clink when bumping hard ice with a low-level blade. */
  public playIceChip(): void {
    const now = performance.now();
    if (now - this.lastIceAt < 140) return;
    this.lastIceAt = now;
    this.playTone(430, 0.07, 'triangle', 0.065, 270);
  }

  /** Sparkling fanfare when uncovering a buried golden treasure chest! */
  public playChestOpen(): void {
    const notes = [587.33, 739.99, 880.0, 1174.66, 1479.98];
    notes.forEach((freq, idx) => {
      setTimeout(() => {
        this.playTone(freq, 0.16, 'triangle', 0.11);
        this.playTone(freq * 1.5, 0.1, 'sine', 0.045);
      }, idx * 58);
    });
  }

  /** Ascending crisp coin chime when snow melts into coins. */
  public playCoinPop(doubleCash = false): void {
    const now = performance.now();
    if (now - this.lastCoinAt > 420) {
      this.coinPitchStep = 0;
    }
    if (now - this.lastCoinAt < 62) return;
    this.lastCoinAt = now;

    const baseFreq = (doubleCash ? 740 : 660) * Math.pow(1.045, Math.min(12, this.coinPitchStep));
    this.coinPitchStep++;
    this.playTone(baseFreq, 0.085, 'triangle', 0.085, baseFreq * 1.26);
  }

  /** Bright arpeggio chord when purchasing a truck upgrade. */
  public playUpgrade(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      setTimeout(() => this.playTone(freq, 0.13, 'triangle', 0.11), idx * 52);
    });
  }

  /** Energetic power-up sweep when activating Golden Mega Plow or 2x Cash. */
  public playBoostStart(): void {
    const notes = [440, 554.37, 659.25, 880, 1108.73, 1318.5];
    notes.forEach((freq, idx) => {
      setTimeout(() => this.playTone(freq, 0.14, 'triangle', 0.1), idx * 45);
    });
  }

  /** Soft firework pop for Zone 3 100% completion celebration. */
  public playFireworkPop(): void {
    this.playTone(220, 0.12, 'sine', 0.08, 95);
    setTimeout(() => this.playTone(1240 + Math.random() * 480, 0.14, 'triangle', 0.06), 40);
  }

  /** Gentle double-thud alert when dump bed reaches max capacity. */
  public playCargoFull(): void {
    this.playTone(260, 0.09, 'sine', 0.1, 190);
    setTimeout(() => this.playTone(220, 0.12, 'sine', 0.1, 165), 95);
  }

  /** Celebratory fanfare when clearing 100% of a zone. */
  public playZoneClear(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      setTimeout(() => this.playTone(freq, 0.18, 'triangle', 0.12), idx * 75);
    });
  }

  public playClick(): void {
    this.playTone(540, 0.055, 'triangle', 0.085);
  }

  public playStart(): void {
    this.playTone(440, 0.08, 'sine', 0.1);
    setTimeout(() => this.playTone(660, 0.12, 'sine', 0.1), 65);
  }

  public playReward(): void {
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      setTimeout(() => this.playTone(freq, 0.1, 'triangle', 0.1), idx * 75);
    });
  }
}
