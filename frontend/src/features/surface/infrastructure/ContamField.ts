/**
 * 판 오염 저장소 · B안 (RGBA 채널 묶음).  모델 설명은 domain/Contamination.ts.
 *
 *  - 종류별 남은 양을 GPU 렌더 타깃 3장(RGBA8, 4종류씩)에 둔다. CPU에는 결함 판정용 owner 맵만.
 *  - 지우기 = 공구 띠를 곱하기 블렌딩으로 그림 (dst × (1 − 비율)), 분진 뿌리기 = 더하기 블렌딩
 *  - 표시 = 셰이더: 깨끗한 판 위에 종류별 색(사진 결함 자리는 사진 픽셀, 아니면 그 종류 무늬)을 양만큼 덮음
 *  - 판정 = sample(): 렌더 타깃을 읽어 결함 id별 남은 비율·종류별 덮인 넓이를 계산 (공정 단계마다 / 작업 중 띄엄띄엄)
 *
 * 처음 결함 픽셀 추출은 지금까지 쓰던 buildDefectLayers 그대로라 결함 모습(사진 픽셀)이 같다.
 */
import * as THREE from "three";
import { buildDefectLayers } from "../domain/DefectLayer";
import {
  CONTAM_COUNT,
  CONTAM_INDEX,
  CONTAM_OPACITY,
  CONTAM_TYPES,
  DUST_SPAWN,
  type ContamSeg,
  type ContamSurface,
  type ContamType,
} from "../domain/Contamination";
import type { BaseSurfaceData } from "./SurfaceWorkRenderer";

const NTEX = Math.ceil(CONTAM_COUNT / 4);
const TILE = 128;
/** 8/255 아래는 '없음' (예전 결함 레이어와 같은 기준) */
const GONE = 8;

interface DefectLike {
  id: number;
  cls: string;
  boxMm: [number, number, number, number];
  cleanColor: [number, number, number];
  requiredTool: string;
}

export type ContamExportMode = "display" | "overlay" | "overlayNoDust" | "dustOnly";
const MODE_NUM: Record<ContamExportMode, number> = { display: 0, overlay: 3, overlayNoDust: 1, dustOnly: 2 };

