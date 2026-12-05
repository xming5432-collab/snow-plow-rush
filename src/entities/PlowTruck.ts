import * as THREE from 'three';
import { getBladeWidth, getTruckSpeed, getTurnResponse, ZONE_DEFINITIONS } from '../config/gameConfig.ts';

export interface BladeFootprint {
  centerX: number;
  centerZ: number;
  forwardX: number;
  forwardZ: number;
  rightX: number;
  rightZ: number;
  halfWidth: number;
  halfDepth: number;
  leftTipX: number;
  leftTipZ: number;
  rightTipX: number;
  rightTipZ: number;
}

const BASE_BLADE_MODEL_WIDTH = 2.4;

export class PlowTruck {
  public readonly root = new THREE.Group();
  private readonly suspensionGroup = new THREE.Group();
  private readonly bladeGroup = new THREE.Group();
  private readonly beaconArm = new THREE.Group();
  private readonly beaconDomeMat: THREE.MeshStandardMaterial;
  private readonly bladePrimaryMat: THREE.MeshStandardMaterial;
  private readonly bladeTrimMat: THREE.MeshStandardMaterial;
  private readonly cargoSnowGroup = new THREE.Group();
  private readonly fullSprite: THREE.Sprite;
  private readonly bedSideExtensions: THREE.Mesh[] = [];
  private readonly frontWheelPivots: THREE.Group[] = [];
  private readonly wheelMeshes: THREE.Mesh[] = [];

  private arenaHalfWidth = ZONE_DEFINITIONS[1].halfWidth;
  private arenaHalfDepth = ZONE_DEFINITIONS[1].halfDepth;

  private baseBladeWidth = BASE_BLADE_MODEL_WIDTH;
  private goldenMegaActive = false;
  private bladePopBoost = 0;

  private baseMoveSpeed = getTruckSpeed(1);
  private turnResponse = getTurnResponse(1);
  private currentSpeedRatio = 0;
  private iceSlowdownTimer = 0;
  private pitchAngle = 0;
  private rollAngle = 0;
  private plowVibration = 0;
  private cargoFillRatio = 0;
  private displayedCargoRatio = 0;
  private isCargoFull = false;
  private fullBadgeScale = 0;
  private elapsed = 0;

  private readonly footprint: BladeFootprint = {
    centerX: 0,
    centerZ: 0,
    forwardX: 0,
    forwardZ: 1,
    rightX: 1,
    rightZ: 0,
    halfWidth: 1.2,
    halfDepth: 0.55,
    leftTipX: 0,
    leftTipZ: 0,
    rightTipX: 0,
    rightTipZ: 0,
  };

  private readonly bedWorldVec = new THREE.Vector3();

