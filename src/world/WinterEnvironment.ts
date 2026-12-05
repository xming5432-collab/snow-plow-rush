import * as THREE from 'three';
import { ZONE_DEFINITIONS, type ZoneDefinition } from '../config/gameConfig.ts';
import type { ZoneId } from '../types/index.ts';

interface SmokePuff {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  driftX: number;
  baseX: number;
  baseY: number;
  baseZ: number;
}

export class WinterEnvironment {
  public readonly group = new THREE.Group();
  private readonly zoneDiorama = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly maxAnisotropy: number;

  private smokePuffs: SmokePuff[] = [];
  private readonly snowPoints: THREE.Points;
  private readonly snowPositions: Float32Array;
  private readonly snowCount = 200;

  constructor(scene: THREE.Scene, maxAnisotropy = 4) {
    this.scene = scene;
    this.maxAnisotropy = maxAnisotropy;

    scene.fog = new THREE.Fog(0xdaf0ff, 38, 92);

    // Warm miniature toy lighting
    const hemiLight = new THREE.HemisphereLight(0x9bd8ff, 0xffe3c2, 1.1);
    hemiLight.position.set(0, 30, 0);
    scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6e5, 1.65);
    this.sunLight.position.set(16, 28, 17);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 80;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    scene.add(this.sunLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.45);
    rimLight.position.set(-16, 14, -12);
    scene.add(rimLight);

    // Outer snowy base plane (shared across all zones)
    const outerGeo = new THREE.PlaneGeometry(180, 180);
    const outerMat = new THREE.MeshStandardMaterial({
      color: 0xf1f7fe,
      roughness: 0.92,
      metalness: 0.0,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.rotation.x = -Math.PI / 2;
    outerMesh.position.y = -0.03;
    outerMesh.receiveShadow = true;
    this.group.add(outerMesh);

    this.group.add(this.zoneDiorama);

    // Ambient falling snowflakes
    const snowGeo = new THREE.BufferGeometry();
    this.snowPositions = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 48;
      this.snowPositions[i * 3 + 1] = Math.random() * 14 + 0.5;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 42;
    }
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.22,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.group.add(this.snowPoints);

    scene.add(this.group);
    this.loadZone(1);
  }