function hash01(x: number, y: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x: number, y: number, cell: number, seed: number): number {
  const gx = x / cell, gy = y / cell;
  const ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash01(ix + seed, iy), b = hash01(ix + 1 + seed, iy), c = hash01(ix + seed, iy + 1), d = hash01(ix + 1 + seed, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function strHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

const VS = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const SRGB_DECODE = /* glsl */ `
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }`;

/** 표시·내보내기 합성. 출력 rgb는 선형 (sRGB 렌더 타깃에 쓰면 하드웨어가 sRGB로 저장) */
const COMPOSE_FS = /* glsl */ `
precision highp float;
precision highp sampler2DArray;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uClean, uPhoto, uA0, uA1, uA2;
uniform sampler2DArray uTiles;
uniform float uOpacity[${CONTAM_COUNT}];
uniform vec2 uSize;
uniform int uMode; // 0 화면(불투명), 1 사진 위 덧그림(분진 빼고), 2 분진만, 3 사진 위 덧그림(분진 포함)
${SRGB_DECODE}
void main() {
  ivec2 p = ivec2(min(gl_FragCoord.xy, uSize - 1.0));
  vec4 a0 = texelFetch(uA0, p, 0), a1 = texelFetch(uA1, p, 0), a2 = texelFetch(uA2, p, 0);
  float am[${CONTAM_COUNT}];
  am[0]=a0.r; am[1]=a0.g; am[2]=a0.b; am[3]=a0.a;
  am[4]=a1.r; am[5]=a1.g; am[6]=a1.b; am[7]=a1.a;
  am[8]=a2.r;
  vec4 ph = texelFetch(uPhoto, p, 0);
  int pt = int(ph.a * 255.0 + 0.5);
  // 미리 곱한 알파로 쌓는다 (rgb는 사진과 같은 sRGB 값으로 섞음)
  vec3 acc; float al;
  if (uMode == 0) { acc = texelFetch(uClean, p, 0).rgb; al = 1.0; }
  else if (uMode == 2) { acc = vec3(0.0); al = 0.0; }
  else if (pt < ${CONTAM_COUNT}) { acc = texelFetch(uClean, p, 0).rgb; al = 1.0; }
  else { acc = vec3(0.0); al = 0.0; }
  vec2 tuv = (vec2(p) + 0.5) / ${TILE}.0;
  for (int i = 0; i < ${CONTAM_COUNT}; i++) {
    if (uMode == 1 && i == ${CONTAM_INDEX.dust}) continue;
    if (uMode == 2 && i != ${CONTAM_INDEX.dust}) continue;
    float a = am[i];
    if (a < ${GONE}.0 / 255.0) continue;
    vec3 col = (pt == i) ? ph.rgb : texture(uTiles, vec3(tuv, float(i))).rgb;
    float k = a * uOpacity[i];
    acc = col * k + acc * (1.0 - k);
    al = k + al * (1.0 - k);
  }
  vec3 rgb = al > 0.0 ? acc / al : vec3(0.0);
  outColor = vec4(srgbToLinear(rgb), al);
}`;

/** 공구 띠 지우기: 출력 = 채널별 남길 비율 (곱하기 블렌딩) */
const ERASE_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform vec4 uSeg;
uniform float uR;
uniform vec4 uKeep;
uniform vec4 uRect; // 0이 아니면 이 사각형(픽셀) 안만
void main() {
  vec2 p = gl_FragCoord.xy;
  if (uRect.z > 0.0) {
    if (p.x < uRect.x || p.y < uRect.y || p.x > uRect.z || p.y > uRect.w) discard;
  } else {
    vec2 a = uSeg.xy, b = uSeg.zw, v = b - a;
    float l2 = dot(v, v);
    float t = l2 > 0.0 ? clamp(dot(p - a, v) / l2, 0.0, 1.0) : 0.0;
    if (length(p - (a + v * t)) > uR) discard;
  }
  outColor = uKeep;
}`;

/** 분진 뿌리기: 더하기 블렌딩 (분진 = 텍스처 2의 r) */
const SPAWN_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform vec4 uSeg;
uniform float uR;
uniform float uAmount;
uniform float uSeed;
float hash(vec2 q) { q = fract(q * vec2(123.34, 456.21)); q += dot(q, q + 45.32); return fract(q.x * q.y); }
void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 a = uSeg.xy, b = uSeg.zw, v = b - a;
  float l2 = dot(v, v);
  float t = l2 > 0.0 ? clamp(dot(p - a, v) / l2, 0.0, 1.0) : 0.0;
  float d = length(p - (a + v * t));
  if (d > uR) discard;
  float fall = 1.0 - d / uR;
  outColor = vec4(uAmount * fall * fall * (0.4 + hash(floor(p) + uSeed) * 1.2), 0.0, 0.0, 0.0);
}`;

const COPY_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform sampler2D uSrc;
void main() { outColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }`;

/** 작업 레이어(공구 자국·도막) 캔버스를 합성 결과 위에 얹기. 캔버스 0행 = 판 위쪽 */
const OVER_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uSize;
void main() {
  vec2 st = gl_FragCoord.xy / uSize;
  outColor = texture(uSrc, vec2(st.x, 1.0 - st.y));
}`;

function dataTex(data: Uint8Array<ArrayBuffer>, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.flipY = false;
  t.generateMipmaps = false;
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

function makeTiles(photo: Uint8ClampedArray, w: number, h: number, pxPerMm: number, defects: DefectLike[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(TILE * TILE * 4 * CONTAM_COUNT);
  CONTAM_TYPES.forEach((type, ti) => {
    const base = ti * TILE * TILE * 4;
    if (type === "dust" || type === "salt") {
      for (let y = 0; y < TILE; y++)
        for (let x = 0; x < TILE; x++) {
          const o = base + (y * TILE + x) * 4;
          const n = valueNoise(x, y, 16, 0) * 0.5 + valueNoise(x, y, 4, 7) * 0.3 + hash01(x, y) * 0.2;
          if (type === "dust") {
            // 연마 분진: 산화철이 섞인 판보다 어두운 회갈색 + 가끔 밝은 쇳가루
            const grit = hash01(x * 7 + 3, y * 11 + 5) > 0.93 ? 40 : 0;
            out[o] = 92 + n * 46 + grit; out[o + 1] = 84 + n * 40 + grit; out[o + 2] = 74 + n * 32 + grit;
          } else {
            // 염분: 흰 결정 반점 + 옅은 막
            const crystal = hash01(x * 5 + 1, y * 13 + 7) > 0.8 ? 35 : 0;
            out[o] = Math.min(255, 205 + n * 30 + crystal); out[o + 1] = Math.min(255, 210 + n * 30 + crystal); out[o + 2] = Math.min(255, 212 + n * 28 + crystal);
          }
          out[o + 3] = 255;
        }
      return;
    }
    // 사진 결함 종류: 그 종류의 가장 큰 상자를 거울 반복으로 잘라 무늬로 (사진 질감 그대로)
    let best: DefectLike | null = null, area = 0;
    for (const d of defects) {
      if (d.cls !== type) continue;
      const a = (d.boxMm[2] - d.boxMm[0]) * (d.boxMm[3] - d.boxMm[1]);
      if (a > area) { area = a; best = d; }
    }
    const box = best?.boxMm ?? [0, 0, 10, 10];
    const bx0 = box[0] * pxPerMm, by0 = box[1] * pxPerMm;
    const bw = Math.max(4, (box[2] - box[0]) * pxPerMm), bh = Math.max(4, (box[3] - box[1]) * pxPerMm);
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const mx = (x / TILE) * 2, my = (y / TILE) * 2;
        const u = mx <= 1 ? mx : 2 - mx, v = my <= 1 ? my : 2 - my;
        const sx = Math.max(0, Math.min(w - 1, Math.floor(bx0 + u * (bw - 1))));
        const sy = Math.max(0, Math.min(h - 1, Math.floor(by0 + v * (bh - 1))));
        const so = (sy * w + sx) * 4, o = base + (y * TILE + x) * 4;
        out[o] = photo[so]; out[o + 1] = photo[so + 1]; out[o + 2] = photo[so + 2]; out[o + 3] = 255;
      }
  });
  return out;
}

export interface ContamSample {
  /** 종류별 판 전체 덮인 넓이 비율 (양 ≥ 8/255인 픽셀) */
  coverage: number[];
  /** 종류별 평균 양 */
  mean: number[];
}

export class ContamField implements ContamSurface {
  readonly kind = "contam" as const;
  readonly w: number;
  readonly h: number;
  readonly pxPerMm: number;
  /** 합성된 판 (sRGB 렌더 타깃). 3D 판 재질의 map으로 쓴다 */
  readonly plate: THREE.WebGLRenderTarget;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly rts: THREE.WebGLRenderTarget[];
  private readonly exportRT: THREE.WebGLRenderTarget;
  private readonly owner: Int32Array;
  private readonly idType = new Map<number, number>();
  private readonly idRect = new Map<number, [number, number, number, number]>();
  private readonly total = new Map<number, number>();
  private readonly left = new Map<number, number>();
  private readonly passScene = new THREE.Scene();
  private readonly passCam: THREE.OrthographicCamera;
  private readonly quad: THREE.Mesh;
  private readonly eraseMat: THREE.ShaderMaterial;
  private readonly spawnMat: THREE.ShaderMaterial;
  private readonly composeMat: THREE.ShaderMaterial;
  private readonly overMat: THREE.ShaderMaterial;
  private readonly statics: THREE.Texture[];
  private readonly readBuf: Uint8Array<ArrayBuffer>;
  private seed = 0;
  /** 표본 이후 바뀜 */
  dirtySinceSample = true;
  /** 합성 이후 바뀜 */
  plateDirty = true;
  lastSample: ContamSample | null = null;
  /** 처음 떼어 낸 결함 픽셀(소유 id·알파). 3D 판 높이에 남은 결함 돌기를 올릴 때 쓴다 (setReliefDefects) */
  readonly relief: { w: number; h: number; owner: Int32Array; layerImg: ImageData };

  constructor(renderer: THREE.WebGLRenderer, base: BaseSurfaceData, defects: DefectLike[], pxPerMm: number, tileId = "") {
    this.renderer = renderer;
    const w = (this.w = base.width), h = (this.h = base.height);
    this.pxPerMm = pxPerMm;

    // 1) 결함 픽셀 떼어 내기 (예전 결함 레이어와 같은 추출)
    const L = buildDefectLayers(base, defects, pxPerMm);
    this.owner = L.owner;
    this.relief = { w, h, owner: L.owner, layerImg: L.layerImg };
    const clsOf = new Map(defects.map((d) => [d.id, d.cls]));
    const ld = L.layerImg.data;
    const photoCol = new Uint8Array(w * h * 4);
    const packed = Array.from({ length: NTEX }, () => new Uint8Array(w * h * 4));
    for (const [id, cls] of clsOf) {
      const t = CONTAM_INDEX[cls];
      if (t !== undefined) this.idType.set(id, t);
    }
    for (const [id, r] of L.rects) this.idRect.set(id, r);
    for (const [id, n] of L.total) this.total.set(id, n);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      photoCol[o] = ld[o]; photoCol[o + 1] = ld[o + 1]; photoCol[o + 2] = ld[o + 2]; photoCol[o + 3] = 255;
      const id = L.owner[i];
      if (id < 0) continue;
      const t = this.idType.get(id);
      if (t === undefined) continue;
      packed[t >> 2][o + (t & 3)] = ld[o + 3];
      photoCol[o + 3] = t;
    }
    // 염분: 라벨에는 없다. 바닷바람에 마른 물자국처럼 옅은 얼룩 몇 개 (칸마다 다른 모양, C2에서 측정·세척)
    {
      const st = CONTAM_INDEX.salt, dst = packed[st >> 2], ch = st & 3;
      const seed = strHash(tileId);
      const fall = 1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = valueNoise(x, y, 140, seed) * 0.55 + valueNoise(x + 37, y + 11, 47, seed + 3) * 0.3 + valueNoise(x + 5, y + 71, 13, seed + 9) * 0.15;
          const a = Math.min(0.7, Math.max(0, (n - 0.74) * 3.4)) * fall;
          if (a > 0) dst[(y * w + x) * 4 + ch] = Math.round(a * 255);
        }
      }
    }
    for (const [id, n] of this.total) this.left.set(id, n);

    // 2) GPU 자원
    const rtOpts: THREE.RenderTargetOptions = {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: false, generateMipmaps: false,
    };
    this.rts = Array.from({ length: NTEX }, () => new THREE.WebGLRenderTarget(w, h, rtOpts));
    const srgbOpts: THREE.RenderTargetOptions = {
      ...rtOpts, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.SRGBColorSpace,
    };
    this.plate = new THREE.WebGLRenderTarget(w, h, srgbOpts);
    this.plate.texture.anisotropy = 4;
    this.exportRT = new THREE.WebGLRenderTarget(w, h, srgbOpts);

    this.passCam = new THREE.OrthographicCamera(0, w, h, 0, -1, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
    this.quad.frustumCulled = false;
    this.passScene.add(this.quad);

    const copyMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: COPY_FS,
      uniforms: { uSrc: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    for (let k = 0; k < NTEX; k++) {
      const dt = dataTex(packed[k], w, h);
      copyMat.uniforms.uSrc.value = dt;
      this.drawFull(copyMat, this.rts[k]);
      dt.dispose(); // GPU로 옮겼으니 CPU 쪽은 버림
    }
    copyMat.dispose();

    const blendMul = {
      blending: THREE.CustomBlending, transparent: true, depthTest: false, depthWrite: false,
      blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor,
    } as const;
    this.eraseMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: ERASE_FS,
      uniforms: {
        uSeg: { value: new THREE.Vector4() }, uR: { value: 1 },
        uKeep: { value: new THREE.Vector4(1, 1, 1, 1) }, uRect: { value: new THREE.Vector4() },
      },
      ...blendMul,
    });
    this.spawnMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: SPAWN_FS,
      uniforms: { uSeg: { value: new THREE.Vector4() }, uR: { value: 1 }, uAmount: { value: 0 }, uSeed: { value: 0 } },
      blending: THREE.CustomBlending, transparent: true, depthTest: false, depthWrite: false,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });

    const tiles = new THREE.DataArrayTexture(makeTiles(base.data, w, h, pxPerMm, defects), TILE, TILE, CONTAM_COUNT);
    tiles.format = THREE.RGBAFormat;
    tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
    tiles.minFilter = THREE.LinearFilter;
    tiles.magFilter = THREE.LinearFilter;
    tiles.needsUpdate = true;
    const cleanTex = dataTex(new Uint8Array(L.cleanData.buffer as ArrayBuffer, L.cleanData.byteOffset, L.cleanData.byteLength), w, h);
    const photoTex = dataTex(photoCol, w, h);
    this.statics = [tiles, cleanTex, photoTex];
    this.composeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: COMPOSE_FS,
      uniforms: {
        uClean: { value: cleanTex }, uPhoto: { value: photoTex },
        uA0: { value: this.rts[0].texture }, uA1: { value: this.rts[1].texture }, uA2: { value: this.rts[2].texture },
        uTiles: { value: tiles },
        uOpacity: { value: CONTAM_TYPES.map((t) => CONTAM_OPACITY[t]) },
        uSize: { value: new THREE.Vector2(w, h) },
        uMode: { value: 0 },
      },
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    this.overMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: OVER_FS,
      uniforms: { uSrc: { value: null }, uSize: { value: new THREE.Vector2(w, h) } },
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.NormalBlending,
    });
    this.readBuf = new Uint8Array(w * h * 4);
  }

  // ---------- 그리기 도우미 ----------
  private withTarget(rt: THREE.WebGLRenderTarget, fn: () => void) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const autoClear = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(rt);
    fn();
    r.setRenderTarget(prev);
    r.autoClear = autoClear;
  }
  private drawFull(mat: THREE.Material, rt: THREE.WebGLRenderTarget) {
    this.quad.material = mat;
    this.quad.position.set(this.w / 2, this.h / 2, 0);
    this.quad.scale.set(this.w, this.h, 1);
    this.withTarget(rt, () => this.renderer.render(this.passScene, this.passCam));
  }
  /** 판 mm 선분 띠(반지름 r mm). 렌더 타깃 y = 사진 행 */
  private drawBand(mat: THREE.ShaderMaterial, rt: THREE.WebGLRenderTarget, seg: ContamSeg, r: number) {
    const k = this.pxPerMm;
    const x0 = (Math.min(seg.x0, seg.x1) - r) * k, x1 = (Math.max(seg.x0, seg.x1) + r) * k;
    const y0 = (Math.min(seg.y0, seg.y1) - r) * k, y1 = (Math.max(seg.y0, seg.y1) + r) * k;
    this.quad.material = mat;
    this.quad.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    this.quad.scale.set(x1 - x0 + 2, y1 - y0 + 2, 1);
    mat.uniforms.uSeg.value.set(seg.x0 * k, seg.y0 * k, seg.x1 * k, seg.y1 * k);
    mat.uniforms.uR.value = r * k;
    this.withTarget(rt, () => this.renderer.render(this.passScene, this.passCam));
  }
  private eraseChannels(keep: number[][], seg: ContamSeg | null, r: number, rectPx?: [number, number, number, number]) {
    const rect = this.eraseMat.uniforms.uRect.value as THREE.Vector4;
    for (let k = 0; k < NTEX; k++) {
      const kv = keep[k];
      if (kv.every((v) => v >= 1)) continue;
      this.eraseMat.uniforms.uKeep.value.set(kv[0], kv[1], kv[2], kv[3]);
      if (rectPx) {
        rect.set(rectPx[0], rectPx[1], rectPx[2] + 1, rectPx[3] + 1);
        this.quad.material = this.eraseMat;
        this.quad.position.set((rectPx[0] + rectPx[2] + 1) / 2, (rectPx[1] + rectPx[3] + 1) / 2, 0);
        this.quad.scale.set(rectPx[2] - rectPx[0] + 3, rectPx[3] - rectPx[1] + 3, 1);
        this.withTarget(this.rts[k], () => this.renderer.render(this.passScene, this.passCam));
      } else if (seg) {
        rect.set(0, 0, 0, 0);
        this.drawBand(this.eraseMat, this.rts[k], seg, r);
      } else {
        rect.set(0, 0, 0, 0);
        this.eraseMat.uniforms.uR.value = 1e6;
        this.eraseMat.uniforms.uSeg.value.set(0, 0, 0, 0);
        this.drawFull(this.eraseMat, this.rts[k]);
      }
    }
    this.dirtySinceSample = true;
    this.plateDirty = true;
  }
  private static keepTable(): number[][] {
    return Array.from({ length: NTEX }, () => [1, 1, 1, 1]);
  }

  // ---------- ContamSurface ----------
  hasDefect(id: number): boolean {
    return this.idRect.has(id);
  }

  stroke(toolId: string, seg: ContamSeg, rates: Partial<Record<ContamType, number>>, bandR: number): void {
    const keep = ContamField.keepTable();
    let any = false;
    for (const [t, rate] of Object.entries(rates)) {
      if (!rate || rate <= 0) continue;
      const i = CONTAM_INDEX[t];
      if (i === undefined) continue;
      // 8비트에서도 조금씩 떼는 공구가 끝까지 줄어들도록 아주 조금 더 깎는다
      keep[i >> 2][i & 3] = Math.max(0, 1 - rate - 0.004);
      any = true;
    }
    if (any && bandR > 0) this.eraseChannels(keep, seg, bandR);
    const spawn = DUST_SPAWN[toolId];
    if (spawn) {
      this.spawnMat.uniforms.uAmount.value = spawn.amount;
      this.spawnMat.uniforms.uSeed.value = this.seed = (this.seed + 0.137) % 1;
      this.drawBand(this.spawnMat, this.rts[CONTAM_INDEX.dust >> 2], seg, spawn.r);
      this.dirtySinceSample = true;
      this.plateDirty = true;
    }
  }

  /** 이 결함이 처음 차지한 픽셀 수 */
  totalOf(id: number): number {
    return this.total.get(id) ?? 0;
  }

  remainingOf(id: number): number | undefined {
    const t = this.total.get(id);
    if (!t) return undefined;
    return (this.left.get(id) ?? 0) / t;
  }

  clearDefects(ids: number[]): void {
    for (const id of ids) {
      const t = this.idType.get(id), r = this.idRect.get(id);
      if (t === undefined || !r) continue;
      const keep = ContamField.keepTable();
      keep[t >> 2][t & 3] = 0;
      this.eraseChannels(keep, null, 0, r);
      this.left.set(id, 0);
    }
  }

  /** 한 종류를 판 전체에서 걷어 냄 (예: 도장 전 분진 기준 통과 상태로) */
  clearType(type: ContamType): void {
    const i = CONTAM_INDEX[type];
    const keep = ContamField.keepTable();
    keep[i >> 2][i & 3] = 0;
    this.eraseChannels(keep, null, 0);
  }

  /**
   * GPU에서 읽어 와 결함별 남은 양과 종류별 덮인 넓이를 다시 셈.
   * 1200×800 × 3장 읽기 + 픽셀 순회라 몇 ms 걸린다: 공정 단계마다, 작업 중엔 띄엄띄엄 부른다.
   */
  sample(): ContamSample {
    const n = this.w * this.h;
    const cov = new Array(CONTAM_COUNT).fill(0);
    const sum = new Array(CONTAM_COUNT).fill(0);
    const leftAcc = new Map<number, number>();
    for (let k = 0; k < NTEX; k++) {
      this.renderer.readRenderTargetPixels(this.rts[k], 0, 0, this.w, this.h, this.readBuf);
      const buf = this.readBuf;
      for (let c = 0; c < 4; c++) {
        const t = k * 4 + c;
        if (t >= CONTAM_COUNT) break;
        let cv = 0, s = 0;
        for (let i = 0, o = c; i < n; i++, o += 4) {
          const v = buf[o];
          if (v < GONE) continue;
          cv++;
          s += v;
          const id = this.owner[i];
          if (id >= 0 && this.idType.get(id) === t) leftAcc.set(id, (leftAcc.get(id) ?? 0) + v / 255);
        }
        cov[t] = cv / n;
        sum[t] = s / 255 / n;
      }
    }
    for (const id of this.total.keys()) this.left.set(id, leftAcc.get(id) ?? 0);
    this.dirtySinceSample = false;
    this.lastSample = { coverage: cov, mean: sum };
    return this.lastSample;
  }

  /** 마지막 표본 기준: 그 종류가 cellMm 칸의 frac 이상을 덮은 칸들 (세척·재작업 경로용) */
  cellsOver(type: ContamType, cellMm: number, frac: number): Array<[number, number, number, number]> {
    const i = CONTAM_INDEX[type];
    this.renderer.readRenderTargetPixels(this.rts[i >> 2], 0, 0, this.w, this.h, this.readBuf);
    const c = i & 3, k = this.pxPerMm, cp = Math.max(1, Math.round(cellMm * k));
    const out: Array<[number, number, number, number]> = [];
    for (let cy = 0; cy + cp <= this.h; cy += cp)
      for (let cx = 0; cx + cp <= this.w; cx += cp) {
        let hit = 0;
        for (let y = cy; y < cy + cp; y += 2)
          for (let x = cx; x < cx + cp; x += 2) if (this.readBuf[(y * this.w + x) * 4 + c] >= GONE) hit++;
        if (hit / ((cp / 2) * (cp / 2)) >= frac) out.push([cx / k, cy / k, (cx + cp) / k, (cy + cp) / k]);
      }
    return out;
  }

  /**
   * 3D 판에 입힐 그림을 plate 렌더 타깃에 합성: 오염 셰이더 + 작업 레이어(공구 자국·도막) + 겹칠 그림(DFT 지도 등)
   * overlays는 판 전체(사진 크기 비율) 캔버스 텍스처
   */
  composePlate(overlays: THREE.Texture[]): void {
    this.composeMat.uniforms.uMode.value = 0;
    this.drawFull(this.composeMat, this.plate);
    for (const t of overlays) {
      this.overMat.uniforms.uSrc.value = t;
      this.drawFull(this.overMat, this.plate);
    }
    this.plateDirty = false;
  }

  /** 태블릿·선체 뷰로 보낼 그림 (원래 사진 위에 얹는 투명 오버레이 또는 분진만). 2D 캔버스로 읽어 옴 */
  exportTo(canvas: HTMLCanvasElement, mode: ContamExportMode): void {
    this.composeMat.uniforms.uMode.value = MODE_NUM[mode];
    this.withTarget(this.exportRT, () => this.renderer.clear(true, false, false));
    this.drawFull(this.composeMat, this.exportRT);
    this.renderer.readRenderTargetPixels(this.exportRT, 0, 0, this.w, this.h, this.readBuf);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (canvas.width !== this.w || canvas.height !== this.h) {
      canvas.width = this.w;
      canvas.height = this.h;
    }
    // 렌더 타깃 0행 = 사진 0행 (위쪽)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(this.readBuf.buffer as ArrayBuffer, 0, this.w * this.h * 4), this.w, this.h), 0, 0);
  }

  dispose(): void {
    for (const rt of this.rts) rt.dispose();
    this.plate.dispose();
    this.exportRT.dispose();
    for (const t of this.statics) t.dispose();
    this.eraseMat.dispose();
    this.spawnMat.dispose();
    this.composeMat.dispose();
    this.overMat.dispose();
    this.quad.geometry.dispose();
  }
}
