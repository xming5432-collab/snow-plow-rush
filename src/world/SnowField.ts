import * as THREE from 'three';
import { ZONE_DEFINITIONS, type ZoneDefinition } from '../config/gameConfig.ts';
import type { BladeFootprint } from '../entities/PlowTruck.ts';

export interface OpenedChestEvent {
  x: number;
  z: number;
}

export interface PlowStepResult {
  clearedNow: number;
  cargoUnitsAdded: number;
  iceShatteredNow: number;
  hitResistantIce: boolean;
  firstShatteredIcePos: { x: number; z: number } | null;
  openedChests: OpenedChestEvent[];
  leftCleared: number;
  rightCleared: number;
  touchedWhileFull: number;
}

interface BuriedChest {
  group: THREE.Group;
  lidPivot: THREE.Group;
  glowRing: THREE.Mesh;
  x: number;
  z: number;
  coveringIndices: number[];
  opened: boolean;
  openAnim: number;
}

const MAX_INSTANCES = 3600; // Covers up to 68 * 48 = 3,264 blocks in a single InstancedMesh!

export class SnowField {
  public readonly mesh: THREE.InstancedMesh;
  private readonly chestsGroup = new THREE.Group();
  private chests: BuriedChest[] = [];

  private zoneDef: ZoneDefinition = ZONE_DEFINITIONS[1];
  private cols = 54;
  private rows = 38;
  public totalBlocks = 54 * 38;

  private minX = -12.55;
  private maxX = 12.55;
  private minZ = -10.55;
  private maxZ = 6.0;
  private stepX = 0.48;
  private stepZ = 0.44;

  private readonly cellX = new Float32Array(MAX_INSTANCES);
  private readonly cellZ = new Float32Array(MAX_INSTANCES);
  private readonly baseHeight = new Float32Array(MAX_INSTANCES);
  private readonly isHardIce = new Uint8Array(MAX_INSTANCES);
  private readonly iceHp = new Uint8Array(MAX_INSTANCES);
  private readonly iceHitCooldown = new Float32Array(MAX_INSTANCES);
  // 0 = intact, 1 = shrinking/animating out, 2 = cleared, 3 = dropping in
  private readonly state = new Uint8Array(MAX_INSTANCES);
  private readonly animProgress = new Float32Array(MAX_INSTANCES);
  private readonly activeIndices: number[] = [];

  private clearedCount = 0;
  private elapsed = 0;

  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly dummyMat = new THREE.Matrix4();
  private readonly stepResult: PlowStepResult = {
    clearedNow: 0,
    cargoUnitsAdded: 0,
    iceShatteredNow: 0,
    hitResistantIce: false,
    firstShatteredIcePos: null,
    openedChests: [],
    leftCleared: 0,
    rightCleared: 0,
    touchedWhileFull: 0,
  };

  constructor(scene: THREE.Scene) {
    const geo = this.createBeveledSnowGeometry(0.52, 0.5);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    scene.add(this.mesh, this.chestsGroup);
    this.loadZone(ZONE_DEFINITIONS[1], false);
  }

