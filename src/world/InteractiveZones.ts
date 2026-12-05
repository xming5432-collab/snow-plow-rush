import * as THREE from 'three';
import {
  getUpgradeCost,
  MAX_UPGRADE_LEVEL,
  UPGRADE_DEFINITIONS,
  UPGRADE_ORDER,
  ZONE_DEFINITIONS,
  type UpgradeDefinition,
  type ZoneDefinition,
} from '../config/gameConfig.ts';
import type { UpgradeLevels, UpgradeType } from '../types/index.ts';

interface UpgradePadVisual {
  def: UpgradeDefinition;
  group: THREE.Group;
  outerRingMat: THREE.MeshStandardMaterial;
  pulseHaloMat: THREE.MeshBasicMaterial;
  pulseHaloMesh: THREE.Mesh;
  fillDiscMat: THREE.MeshBasicMaterial;
  dwellCanvas: HTMLCanvasElement;
  dwellCtx: CanvasRenderingContext2D;
  dwellTexture: THREE.CanvasTexture;
  labelSprite: THREE.Sprite;
  signCanvas: HTMLCanvasElement;
  signCtx: CanvasRenderingContext2D;
  signTexture: THREE.CanvasTexture;
  hitMeshes: THREE.Object3D[];
  worldX: number;
  worldZ: number;
  dwellSec: number;
  popAnim: number;
  hovered: boolean;
  lastRenderedKey: string;
}

const DWELL_BUY_SECONDS = 0.4;
const PAD_RADIUS = 1.62;

export class InteractiveZones {
  public readonly group = new THREE.Group();

  private zoneDef: ZoneDefinition = ZONE_DEFINITIONS[1];

  // Melt Zone visuals
  private readonly meltRingGroup = new THREE.Group();
  private readonly furnaceGroup = new THREE.Group();
  private readonly meltSignSprite: THREE.Sprite;
  private readonly furnaceGlowMat: THREE.MeshStandardMaterial;
  private readonly meltLight: THREE.PointLight;

  // Upgrade pads
  private readonly pads: Map<UpgradeType, UpgradePadVisual> = new Map();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private elapsed = 0;

  constructor(scene: THREE.Scene) {
    const melt = this.buildMeltZone();
    this.furnaceGlowMat = melt.furnaceGlowMat;
    this.meltLight = melt.meltLight;
    this.meltSignSprite = melt.meltSignSprite;

    for (const type of UPGRADE_ORDER) {
      const def = UPGRADE_DEFINITIONS[type];
      const pad = this.createUpgradePad(def);
      this.pads.set(type, pad);
      this.group.add(pad.group);
    }

    this.repositionForZone(ZONE_DEFINITIONS[1]);
    scene.add(this.group);
  }

  public repositionForZone(def: ZoneDefinition): void {
    this.zoneDef = def;
    const { x, z, furnaceMouth } = def.meltZone;
    this.meltRingGroup.position.set(x, 0.03, z);
    this.furnaceGroup.position.set(furnaceMouth.x - 0.55, 0, furnaceMouth.z);
    this.meltSignSprite.position.set(x - 0.4, 3.15, z - 0.2);

    for (const type of UPGRADE_ORDER) {
      const pad = this.pads.get(type)!;
      const px = pad.def.padOffset.x;
      const pz = def.serviceRowZ + pad.def.padOffset.z;
      pad.worldX = px;
      pad.worldZ = pz;
      pad.dwellSec = 0;
      pad.group.position.set(px, 0.025, pz);
      this.redrawDwellArc(pad, 0);
    }
  }

