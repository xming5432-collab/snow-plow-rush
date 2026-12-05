import * as THREE from 'three';
import type { BladeFootprint } from '../entities/PlowTruck.ts';

interface ParticleItem {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
}

interface FlyingChunk {
  active: boolean;
  age: number;
  duration: number;
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  arcHeight: number;
  onArrive?: () => void;
}

interface FireworkShell {
  x: number;
  y: number;
  z: number;
  targetY: number;
  vy: number;
  palette: number[];
  onBurst?: () => void;
}

const MAX_PARTICLES = 320;
const MAX_CHUNKS = 40;

export class EffectsSystem {
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly chunkMesh: THREE.InstancedMesh;
  private readonly particles: ParticleItem[] = [];
  private readonly chunks: FlyingChunk[] = [];
  private readonly fireworkShells: FireworkShell[] = [];
  private particleCursor = 0;
  private chunkCursor = 0;

  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly dummyMat = new THREE.Matrix4();
  private readonly tempColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const pGeo = new THREE.DodecahedronGeometry(0.16, 0);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.08,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;

    const chunkGeo = new THREE.DodecahedronGeometry(0.24, 1);
    const chunkMat = new THREE.MeshStandardMaterial({
      color: 0xf8fcff,
      roughness: 0.65,
      metalness: 0.0,
    });
    this.chunkMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, MAX_CHUNKS);
    this.chunkMesh.castShadow = true;
    this.chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chunkMesh.frustumCulled = false;

    this.dummyScale.setScalar(0.0001);
    this.dummyPos.set(0, -10, 0);
    this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
    this.tempColor.setHex(0xffffff);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        age: 0,
        life: 0.5,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 11.5,
        size: 1,
      });
      this.particleMesh.setMatrixAt(i, this.dummyMat);
      this.particleMesh.setColorAt(i, this.tempColor);
    }

    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks.push({
        active: false,
        age: 0,
        duration: 0.36,
        sx: 0,
        sy: -10,
        sz: 0,
        tx: 0,
        ty: -10,
        tz: 0,
        arcHeight: 1.8,
      });
      this.chunkMesh.setMatrixAt(i, this.dummyMat);
    }

    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.chunkMesh.instanceMatrix.needsUpdate = true;

    scene.add(this.particleMesh, this.chunkMesh);
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    colorHex: number,
    gravity = 11.5,
  ): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    const p = this.particles[idx];
    p.active = true;
    p.age = 0;
    p.life = life;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.size = size;

    this.tempColor.setHex(colorHex);
    this.particleMesh.setColorAt(idx, this.tempColor);
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  /** Spawns fountains of snow (plus golden sparks if Golden Mega Plow is active) from blade tips. */
  public emitBladeSpray(
    blade: BladeFootprint,
    leftCount: number,
    rightCount: number,
    golden = false,
  ): void {
    const emitSide = (tipX: number, tipZ: number, dirSign: -1 | 1, count: number) => {
      const burst = Math.min(8, count);
      for (let i = 0; i < burst; i++) {
        const outSpeed = 2.9 + Math.random() * 2.8;
        const fwdSpeed = 0.6 + Math.random() * 1.6;
        const color = golden && i % 3 === 0 ? 0xfde047 : 0xffffff;
        this.spawnParticle(
          tipX + (Math.random() - 0.5) * 0.22,
          0.28 + Math.random() * 0.22,
          tipZ + (Math.random() - 0.5) * 0.22,
          blade.rightX * dirSign * outSpeed + blade.forwardX * fwdSpeed + (Math.random() - 0.5) * 0.7,
          2.6 + Math.random() * 2.3,
          blade.rightZ * dirSign * outSpeed + blade.forwardZ * fwdSpeed + (Math.random() - 0.5) * 0.7,
          0.36 + Math.random() * 0.24,
          0.82 + Math.random() * 0.75,
          color,
        );
      }
    };

    if (leftCount > 0) emitSide(blade.leftTipX, blade.leftTipZ, -1, leftCount + 1);
    if (rightCount > 0) emitSide(blade.rightTipX, blade.rightTipZ, 1, rightCount + 1);
  }

  /** Crystalline cyan shard burst when shattering Zone 3 hard ice blocks. */
  public emitIceShatter(x: number, z: number): void {
    const colors = [0x38bdf8, 0x7dd3fc, 0xe0f2fe];
    for (let i = 0; i < 6; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 2.8;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.3,
        0.35 + Math.random() * 0.25,
        z + (Math.random() - 0.5) * 0.3,
        Math.cos(angle) * spd,
        3.2 + Math.random() * 2.4,
        Math.sin(angle) * spd,
        0.38 + Math.random() * 0.18,
        0.85 + Math.random() * 0.45,
        colors[i % colors.length],
        13.5,
      );
    }
  }

  /** Glittering golden particle burst for Upgrade Pad purchases & Treasure Chest discoveries! */
  public emitGoldBurst(x: number, y: number, z: number, count = 26): void {
    const goldPalette = [0xfde047, 0xfbbf24, 0xf59e0b, 0xfffbeb];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 2.0 + Math.random() * 3.6;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.35,
        y + Math.random() * 0.25,
        z + (Math.random() - 0.5) * 0.35,
        Math.cos(angle) * spd,
        3.8 + Math.random() * 3.4,
        Math.sin(angle) * spd,
        0.55 + Math.random() * 0.3,
        0.95 + Math.random() * 0.65,
        goldPalette[i % goldPalette.length],
        10.5,
      );
    }
  }

  /** Launches celebratory aerial fireworks over the plaza (Zone 3 100% Clear!). */
  public launchCelebrationFireworks(halfWidth: number, halfDepth: number, onBurstAudio?: () => void): void {
    const palettes = [
      [0xfde047, 0xf97316, 0xfffbeb],
      [0x38bdf8, 0xa855f7, 0xf472b6],
      [0x34d399, 0xfbbf24, 0x60a5fa],
      [0xfb7185, 0xfacc15, 0xffffff],
    ];
    for (let i = 0; i < 6; i++) {
      window.setTimeout(() => {
        const fx = (Math.random() - 0.5) * halfWidth * 1.1;
        const fz = (Math.random() - 0.5) * halfDepth * 0.9 - 2;
        this.fireworkShells.push({
          x: fx,
          y: 0.5,
          z: fz,
          targetY: 7.2 + Math.random() * 2.8,
          vy: 14.5 + Math.random() * 2.5,
          palette: palettes[i % palettes.length],
          onBurst: onBurstAudio,
        });
      }, i * 340);
    }
  }

  /** Warm steam & gold spark puff when a snow chunk melts inside the furnace. */
  public emitFurnaceSteam(x: number, y: number, z: number): void {
    for (let i = 0; i < 4; i++) {
      const isSpark = i === 0;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.45,
        y + 0.15,
        z + (Math.random() - 0.5) * 0.45,
        (Math.random() - 0.5) * 1.6,
        2.5 + Math.random() * 1.8,
        (Math.random() - 0.5) * 1.6,
        0.48 + Math.random() * 0.2,
        isSpark ? 0.85 : 1.18 + Math.random() * 0.45,
        isSpark ? 0xfbbf24 : 0xffffff,
        isSpark ? 7.5 : -1.5,
      );
    }
  }

  /** Launches a 3D snow chunk along a parabolic arc from the truck's dump bed into the Melt Zone furnace. */
  public spawnMeltingSnowChunk(
    from: THREE.Vector3,
    toX: number,
    toY: number,
    toZ: number,
    onArrive?: () => void,
  ): void {
    const c = this.chunks[this.chunkCursor];
    this.chunkCursor = (this.chunkCursor + 1) % MAX_CHUNKS;
    c.active = true;
    c.age = 0;
    c.duration = 0.34 + Math.random() * 0.08;
    c.sx = from.x + (Math.random() - 0.5) * 0.55;
    c.sy = from.y + Math.random() * 0.2;
    c.sz = from.z + (Math.random() - 0.5) * 0.55;
    c.tx = toX + (Math.random() - 0.5) * 0.28;
    c.ty = toY;
    c.tz = toZ + (Math.random() - 0.5) * 0.28;
    c.arcHeight = 1.65 + Math.random() * 0.75;
    c.onArrive = onArrive;
  }

  public update(dt: number): void {
    // 1) Rising firework shells -> aerial starbursts
    for (let i = this.fireworkShells.length - 1; i >= 0; i--) {
      const sh = this.fireworkShells[i];
      sh.y += sh.vy * dt;
      this.spawnParticle(sh.x, sh.y, sh.z, 0, -1, 0, 0.16, 0.65, 0xfde047, 2);
      if (sh.y >= sh.targetY) {
        sh.onBurst?.();
        const burstCount = 34;
        for (let b = 0; b < burstCount; b++) {
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const spd = 4.2 + Math.random() * 4.2;
          this.spawnParticle(
            sh.x,
            sh.y,
            sh.z,
            Math.sin(phi) * Math.cos(theta) * spd,
            Math.cos(phi) * spd + 1.4,
            Math.sin(phi) * Math.sin(theta) * spd,
            0.75 + Math.random() * 0.4,
            1.15 + Math.random() * 0.6,
            sh.palette[b % sh.palette.length],
            5.2,
          );
        }
        this.fireworkShells.splice(i, 1);
      }
    }

    // 2) Update multi-color particles
    let particleDirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      particleDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummyPos.set(0, -10, 0);
        this.dummyScale.setScalar(0.0001);
      } else {
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y = Math.max(0.05, p.y + p.vy * dt);
        p.z += p.vz * dt;
        const t = p.age / p.life;
        const s = p.size * Math.sin((1 - t * 0.85) * Math.PI * 0.5);
        this.dummyPos.set(p.x, p.y, p.z);
        this.dummyScale.setScalar(Math.max(0.02, s));
      }
      this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
      this.particleMesh.setMatrixAt(i, this.dummyMat);
    }
    if (particleDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }

    // 3) Update flying Melt Zone snow chunks
    let chunkDirty = false;
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const c = this.chunks[i];
      if (!c.active) continue;
      chunkDirty = true;
      c.age += dt;
      if (c.age >= c.duration) {
        c.active = false;
        this.dummyPos.set(0, -10, 0);
        this.dummyScale.setScalar(0.0001);
        this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.chunkMesh.setMatrixAt(i, this.dummyMat);
        this.emitFurnaceSteam(c.tx, c.ty, c.tz);
        c.onArrive?.();
        c.onArrive = undefined;
      } else {
        const t = c.age / c.duration;
        const x = THREE.MathUtils.lerp(c.sx, c.tx, t);
        const z = THREE.MathUtils.lerp(c.sz, c.tz, t);
        const y = THREE.MathUtils.lerp(c.sy, c.ty, t) + Math.sin(t * Math.PI) * c.arcHeight;
        const scale = 1.05 - t * 0.35;
        this.dummyPos.set(x, y, z);
        this.dummyScale.setScalar(scale);
        this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.chunkMesh.setMatrixAt(i, this.dummyMat);
      }
    }
    if (chunkDirty) {
      this.chunkMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