  private createBeveledSnowGeometry(width: number, depth: number): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(width, 1.0, depth, 1, 2, 1);
    geo.translate(0, 0.5, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > 0.95) {
        pos.setX(i, pos.getX(i) * 0.85);
        pos.setZ(i, pos.getZ(i) * 0.85);
      } else if (y > 0.45) {
        pos.setX(i, pos.getX(i) * 0.97);
        pos.setZ(i, pos.getZ(i) * 0.97);
      }
    }
    geo.computeVertexNormals();
    return geo;
  }

  private computeDriftHeight(wx: number, wz: number, zoneId: number): number {
    const wave1 = Math.sin(wx * 0.38 + 0.6) * Math.cos(wz * 0.35 - 0.3);
    const wave2 = Math.sin((wx + wz) * 0.68) * 0.45;
    const zoneExtra = (zoneId - 1) * 0.1;
    const edgeBoost = Math.min(1, Math.hypot(wx * 0.75, wz + 2.0) / 14.5) * 0.22;
    return THREE.MathUtils.clamp(0.42 + zoneExtra + wave1 * 0.17 + wave2 * 0.1 + edgeBoost, 0.28, 1.02);
  }

  private isCellHardIce(wx: number, wz: number): boolean {
    if (!this.zoneDef.hasHardIce) return false;
    // Scenic frozen glacial ribbons & diamond clusters across Zone 3 Alpine Plaza
    const ribbon = Math.abs(Math.sin(wx * 0.28 + wz * 0.22)) < 0.24;
    const cluster1 = Math.hypot(wx + 7.5, wz + 4.5) < 3.4;
    const cluster2 = Math.hypot(wx - 7.8, wz + 2.2) < 3.5;
    const cluster3 = Math.hypot(wx, wz - 6.8) < 3.2;
    // Leave southern entrance strip regular snow so player can start smoothly
    if (wz > 5.2) return false;
    return ribbon || cluster1 || cluster2 || cluster3;
  }

  public loadZone(def: ZoneDefinition, animateDropIn = false): void {
    this.zoneDef = def;
    this.cols = def.snowCols;
    this.rows = def.snowRows;
    this.totalBlocks = this.cols * this.rows;
    this.mesh.count = this.totalBlocks;

    this.minX = def.snowMinX + 0.25;
    this.maxX = def.snowMaxX - 0.25;
    this.minZ = def.snowMinZ + 0.25;
    this.maxZ = def.snowMaxZ - 0.22;
    this.stepX = (this.maxX - this.minX) / (this.cols - 1);
    this.stepZ = (this.maxZ - this.minZ) / (this.rows - 1);

    this.populateGrid(animateDropIn);
    this.spawnBuriedChests(def.chestCount);
  }

  private populateGrid(animateDropIn: boolean): void {
    const color = new THREE.Color();
    this.clearedCount = 0;
    this.activeIndices.length = 0;

    const scaleXZ_X = (this.stepX * 1.08) / 0.52;
    const scaleXZ_Z = (this.stepZ * 1.08) / 0.5;

    let idx = 0;
    for (let r = 0; r < this.rows; r++) {
      const wz = this.minZ + r * this.stepZ;
      for (let c = 0; c < this.cols; c++) {
        const jitterX = (((r * 17 + c * 31) % 7) - 3) * 0.008;
        const jitterZ = (((r * 29 + c * 13) % 7) - 3) * 0.008;
        const wx = this.minX + c * this.stepX + jitterX;
        const zz = wz + jitterZ;

        const hardIce = this.isCellHardIce(wx, zz);
        const h = hardIce
          ? this.computeDriftHeight(wx, zz, this.zoneDef.id) * 1.15
          : this.computeDriftHeight(wx, zz, this.zoneDef.id);

        this.cellX[idx] = wx;
        this.cellZ[idx] = zz;
        this.baseHeight[idx] = h;
        this.isHardIce[idx] = hardIce ? 1 : 0;
        this.iceHp[idx] = hardIce ? 4 : 1;
        this.iceHitCooldown[idx] = 0;

        if (animateDropIn) {
          this.state[idx] = 3;
          this.animProgress[idx] = -(r * 0.007 + (c % 6) * 0.014);
          this.activeIndices.push(idx);
          this.dummyPos.set(wx, 2.5, zz);
          this.dummyScale.set(0.001, 0.001, 0.001);
        } else {
          this.state[idx] = 0;
          this.animProgress[idx] = 0;
          this.dummyPos.set(wx, 0, zz);
          this.dummyScale.set(scaleXZ_X, h, scaleXZ_Z);
        }

        this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.mesh.setMatrixAt(idx, this.dummyMat);

        if (hardIce) {
          // Vivid glacial sky-cyan crystal tint so players instantly spot Hard Ice!
          const iceShade = ((r + c) % 3) * 0.04;
          color.setRGB(0.38 + iceShade, 0.82 + iceShade * 0.6, 0.99);
        } else {
          const t = THREE.MathUtils.clamp((h - 0.28) / 0.65, 0, 1);
          color.setRGB(
            THREE.MathUtils.lerp(0.87, 1.0, t),
            THREE.MathUtils.lerp(0.94, 1.0, t),
            1.0,
          );
        }
        this.mesh.setColorAt(idx, color);
        idx++;
      }
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnBuriedChests(count: number): void {
    // Clear existing chest meshes
    this.chests = [];
    while (this.chestsGroup.children.length > 0) {
      const ch = this.chestsGroup.children.pop()!;
      ch.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mt) => mt.dispose());
        }
      });
    }

    if (count <= 0) return;

    const spanX = (this.maxX - this.minX) * 0.34;
    const midZ = (this.minZ + this.maxZ) * 0.45;
    const spanZ = (this.maxZ - this.minZ) * 0.3;

    const candidateSpots: Array<[number, number]> = [
      [-spanX, midZ - spanZ],
      [spanX, midZ - spanZ * 0.85],
      [-spanX * 0.82, midZ + spanZ * 0.72],
      [spanX * 0.88, midZ + spanZ * 0.65],
      [0, midZ - spanZ * 0.1],
    ];

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.55 });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xd97706,
      emissiveIntensity: 0.65,
      roughness: 0.24,
      metalness: 0.6,
    });
    const gemMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfbbf24,
      emissiveIntensity: 1.4,
      roughness: 0.15,
    });

    for (let i = 0; i < Math.min(count, candidateSpots.length); i++) {
      const [cx, cz] = candidateSpots[i];
      const group = new THREE.Group();
      group.position.set(cx, 0, cz);

      const base = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.44, 0.68), woodMat);
      base.position.y = 0.22;
      base.castShadow = true;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.72), goldMat);
      trim.position.y = 0.42;

      const treasurePile = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), gemMat);
      treasurePile.position.set(0, 0.42, 0);
      treasurePile.scale.set(1.2, 0.55, 0.85);

      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.44, -0.32);

      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.26, 0.68), goldMat);
      lid.position.set(0, 0.13, 0.32);
      lid.castShadow = true;

      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.08), gemMat);
      latch.position.set(0, 0.04, 0.67);
      lidPivot.add(lid, latch);

      // Subtle golden beacon ring peeking slightly so attentive players spot buried treasure!
      const glowRing = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.78, 24),
        new THREE.MeshBasicMaterial({
          color: 0xfde047,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        }),
      );
      glowRing.rotation.x = -Math.PI / 2;
      glowRing.position.y = 0.88;

      group.add(base, trim, treasurePile, lidPivot, glowRing);
      this.chestsGroup.add(group);

      // Collect snow indices covering this chest
      const coveringIndices: number[] = [];
      for (let idx = 0; idx < this.totalBlocks; idx++) {
        const dx = this.cellX[idx] - cx;
        const dz = this.cellZ[idx] - cz;
        if (dx * dx + dz * dz <= 1.05 * 1.05) {
          coveringIndices.push(idx);
          // Heap extra snow right over the buried chest!
          this.baseHeight[idx] = Math.max(this.baseHeight[idx], 0.86);
        }
      }

      this.chests.push({
        group,
        lidPivot,
        glowRing,
        x: cx,
        z: cz,
        coveringIndices,
        opened: false,
        openAnim: 0,
      });
    }
  }

  public respawnSnowfall(): void {
    this.populateGrid(true);
    this.spawnBuriedChests(this.zoneDef.chestCount);
  }

  public getClearedCount(): number {
    return this.clearedCount;
  }

  public getProgressRatio(): number {
    return this.totalBlocks > 0 ? this.clearedCount / this.totalBlocks : 0;
  }

  public stepPlowAndAnimate(
    dt: number,
    blade: BladeFootprint,
    availableCapacity: number,
    canShatterIce: boolean,
    isMoving: boolean,
  ): PlowStepResult {
    this.elapsed += dt;
    this.stepResult.clearedNow = 0;
    this.stepResult.cargoUnitsAdded = 0;
    this.stepResult.iceShatteredNow = 0;
    this.stepResult.hitResistantIce = false;
    this.stepResult.firstShatteredIcePos = null;
    this.stepResult.openedChests.length = 0;
    this.stepResult.leftCleared = 0;
    this.stepResult.rightCleared = 0;
    this.stepResult.touchedWhileFull = 0;

    let matrixDirty = false;
    let remainingCap = Math.max(0, Math.floor(availableCapacity));

    const scaleXZ_X = (this.stepX * 1.08) / 0.52;
    const scaleXZ_Z = (this.stepZ * 1.08) / 0.5;

    // 1) Spatial grid window around blade footprint
    const reach = blade.halfWidth + blade.halfDepth + 0.5;
    if (
      blade.centerZ - reach <= this.maxZ + 0.4 &&
      blade.centerZ + reach >= this.minZ - 0.4 &&
      blade.centerX - reach <= this.maxX + 0.4 &&
      blade.centerX + reach >= this.minX - 0.4
    ) {
      const cMin = Math.max(0, Math.floor((blade.centerX - reach - this.minX) / this.stepX));
      const cMax = Math.min(this.cols - 1, Math.ceil((blade.centerX + reach - this.minX) / this.stepX));
      const rMin = Math.max(0, Math.floor((blade.centerZ - reach - this.minZ) / this.stepZ));
      const rMax = Math.min(this.rows - 1, Math.ceil((blade.centerZ + reach - this.minZ) / this.stepZ));

      const padW = blade.halfWidth + this.stepX * 0.36;
      const padD = blade.halfDepth + this.stepZ * 0.36;

      for (let r = rMin; r <= rMax; r++) {
        const rowOffset = r * this.cols;
        for (let c = cMin; c <= cMax; c++) {
          const idx = rowOffset + c;
          if (this.iceHitCooldown[idx] > 0) {
            this.iceHitCooldown[idx] = Math.max(0, this.iceHitCooldown[idx] - dt);
          }
          if (this.state[idx] !== 0) continue;

          const dx = this.cellX[idx] - blade.centerX;
          const dz = this.cellZ[idx] - blade.centerZ;
          const localRight = dx * blade.rightX + dz * blade.rightZ;
          if (Math.abs(localRight) > padW) continue;

          const localFwd = dx * blade.forwardX + dz * blade.forwardZ;
          if (Math.abs(localFwd) > padD) continue;

          if (remainingCap <= 0) {
            if (isMoving) this.stepResult.touchedWhileFull++;
            continue;
          }

          const hardIce = this.isHardIce[idx] === 1;
          if (hardIce && !canShatterIce) {
            // Low-level blade chips hard ice slowly instead of shattering cleanly
            if (isMoving && this.iceHitCooldown[idx] <= 0) {
              this.iceHitCooldown[idx] = 0.52;
              this.iceHp[idx] = Math.max(0, this.iceHp[idx] - 1);
              this.stepResult.hitResistantIce = true;

              if (this.iceHp[idx] > 0) {
                const damagedH = this.baseHeight[idx] * (0.45 + this.iceHp[idx] * 0.13);
                this.dummyPos.set(this.cellX[idx], 0, this.cellZ[idx]);
                this.dummyScale.set(scaleXZ_X, damagedH, scaleXZ_Z);
                this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
                this.mesh.setMatrixAt(idx, this.dummyMat);
                matrixDirty = true;
                continue;
              }
            } else {
              continue;
            }
          }

          // Clear snow or shatter ice!
          this.state[idx] = 1;
          this.animProgress[idx] = 0;
          this.activeIndices.push(idx);
          this.clearedCount++;
          const cargoWeight = hardIce ? 2 : 1;
          remainingCap = Math.max(0, remainingCap - cargoWeight);
          this.stepResult.clearedNow++;
          this.stepResult.cargoUnitsAdded += cargoWeight;

          if (hardIce) {
            this.stepResult.iceShatteredNow++;
            if (!this.stepResult.firstShatteredIcePos) {
              this.stepResult.firstShatteredIcePos = { x: this.cellX[idx], z: this.cellZ[idx] };
            }
          }

          if (localRight <= 0) this.stepResult.leftCleared++;
          else this.stepResult.rightCleared++;
        }
      }
    }

    // 2) Check buried treasure chests
    for (const chest of this.chests) {
      if (!chest.opened) {
        let remainingCover = 0;
        for (const cIdx of chest.coveringIndices) {
          if (this.state[cIdx] === 0 || this.state[cIdx] === 3) {
            remainingCover++;
          }
        }
        const ringMat = chest.glowRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = 0.3 + Math.sin(this.elapsed * 6) * 0.2;

        if (remainingCover <= Math.min(2, Math.floor(chest.coveringIndices.length * 0.2))) {
          chest.opened = true;
          chest.glowRing.visible = false;
          this.stepResult.openedChests.push({ x: chest.x, z: chest.z });
        }
      } else if (chest.openAnim < 1) {
        chest.openAnim = Math.min(1, chest.openAnim + dt * 4.2);
        const ease = 1 - Math.pow(1 - chest.openAnim, 3);
        chest.lidPivot.rotation.x = -ease * 1.95;
        chest.group.scale.setScalar(1 + Math.sin(chest.openAnim * Math.PI) * 0.22);
      }
    }

    // 3) Advance block shrink & drop-in animations
    for (let i = this.activeIndices.length - 1; i >= 0; i--) {
      const idx = this.activeIndices[i];
      const st = this.state[idx];

      if (st === 1) {
        const nextP = this.animProgress[idx] + dt * 6.4;
        if (nextP >= 1) {
          this.state[idx] = 2;
          this.dummyPos.set(this.cellX[idx], -5, this.cellZ[idx]);
          this.dummyScale.set(0.0001, 0.0001, 0.0001);
          this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
          this.mesh.setMatrixAt(idx, this.dummyMat);

          this.activeIndices[i] = this.activeIndices[this.activeIndices.length - 1];
          this.activeIndices.pop();
        } else {
          this.animProgress[idx] = nextP;
          const inv = 1 - nextP;
          const ease = inv * inv;
          const popY = Math.sin(nextP * Math.PI) * 0.14;
          this.dummyPos.set(this.cellX[idx], popY, this.cellZ[idx]);
          this.dummyScale.set(
            scaleXZ_X * (0.35 + ease * 0.65),
            Math.max(0.02, this.baseHeight[idx] * ease),
            scaleXZ_Z * (0.35 + ease * 0.65),
          );
          this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
          this.mesh.setMatrixAt(idx, this.dummyMat);
        }
        matrixDirty = true;
      } else if (st === 3) {
        const nextP = this.animProgress[idx] + dt * 2.6;
        if (nextP >= 1) {
          this.state[idx] = 0;
          this.animProgress[idx] = 0;
          this.dummyPos.set(this.cellX[idx], 0, this.cellZ[idx]);
          this.dummyScale.set(scaleXZ_X, this.baseHeight[idx], scaleXZ_Z);
          this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
          this.mesh.setMatrixAt(idx, this.dummyMat);

          this.activeIndices[i] = this.activeIndices[this.activeIndices.length - 1];
          this.activeIndices.pop();
        } else if (nextP > 0) {
          this.animProgress[idx] = nextP;
          const ease = 1 - Math.pow(1 - nextP, 3);
          this.dummyPos.set(this.cellX[idx], (1 - ease) * 2.2, this.cellZ[idx]);
          this.dummyScale.set(scaleXZ_X * ease, this.baseHeight[idx] * ease, scaleXZ_Z * ease);
          this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
          this.mesh.setMatrixAt(idx, this.dummyMat);
        } else {
          this.animProgress[idx] = nextP;
        }
        matrixDirty = true;
      }
    }

    if (matrixDirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }

    return this.stepResult;
  }

  public forceClearAllForDebug(): number {
    let newlyCleared = 0;
    for (let idx = 0; idx < this.totalBlocks; idx++) {
      if (this.state[idx] !== 2) {
        if (this.state[idx] !== 1) {
          this.clearedCount++;
          newlyCleared++;
        }
        this.state[idx] = 2;
        this.dummyPos.set(this.cellX[idx], -5, this.cellZ[idx]);
        this.dummyScale.set(0.0001, 0.0001, 0.0001);
        this.dummyMat.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.mesh.setMatrixAt(idx, this.dummyMat);
      }
    }
    this.activeIndices.length = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    return newlyCleared;
  }
}