  public loadZone(zoneId: ZoneId): void {
    const def = ZONE_DEFINITIONS[zoneId];

    // Clear previous zone meshes & materials cleanly
    this.smokePuffs = [];
    while (this.zoneDiorama.children.length > 0) {
      const child = this.zoneDiorama.children.pop()!;
      child.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.map) std.map.dispose();
            mat.dispose();
          }
        }
      });
    }

    // Update sky gradient & shadow bounds for zone size
    if (this.scene.background instanceof THREE.Texture) {
      this.scene.background.dispose();
    }
    this.scene.background = this.createSkyGradientTexture(def.skyTopHex, def.skyMidHex);

    const shadowBound = Math.max(def.halfWidth, def.halfDepth) + 6;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.buildCourtyardGround(def);
    this.buildFences(def);
    this.buildStreetLamps(def);
    this.buildPineRing(def);

    if (zoneId === 1) {
      this.buildCabin(0, -(def.halfDepth + 2.7), 1.0);
    } else if (zoneId === 2) {
      this.buildVillageSquareNorthVista(-(def.halfDepth + 2.8));
    } else {
      this.buildAlpinePlazaNorthVista(-(def.halfDepth + 3.0));
    }
  }

  private createSkyGradientTexture(topHex: string, midHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, topHex);
    grad.addColorStop(0.48, midHex);
    grad.addColorStop(0.84, '#dff3ff');
    grad.addColorStop(1.0, '#eff9ff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCourtyardGround(def: ZoneDefinition): void {
    const yardW = (def.halfWidth + 1.5) * 2;
    const yardD = (def.halfDepth + 1.5) * 2;

    const tex = this.createCourtyardTexture(def, yardW, yardD);
    tex.anisotropy = this.maxAnisotropy;

    const yardMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(yardW, yardD),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.03 }),
    );
    yardMesh.rotation.x = -Math.PI / 2;
    yardMesh.receiveShadow = true;
    this.zoneDiorama.add(yardMesh);

    // Raised curb around arena
    const curbMat = new THREE.MeshStandardMaterial({
      color: def.id === 3 ? 0x94a3b8 : 0xd69e72,
      roughness: 0.72,
    });
    const hw = def.halfWidth + 0.65;
    const hd = def.halfDepth + 0.65;
    const curbs: Array<[number, number, number, number]> = [
      [0, -hd, hw * 2 + 0.5, 0.42],
      [0, hd, hw * 2 + 0.5, 0.42],
      [-hw, 0, 0.42, hd * 2],
      [hw, 0, 0.42, hd * 2],
    ];
    for (const [cx, cz, cw, cd] of curbs) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.22, cd), curbMat);
      curb.position.set(cx, 0.11, cz);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.zoneDiorama.add(curb);
    }
  }

  private createCourtyardTexture(def: ZoneDefinition, yardW: number, yardD: number): THREE.CanvasTexture {
    const W = 1024;
    const H = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = def.brickPalette[0];
    ctx.fillRect(0, 0, W, H);

    const brickW = 40;
    const brickH = 22;
    for (let row = 0; row * brickH < H; row++) {
      const y = row * brickH;
      const offset = (row % 2) * (brickW * 0.5);
      for (let col = -1; col * brickW < W + brickW; col++) {
        const x = col * brickW + offset;
        const hash = Math.abs((row * 73 + col * 37) % def.brickPalette.length);
        ctx.fillStyle = def.brickPalette[hash];
        ctx.fillRect(x + 2, y + 2, brickW - 3, brickH - 3);
        ctx.fillStyle = 'rgba(255, 245, 230, 0.16)';
        ctx.fillRect(x + 2, y + 2, brickW - 3, 3);
      }
    }

    const halfW = yardW * 0.5;
    const halfD = yardD * 0.5;
    const worldToX = (wx: number) => ((wx + halfW) / yardW) * W;
    const worldToY = (wz: number) => ((wz + halfD) / yardD) * H;

    const ax0 = worldToX(def.snowMinX - 0.2);
    const ax1 = worldToX(def.snowMaxX + 0.2);
    const ay0 = worldToY(def.snowMinZ - 0.2);
    const ay1 = worldToY(def.snowMaxZ + 0.2);

    ctx.fillStyle = def.id === 3 ? '#cbd5e1' : '#f2d2b0';
    ctx.fillRect(ax0 - 10, ay0 - 10, ax1 - ax0 + 20, ay1 - ay0 + 20);

    ctx.fillStyle = def.asphaltHex;
    ctx.fillRect(ax0, ay0, ax1 - ax0, ay1 - ay0);

    for (let i = 0; i < 4200; i++) {
      const sx = ax0 + ((i * 197) % Math.max(1, Math.floor(ax1 - ax0)));
      const sy = ay0 + ((i * 353 + (i >> 3) * 29) % Math.max(1, Math.floor(ay1 - ay0)));
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(12,16,24,0.12)';
      ctx.fillRect(sx, sy, 2, 2);
    }

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.3)';
    ctx.lineWidth = 5;
    ctx.strokeRect(ax0 + 18, ay0 + 18, ax1 - ax0 - 36, ay1 - ay0 - 36);

    // Decorative compass / emblem in Village Square & Alpine Plaza
    if (def.id >= 2) {
      const cx = worldToX(0);
      const cy = worldToY((def.snowMinZ + def.snowMaxZ) * 0.5);
      ctx.strokeStyle = def.id === 3 ? 'rgba(125, 211, 252, 0.22)' : 'rgba(251, 191, 36, 0.22)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, 110, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 62, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Yellow service apron line
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 7;
    ctx.setLineDash([22, 14]);
    ctx.beginPath();
    ctx.moveTo(ax0 + 16, ay1 - 4);
    ctx.lineTo(ax1 - 16, ay1 - 4);
    ctx.stroke();
    ctx.setLineDash([]);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCabin(x: number, z: number, scale = 1, wallColor = 0x9c5a34): void {
    const cabin = new THREE.Group();
    cabin.position.set(x, 0, z);
    cabin.scale.setScalar(scale);

    const logMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x5c3118, roughness: 0.8 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.85 });
    const roofDarkMat = new THREE.MeshStandardMaterial({ color: 0x3b4254, roughness: 0.75 });
    const glowWindowMat = new THREE.MeshStandardMaterial({
      color: 0xffe082,
      emissive: 0xffa726,
      emissiveIntensity: 1.55,
      roughness: 0.25,
    });

    const body = new THREE.Mesh(new THREE.BoxGeometry(6.4, 2.8, 4.2), logMat);
    body.position.y = 1.4;
    body.castShadow = true;
    body.receiveShadow = true;
    cabin.add(body);

    const roofGroup = new THREE.Group();
    roofGroup.position.y = 2.8;
    const slopeGeo = new THREE.BoxGeometry(4.4, 0.28, 4.8);
    const leftSlope = new THREE.Mesh(slopeGeo, roofDarkMat);
    leftSlope.position.set(-1.7, 0.95, 0);
    leftSlope.rotation.z = Math.PI * 0.21;
    leftSlope.castShadow = true;

    const rightSlope = new THREE.Mesh(slopeGeo, roofDarkMat);
    rightSlope.position.set(1.7, 0.95, 0);
    rightSlope.rotation.z = -Math.PI * 0.21;
    rightSlope.castShadow = true;

    const snowSlopeGeo = new THREE.BoxGeometry(4.55, 0.34, 5.0);
    const leftSnow = new THREE.Mesh(snowSlopeGeo, snowMat);
    leftSnow.position.set(-1.72, 1.18, 0);
    leftSnow.rotation.z = Math.PI * 0.21;
    leftSnow.castShadow = true;

    const rightSnow = new THREE.Mesh(snowSlopeGeo, snowMat);
    rightSnow.position.set(1.72, 1.18, 0);
    rightSnow.rotation.z = -Math.PI * 0.21;
    rightSnow.castShadow = true;

    const gable = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.05, 4), logMat);
    gable.rotation.y = Math.PI / 4;
    gable.scale.set(1.0, 1.0, 0.92);
    gable.position.y = 1.0;
    roofGroup.add(gable, leftSlope, rightSlope, leftSnow, rightSnow);
    cabin.add(roofGroup);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.85, 0.14), trimMat);
    door.position.set(0, 1.05, 2.12);
    cabin.add(door);

    for (const wx of [-1.85, 1.85]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.05, 0.12), trimMat);
      frame.position.set(wx, 1.45, 2.12);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.84, 0.15), glowWindowMat);
      pane.position.set(wx, 1.45, 2.12);
      cabin.add(frame, pane);
    }

    const cabinLight = new THREE.PointLight(0xffb74d, 2.2, 9.5, 1.6);
    cabinLight.position.set(0, 2.1, 3.0);
    cabin.add(cabinLight);

    const chimney = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 2.2, 0.85),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 }),
    );
    chimney.position.set(2.1, 4.1, -0.6);
    chimney.castShadow = true;
    cabin.add(chimney);

    const puffGeo = new THREE.SphereGeometry(0.28, 8, 8);
    for (let i = 0; i < 5; i++) {
      const puffMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.95,
        transparent: true,
        opacity: 0.6,
      });
      const mesh = new THREE.Mesh(puffGeo, puffMat);
      this.zoneDiorama.add(mesh);
      this.smokePuffs.push({
        mesh,
        age: (i / 5) * 3.0,
        life: 3.0,
        driftX: 0.35 + (i % 3) * 0.12,
        baseX: x + 2.1 * scale,
        baseY: 5.3 * scale,
        baseZ: z - 0.6 * scale,
      });
    }

    this.zoneDiorama.add(cabin);
  }

  private buildVillageSquareNorthVista(northZ: number): void {
    // Central Village Clocktower + two cozy town cottages
    const tower = new THREE.Group();
    tower.position.set(0, 0, northZ - 0.4);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe2cfb8, roughness: 0.78 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.85 });
    const clockMat = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xffd166,
      emissiveIntensity: 1.5,
    });

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(3.2, 6.2, 3.2), stoneMat);
    shaft.position.y = 3.1;
    shaft.castShadow = true;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.5, 3.2, 4), roofMat);
    spire.rotation.y = Math.PI / 4;
    spire.position.y = 7.8;
    spire.castShadow = true;
    const snowTrim = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.25, 3.6), snowMat);
    snowTrim.position.y = 6.25;
    const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.82, 0.14, 18), clockMat);
    clockFace.rotation.x = Math.PI / 2;
    clockFace.position.set(0, 4.7, 1.62);

    tower.add(shaft, spire, snowTrim, clockFace);
    this.zoneDiorama.add(tower);

    this.buildCabin(-7.6, northZ + 0.3, 0.88, 0xc86d51);
    this.buildCabin(7.6, northZ + 0.3, 0.88, 0x4f7cac);
  }

  private buildAlpinePlazaNorthVista(northZ: number): void {
    // Grand Alpine Ski Lodge + twin snowy mountain peaks & glacial spires
    this.buildCabin(0, northZ - 0.3, 1.18, 0x7c4a2d);

    const rockMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.8 });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.55,
      roughness: 0.2,
    });

    for (const [mx, mz, r, h] of [
      [-11.5, northZ - 2.6, 5.2, 9.5],
      [11.5, northZ - 2.6, 5.5, 10.2],
    ]) {
      const mtn = new THREE.Group();
      mtn.position.set(mx, 0, mz);
      const base = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), rockMat);
      base.position.y = h * 0.5;
      base.castShadow = true;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.58, h * 0.56, 6), snowMat);
      cap.position.y = h * 0.73;
      mtn.add(base, cap);
      this.zoneDiorama.add(mtn);
    }

    // Decorative ice crystal clusters flanking lodge
    for (const cx of [-6.2, 6.2]) {
      const crystal = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.2, 5), crystalMat);
      crystal.position.set(cx, 1.1, northZ + 1.2);
      crystal.rotation.z = cx < 0 ? 0.14 : -0.14;
      crystal.castShadow = true;
      this.zoneDiorama.add(crystal);
    }
  }

  private buildFences(def: ZoneDefinition): void {
    const woodMat = new THREE.MeshStandardMaterial({
      color: def.id === 3 ? 0x52657c : 0x8d5531,
      roughness: 0.82,
    });
    const snowCapMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.85 });

    const addSegment = (x1: number, z1: number, x2: number, z2: number) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const seg = new THREE.Group();
      seg.position.set((x1 + x2) * 0.5, 0, (z1 + z2) * 0.5);
      seg.rotation.y = angle;

      const railGeo = new THREE.BoxGeometry(0.11, 0.12, len);
      const topRail = new THREE.Mesh(railGeo, woodMat);
      topRail.position.y = 0.72;
      topRail.castShadow = true;

      const bottomRail = new THREE.Mesh(railGeo, woodMat);
      bottomRail.position.y = 0.38;
      bottomRail.castShadow = true;

      const snowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, len), snowCapMat);
      snowStrip.position.y = 0.8;
      seg.add(topRail, bottomRail, snowStrip);

      const postCount = Math.max(2, Math.round(len / 2.8) + 1);
      for (let i = 0; i < postCount; i++) {
        const tz = -len * 0.5 + (i / (postCount - 1)) * len;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.96, 0.22), woodMat);
        post.position.set(0, 0.48, tz);
        post.castShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.26), snowCapMat);
        cap.position.set(0, 1.0, tz);
        seg.add(post, cap);
      }

      this.zoneDiorama.add(seg);
    };

    const fx = def.halfWidth + 0.95;
    const fz = def.halfDepth + 0.95;
    addSegment(-fx, -fz, -fx, fz);
    addSegment(fx, -fz, fx, fz);
    addSegment(-fx, -fz, -4.0, -fz);
    addSegment(4.0, -fz, fx, -fz);
    addSegment(-fx, fz, fx, fz);
  }

  private buildStreetLamps(def: ZoneDefinition): void {
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x263244, roughness: 0.45, metalness: 0.4 });
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3b0,
      emissive: 0xffb703,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });

    const lx = def.halfWidth + 0.25;
    const lampCoords: Array<[number, number]> = [
      [-lx, -def.halfDepth],
      [lx, -def.halfDepth],
      [-lx, def.snowMaxZ + 0.6],
      [lx, def.snowMaxZ + 0.6],
    ];

    for (const [x, z] of lampCoords) {
      const lamp = new THREE.Group();
      lamp.position.set(x, 0, z);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.45, 8), ironMat);
      base.position.y = 0.22;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.4, 8), ironMat);
      pole.position.y = 1.9;
      pole.castShadow = true;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.28, 6), ironMat);
      cap.position.y = 3.88;
      const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.42, 6), bulbMat);
      bulb.position.y = 3.56;
      const light = new THREE.PointLight(0xffca58, 1.35, 9.0, 1.8);
      light.position.y = 3.4;

      lamp.add(base, pole, bulb, cap, light);
      this.zoneDiorama.add(lamp);
    }
  }

  private buildPineRing(def: ZoneDefinition): void {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.85 });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x1d5c3f, roughness: 0.75 });
    const pineLightMat = new THREE.MeshStandardMaterial({ color: 0x28734f, roughness: 0.75 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.82 });

    const ox = def.halfWidth + 3.4;
    const oz = def.halfDepth + 3.2;
    const coords: Array<[number, number, number]> = [
      [-ox, -oz, 1.25],
      [ox, -oz, 1.28],
      [-ox - 0.5, -oz * 0.45, 1.12],
      [-ox, oz * 0.15, 1.05],
      [-ox - 0.4, oz * 0.72, 1.18],
      [ox + 0.5, -oz * 0.42, 1.08],
      [ox, oz * 0.18, 1.2],
      [ox + 0.4, oz * 0.75, 1.14],
      [-ox * 0.65, oz + 0.3, 1.04],
      [0, oz + 0.6, 0.96],
      [ox * 0.65, oz + 0.3, 1.1],
    ];

    for (const [tx, tz, scale] of coords) {
      const tree = new THREE.Group();
      tree.position.set(tx, 0, tz);
      tree.scale.setScalar(scale);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.9, 7), trunkMat);
      trunk.position.y = 0.45;
      trunk.castShadow = true;
      tree.add(trunk);

      const tiers: Array<[number, number, number]> = [
        [1.35, 1.55, 1.35],
        [1.05, 1.35, 2.25],
        [0.72, 1.15, 3.05],
      ];
      tiers.forEach(([radius, height, py], idx) => {
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(radius, height, 7),
          idx % 2 === 0 ? pineMat : pineLightMat,
        );
        cone.position.y = py;
        cone.castShadow = true;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.86, height * 0.48, 7), snowMat);
        cap.position.y = py + height * 0.28;
        tree.add(cone, cap);
      });

      this.zoneDiorama.add(tree);
    }
  }

  public update(dt: number): void {
    for (const puff of this.smokePuffs) {
      puff.age += dt;
      if (puff.age >= puff.life) puff.age -= puff.life;
      const t = puff.age / puff.life;
      puff.mesh.position.set(
        puff.baseX + Math.sin(t * 5.0) * 0.18 + t * puff.driftX,
        puff.baseY + t * 2.4,
        puff.baseZ - t * 0.3,
      );
      puff.mesh.scale.setScalar(0.55 + t * 1.35);
      (puff.mesh.material as THREE.MeshStandardMaterial).opacity = Math.sin(t * Math.PI) * 0.55;
    }

    const posAttr = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.snowCount; i++) {
      let y = this.snowPositions[i * 3 + 1] - dt * 1.15;
      let x = this.snowPositions[i * 3] + Math.sin(y * 0.9 + i) * dt * 0.35;
      if (y < 0.2) {
        y = 14.2;
        x = (Math.random() - 0.5) * 48;
      }
      this.snowPositions[i * 3] = x;
      this.snowPositions[i * 3 + 1] = y;
    }
    posAttr.needsUpdate = true;
  }
}