  constructor() {
    const z1 = ZONE_DEFINITIONS[1];
    this.root.position.set(z1.playerSpawn.x, 0, z1.playerSpawn.z);
    this.root.rotation.y = Math.PI;

    this.root.add(this.suspensionGroup);

    // Materials — vibrant glossy toy red & highway yellow
    const redMat = new THREE.MeshStandardMaterial({ color: 0xe62436, roughness: 0.32, metalness: 0.08 });
    const darkRedMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.42, metalness: 0.08 });
    this.bladePrimaryMat = new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.28,
      metalness: 0.14,
    });
    this.bladeTrimMat = new THREE.MeshStandardMaterial({
      color: 0xfb8500,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.34,
      metalness: 0.12,
    });
    const yellowRimMat = new THREE.MeshStandardMaterial({ color: 0xffb703, roughness: 0.3, metalness: 0.1 });
    const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.25 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.65 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.15, metalness: 0.2 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xffe082,
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });
    this.beaconDomeMat = new THREE.MeshStandardMaterial({
      color: 0xffca28,
      emissive: 0xff9f00,
      emissiveIntensity: 1.8,
      roughness: 0.18,
    });

    // 1) Heavy frame chassis
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.28, 2.55), chassisMat);
    frame.position.set(0, 0.44, -0.05);
    frame.castShadow = true;
    this.suspensionGroup.add(frame);

    // 2) Cute Toy Cab
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.56, 0.82), redMat);
    hood.position.set(0, 0.84, 0.82);
    hood.castShadow = true;
    hood.receiveShadow = true;

    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.96, 0.98), redMat);
    cab.position.set(0, 1.06, 0.08);
    cab.castShadow = true;
    cab.receiveShadow = true;

    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.12, 0.9), whiteMat);
    roofCap.position.set(0, 1.58, 0.07);
    roofCap.castShadow = true;

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.42, 0.08), glassMat);
    windshield.position.set(0, 1.24, 0.56);

    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.38, 0.62), glassMat);
    sideWin.position.set(0, 1.24, 0.08);

    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.34, 0.08), chromeMat);
    grille.position.set(0, 0.8, 1.24);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.22, 0.2), chromeMat);
    bumper.position.set(0, 0.52, 1.26);
    bumper.castShadow = true;

    const hlLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12), headlightMat);
    hlLeft.rotation.x = Math.PI / 2;
    hlLeft.position.set(-0.52, 0.82, 1.24);

    const hlRight = hlLeft.clone();
    hlRight.position.x = 0.52;

    for (const sx of [-0.62, 0.62]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 1.05, 8), chromeMat);
      pipe.position.set(sx, 1.26, -0.44);
      pipe.castShadow = true;
      this.suspensionGroup.add(pipe);
    }

    this.suspensionGroup.add(hood, cab, roofCap, windshield, sideWin, grille, bumper, hlLeft, hlRight);

    // 3) Rotating Amber Roof Warning Light
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.1, 12), chassisMat);
    beaconBase.position.set(0, 1.68, 0.12);
    const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.22, 12), this.beaconDomeMat);
    beaconDome.position.set(0, 1.82, 0.12);

    this.beaconArm.position.set(0, 1.82, 0.12);
    const reflectorMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, opacity: 0.65 });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.08), reflectorMat);
    this.beaconArm.add(beam);

    this.suspensionGroup.add(beaconBase, beaconDome, this.beaconArm);

    // 4) Rear Dump Bed + Dynamic 3D Snow Mound
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.16, 1.22), darkRedMat);
    bedFloor.position.set(0, 0.64, -1.04);
    bedFloor.castShadow = true;
    bedFloor.receiveShadow = true;

    const wallSideGeo = new THREE.BoxGeometry(0.12, 0.48, 1.22);
    const leftWall = new THREE.Mesh(wallSideGeo, redMat);
    leftWall.position.set(-0.68, 0.92, -1.04);
    leftWall.castShadow = true;

    const rightWall = new THREE.Mesh(wallSideGeo, redMat);
    rightWall.position.set(0.68, 0.92, -1.04);
    rightWall.castShadow = true;

    const tailGate = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.46, 0.12), yellowRimMat);
    tailGate.position.set(0, 0.91, -1.62);
    tailGate.castShadow = true;

    const extGeo = new THREE.BoxGeometry(0.09, 0.24, 1.18);
    const leftExt = new THREE.Mesh(extGeo, yellowRimMat);
    leftExt.position.set(-0.68, 1.22, -1.04);
    const rightExt = new THREE.Mesh(extGeo, yellowRimMat);
    rightExt.position.set(0.68, 1.22, -1.04);
    this.bedSideExtensions.push(leftExt, rightExt);

    this.suspensionGroup.add(bedFloor, leftWall, rightWall, tailGate, leftExt, rightExt);

    this.cargoSnowGroup.position.set(0, 0.74, -1.04);
    const cargoSnowMat = new THREE.MeshStandardMaterial({
      color: 0xf8fcff,
      roughness: 0.78,
      metalness: 0.0,
    });
    const baseHeap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.55, 1.04), cargoSnowMat);
    baseHeap.position.y = 0.24;
    baseHeap.castShadow = true;

    const dome1 = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), cargoSnowMat);
    dome1.position.set(-0.18, 0.5, 0.1);
    dome1.scale.set(1.15, 0.85, 1.0);

    const dome2 = new THREE.Mesh(new THREE.SphereGeometry(0.44, 10, 8), cargoSnowMat);
    dome2.position.set(0.22, 0.48, -0.14);
    dome2.scale.set(1.1, 0.82, 1.05);

    const peak = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), cargoSnowMat);
    peak.position.set(0, 0.64, -0.02);

    this.cargoSnowGroup.add(baseHeap, dome1, dome2, peak);
    this.cargoSnowGroup.visible = false;
    this.suspensionGroup.add(this.cargoSnowGroup);

    // 5) Curved Heavy-Duty Yellow Snow Blade
    this.buildCurvedPlowBlade(this.bladePrimaryMat, this.bladeTrimMat, chassisMat);

    // 6) Four Chunky Toy Wheels
    this.buildWheels(chassisMat, yellowRimMat);

    // 7) Lightweight Overhead "FULL!" Camera-Facing Sprite
    this.fullSprite = this.createOverheadFullBadge();
    this.fullSprite.position.set(0, 2.75, -0.35);
    this.fullSprite.visible = false;
    this.root.add(this.fullSprite);
  }

  private createOverheadFullBadge(): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 104;
    const ctx = canvas.getContext('2d')!;

    ctx.beginPath();
    const r = 38;
    ctx.moveTo(12 + r, 10);
    ctx.arcTo(308, 10, 308, 86, r);
    ctx.arcTo(308, 86, 12, 86, r);
    ctx.arcTo(12, 86, 12, 10, r);
    ctx.arcTo(12, 10, 308, 10, r);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, 10, 0, 86);
    grad.addColorStop(0, '#f97316');
    grad.addColorStop(1, '#dc2626');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#fffbeb';
    ctx.stroke();

    // Pointer triangle at bottom center
    ctx.beginPath();
    ctx.moveTo(146, 86);
    ctx.lineTo(160, 101);
    ctx.lineTo(174, 86);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FULL! MELT IT', 160, 49);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 20;
    return sprite;
  }

  private buildCurvedPlowBlade(
    yellowMat: THREE.Material,
    orangeTrimMat: THREE.Material,
    steelMat: THREE.Material,
  ): void {
    for (const ax of [-0.42, 0.42]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.68), steelMat);
      arm.position.set(ax, 0.36, 1.48);
      arm.castShadow = true;
      this.suspensionGroup.add(arm);
    }

    this.bladeGroup.position.set(0, 0, 1.82);

    const segments = 5;
    const totalW = BASE_BLADE_MODEL_WIDTH;
    const segW = totalW / segments + 0.05;

    for (let i = 0; i < segments; i++) {
      const norm = (i / (segments - 1)) * 2 - 1;
      const x = norm * (totalW * 0.5 - segW * 0.42);
      const curveForward = norm * norm * 0.28;
      const yaw = -norm * 0.36;

      const panelPivot = new THREE.Group();
      panelPivot.position.set(x, 0.44, curveForward);
      panelPivot.rotation.y = yaw;

      const lowerPlate = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.52, 0.13), yellowMat);
      lowerPlate.rotation.x = -0.14;
      lowerPlate.castShadow = true;
      lowerPlate.receiveShadow = true;

      const topLip = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.16, 0.18), orangeTrimMat);
      topLip.position.set(0, 0.28, 0.05);
      topLip.rotation.x = 0.38;
      topLip.castShadow = true;

      const scraperEdge = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.1, 0.15), steelMat);
      scraperEdge.position.set(0, -0.26, 0.03);

      panelPivot.add(lowerPlate, topLip, scraperEdge);
      this.bladeGroup.add(panelPivot);
    }

    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.54, 0.42), orangeTrimMat);
      wing.position.set(side * (totalW * 0.5 - 0.02), 0.42, 0.34);
      wing.rotation.y = -side * 0.22;
      wing.castShadow = true;
      this.bladeGroup.add(wing);
    }

    this.suspensionGroup.add(this.bladeGroup);
  }

  private buildWheels(tireMat: THREE.Material, rimMat: THREE.Material): void {
    const tireDarkMat = new THREE.MeshStandardMaterial({ color: 0x181f2c, roughness: 0.82 });
    const positions: Array<{ x: number; z: number; front: boolean }> = [
      { x: -0.76, z: 0.78, front: true },
      { x: 0.76, z: 0.78, front: true },
      { x: -0.76, z: -0.92, front: false },
      { x: 0.76, z: -0.92, front: false },
    ];

    for (const p of positions) {
      const steerPivot = new THREE.Group();
      steerPivot.position.set(p.x, 0.36, p.z);

      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.32, 16), tireDarkMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.34, 10), rimMat);
      hub.rotation.z = Math.PI / 2;

      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.07, 0.24), tireMat);
      tire.add(hub, spoke);

      steerPivot.add(tire);
      this.root.add(steerPivot);
      this.wheelMeshes.push(tire);
      if (p.front) {
        this.frontWheelPivots.push(steerPivot);
      }
    }
  }

  public setArenaBounds(halfWidth: number, halfDepth: number): void {
    this.arenaHalfWidth = halfWidth;
    this.arenaHalfDepth = halfDepth;
  }

  public resetPosition(x: number, z: number): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = Math.PI;
    this.currentSpeedRatio = 0;
    this.pitchAngle = 0;
    this.rollAngle = 0;
  }

  public applyUpgrades(bladeLevel: number, capacityLevel: number, speedLevel: number, animatePop = false): void {
    this.baseBladeWidth = getBladeWidth(bladeLevel);
    this.baseMoveSpeed = getTruckSpeed(speedLevel);
    this.turnResponse = getTurnResponse(speedLevel);

    const railScaleY = 0.4 + (capacityLevel - 1) * 0.22;
    for (const ext of this.bedSideExtensions) {
      ext.scale.y = railScaleY;
      ext.position.y = 1.16 + railScaleY * 0.1;
    }

    if (animatePop) {
      this.bladePopBoost = 0.26;
    } else {
      this.bladeGroup.scale.x = this.effectiveBladeWidth / BASE_BLADE_MODEL_WIDTH;
    }
  }

  public setGoldenMegaPlow(active: boolean): void {
    if (this.goldenMegaActive === active) return;
    this.goldenMegaActive = active;
    this.bladePopBoost = 0.28;

    if (active) {
      this.bladePrimaryMat.color.setHex(0xffe066);
      this.bladePrimaryMat.emissive.setHex(0xff9f00);
      this.bladePrimaryMat.emissiveIntensity = 0.9;
      this.bladePrimaryMat.metalness = 0.55;
      this.bladePrimaryMat.roughness = 0.16;

      this.bladeTrimMat.color.setHex(0xfffbeb);
      this.bladeTrimMat.emissive.setHex(0xffb703);
      this.bladeTrimMat.emissiveIntensity = 0.7;
    } else {
      this.bladePrimaryMat.color.setHex(0xffb703);
      this.bladePrimaryMat.emissive.setHex(0x000000);
      this.bladePrimaryMat.emissiveIntensity = 0;
      this.bladePrimaryMat.metalness = 0.14;
      this.bladePrimaryMat.roughness = 0.28;

      this.bladeTrimMat.color.setHex(0xfb8500);
      this.bladeTrimMat.emissive.setHex(0x000000);
      this.bladeTrimMat.emissiveIntensity = 0;
    }
  }

  public get effectiveBladeWidth(): number {
    return this.goldenMegaActive ? this.baseBladeWidth * 1.55 : this.baseBladeWidth;
  }

  public setCargoRatio(ratio: number, maxCapacityLevel = 1): void {
    this.cargoFillRatio = THREE.MathUtils.clamp(ratio, 0, 1);
    this.isCargoFull = this.cargoFillRatio >= 0.999;
    const heightScale = 1 + (maxCapacityLevel - 1) * 0.085;
    this.cargoSnowGroup.userData.heightScale = heightScale;
  }

  public notifyPlowImpact(clearedCount: number, hitResistantIce = false): void {
    if (clearedCount > 0) {
      this.plowVibration = Math.min(1, this.plowVibration + clearedCount * 0.18);
    }
    if (hitResistantIce) {
      this.iceSlowdownTimer = 0.16;
      this.plowVibration = Math.min(1, this.plowVibration + 0.45);
    }
  }

  public update(dt: number, inputX: number, inputZ: number, canDrive: boolean): void {
    this.elapsed += dt;

    // 1) Beacon spin + Golden Mega Plow shimmer
    this.beaconArm.rotation.y += dt * (this.goldenMegaActive ? 18 : 11.5);
    this.beaconDomeMat.emissiveIntensity = 1.45 + Math.sin(this.elapsed * 16) * 0.5;
    if (this.goldenMegaActive) {
      this.bladePrimaryMat.emissiveIntensity = 0.78 + Math.sin(this.elapsed * 10) * 0.28;
    }

    // 2) Smooth blade scale + elastic upgrade/boost pop
    this.bladePopBoost = Math.max(0, this.bladePopBoost - dt * 1.4);
    const popFactor = 1 + Math.sin(this.bladePopBoost * Math.PI * 4) * this.bladePopBoost * 0.6;
    const targetScaleX = (this.effectiveBladeWidth / BASE_BLADE_MODEL_WIDTH) * popFactor;
    this.bladeGroup.scale.x = THREE.MathUtils.lerp(this.bladeGroup.scale.x, targetScaleX, Math.min(1, dt * 14));
    this.bladeGroup.scale.y = THREE.MathUtils.lerp(
      this.bladeGroup.scale.y,
      (this.goldenMegaActive ? 1.16 : 1) * popFactor,
      Math.min(1, dt * 14),
    );

    // 3) Driving kinematics + soft elastic body tilt & bounce
    this.iceSlowdownTimer = Math.max(0, this.iceSlowdownTimer - dt);
    const speedBoost = this.goldenMegaActive ? 1.32 : this.iceSlowdownTimer > 0 ? 0.58 : 1.0;
    const activeSpeed = this.baseMoveSpeed * speedBoost;

    const mag = canDrive ? Math.min(1, Math.hypot(inputX, inputZ)) : 0;
    let angularVel = 0;

    if (mag > 0.01) {
      const stepDist = mag * activeSpeed * dt;
      this.root.position.x = THREE.MathUtils.clamp(
        this.root.position.x + (inputX / mag) * stepDist,
        -this.arenaHalfWidth + 1.15,
        this.arenaHalfWidth - 1.15,
      );
      this.root.position.z = THREE.MathUtils.clamp(
        this.root.position.z + (inputZ / mag) * stepDist,
        -this.arenaHalfDepth + 1.15,
        this.arenaHalfDepth - 1.15,
      );

      const targetYaw = Math.atan2(inputX, inputZ);
      const yawDiff = Math.atan2(
        Math.sin(targetYaw - this.root.rotation.y),
        Math.cos(targetYaw - this.root.rotation.y),
      );
      const turnStep = yawDiff * Math.min(1, dt * this.turnResponse);
      this.root.rotation.y += turnStep;
      angularVel = yawDiff;

      for (const w of this.wheelMeshes) {
        w.rotation.x += stepDist * 2.8;
      }
      const steerAngle = THREE.MathUtils.clamp(yawDiff * 0.55, -0.45, 0.45);
      for (const fp of this.frontWheelPivots) {
        fp.rotation.y = THREE.MathUtils.lerp(fp.rotation.y, steerAngle, Math.min(1, dt * 14));
      }
    } else {
      for (const fp of this.frontWheelPivots) {
        fp.rotation.y = THREE.MathUtils.lerp(fp.rotation.y, 0, Math.min(1, dt * 10));
      }
    }

    const prevSpeed = this.currentSpeedRatio;
    this.currentSpeedRatio = THREE.MathUtils.lerp(this.currentSpeedRatio, mag, Math.min(1, dt * 10));
    const accel = (this.currentSpeedRatio - prevSpeed) / Math.max(0.008, dt);

    this.plowVibration = Math.max(0, this.plowVibration - dt * 4.5);

    const targetPitch = THREE.MathUtils.clamp(-accel * 0.022 + this.plowVibration * 0.045, -0.09, 0.09);
    const targetRoll = THREE.MathUtils.clamp(-angularVel * this.currentSpeedRatio * 0.09, -0.13, 0.13);
    this.pitchAngle = THREE.MathUtils.lerp(this.pitchAngle, targetPitch, Math.min(1, dt * 11));
    this.rollAngle = THREE.MathUtils.lerp(this.rollAngle, targetRoll, Math.min(1, dt * 10));

    this.suspensionGroup.rotation.x = this.pitchAngle;
    this.suspensionGroup.rotation.z = this.rollAngle;

    const driveBounce =
      this.currentSpeedRatio > 0.05
        ? Math.abs(Math.sin(this.elapsed * 18)) * 0.045 * this.currentSpeedRatio
        : Math.sin(this.elapsed * 5.5) * 0.008;
    const crunchJitter = Math.sin(this.elapsed * 42) * 0.022 * this.plowVibration;
    this.suspensionGroup.position.y = driveBounce + crunchJitter;
    this.bladeGroup.position.y = crunchJitter * 0.7;

    // 4) Smoothly animate rear cargo snow mound height
    this.displayedCargoRatio = THREE.MathUtils.lerp(
      this.displayedCargoRatio,
      this.cargoFillRatio,
      Math.min(1, dt * 11),
    );
    if (this.displayedCargoRatio <= 0.012) {
      this.cargoSnowGroup.visible = false;
    } else {
      this.cargoSnowGroup.visible = true;
      const capHeightMult = (this.cargoSnowGroup.userData.heightScale as number) || 1;
      const sy = (0.15 + this.displayedCargoRatio * 1.15) * capHeightMult;
      const sxz = 0.72 + Math.min(1, this.displayedCargoRatio * 1.35) * 0.3;
      this.cargoSnowGroup.scale.set(sxz, sy, sxz);
    }

    // 5) Overhead FULL! popup badge above truck
    const targetFullScale = canDrive && this.isCargoFull ? 1 : 0;
    this.fullBadgeScale = THREE.MathUtils.lerp(this.fullBadgeScale, targetFullScale, Math.min(1, dt * 14));
    if (this.fullBadgeScale < 0.03) {
      this.fullSprite.visible = false;
    } else {
      this.fullSprite.visible = true;
      const pulse = 1 + Math.sin(this.elapsed * 8) * 0.06;
      this.fullSprite.scale.set(2.35 * this.fullBadgeScale * pulse, 0.76 * this.fullBadgeScale * pulse, 1);
      this.fullSprite.position.y = 2.72 + Math.sin(this.elapsed * 6) * 0.08;
    }
  }

  public getBladeFootprint(): BladeFootprint {
    const yaw = this.root.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    const bladeDist = 1.98;
    const cx = this.root.position.x + fx * bladeDist;
    const cz = this.root.position.z + fz * bladeDist;
    const hw = this.effectiveBladeWidth * 0.52;

    this.footprint.centerX = cx;
    this.footprint.centerZ = cz;
    this.footprint.forwardX = fx;
    this.footprint.forwardZ = fz;
    this.footprint.rightX = rx;
    this.footprint.rightZ = rz;
    this.footprint.halfWidth = hw;
    this.footprint.halfDepth = this.goldenMegaActive ? 0.78 : 0.62;
    this.footprint.leftTipX = cx - rx * hw + fx * 0.18;
    this.footprint.leftTipZ = cz - rz * hw + fz * 0.18;
    this.footprint.rightTipX = cx + rx * hw + fx * 0.18;
    this.footprint.rightTipZ = cz + rz * hw + fz * 0.18;
    return this.footprint;
  }

  public getDumpBedWorldPosition(out: THREE.Vector3 = this.bedWorldVec): THREE.Vector3 {
    const yaw = this.root.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    return out.set(
      this.root.position.x - fx * 1.05,
      1.05 + this.displayedCargoRatio * 0.5,
      this.root.position.z - fz * 1.05,
    );
  }
}
