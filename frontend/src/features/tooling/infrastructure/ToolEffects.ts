import * as THREE from "three";
import { SPRAY_FAN } from "../domain/toolCatalog";

interface ParticlePool {
  maxCount: number;
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.PointsMaterial;
  pos: Float32Array;
  col: Float32Array;
  vel: Float32Array;
  baseCol: Float32Array;
  age: Float32Array;
  life: Float32Array;
  mode: Uint8Array; // 0 = gravity/bounce, 1 = mist/slow-drag, 2 = vacuum-vortex
  cursor: number;
}

const MODE_GRAVITY = 0;
const MODE_MIST = 1;
const MODE_VORTEX = 2;
/** 진공 노즐 입구로 빨려 들어가는 바닥 연마재·분진 */
const MODE_SUCTION = 3;
/** 블라스팅 뒤 공중에 떠도는 미세 분진(천천히 가라앉음). 진공 노즐이 가까이 오면 빨려 들어감 */
const MODE_HAZE = 4;

export interface ToolEffectsUpdateParams {
  dt: number;
  now: number;
  toolId: string;
  touching: boolean;
  activeGrp: THREE.Group | undefined;
  velLocal: THREE.Vector3;
  tipRoot: THREE.Vector3;
  hasDustUnderTip?: boolean;
  /** 그라인더 스파크가 튀는 방향(로봇 좌표, 수평 단위벡터) = 닿는 날의 접선 방향. 없으면 보호커버 앞쪽 */
  sparkDirRoot?: THREE.Vector3;
  /** 그라인더가 1초에 깎아 내는 양 (깊이 mm × 판 mm²). 주면 불꽃 수·불빛을 이 값에 맞춘다 */
  grindRate?: number;
}

export interface ToolDebugMetrics {
  press: number;
  bendXMm: number;
  bendYMm: number;
  activeGlowParticles: number;
  activeMatteParticles: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, "rgba(255,255,255,1)");
  grad.addColorStop(0.32, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.68, "rgba(255,255,255,0.22)");
  grad.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** 입자 깊이를 카메라 쪽으로 당기는 거리 (m). 스프라이트 반지름(약 3 mm)보다 조금 크게 */
const PARTICLE_DEPTH_BIAS_M = 0.004;