  private buildMeltZone(): {
    furnaceGlowMat: THREE.MeshStandardMaterial;
    meltLight: THREE.PointLight;
    meltSignSprite: THREE.Sprite;
  } {
    const triggerRadius = 2.9;

    const baseDisc = new THREE.Mesh(
      new THREE.CircleGeometry(triggerRadius, 36),
      new THREE.MeshBasicMaterial({
        color: 0xff8c00,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
      }),
    );
    baseDisc.rotation.x = -Math.PI / 2;
    this.meltRingGroup.add(baseDisc);

    const outerRingMat = new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0xff7b00,
      emissiveIntensity: 1.35,
      roughness: 0.25,
    });

    const arcCount = 8;
    for (let i = 0; i < arcCount; i++) {
      const startAngle = (i / arcCount) * Math.PI * 2;
      const segGeo = new THREE.RingGeometry(
        triggerRadius - 0.22,
        triggerRadius,
        10,
        1,
        startAngle,
        (Math.PI * 2) / (arcCount * 1.55),
      );
      const seg = new THREE.Mesh(segGeo, outerRingMat);
      seg.rotation.x = -Math.PI / 2;
      seg.position.y = 0.015;
      this.meltRingGroup.add(seg);
    }

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(triggerRadius * 0.56, triggerRadius * 0.63, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffe082,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.01;
    this.meltRingGroup.add(innerRing);
    this.group.add(this.meltRingGroup);

    // Toy Industrial Snow-Melting Furnace
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.35 });
    const copperMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.5 });
    const furnaceGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0xff5500,
      emissiveIntensity: 1.85,
      roughness: 0.2,
    });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.32, 2.5), ironMat);
    plinth.position.y = 0.16;
    plinth.castShadow = true;
    plinth.receiveShadow = true;

    const boiler = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.85, 2.05), ironMat);
    boiler.position.y = 1.22;
    boiler.castShadow = true;
    boiler.receiveShadow = true;

    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.92, 0.45, 12), copperMat);
    dome.position.y = 2.32;
    dome.castShadow = true;

    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 1.35, 10), ironMat);
    stack.position.set(-0.3, 3.05, -0.35);
    stack.castShadow = true;

    const stackRim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.18, 10), copperMat);
    stackRim.position.set(-0.3, 3.72, -0.35);

    const hopperRim = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.05, 1.35), copperMat);
    hopperRim.position.set(0.95, 1.08, 0);
    hopperRim.castShadow = true;

    const moltenCore = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.78, 1.08), furnaceGlowMat);
    moltenCore.position.set(1.06, 1.08, 0);

    const meltLight = new THREE.PointLight(0xff8800, 2.8, 8.5, 1.6);
    meltLight.position.set(1.45, 1.35, 0);

    this.furnaceGroup.add(plinth, boiler, dome, stack, stackRim, hopperRim, moltenCore, meltLight);
    this.group.add(this.furnaceGroup);

    // Camera-facing 3D Sprite Sign above Melt Zone
    const signTex = this.createMeltZoneSignTexture();
    const meltSignSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: signTex, transparent: true, depthWrite: false }),
    );
    meltSignSprite.scale.set(3.4, 1.32, 1);
    this.group.add(meltSignSprite);

    return { furnaceGlowMat, meltLight, meltSignSprite };
  }

  private createMeltZoneSignTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 200;
    const ctx = canvas.getContext('2d')!;

    this.roundRect(ctx, 16, 16, 480, 168, 36);
    const grad = ctx.createLinearGradient(0, 16, 0, 184);
    grad.addColorStop(0, '#ff9f1c');
    grad.addColorStop(1, '#e85d04');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#fffbeb';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 54px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MELT ZONE', 256, 82);

    ctx.fillStyle = '#fff3b0';
    ctx.font = '700 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('SELL SNOW FOR COINS', 256, 138);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createUpgradePad(def: UpgradeDefinition): UpgradePadVisual {
    const group = new THREE.Group();

    const fillDiscMat = new THREE.MeshBasicMaterial({
      color: def.accentColor,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const fillDisc = new THREE.Mesh(new THREE.CircleGeometry(PAD_RADIUS, 32), fillDiscMat);
    fillDisc.rotation.x = -Math.PI / 2;
    fillDisc.userData.upgradeType = def.id;
    group.add(fillDisc);

    // Expanding pulse halo ring when player has enough coins!
    const pulseHaloMat = new THREE.MeshBasicMaterial({
      color: def.accentColor,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const pulseHaloMesh = new THREE.Mesh(
      new THREE.RingGeometry(PAD_RADIUS, PAD_RADIUS + 0.34, 36),
      pulseHaloMat,
    );
    pulseHaloMesh.rotation.x = -Math.PI / 2;
    pulseHaloMesh.position.y = 0.008;
    group.add(pulseHaloMesh);

    const pickCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(PAD_RADIUS * 1.12, PAD_RADIUS * 1.12, 0.8, 20),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    pickCylinder.position.y = 0.4;
    pickCylinder.userData.upgradeType = def.id;
    group.add(pickCylinder);

    const outerRingMat = new THREE.MeshStandardMaterial({
      color: def.accentColor,
      emissive: def.accentColor,
      emissiveIntensity: 1.15,
      roughness: 0.3,
    });
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(PAD_RADIUS - 0.19, PAD_RADIUS, 36),
      outerRingMat,
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.012;
    group.add(outerRing);

    const dwellCanvas = document.createElement('canvas');
    dwellCanvas.width = 256;
    dwellCanvas.height = 256;
    const dwellCtx = dwellCanvas.getContext('2d')!;
    const dwellTexture = new THREE.CanvasTexture(dwellCanvas);
    dwellTexture.colorSpace = THREE.SRGBColorSpace;

    const dwellMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(PAD_RADIUS * 2.15, PAD_RADIUS * 2.15),
      new THREE.MeshBasicMaterial({
        map: dwellTexture,
        transparent: true,
        depthWrite: false,
      }),
    );
    dwellMesh.rotation.x = -Math.PI / 2;
    dwellMesh.position.y = 0.02;
    group.add(dwellMesh);

    // Camera-facing 3D Floating Label Sprite (always faces the camera!)
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 480;
    signCanvas.height = 230;
    const signCtx = signCanvas.getContext('2d')!;
    const signTexture = new THREE.CanvasTexture(signCanvas);
    signTexture.colorSpace = THREE.SRGBColorSpace;

    const labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: signTexture,
        transparent: true,
        depthWrite: false,
      }),
    );
    labelSprite.position.set(0, 2.05, 0);
    labelSprite.scale.set(3.05, 1.46, 1);
    labelSprite.userData.upgradeType = def.id;
    group.add(labelSprite);

    const pad: UpgradePadVisual = {
      def,
      group,
      outerRingMat,
      pulseHaloMat,
      pulseHaloMesh,
      fillDiscMat,
      dwellCanvas,
      dwellCtx,
      dwellTexture,
      labelSprite,
      signCanvas,
      signCtx,
      signTexture,
      hitMeshes: [pickCylinder, labelSprite],
      worldX: def.padOffset.x,
      worldZ: 9.0,
      dwellSec: 0,
      popAnim: 0,
      hovered: false,
      lastRenderedKey: '',
    };

    this.redrawDwellArc(pad, 0);
    return pad;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private redrawDwellArc(pad: UpgradePadVisual, ratio: number): void {
    const { dwellCtx: ctx, dwellCanvas: c, dwellTexture, def } = pad;
    ctx.clearRect(0, 0, c.width, c.height);
    if (ratio > 0.01) {
      const cx = c.width * 0.5;
      const cy = c.height * 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 98, -Math.PI / 2, -Math.PI / 2 + Math.min(1, ratio) * Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 20;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 98, -Math.PI / 2, -Math.PI / 2 + Math.min(1, ratio) * Math.PI * 2);
      ctx.strokeStyle = def.accentHex;
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    dwellTexture.needsUpdate = true;
  }

  private redrawUpgradeSign(pad: UpgradePadVisual, level: number, coins: number): void {
    const isMax = level >= MAX_UPGRADE_LEVEL;
    const cost = getUpgradeCost(pad.def.id, level);
    const canAfford = !isMax && coins >= cost;
    const key = `${level}:${canAfford ? '1' : '0'}:${cost}:${pad.hovered ? 'h' : 'n'}`;
    if (pad.lastRenderedKey === key) return;
    pad.lastRenderedKey = key;

    const { signCtx: ctx, signCanvas: c, signTexture, def } = pad;
    ctx.clearRect(0, 0, c.width, c.height);

    // Main floating badge card
    this.roundRect(ctx, 14, 12, c.width - 28, c.height - 42, 34);
    ctx.fillStyle = canAfford || isMax ? 'rgba(15, 23, 42, 0.94)' : 'rgba(30, 41, 59, 0.8)';
    ctx.fill();

    ctx.lineWidth = canAfford || pad.hovered ? 9 : 5;
    ctx.strokeStyle = isMax ? '#fbbf24' : canAfford ? '#fde047' : 'rgba(148, 163, 184, 0.5)';
    ctx.stroke();

    // Pointer chevron pointing down at the ring
    ctx.beginPath();
    ctx.moveTo(c.width * 0.5 - 18, c.height - 30);
    ctx.lineTo(c.width * 0.5, c.height - 8);
    ctx.lineTo(c.width * 0.5 + 18, c.height - 30);
    ctx.closePath();
    ctx.fillStyle = isMax ? '#fbbf24' : canAfford ? '#fde047' : 'rgba(148, 163, 184, 0.5)';
    ctx.fill();

    // Top row: Crisp "BLADE Lv.2 · 60" headline!
    const topHeadline = isMax ? `${def.label} MAX` : `${def.label} Lv.${level} · ${cost}`;
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 38px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topHeadline, c.width * 0.5, 68);

    // Bottom status / affordability pill
    this.roundRect(ctx, 48, 112, c.width - 96, 56, 20);
    if (isMax) {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.font = '900 26px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('MAXED OUT', c.width * 0.5, 141);
    } else if (canAfford) {
      ctx.fillStyle = def.accentHex;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 25px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`UPGRADE READY! ($${cost})`, c.width * 0.5, 141);
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`${def.subtitle} ($${cost})`, c.width * 0.5, 141);
    }

    signTexture.needsUpdate = true;
  }

  public isInsideMeltZone(px: number, pz: number): boolean {
    const { x, z, triggerRadius } = this.zoneDef.meltZone;
    const dx = px - x;
    const dz = pz - z;
    return dx * dx + dz * dz <= triggerRadius * triggerRadius;
  }

  public getPadWorldPosition(type: UpgradeType): { x: number; z: number } {
    const pad = this.pads.get(type)!;
    return { x: pad.worldX, z: pad.worldZ };
  }

  public triggerUpgradePop(type: UpgradeType): void {
    const pad = this.pads.get(type);
    if (pad) {
      pad.popAnim = 1;
    }
  }

  public pickUpgradeAtPointer(ndcX: number, ndcY: number, camera: THREE.Camera): UpgradeType | null {
    this.pointerNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.pointerNdc, camera);

    const targets: THREE.Object3D[] = [];
    for (const pad of this.pads.values()) {
      targets.push(...pad.hitMeshes);
    }

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length > 0) {
      const t = hits[0].object.userData.upgradeType as UpgradeType | undefined;
      return t ?? null;
    }
    return null;
  }

  public updateHover(ndcX: number, ndcY: number, camera: THREE.Camera): UpgradeType | null {
    const hit = this.pickUpgradeAtPointer(ndcX, ndcY, camera);
    for (const [type, pad] of this.pads) {
      pad.hovered = hit === type;
    }
    return hit;
  }

  public update(
    dt: number,
    playerX: number,
    playerZ: number,
    hasCargo: boolean,
    isCargoFull: boolean,
    coins: number,
    levels: UpgradeLevels,
    canInteract: boolean,
    onDwellPurchase: (type: UpgradeType) => boolean,
  ): void {
    this.elapsed += dt;

    // 1) Animate MELT ZONE rotating halo & furnace pulse
    const ringSpinSpeed = isCargoFull ? 2.5 : hasCargo ? 1.55 : 0.75;
    this.meltRingGroup.rotation.y += dt * ringSpinSpeed;
    const ringPulse = isCargoFull ? 1 + Math.sin(this.elapsed * 9) * 0.065 : 1;
    this.meltRingGroup.scale.set(ringPulse, 1, ringPulse);

    this.furnaceGlowMat.emissiveIntensity = 1.65 + Math.sin(this.elapsed * 7) * 0.4;
    this.meltLight.intensity = 2.6 + Math.sin(this.elapsed * 7) * 0.5;
    this.meltSignSprite.position.y = 3.15 + Math.sin(this.elapsed * 3.2) * 0.09;

    // 2) Update 3 Upgrade Pads + Affordable Highlight Pulse
    for (const type of UPGRADE_ORDER) {
      const pad = this.pads.get(type)!;
      const lvl = levels[type];
      const isMax = lvl >= MAX_UPGRADE_LEVEL;
      const cost = getUpgradeCost(type, lvl);
      const affordable = !isMax && coins >= cost;

      this.redrawUpgradeSign(pad, lvl, coins);

      if (isMax) {
        pad.outerRingMat.color.setHex(0xfbbf24);
        pad.outerRingMat.emissive.setHex(0xf59e0b);
        pad.outerRingMat.emissiveIntensity = 0.95;
        pad.fillDiscMat.opacity = 0.18;
        pad.pulseHaloMat.opacity = 0;
      } else if (affordable) {
        const wave = (Math.sin(this.elapsed * 7.5) + 1) * 0.5;
        pad.outerRingMat.color.setHex(0xfde047);
        pad.outerRingMat.emissive.setHex(pad.def.accentColor);
        pad.outerRingMat.emissiveIntensity = 1.35 + wave * 0.85;
        pad.fillDiscMat.opacity = pad.hovered ? 0.42 : 0.25 + wave * 0.12;

        // Expanding glowing pulse halo on ground
        const haloPhase = (this.elapsed * 1.35) % 1;
        pad.pulseHaloMesh.scale.setScalar(1 + haloPhase * 0.24);
        pad.pulseHaloMat.opacity = (1 - haloPhase) * 0.55;
      } else {
        pad.outerRingMat.color.setHex(0x64748b);
        pad.outerRingMat.emissive.setHex(0x334155);
        pad.outerRingMat.emissiveIntensity = 0.35;
        pad.fillDiscMat.opacity = pad.hovered ? 0.18 : 0.1;
        pad.pulseHaloMat.opacity = 0;
      }

      const dx = playerX - pad.worldX;
      const dz = playerZ - pad.worldZ;
      const inside = canInteract && dx * dx + dz * dz <= (PAD_RADIUS + 0.35) * (PAD_RADIUS + 0.35);

      const prevDwell = pad.dwellSec;
      if (inside && affordable) {
        pad.dwellSec += dt;
        if (pad.dwellSec >= DWELL_BUY_SECONDS) {
          const bought = onDwellPurchase(type);
          pad.dwellSec = bought ? -0.06 : 0;
        }
      } else {
        pad.dwellSec = Math.max(0, pad.dwellSec - dt * 3.5);
      }

      if (Math.abs(pad.dwellSec - prevDwell) > 0.002) {
        this.redrawDwellArc(pad, Math.max(0, pad.dwellSec) / DWELL_BUY_SECONDS);
      }

      // Camera-facing Sprite pulse & purchase bounce
      pad.popAnim = Math.max(0, pad.popAnim - dt * 3.2);
      const affordPulse = affordable ? 1 + Math.sin(this.elapsed * 7.5) * 0.065 : 1;
      const popScale =
        (1 + Math.sin(pad.popAnim * Math.PI) * 0.28 + (pad.hovered ? 0.06 : 0)) * affordPulse;
      pad.labelSprite.scale.set(3.05 * popScale, 1.46 * popScale, 1);
      pad.labelSprite.position.y =
        2.05 + Math.sin(this.elapsed * 3.2 + pad.worldX) * 0.07 + (affordable ? 0.08 : 0);
    }
  }
}