function createPool(
  maxCount: number,
  size: number,
  opacity: number,
  blending: THREE.Blending,
  spriteTex: THREE.CanvasTexture
): ParticlePool {
  const pos = new Float32Array(maxCount * 3);
  const col = new Float32Array(maxCount * 3);
  const vel = new Float32Array(maxCount * 3);
  const baseCol = new Float32Array(maxCount * 3);
  const age = new Float32Array(maxCount);
  const life = new Float32Array(maxCount);
  const mode = new Uint8Array(maxCount);

  for (let i = 0; i < maxCount; i++) {
    pos[i * 3 + 2] = -10;
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const colAttr = new THREE.BufferAttribute(col, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", posAttr);
  geometry.setAttribute("color", colAttr);

  const material = new THREE.PointsMaterial({
    size,
    map: spriteTex,
    transparent: true,
    opacity,
    blending,
    depthWrite: false,
    vertexColors: true,
    sizeAttenuation: true,
  });

  // 깜빡임 방지 ①: 판에 닿거나 판 가까이 떠 있는 입자 스프라이트(카메라를 향한 사각형)는 아랫부분이
  // 판·도막 요철 속으로 들어가 깊이 검사에서 잘린다. 입자가 튀고 흔들릴 때마다 잘리는 모양이 바뀌어
  // 깜빡여 보이므로, 깊이 값만 카메라 쪽으로 DEPTH_BIAS_M만큼 당긴다 (화면 위치·크기는 그대로).
  // gl.POINTS에는 polygonOffset이 먹지 않아 셰이더에서 처리한다.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      {
        float dz = length(mvPosition.xyz);
        vec4 biased = projectionMatrix * vec4(mvPosition.xyz * max(0.0, 1.0 - ${PARTICLE_DEPTH_BIAS_M.toFixed(4)} / max(dz, 1e-4)), 1.0);
        gl_Position.z = biased.z / biased.w * gl_Position.w;
      }`
    );
  };
  material.customProgramCacheKey = () => "tool-fx-points-depthbias";

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  // 깜빡임 방지 ②: 투명 물체끼리는 물체 중심 거리로 그리는 순서를 정한다. 입자 묶음의 중심은 루트 원점이라
  // 카메라가 움직이면 분사 원뿔·판 표시 레이어(renderOrder 2)와 순서가 프레임마다 뒤바뀌어 먼지가
  // 사라졌다 나타났다 한다. 입자는 항상 그 뒤에 그린다.
  points.renderOrder = 3;

  return {
    maxCount,
    points,
    geometry,
    material,
    pos,
    col,
    vel,
    baseCol,
    age,
    life,
    mode,
    cursor: 0,
  };
}

export class ToolEffectsManager {
  /** 진공 노즐 흡입 상태 (입구 위치는 루트 좌표) */
  private suctionOn = false;
  private readonly suctionMouth = new THREE.Vector3();
  private readonly root: THREE.Group;
  private readonly plateZ: number;
  private readonly spriteTex: THREE.CanvasTexture;
  private readonly glowPool: ParticlePool;
  private readonly mattePool: ParticlePool;
  /** 진공 흡입 먼지: 대시보드 3D(멀리서 보는 화면)에서도 빨려 드는 흐름이 보이게 알갱이를 크게 (R42) */
  private readonly suctionPool: ParticlePool;
  private readonly sparkLight: THREE.PointLight;

  private readonly restPositions = new Map<string, { mesh: THREE.Mesh; rest: Float32Array; dirty: boolean }>();
  private needlePhases: Float32Array | null = null;
  private clonedMaterials: THREE.Material[] = [];

  private press = 0;
  private bendX = 0;
  private bendY = 0;
  private accumSpawn = 0;
  private effectScale = 1.0;
  private activeGlowCount = 0;
  private sparkFlickerT = 0;
  private sparkFlickerTarget = 0.36;
  private activeMatteCount = 0;

  // Reusable scratch objects (zero allocations in update loop)
  private readonly tmpRootInv = new THREE.Matrix4();
  private readonly tmpToolToRoot = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpVel = new THREE.Vector3();
  private readonly tmpDirMat = new THREE.Matrix3();

  constructor(root: THREE.Group, plateZ: number) {
    this.root = root;
    this.plateZ = plateZ;
    this.spriteTex = createSoftGlowTexture();

    this.glowPool = createPool(160, 0.0055, 0.95, THREE.AdditiveBlending, this.spriteTex);
    this.mattePool = createPool(420, 0.0058, 0.82, THREE.NormalBlending, this.spriteTex);
    this.suctionPool = createPool(600, 0.016, 0.95, THREE.NormalBlending, this.spriteTex);

    this.sparkLight = new THREE.PointLight(0xff8a24, 0, 0.16);
    this.sparkLight.position.set(0.2, 0, plateZ + 0.02);

    this.root.add(this.glowPool.points, this.mattePool.points, this.suctionPool.points, this.sparkLight);
  }

  registerMesh(toolId: string, matKey: string, mesh: THREE.Mesh): void {
    const key = `${toolId}:${matKey}`;
    const posAttr = mesh.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!posAttr) return;

    if (
      (toolId === "06_pressure_fed_stripe_brush" && matKey === "bristle_tan") ||
      (toolId === "03_power_wire_brush" && matKey === "wire_steel") ||
      (toolId === "05_vacuum_air_nozzle" && matKey === "skirt_bristle") ||
      (toolId === "01_needle_scaler" && matKey === "needle_steel")
    ) {
      const rest = new Float32Array(posAttr.array as Float32Array);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      this.restPositions.set(key, { mesh, rest, dirty: false });

      if (toolId === "06_pressure_fed_stripe_brush" && matKey === "bristle_tan") {
        this.bakeWetPaintTip(mesh, rest);
      } else if (toolId === "01_needle_scaler" && matKey === "needle_steel") {
        this.precomputeNeedlePhases(rest);
      }
    }
  }

  private bakeWetPaintTip(mesh: THREE.Mesh, rest: Float32Array): void {
    const count = rest.length / 3;
    const colors = new Float32Array(count * 3);
    // Tan #e2c38f -> Wet White Epoxy #f1f5f9 -> Glossy White Tip #ffffff
    const dryR = 0.886, dryG = 0.765, dryB = 0.561;
    const midR = 0.945, midG = 0.961, midB = 0.980;
    const tipR = 0.992, tipG = 0.996, tipB = 1.0;

    for (let i = 0; i < count; i++) {
      const z = rest[i * 3 + 2];
      const u = clamp((-0.0665 - z) / 0.0385, 0, 1);
      let r = dryR, g = dryG, b = dryB;
      if (u > 0.56) {
        const t = clamp((u - 0.56) / 0.44, 0, 1);
        if (t < 0.65) {
          const s = t / 0.65;
          r = dryR + (midR - dryR) * s;
          g = dryG + (midG - dryG) * s;
          b = dryB + (midB - dryB) * s;
        } else {
          const s = (t - 0.65) / 0.35;
          r = midR + (tipR - midR) * s;
          g = midG + (tipG - midG) * s;
          b = midB + (tipB - midB) * s;
        }
      }
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const baseMat = mesh.material as THREE.MeshStandardMaterial;
    const cloned = baseMat.clone();
    cloned.vertexColors = true;
    cloned.color.setHex(0xffffff);
    cloned.roughness = 0.36;
    mesh.material = cloned;
    this.clonedMaterials.push(cloned);
  }

  private precomputeNeedlePhases(rest: Float32Array): void {
    const vertCount = rest.length / 3;
    const triCount = Math.floor(vertCount / 3);
    const phases = new Float32Array(vertCount);
    for (let t = 0; t < triCount; t++) {
      const b0 = t * 9;
      const cx = (rest[b0] + rest[b0 + 3] + rest[b0 + 6]) / 3;
      const cy = (rest[b0 + 1] + rest[b0 + 4] + rest[b0 + 7]) / 3;
      const hx = Math.round(cx * 350);
      const hy = Math.round(cy * 350);
      const hash = ((hx * 73856093) ^ (hy * 19349663)) >>> 0;
      const phase = ((hash % 6283) / 1000);
      phases[t * 3] = phase;
      phases[t * 3 + 1] = phase;
      phases[t * 3 + 2] = phase;
    }
    this.needlePhases = phases;
  }

  setEffectScale(scale: number): void {
    this.effectScale = clamp(scale, 0.25, 2.5);
  }

  getMetrics(): ToolDebugMetrics {
    return {
      press: this.press,
      bendXMm: Math.round(this.bendX * 10000) / 10,
      bendYMm: Math.round(this.bendY * 10000) / 10,
      activeGlowParticles: this.activeGlowCount,
      activeMatteParticles: this.activeMatteCount,
    };
  }

  resetTransientState(): void {
    this.press = 0;
    this.bendX = 0;
    this.bendY = 0;
    this.accumSpawn = 0;
    this.sparkLight.intensity = 0;

    for (const entry of this.restPositions.values()) {
      if (entry.dirty) {
        const posAttr = entry.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        (posAttr.array as Float32Array).set(entry.rest);
        posAttr.needsUpdate = true;
        entry.mesh.geometry.computeVertexNormals();
        entry.dirty = false;
      }
    }

    this.clearPool(this.glowPool);
    // 공중에 뜬 블라스팅 분진은 공구를 바꿔도 남는다 (블라스팅 → 진공 노즐로 바꿔 빨아들이는 장면)
    this.clearPool(this.mattePool, true);
    this.clearPool(this.suctionPool);
    this.activeGlowCount = 0;
    this.activeMatteCount = 0;
  }

  private clearPool(pool: ParticlePool, keepHaze = false): void {
    for (let i = 0; i < pool.maxCount; i++) {
      if (keepHaze && pool.life[i] > 0 && pool.mode[i] === MODE_HAZE) continue;
      pool.age[i] = 0;
      pool.life[i] = 0;
      pool.pos[i * 3 + 2] = -10;
    }
    (pool.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * 니들에 맞은 슬래그·스패터 조각이 튀어 떨어지는 모션 (로봇 좌표).
   * 슬래그 = 검고 유리질인 부스러기 여러 개, 스패터 = 회색 쇳방울 한두 개가 통째로.
   */
  spawnChips(x: number, y: number, z: number, cls: string, count: number): void {
    const spatter = cls === "spatter";
    for (let k = 0; k < count; k++) {
      const ang = Math.random() * Math.PI * 2;
      const out = (spatter ? 0.12 : 0.08) + Math.random() * 0.22;
      const up = (spatter ? 0.18 : 0.12) + Math.random() * 0.3;
      const shade = 0.75 + Math.random() * 0.5;
      const [r, g, b] = spatter ? [0.46 * shade, 0.46 * shade, 0.48 * shade] : [0.2 * shade, 0.17 * shade, 0.14 * shade];
      this.spawnParticle(
        this.mattePool,
        x + (Math.random() - 0.5) * 0.002,
        y + (Math.random() - 0.5) * 0.002,
        z + 0.0008,
        Math.cos(ang) * out,
        Math.sin(ang) * out,
        up,
        r, g, b,
        0.45 + Math.random() * 0.4,
        MODE_GRAVITY
      );
    }
  }

  private spawnParticle(
    pool: ParticlePool,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    lifeSec: number,
    mode: number
  ): void {
    const idx = pool.cursor;
    pool.cursor = (idx + 1) % pool.maxCount;
    const o = idx * 3;
    pool.pos[o] = px;
    pool.pos[o + 1] = py;
    pool.pos[o + 2] = pz;
    pool.vel[o] = vx;
    pool.vel[o + 1] = vy;
    pool.vel[o + 2] = vz;
    pool.col[o] = r;
    pool.col[o + 1] = g;
    pool.col[o + 2] = b;
    pool.baseCol[o] = r;
    pool.baseCol[o + 1] = g;
    pool.baseCol[o + 2] = b;
    pool.age[idx] = 0;
    pool.life[idx] = lifeSec;
    pool.mode[idx] = mode;
  }

  update(params: ToolEffectsUpdateParams): number {
    const { dt, now, toolId, touching, activeGrp, velLocal, tipRoot, hasDustUnderTip } = params;
    // 진공 노즐은 닿기 전 가까이 내려올 때부터 빨아들인다 (실제로는 수 cm 위에서부터 흡입)
    this.suctionOn = toolId === "05_vacuum_air_nozzle" && tipRoot.z - this.plateZ < 0.03;
    this.suctionMouth.set(tipRoot.x, tipRoot.y, Math.max(tipRoot.z, this.plateZ) + 0.004);

    // Smooth press envelope
    const targetPress = touching ? 1 : 0;
    const rate = touching ? 12 : 8;
    this.press += (targetPress - this.press) * Math.min(1, dt * rate);

    // Smooth trailing bristle drag opposite to motion + subtle resting lean when pressed
    const s = this.effectScale;
    if (touching) {
      let targetBx = -velLocal.x * 0.075 * s;
      let targetBy = -velLocal.y * 0.135 * s;
      const speedXY = Math.hypot(velLocal.x, velLocal.y);
      if (speedXY < 0.015) {
        targetBy -= 0.0045 * s;
      }
      const cap = Math.min(0.018, 0.011 * s);
      const mag = Math.hypot(targetBx, targetBy);
      if (mag > cap) {
        const sc = cap / mag;
        targetBx *= sc;
        targetBy *= sc;
      }
      const bRate = Math.min(1, dt * 11);
      this.bendX += (targetBx - this.bendX) * bRate;
      this.bendY += (targetBy - this.bendY) * bRate;
    } else {
      const rRate = Math.min(1, dt * 9);
      this.bendX += (0 - this.bendX) * rRate;
      this.bendY += (0 - this.bendY) * rRate;
    }

    let zOffset = 0;

    // 1. Deform deformable meshes smoothly
    if (toolId === "06_pressure_fed_stripe_brush") {
      const entry = this.restPositions.get("06_pressure_fed_stripe_brush:bristle_tan");
      if (entry) {
        const isActive = this.press > 0.004 || Math.hypot(this.bendX, this.bendY) > 0.0002;
        const posAttr = entry.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const rest = entry.rest;
        if (isActive) {
          const dip = Math.min(0.006, 0.0036 * s) * this.press;
          zOffset = -dip;
          for (let i = 0; i < rest.length; i += 3) {
            const x0 = rest[i];
            const y0 = rest[i + 1];
            const z0 = rest[i + 2];
            const u = clamp((-0.0665 - z0) / 0.0385, 0, 1);
            const w = u * u;
            arr[i] = x0 * (1 + 0.08 * s * this.press * u) + this.bendX * w;
            arr[i + 1] = y0 * (1 + 0.16 * s * this.press * w) + this.bendY * w;
            arr[i + 2] = z0 + dip * (0.3 * u + 0.7 * w);
          }
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = true;
        } else if (entry.dirty) {
          arr.set(rest);
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = false;
        }
      }
    } else if (toolId === "03_power_wire_brush") {
      const entry = this.restPositions.get("03_power_wire_brush:wire_steel");
      if (entry) {
        const isActive = this.press > 0.004;
        const posAttr = entry.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const rest = entry.rest;
        if (isActive) {
          const dip = Math.min(0.004, 0.0022 * s) * this.press;
          zOffset = -dip;
          for (let i = 0; i < rest.length; i += 3) {
            const x0 = rest[i];
            const y0 = rest[i + 1];
            const z0 = rest[i + 2];
            const u = clamp((-0.0745 - z0) / 0.0215, 0, 1);
            const w = u * u;
            const flare = 1 + 0.24 * s * this.press * w + 0.02 * s * this.press * w * Math.sin(now * 0.07 + x0 * 240);
            arr[i] = x0 * flare;
            arr[i + 1] = y0 * flare;
            arr[i + 2] = z0 + dip * w;
          }
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = true;
        } else if (entry.dirty) {
          arr.set(rest);
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = false;
        }
      }
    } else if (toolId === "05_vacuum_air_nozzle") {
      const entry = this.restPositions.get("05_vacuum_air_nozzle:skirt_bristle");
      if (entry) {
        const isActive = this.press > 0.004 || Math.hypot(this.bendX, this.bendY) > 0.0002;
        const posAttr = entry.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const rest = entry.rest;
        if (isActive) {
          const dip = Math.min(0.0032, 0.0018 * s) * this.press;
          zOffset = -dip;
          for (let i = 0; i < rest.length; i += 3) {
            const x0 = rest[i];
            const y0 = rest[i + 1];
            const z0 = rest[i + 2];
            const u = clamp((-0.0832 - z0) / 0.0072, 0, 1);
            const w = u * u;
            const flare = 1 + 0.16 * s * this.press * w;
            arr[i] = x0 * flare + 0.22 * this.bendX * w;
            arr[i + 1] = y0 * flare + 0.22 * this.bendY * w;
            arr[i + 2] = z0 + dip * w;
          }
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = true;
        } else if (entry.dirty) {
          arr.set(rest);
          posAttr.needsUpdate = true;
          entry.mesh.geometry.computeVertexNormals();
          entry.dirty = false;
        }
      }
    } else if (toolId === "01_needle_scaler") {
      const entry = this.restPositions.get("01_needle_scaler:needle_steel");
      if (entry && this.needlePhases) {
        const posAttr = entry.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const rest = entry.rest;
        if (this.press > 0.004) {
          const amp = 0.0024 * s * this.press;
          const tPhase = now * 0.26;
          for (let v = 0; v < this.needlePhases.length; v++) {
            const i = v * 3;
            arr[i] = rest[i];
            arr[i + 1] = rest[i + 1];
            arr[i + 2] = rest[i + 2] + amp * Math.sin(tPhase + this.needlePhases[v]);
          }
          posAttr.needsUpdate = true;
          entry.dirty = true;
        } else if (entry.dirty) {
          arr.set(rest);
          posAttr.needsUpdate = true;
          entry.dirty = false;
        }
      }
      zOffset = touching ? 0.00035 * s * Math.sin(now * 0.18) : 0;
    } else if (toolId === "02_disc_grinder") {
      zOffset = touching ? 0.00022 * s * Math.sin(now * 0.22) : 0;
    }

    // 2. Dynamic spark / inspection light & per-tool particle emission when touching
    if (toolId === "02_disc_grinder" && touching) {
      this.sparkLight.color.setHex(0xffb454);
      this.sparkLight.position.set(tipRoot.x, tipRoot.y, this.plateZ + 0.014);
      // 깎이는 양이 많을수록 불빛이 세다 (도막·비드를 갈 때 많고, 맨 강판을 문지를 때는 적음)
      const gr = params.grindRate;
      const k = gr === undefined ? 1 : Math.min(1.3, 0.15 + gr / 35);
      // 깜빡임 방지 ③: 예전에는 매 프레임 무작위 세기(0.25~0.5)라 판 전체가 60 Hz로 번쩍였다.
      // 목표 세기를 느리게 흔들고(약 8 Hz 이하), 실제 세기는 그쪽으로 부드럽게 따라가게 한다.
      this.sparkFlickerT += dt;
      if (this.sparkFlickerT > 0.12) {
        this.sparkFlickerT = 0;
        this.sparkFlickerTarget = 0.32 + 0.12 * Math.random();
      }
      const target = this.sparkFlickerTarget * k;
      this.sparkLight.intensity += (target - this.sparkLight.intensity) * Math.min(1, dt * 10);
    } else if (toolId === "08_multi_inspector" && touching) {
      const modeIdx = Math.floor(now / 700) % 3;
      this.sparkLight.color.setHex(modeIdx === 0 ? 0x38bdf8 : modeIdx === 1 ? 0xa855f7 : 0xff3b30);
      this.sparkLight.position.set(tipRoot.x, tipRoot.y, this.plateZ + 0.018);
      this.sparkLight.intensity = 0.22;
    } else {
      this.sparkLight.intensity *= Math.max(0, 1 - dt * 16);
    }

    // 진공: 펜 획(분진 있음)이 막 들어왔으면 3D 접촉 판정이 조금 어긋나도 빨아들이는 모습을 보인다 (외판 실물 7차: 흡입이 안 보임)
    const sucking = toolId === "05_vacuum_air_nozzle" && !!hasDustUnderTip && this.suctionOn;
    if ((touching || sucking) && activeGrp) {
      this.tmpRootInv.copy(this.root.matrixWorld).invert();
      this.tmpToolToRoot.copy(this.tmpRootInv).multiply(activeGrp.matrixWorld);
      this.tmpDirMat.setFromMatrix4(this.tmpToolToRoot);

      // 그라인더 불꽃 수 = 깎인 양에 비례 + 접촉만으로 조금 (brushset_test: vol × 90 + dt × 40 × 압력)
      const spawnPerSec =
        toolId === "02_disc_grinder" && params.grindRate !== undefined
          ? Math.min(400, 10 + params.grindRate * 5)
          : toolId === "05_vacuum_air_nozzle"
            ? 400 // 흡입은 입자가 빨리 사라져 더 많이 뿌려야 흐름이 보인다 (흡입 입자 풀 600개 안)
            : 120;
      this.accumSpawn += dt * spawnPerSec * s;
      const emitN = Math.floor(this.accumSpawn);
      this.accumSpawn -= emitN;

      for (let s = 0; s < emitN; s++) {
        if (toolId === "02_disc_grinder") {
          const sd = params.sparkDirRoot;
          if (sd) {
            // 닿는 날에서 접선 방향(원판 회전 방향)으로 튀고, 판에서 살짝 들린 뒤 중력(MODE_GRAVITY)으로 떨어진다
            this.tmpPos.set(tipRoot.x, tipRoot.y, tipRoot.z + 0.0008);
            const sp = 0.55 + Math.random() * 0.8;
            const spread = (Math.random() - 0.5) * 0.5;
            this.tmpVel.set(
              (sd.x - sd.y * spread) * sp,
              (sd.y + sd.x * spread) * sp,
              0.08 + Math.random() * 0.3
            );
          } else {
            // Sparks fly tangentially out the open +Y front side of safety guard
            this.tmpPos.set((Math.random() - 0.5) * 0.024, 0.027, -0.090).applyMatrix4(this.tmpToolToRoot);
            this.tmpVel
              .set(
                -0.85 - Math.random() * 0.55,
                0.28 + (Math.random() - 0.5) * 0.35,
                0.22 + Math.random() * 0.26
              )
              .applyMatrix3(this.tmpDirMat);
          }
          this.spawnParticle(
            this.glowPool,
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            this.tmpVel.x,
            this.tmpVel.y,
            this.tmpVel.z,
            1.0,
            0.78 + Math.random() * 0.2,
            0.22 + Math.random() * 0.2,
            0.24 + Math.random() * 0.22,
            MODE_GRAVITY
          );
        } else if (toolId === "03_power_wire_brush") {
          if (Math.random() > 0.45) continue;
          const ang = Math.random() * Math.PI * 2;
          const r = 0.017;
          this.tmpPos.set(r * Math.cos(ang), r * Math.sin(ang), -0.095).applyMatrix4(this.tmpToolToRoot);
          const sp = 0.22 + Math.random() * 0.28;
          this.tmpVel
            .set(-Math.sin(ang) * sp + Math.cos(ang) * 0.12, Math.cos(ang) * sp + Math.sin(ang) * 0.12, 0.08 + Math.random() * 0.14)
            .applyMatrix3(this.tmpDirMat);
          const rust = Math.random() > 0.4;
          this.spawnParticle(
            this.mattePool,
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            this.tmpVel.x,
            this.tmpVel.y,
            this.tmpVel.z,
            rust ? 0.55 : 0.24,
            rust ? 0.30 : 0.26,
            rust ? 0.16 : 0.30,
            0.26 + Math.random() * 0.22,
            MODE_GRAVITY
          );
        } else if (toolId === "01_needle_scaler") {
          if (Math.random() > 0.5) continue;
          const ang = Math.random() * Math.PI * 2;
          const r = 0.005 + Math.random() * 0.005;
          this.tmpPos.set(r * Math.cos(ang), r * Math.sin(ang), -0.108).applyMatrix4(this.tmpToolToRoot);
          const out = 0.16 + Math.random() * 0.26;
          this.tmpVel
            .set(Math.cos(ang) * out, Math.sin(ang) * out, 0.22 + Math.random() * 0.22)
            .applyMatrix3(this.tmpDirMat);
          this.spawnParticle(
            this.mattePool,
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            this.tmpVel.x,
            this.tmpVel.y,
            this.tmpVel.z,
            0.20,
            0.22,
            0.26,
            0.28 + Math.random() * 0.22,
            MODE_GRAVITY
          );
        } else if (toolId === "04_blasting_nozzle") {
          this.tmpPos
            .set((Math.random() - 0.5) * 0.005, (Math.random() - 0.5) * 0.005, -0.094)
            .applyMatrix4(this.tmpToolToRoot);
          this.tmpVel
            .set((Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.14, -0.58 - Math.random() * 0.22)
            .applyMatrix3(this.tmpDirMat);
          this.spawnParticle(
            this.mattePool,
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            this.tmpVel.x,
            this.tmpVel.y,
            this.tmpVel.z,
            0.66,
            0.58,
            0.46,
            0.22 + Math.random() * 0.18,
            MODE_GRAVITY
          );
          // 튕겨 나온 미세 분진: 공중에 떠서 천천히 퍼지며 가라앉는다 (진공 작업 전까지 남음)
          if (Math.random() < 0.5) {
            const ha = Math.random() * Math.PI * 2;
            const hv = 0.04 + Math.random() * 0.08;
            const tone = 0.7 + Math.random() * 0.08;
            this.spawnParticle(
              this.mattePool,
              tipRoot.x + (Math.random() - 0.5) * 0.01,
              tipRoot.y + (Math.random() - 0.5) * 0.01,
              this.plateZ + 0.002,
              Math.cos(ha) * hv,
              Math.sin(ha) * hv,
              0.05 + Math.random() * 0.06,
              tone,
              tone * 0.95,
              tone * 0.86,
              12 + Math.random() * 6,
              MODE_HAZE
            );
          }
        } else if (toolId === "05_vacuum_air_nozzle") {
          // 바닥에 깔린 연마재·분진이 입구 둘레(포집 반경 약 2 cm)에서 들려 올라와 입구로 빨려 들어간다.
          // 소용돌이가 아니라 입구를 향해 점점 빨라지는 직선에 가까운 흐름이다.
          if (!hasDustUnderTip) continue;
          const ang = Math.random() * Math.PI * 2;
          // 노즐 치마(반지름 약 24 mm) 바깥 둘레에서 들려 안으로 빨려 든다. 예전엔 치마 안쪽(7~23 mm)에서만 생겨 노즐에 가려 안 보였다 (외판 실물 9차, R42)
          const r = 0.027 + Math.random() * 0.03;
          const fine = Math.random() < 0.45;
          const shade = fine ? 0.5 + Math.random() * 0.1 : 0.3 + Math.random() * 0.12;
          this.spawnParticle(
            this.suctionPool,
            tipRoot.x + r * Math.cos(ang),
            tipRoot.y + r * Math.sin(ang),
            this.plateZ + 0.0008,
            0,
            0,
            0.02 + Math.random() * 0.03,
            shade,
            shade * 0.93,
            shade * 0.84,
            1.2,
            MODE_SUCTION
          );
        } else if (toolId === "07_airless_spray_gun") {
          // 플랫 팬 분무: 노즐 끝에서 팬 각(SPRAY_FAN.fanDeg) 안으로 X 방향 넓게, Y 방향은 얇게 퍼진다.
          // 3D 부채꼴·판 자국과 같은 각도라 방울이 분무 자국 안에 떨어진다.
          const half = ((SPRAY_FAN.fanDeg / 2) * Math.PI) / 180;
          const ang = (Math.random() * 2 - 1) * half * 0.96;
          const spd = 0.5 + Math.random() * 0.18;
          const thin = Math.atan(SPRAY_FAN.halfThickPlateMm / SPRAY_FAN.halfWidthPlateMm * Math.tan(half));
          const angY = (Math.random() * 2 - 1) * thin;
          this.tmpPos
            .set((Math.random() - 0.5) * 0.0008, 0, SPRAY_FAN.nozzleZMm / 1000 - 0.0005)
            .applyMatrix4(this.tmpToolToRoot);
          this.tmpVel
            .set(Math.sin(ang) * spd, Math.sin(angY) * spd, -Math.cos(ang) * spd)
            .applyMatrix3(this.tmpDirMat);
          this.spawnParticle(
            this.mattePool,
            this.tmpPos.x,
            this.tmpPos.y,
            this.tmpPos.z,
            this.tmpVel.x,
            this.tmpVel.y,
            this.tmpVel.z,
            0.62,
            0.64,
            0.67,
            0.18 + Math.random() * 0.12,
            MODE_MIST
          );
        }
      }
    }

    // 3. Integrate active particles
    this.activeGlowCount = this.stepPool(this.glowPool, dt, tipRoot, true);
    this.activeMatteCount = this.stepPool(this.mattePool, dt, tipRoot, false);
    this.stepPool(this.suctionPool, dt, tipRoot, false);

    return zOffset;
  }

  private stepPool(pool: ParticlePool, dt: number, tipRoot: THREE.Vector3, isSparkGlow: boolean): number {
    const floorZ = this.plateZ + 0.0006;
    let anyChanged = false;
    let aliveCount = 0;
    const mistDrag = Math.exp(-4.0 * dt);

    for (let i = 0; i < pool.maxCount; i++) {
      const life = pool.life[i];
      if (life <= 0) continue;

      const nextAge = pool.age[i] + dt;
      if (nextAge >= life) {
        pool.life[i] = 0;
        pool.pos[i * 3 + 2] = -10;
        anyChanged = true;
        continue;
      }
      pool.age[i] = nextAge;
      anyChanged = true;
      aliveCount++;

      const o = i * 3;
      const mode = pool.mode[i];
      let vx = pool.vel[o];
      let vy = pool.vel[o + 1];
      let vz = pool.vel[o + 2];

      if (mode === MODE_GRAVITY) {
        vz -= 3.2 * dt;
      } else if (mode === MODE_MIST) {
        vx *= mistDrag;
        vy *= mistDrag;
        vz *= mistDrag;
      } else if (mode === MODE_SUCTION || (mode === MODE_HAZE && this.suctionOn)) {
        // 입구를 향한 흡인: 거리 제곱에 반비례해 빨라짐 (가까울수록 급가속), 공기 저항으로 속도 제한
        const dx = this.suctionMouth.x - pool.pos[o];
        const dy = this.suctionMouth.y - pool.pos[o + 1];
        const dz = this.suctionMouth.z - pool.pos[o + 2];
        const d = Math.hypot(dx, dy, dz);
        const reach = mode === MODE_HAZE ? 0.06 : 0.05;
        if (d < 0.0035) {
          // 입구로 들어감 → 사라짐
          pool.life[i] = 0;
          pool.pos[o + 2] = -10;
          continue;
        }
        if (d < reach) {
          const pull = 0.0009 / Math.max(d * d, 0.00002);
          vx += (dx / d) * pull * dt;
          vy += (dy / d) * pull * dt;
          vz += (dz / d) * pull * dt;
        }
        const drag = Math.exp(-6.0 * dt);
        vx *= drag;
        vy *= drag;
        vz *= drag;
        // 속도 제한(흡입 유속 약 0.6 m/s 규모) + 이번 프레임에 입구를 지나칠 만큼 가까우면 빨려 들어간 것으로 처리
        // 흡입 먼지는 대시보드 화면에서 흐름이 눈에 보이게 0.12 m/s 로 (노즐 둘레 3~6 cm 를 0.3~0.5초에 지나감, R42)
        const cap = mode === MODE_SUCTION ? 0.12 : 0.6;
        const sp = Math.hypot(vx, vy, vz);
        if (sp > cap) {
          vx *= cap / sp;
          vy *= cap / sp;
          vz *= cap / sp;
        }
        if (d < reach && Math.min(sp, 0.6) * dt >= d - 0.0035) {
          pool.life[i] = 0;
          pool.pos[o + 2] = -10;
          continue;
        }
      } else if (mode === MODE_HAZE) {
        // 떠 있는 분진: 느리게 퍼지고 아주 천천히 가라앉음
        const drag = Math.exp(-1.6 * dt);
        vx = vx * drag + (Math.random() - 0.5) * 0.02 * dt;
        vy = vy * drag + (Math.random() - 0.5) * 0.02 * dt;
        vz = vz * drag - 0.006 * dt;
      } else if (mode === MODE_VORTEX) {
        // Pull radially inward & swirl upward toward nozzle bell
        const dx = tipRoot.x - pool.pos[o];
        const dy = tipRoot.y - pool.pos[o + 1];
        vx += (dx * 10 - dy * 14) * dt;
        vy += (dy * 10 + dx * 14) * dt;
        vz += 1.2 * dt;
      }

      let px = pool.pos[o] + vx * dt;
      let py = pool.pos[o + 1] + vy * dt;
      let pz = pool.pos[o + 2] + vz * dt;

      if (mode === MODE_GRAVITY && pz <= floorZ) {
        pz = floorZ;
        vz = Math.abs(vz) * 0.42 + 0.05;
        vx = vx * 0.72 + (Math.random() - 0.5) * 0.16;
        vy = vy * 0.72 + (Math.random() - 0.5) * 0.16;
      } else if ((mode === MODE_MIST || mode === MODE_HAZE || mode === MODE_SUCTION) && pz <= floorZ) {
        pz = floorZ;
        vz = 0.02;
        vx *= 0.45;
        vy *= 0.45;
      }

      pool.pos[o] = px;
      pool.pos[o + 1] = py;
      pool.pos[o + 2] = pz;
      pool.vel[o] = vx;
      pool.vel[o + 1] = vy;
      pool.vel[o + 2] = vz;

      const u = nextAge / life;
      const fade = 1 - u;
      if (isSparkGlow) {
        // White-yellow hot spark cooling toward orange/red
        pool.col[o] = pool.baseCol[o] * fade;
        pool.col[o + 1] = pool.baseCol[o + 1] * fade * (1 - 0.45 * u);
        pool.col[o + 2] = pool.baseCol[o + 2] * fade * fade;
      } else {
        pool.col[o] = pool.baseCol[o] * fade;
        pool.col[o + 1] = pool.baseCol[o + 1] * fade;
        pool.col[o + 2] = pool.baseCol[o + 2] * fade;
      }
    }

    if (anyChanged) {
      (pool.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      (pool.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
    }
    return aliveCount;
  }

  dispose(): void {
    this.root.remove(this.glowPool.points, this.mattePool.points, this.suctionPool.points, this.sparkLight);
    this.suctionPool.geometry.dispose();
    this.suctionPool.material.dispose();
    this.glowPool.geometry.dispose();
    this.glowPool.material.dispose();
    this.mattePool.geometry.dispose();
    this.mattePool.material.dispose();
    this.spriteTex.dispose();
    for (const m of this.clonedMaterials) m.dispose();
    this.clonedMaterials = [];
  }
}
