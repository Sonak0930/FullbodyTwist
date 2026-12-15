import * as THREE from "three";

/**
 * 공구 표면 PBR 연출 (재질만 바꾼다, 형상·크기·위치는 건드리지 않음)
 *
 * - 공유 텍스처 1장: 512² RGBA 절차적 노이즈 (R 큰 얼룩 fBm, G 잔결, B 긁힘, A 칩·반점). 네트워크 다운로드 없음.
 * - STL에는 UV가 없어서 물체 좌표 삼면 투영(triplanar)으로 찍는다 → 축척이 바뀌어도(rescale) 그대로 따라간다.
 * - 모서리 마모·틈 그을음(AO)은 메시를 한 번 훑어 "날카로운 볼록/오목 모서리까지의 거리"를 정점 속성으로 굽는다.
 *   (삼각형 무게중심 × 높이 → 조각 셰이더에서 모서리까지 실제 mm 거리)
 * - MeshStandardMaterial을 onBeforeCompile로 덧대므로 그리기 호출 수·삼각형 수는 그대로, 셰이더 프로그램은 모든 공구가 공유.
 */

export const enum FxMode {
  Paint = 0,
  Machined = 1,
  Anodized = 2,
  Rubber = 3,
  Brass = 4,
  Abrasive = 5,
  Wire = 6,
  Clear = 7,
  Alu = 8,
  RollerNap = 9,
  Needle = 10,
  Bristle = 11,
  Device = 12,
}

export interface FxRecipe {
  mode: FxMode;
  /** 칠 벗겨짐·모서리 마모 양 0..1 */
  wear?: number;
  /** 벗겨진 곳에 드러나는 바탕 금속 색 */
  wearColor?: number;
  /** 틈·표면 때 양 0..1 */
  grime?: number;
  grimeColor?: number;
  /** 긁힘 양 0..1 */
  scratch?: number;
  /** 먼지(블라스트 그릿, 연마 분진) 양 0..1 */
  dust?: number;
  dustColor?: number;
  /** 도료 튐(오버스프레이·롤러 도료) 양 0..1, 공구 끝 쪽(z 작은 쪽)으로 갈수록 진함 */
  splat?: number;
  splatColor?: number;
  /** 널링(다이아 홈)을 옆면에 넣을지 (0 없음, 1 넣음) */
  knurl?: number;
  /** 모서리 마모 폭(m) */
  edgeW?: number;
}

const BIG = 1.0; // "모서리 없음" 거리 (m)

/** 비교·성능 측정용: 주소에 ?nofx 를 붙이면 연출을 끈다 */
const FX_OFF = typeof location !== "undefined" && new URLSearchParams(location.search).has("nofx");

/* ---------------------------------------------------------------------------------------------
 * 1. 공유 노이즈 텍스처 (한 번 생성)
 * ------------------------------------------------------------------------------------------- */

let sharedNoise: THREE.DataTexture | null = null;

function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 주기 period(격자 칸 수)로 이어지는 value noise */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (v: number) => ((v % period) + period) % period;
  const a = hash2(w(x0), w(y0), seed), b = hash2(w(x0 + 1), w(y0), seed);
  const c = hash2(w(x0), w(y0 + 1), seed), d = hash2(w(x0 + 1), w(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(u: number, v: number, base: number, oct: number, seed: number): number {
  let s = 0, amp = 0.5, norm = 0, f = base;
  for (let o = 0; o < oct; o++) {
    s += valueNoise(u * f, v * f, f, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}

export function getSharedNoiseTexture(): THREE.DataTexture {
  if (sharedNoise) return sharedNoise;
  const N = 512;
  const data = new Uint8Array(N * N * 4);

  // B: 긁힘 — 캔버스에 짧은 선을 감싸며(wrap) 그린다
  const cv = document.createElement("canvas");
  cv.width = cv.height = N;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, N, N);
  let sd = 91;
  const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  for (let i = 0; i < 900; i++) {
    const x = rnd() * N, y = rnd() * N;
    const ang = (rnd() < 0.6 ? 0 : rnd() * Math.PI) + (rnd() - 0.5) * 0.5;
    const len = 6 + rnd() * rnd() * 70;
    const a = 0.25 + rnd() * 0.75;
    g.strokeStyle = `rgba(255,255,255,${a})`;
    g.lineWidth = 0.5 + rnd() * 1.1;
    for (const ox of [-N, 0, N]) {
      for (const oy of [-N, 0, N]) {
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.quadraticCurveTo(
          x + ox + Math.cos(ang) * len * 0.5 + (rnd() - 0.5) * 4,
          y + oy + Math.sin(ang) * len * 0.5 + (rnd() - 0.5) * 4,
          x + ox + Math.cos(ang) * len,
          y + oy + Math.sin(ang) * len
        );
        g.stroke();
      }
    }
  }
  const scr = g.getImageData(0, 0, N, N).data;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const i = (y * N + x) * 4;
      // R: 큰 얼룩 (때·기름·도막 두께)
      const r = fbm(u, v, 4, 5, 3);
      // G: 잔결 (주물/도막 오렌지필/고무 오돌토돌) — 고주파 fBm + 화이트 노이즈 조금
      const gr = fbm(u, v, 32, 3, 11) * 0.9 + fbm(u, v, 128, 1, 5) * 0.1;
      // A: 칩·반점 — 중간 주파수 fBm을 날카롭게
      const ch = fbm(u, v, 12, 4, 29);
      data[i] = Math.round(Math.min(1, Math.max(0, (r - 0.5) * 1.8 + 0.5)) * 255);
      data[i + 1] = Math.round(Math.min(1, Math.max(0, (gr - 0.5) * 1.6 + 0.5)) * 255);
      data[i + 2] = scr[i];
      data[i + 3] = Math.round(Math.min(1, Math.max(0, (ch - 0.5) * 2.2 + 0.5)) * 255);
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  sharedNoise = t;
  return t;
}

/* ---------------------------------------------------------------------------------------------
 * 2. 모서리 굽기 (날카로운 볼록/오목 모서리까지의 거리 → 정점 속성 fxEdge / fxCav)
 * ------------------------------------------------------------------------------------------- */

const SHARP_COS = Math.cos((28 * Math.PI) / 180);

/** 인덱스 없는(삼각형마다 정점 3개) 지오메트리에 fxEdge·fxCav를 굽는다 */
export function bakeEdgeAttributes(geo: THREE.BufferGeometry): void {
  if (geo.getAttribute("fxEdge")) return;
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const triCount = Math.floor(pos.count / 3);
  const P = pos.array as ArrayLike<number>;
  const stride = (pos as THREE.BufferAttribute).itemSize === 3 && !(pos as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
  const gx = (vi: number, c: number) => (stride ? P[vi * 3 + c] : pos.getComponent(vi, c));

  const nrm = new Float32Array(triCount * 3);
  const cen = new Float32Array(triCount * 3);
  const alt = new Float32Array(triCount * 3); // 꼭짓점 k에서 맞은편 변까지 높이
  const edges = new Map<string, number[]>(); // 변 키 → [t*3+k ...] (k = 맞은편 꼭짓점)
  const q = (v: number) => Math.round(v * 1e5);
  const key = (a: number, b: number) => {
    const ka = `${q(gx(a, 0))},${q(gx(a, 1))},${q(gx(a, 2))}`;
    const kb = `${q(gx(b, 0))},${q(gx(b, 1))},${q(gx(b, 2))}`;
    return ka < kb ? ka + "|" + kb : kb + "|" + ka;
  };

  for (let t = 0; t < triCount; t++) {
    const a = t * 3, b = a + 1, c = a + 2;
    const ax = gx(a, 0), ay = gx(a, 1), az = gx(a, 2);
    const bx = gx(b, 0), by = gx(b, 1), bz = gx(b, 2);
    const cx = gx(c, 0), cy = gx(c, 1), cz = gx(c, 2);
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(nx, ny, nz) || 1e-12;
    nx /= area2; ny /= area2; nz /= area2;
    nrm[a] = nx; nrm[a + 1] = ny; nrm[a + 2] = nz;
    cen[a] = (ax + bx + cx) / 3; cen[a + 1] = (ay + by + cy) / 3; cen[a + 2] = (az + bz + cz) / 3;
    const lA = Math.hypot(cx - bx, cy - by, cz - bz) || 1e-9; // 꼭짓점 a 맞은편 변 (b-c)
    const lB = Math.hypot(cx - ax, cy - ay, cz - az) || 1e-9;
    const lC = Math.hypot(bx - ax, by - ay, bz - az) || 1e-9;
    alt[a] = area2 / lA; alt[a + 1] = area2 / lB; alt[a + 2] = area2 / lC;
    for (let k = 0; k < 3; k++) {
      const v1 = t * 3 + ((k + 1) % 3), v2 = t * 3 + ((k + 2) % 3);
      const ek = key(v1, v2);
      const list = edges.get(ek);
      if (list) list.push(t * 3 + k);
      else edges.set(ek, [t * 3 + k]);
    }
  }

  // 변마다 볼록(1)/오목(2)/없음(0)
  const flag = new Uint8Array(triCount * 3);
  for (const list of edges.values()) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      const ta = Math.floor(list[i] / 3);
      // 짝: 같은 변을 쓰는 다른 삼각형 중 첫 번째
      const tb = Math.floor(list[i === 0 ? 1 : 0] / 3);
      const d = nrm[ta * 3] * nrm[tb * 3] + nrm[ta * 3 + 1] * nrm[tb * 3 + 1] + nrm[ta * 3 + 2] * nrm[tb * 3 + 2];
      if (d > SHARP_COS) continue;
      const side =
        (cen[tb * 3] - cen[ta * 3]) * nrm[ta * 3] +
        (cen[tb * 3 + 1] - cen[ta * 3 + 1]) * nrm[ta * 3 + 1] +
        (cen[tb * 3 + 2] - cen[ta * 3 + 2]) * nrm[ta * 3 + 2];
      flag[list[i]] = side < 0 ? 1 : 2;
    }
  }

  const edgeA = new Float32Array(triCount * 9);
  const cavA = new Float32Array(triCount * 9);
  for (let t = 0; t < triCount; t++) {
    for (let v = 0; v < 3; v++) {
      const o = (t * 3 + v) * 3;
      for (let k = 0; k < 3; k++) {
        const f = flag[t * 3 + k];
        const h = alt[t * 3 + k];
        edgeA[o + k] = f === 1 ? (v === k ? h : 0) : BIG;
        cavA[o + k] = f === 2 ? (v === k ? h : 0) : BIG;
      }
    }
  }
  geo.setAttribute("fxEdge", new THREE.BufferAttribute(edgeA, 3));
  geo.setAttribute("fxCav", new THREE.BufferAttribute(cavA, 3));
}

/** 정점 수가 삼각형×3이 아니면(인덱스 지오메트리) 인덱스를 풀어 굽는다. 모양은 그대로. */
const bakedCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function ensureBaked(mesh: THREE.Mesh): void {
  const g0 = mesh.geometry as THREE.BufferGeometry;
  if (g0.getAttribute("fxEdge")) return;
  const hit = bakedCache.get(g0);
  if (hit) {
    mesh.geometry = hit;
    return;
  }
  if (g0.index) {
    const g1 = g0.toNonIndexed();
    bakeEdgeAttributes(g1);
    bakedCache.set(g0, g1);
    mesh.geometry = g1;
  } else {
    bakeEdgeAttributes(g0);
  }
}

/* ---------------------------------------------------------------------------------------------
 * 3. 셰이더
 * ------------------------------------------------------------------------------------------- */

const VERT_PARS = /* glsl */ `
attribute vec3 fxEdge;
attribute vec3 fxCav;
varying vec3 vFxPos;
varying vec3 vFxNrm;
varying vec3 vFxEdge;
varying vec3 vFxCav;
`;

const VERT_MAIN = /* glsl */ `
vFxPos = transformed;
vFxNrm = objectNormal;
vFxEdge = fxEdge;
vFxCav = fxCav;
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D fxNoise;
uniform int fxMode;
uniform vec3 fxSeed;
uniform vec3 fxWearCol;
uniform vec3 fxGrimeCol;
uniform vec3 fxDustCol;
uniform vec3 fxSplatCol;
uniform vec4 fxAmt;   // wear, grime, scratch, dust
uniform vec4 fxAmt2;  // splat, knurl, edgeW, unused
uniform vec2 fxZ;     // 이 부품의 z 범위 (min, max) — 공구 끝이 min
varying vec3 vFxPos;
varying vec3 vFxNrm;
varying vec3 vFxEdge;
varying vec3 vFxCav;

vec4 fxTri(vec3 p, vec3 w, float s) {
  return texture2D(fxNoise, p.yz * s) * w.x + texture2D(fxNoise, p.zx * s) * w.y + texture2D(fxNoise, p.xy * s) * w.z;
}

// 가장 정면인 투영 한 장만 (미세 입자용, 샘플 1회)
vec4 fxDom(vec3 p, vec3 w, float s) {
  vec2 uv = w.x > w.y ? (w.x > w.z ? p.yz : p.xy) : (w.y > w.z ? p.zx : p.xy);
  return texture2D(fxNoise, uv * s);
}

vec3 fxPerturb(vec3 surfPos, vec3 n, vec2 dH, float faceDir) {
  vec3 sx = dFdx(surfPos);
  vec3 sy = dFdy(surfPos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  return normalize(abs(det) * n - grad);
}
`;

// color_fragment 뒤: 모든 연출 값 계산 (main 안의 지역 변수라 뒤 청크에서 쓸 수 있다)
const FRAG_MAIN = /* glsl */ `
float fxR = roughness;
float fxM = metalness;
float fxH = 0.0;
float fxAO = 1.0;
{
  vec3 P = vFxPos;
  vec3 Ps = P + fxSeed;
  vec3 N = normalize(vFxNrm);
  vec3 tw = pow(abs(N), vec3(4.0));
  tw /= (tw.x + tw.y + tw.z + 1e-5);
  vec4 nA = fxTri(Ps, tw, 22.0);    // 약 45 mm 주기: 큰 얼룩·칩
  vec4 nB = fxTri(Ps, tw, 85.0);    // 약 12 mm 주기: 잔결·긁힘
  vec4 nC = fxDom(Ps + 0.37, tw, 260.0); // 약 4 mm 주기: 미세 입자 (투영 1장)
  float macro = nA.r;
  float chipN = nA.a;
  float grain = nB.g;
  float fine = nC.g;
  float scr = nB.b;

  float edgeD = min(min(vFxEdge.x, vFxEdge.y), vFxEdge.z);
  float cavD = min(min(vFxCav.x, vFxCav.y), vFxCav.z);
  float edgeW = fxAmt2.z;
  float edge = 1.0 - smoothstep(0.0, edgeW * (0.25 + 1.5 * macro * grain + 0.35 * chipN), edgeD);
  float cav = 1.0 - smoothstep(0.0, edgeW * 1.6 * (0.6 + 0.8 * macro), cavD);
  float upF = clamp(N.z, 0.0, 1.0);
  float zSpan = max(fxZ.y - fxZ.x, 1e-4);
  float zT = clamp((P.z - fxZ.x) / zSpan, 0.0, 1.0); // 0 = 끝, 1 = 뿌리

  float wearAmt = fxAmt.x, grimeAmt = fxAmt.y, scrAmt = fxAmt.z, dustAmt = fxAmt.w;
  vec3 base = diffuseColor.rgb;
  vec3 col = base;

  if (fxMode == 0 || fxMode == 12) {
    // 도장 금속: 오렌지필 도막 + 모서리 칩 + 긁힘으로 드러난 바탕 금속
    float paintVar = 0.9 + 0.2 * macro + 0.06 * (grain - 0.5);
    col = base * paintVar;
    // 작은 칩: 중간 주기(nB.a), 모서리 가까울수록·많이 쓴 공구일수록 잘 생김
    float chipField = nA.a * 0.45 + nB.a * 0.4 + macro * 0.15 + edge * 0.35;
    float chipT = 0.9 - wearAmt * 0.1;
    float chips = smoothstep(chipT, chipT + 0.025, chipField) * step(0.001, wearAmt);
    float wear = clamp(edge * (0.45 + wearAmt) * smoothstep(0.3, 0.7, macro * 0.6 + chipN * 0.4 + grain * 0.2) + chips, 0.0, 1.0);
    if (fxMode == 12) wear = clamp(edge * wearAmt * 2.0 * smoothstep(0.4, 0.7, macro * 0.6 + chipN * 0.4), 0.0, 1.0);
    float s = smoothstep(0.45, 0.85, scr) * scrAmt;
    // 칩 가장자리 얇은 밑칠(프라이머) 테
    float rim = clamp(wear * (1.0 - wear) * 4.0, 0.0, 1.0) * 0.6;
    col = mix(col, vec3(0.42, 0.40, 0.37) * 0.8, rim * 0.6);
    col = mix(col, fxWearCol * (0.85 + 0.3 * grain), max(wear, s * 0.8));
    fxR = mix(roughness * (0.82 + 0.35 * grain), 0.32 + 0.2 * fine, max(wear, s * 0.7));
    fxM = mix(metalness, 0.92, max(wear, s * 0.7));
    fxH = (grain - 0.5) * 0.000010 + (fine - 0.5) * 0.000006 - wear * 0.00006 - s * 0.000015;
  } else if (fxMode == 1 || fxMode == 10) {
    // 선반 가공 강: 둘레 방향 가공 결(옆면은 z, 윗면은 반지름 방향 링)
    float rr = length(P.xy);
    float ringCoord = mix(P.z, rr, smoothstep(0.6, 0.9, abs(N.z)));
    float ring = texture2D(fxNoise, vec2(ringCoord * 180.0 + fxSeed.x, 0.37)).g;
    float ring2 = texture2D(fxNoise, vec2(ringCoord * 900.0, 0.71 + fxSeed.y)).g;
    col = base * (0.86 + 0.16 * ring + 0.08 * ring2 + 0.08 * (macro - 0.5));
    float oil = smoothstep(0.55, 0.8, macro) * 0.5;
    fxR = clamp(roughness * (0.75 + 0.5 * ring2) * (1.0 - oil * 0.45) + 0.04, 0.05, 1.0);
    // 모서리는 닳아 반짝 (모따기 연마)
    col *= 1.0 + edge * 0.22;
    fxR = mix(fxR, 0.12, edge * 0.6);
    float s = smoothstep(0.5, 0.9, scr) * scrAmt;
    col *= 1.0 - s * 0.18;
    fxR = mix(fxR, 0.55, s * 0.6);
    fxH = (ring2 - 0.5) * 0.000004 + (ring - 0.5) * 0.000004 - s * 0.000006;
    if (fxMode == 10) {
      // 니들: 끝은 두들겨 무뎌지고 열변색(밀짚색→청색), 뿌리는 기름때
      float tip = 1.0 - smoothstep(0.0, 0.35, zT);
      vec3 straw = vec3(0.78, 0.6, 0.32), blue = vec3(0.28, 0.36, 0.62);
      vec3 heat = mix(blue, straw, smoothstep(0.1, 0.3, zT));
      col = mix(col, col * heat * 1.25, smoothstep(0.02, 0.32, zT) * (1.0 - smoothstep(0.32, 0.5, zT)) * 0.85);
      col = mix(col, vec3(0.32, 0.32, 0.33), tip * 0.55 * (0.6 + 0.4 * fine));
      fxR = mix(fxR, 0.55, tip * 0.7);
      fxH += tip * (fine - 0.5) * 0.00003;
    }
  } else if (fxMode == 2) {
    // 경질 아노다이징: 균일한 잔결, 모서리가 닳아 알루미늄 바탕이 밝게
    col = base * (0.94 + 0.1 * macro + 0.03 * (fine - 0.5));
    float wear = clamp(edge * (0.3 + wearAmt) * smoothstep(0.35, 0.7, macro * 0.6 + chipN * 0.4), 0.0, 1.0);
    float s = smoothstep(0.6, 0.92, scr) * scrAmt;
    col = mix(col, fxWearCol, max(wear, s * 0.7));
    fxR = mix(roughness * (0.9 + 0.2 * fine), 0.28, max(wear, s));
    fxM = mix(metalness, 0.95, max(wear, s));
    fxH = (fine - 0.5) * 0.000004 - s * 0.00001;
  } else if (fxMode == 3) {
    // 고무: 성형 표면의 오돌토돌, 손 닿는 곳은 반들, 틈엔 먼지
    col = base * (0.88 + 0.22 * macro);
    fxR = clamp(roughness * (0.88 + 0.2 * grain) - edge * 0.25, 0.35, 1.0);
    fxM = 0.0;
    fxH = (fine - 0.5) * 0.000018 + (grain - 0.5) * 0.000008;
  } else if (fxMode == 4) {
    // 황동: 변색(갈색·녹청) 얼룩, 모서리는 손에 닳아 노란 광택
    float tarn = clamp(macro * 1.1 + cav * 0.8 - 0.25, 0.0, 1.0);
    col = mix(base, base * vec3(0.55, 0.45, 0.3), tarn * 0.75);
    col = mix(col, vec3(0.28, 0.38, 0.3), smoothstep(0.75, 1.0, tarn) * cav * 0.6);
    col = mix(col, base * 1.15, edge * 0.7);
    fxR = mix(0.22, 0.55, tarn) * (0.85 + 0.3 * fine);
    fxR = mix(fxR, 0.15, edge * 0.7);
    fxH = (fine - 0.5) * 0.000004;
  } else if (fxMode == 5) {
    // 연마 디스크: 알루미나 입자 (밝은 점), 굵은 그릿 요철
    float gritN = nC.r * 0.5 + nC.g * 0.5;
    float spec = smoothstep(0.72, 0.8, nC.a);
    col = base * (0.7 + 0.5 * gritN);
    col = mix(col, vec3(0.75, 0.72, 0.68), spec * 0.6);
    col = mix(col, vec3(0.33, 0.2, 0.12), smoothstep(0.65, 0.9, macro) * 0.35); // 탄 자국
    fxR = 0.92;
    fxM = 0.05 + spec * 0.2;
    fxH = (gritN - 0.5) * 0.00008 + spec * 0.00003;
  } else if (fxMode == 6) {
    // 와이어 강선: 가닥마다 밝기 다름, 뿌리는 녹·기름때, 끝은 닳아 반짝
    float ang = atan(P.y, P.x);
    float strand = texture2D(fxNoise, vec2(ang * 9.0 + fxSeed.x, P.z * 4.0)).g;
    col = base * (0.7 + 0.6 * strand);
    float rust = smoothstep(0.45, 0.95, zT) * smoothstep(0.45, 0.75, macro);
    col = mix(col, vec3(0.36, 0.2, 0.1), rust * 0.6);
    float tipShine = 1.0 - smoothstep(0.0, 0.25, zT);
    fxR = mix(0.3 + 0.25 * strand, 0.7, rust);
    fxR = mix(fxR, 0.14, tipShine);
    col *= 1.0 + tipShine * 0.25;
    fxH = (strand - 0.5) * 0.00001;
  } else if (fxMode == 7) {
    // 투명 하우징: 분진 막·손자국·긁힘
    float smudge = smoothstep(0.5, 0.85, macro);
    float dust = clamp(smoothstep(0.35, 0.8, grain * 0.6 + macro * 0.6) * dustAmt + (1.0 - zT) * dustAmt * 0.6, 0.0, 1.0);
    float s = smoothstep(0.6, 0.9, scr) * scrAmt;
    col = mix(base, fxDustCol, dust * 0.55);
    col += vec3(0.25) * s;
    diffuseColor.a = clamp(diffuseColor.a + dust * 0.3 + s * 0.25 + smudge * 0.05, 0.0, 1.0);
    fxR = clamp(roughness + smudge * 0.25 + dust * 0.6 + s * 0.3, 0.04, 1.0);
    fxH = s * -0.000004;
  } else if (fxMode == 8) {
    // 헤어라인 알루미늄 (+ 옆면 널링)
    float rr = length(P.xy);
    float side = 1.0 - smoothstep(0.35, 0.6, abs(N.z));
    float hair = texture2D(fxNoise, vec2(P.z * 700.0 + fxSeed.x, 0.13)).g;
    float hairTop = texture2D(fxNoise, vec2(rr * 700.0, 0.53)).g;
    float h = mix(hairTop, hair, side);
    col = base * (0.88 + 0.2 * h + 0.06 * (macro - 0.5));
    fxR = clamp(roughness * (0.7 + 0.6 * h), 0.08, 1.0);
    fxH = (h - 0.5) * 0.000004;
    if (fxAmt2.y > 0.5) {
      float pitch = 0.0009;
      float arc = atan(P.y, P.x) * rr;
      float a = (arc + P.z) / pitch, b = (arc - P.z) / pitch;
      float k = min(abs(fract(a) - 0.5), abs(fract(b) - 0.5)) * 2.0; // 0 = 홈, 1 = 다이아 꼭대기
      float fw = fwidth(a) + fwidth(b);
      float fade = (1.0 - smoothstep(0.35, 0.9, fw)) * side;
      float kn = smoothstep(0.0, 0.6, k);
      fxH += kn * 0.00018 * fade;
      col *= mix(1.0, 0.62 + 0.45 * kn, fade);
      fxR = mix(fxR, mix(0.55, 0.22, kn), fade);
      fxAO *= mix(1.0, 0.55 + 0.45 * kn, fade);
    }
  } else if (fxMode == 9) {
    // 롤러 커버: 털 + 굳은 도료 덩어리(크러스트), 양 끝은 더 두껍게 굳음
    float endCrust = smoothstep(0.012, 0.0175, abs(P.x));
    float clump = smoothstep(0.42, 0.78, macro * 0.6 + grain * 0.4 + endCrust * 0.25);
    vec3 wetWhite = vec3(0.93, 0.94, 0.95);
    vec3 dryGrey = vec3(0.62, 0.64, 0.66);
    vec3 primer = vec3(0.55, 0.36, 0.30);
    col = base * mix(vec3(1.0), wetWhite, 0.4);
    col = mix(col, dryGrey * (0.9 + 0.2 * fine), clump * 0.55);
    col = mix(col, primer, smoothstep(0.82, 0.95, chipN) * 0.35); // 이전 도료(프라이머) 물듦
    float wet = smoothstep(0.35, 0.7, grain) * (1.0 - endCrust) * (1.0 - clump);
    fxR = mix(0.95, 0.35, wet * 0.8);
    fxR = mix(fxR, 0.6, clump);
    fxH = clump * 0.00025 * (0.6 + 0.4 * fine) + (fine - 0.5) * 0.00006;
  } else if (fxMode == 11) {
    // 스커트 솔: 나일론 결, 끝은 분진
    float ang = atan(P.y, P.x);
    float strand = texture2D(fxNoise, vec2(ang * 14.0 + fxSeed.x, 0.21)).g;
    col = base * (0.75 + 0.5 * strand);
    float tipDust = 1.0 - smoothstep(0.0, 0.5, zT);
    col = mix(col, fxDustCol, tipDust * dustAmt * 0.6);
    fxR = mix(0.75, 0.95, tipDust);
    fxH = (strand - 0.5) * 0.00001;
  }

  if (fxMode == 12) {
    // 계측 장비: 손자국(기름)으로 광택 얼룩, 칩은 아주 조금
    float print = smoothstep(0.62, 0.8, macro) * smoothstep(0.3, 0.7, grain);
    fxR = mix(fxR, fxR * 0.6, print * 0.6);
  }

  // 틈 때 + AO (오목 모서리·홈)
  if (fxMode != 7 && fxMode != 9) {
    float g = clamp(cav * (0.65 + 0.5 * macro) + smoothstep(0.55, 0.95, macro) * 0.35, 0.0, 1.0) * grimeAmt;
    col = mix(col, fxGrimeCol * (0.7 + 0.6 * grain), g * 0.8);
    fxR = mix(fxR, 0.85, g * 0.5);
    fxM = mix(fxM, 0.0, g * 0.6);
    fxAO *= 1.0 - cav * 0.55;
    col *= 1.0 - cav * 0.25;

    // 분진 (윗면·틈에 쌓임)
    float d = clamp((upF * 0.8 + cav * 0.7) * (0.45 + 0.8 * macro) * dustAmt, 0.0, 1.0);
    d *= smoothstep(0.2, 0.55, grain + 0.3 * macro);
    col = mix(col, fxDustCol * (0.85 + 0.3 * fine), d);
    fxR = mix(fxR, 0.97, d);
    fxM = mix(fxM, 0.0, d);
    fxH += d * (fine - 0.3) * 0.00003;

    // 도료 튐 (공구 끝 쪽일수록 촘촘)
    float sp = fxAmt2.x * (1.0 - smoothstep(0.05, 0.85, zT));
    // 큰 방울(nB.a 정점)과 작은 방울(nC.a 정점)을 따로 문턱 처리 → 크기 섞인 둥근 점
    float bigT = 0.985 - sp * 0.10;
    float smallT = 0.985 - sp * 0.07;
    float dots = max(smoothstep(bigT, bigT + 0.01, nB.a * 0.85 + macro * 0.15), smoothstep(smallT, smallT + 0.012, nC.a)) * step(0.001, sp);
    float mist = sp * sp * smoothstep(0.35, 0.75, macro * 0.5 + grain * 0.5) * 0.28;
    col = mix(col, fxSplatCol * (0.82 + 0.18 * grain), clamp(dots * 0.92 + mist, 0.0, 1.0));
    fxR = mix(fxR, 0.38, dots);
    fxM = mix(fxM, 0.0, clamp(dots + mist, 0.0, 1.0));
    fxH += dots * 0.00004;
  }

  diffuseColor.rgb = col;
  fxR = clamp(fxR, 0.04, 1.0);
  fxM = clamp(fxM, 0.0, 1.0);
}
`;

function patchShader(shader: THREE.WebGLProgramParametersWithUniforms, uniforms: Record<string, THREE.IUniform>): void {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${VERT_PARS}`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERT_MAIN}`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${FRAG_PARS}`)
    .replace("#include <color_fragment>", `#include <color_fragment>\n${FRAG_MAIN}`)
    .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\nroughnessFactor = fxR * clamp(roughnessFactor / max(roughness, 1e-3), 0.0, 1.5);`)
    .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>\nmetalnessFactor = fxM;`)
    .replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>\nnormal = fxPerturb(-vViewPosition, normal, vec2(dFdx(fxH), dFdy(fxH)), faceDirection);`
    )
    .replace(
      "#include <aomap_fragment>",
      `#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= fxAO;\nreflectedLight.indirectSpecular *= fxAO;`
    );
}

const hexLin = (h: number) => new THREE.Color(h); // THREE.Color(hex)는 sRGB → 선형으로 변환해 저장

/** 재질에 연출을 건다 (제자리). 이미 걸려 있으면 값만 바꾼다 */
export function applyFx(mat: THREE.MeshStandardMaterial, r: FxRecipe, seed: number, zRange: [number, number]): void {
  const u = {
    fxNoise: { value: getSharedNoiseTexture() },
    fxMode: { value: r.mode },
    fxSeed: { value: new THREE.Vector3((seed * 0.137) % 1, (seed * 0.291) % 1, (seed * 0.413) % 1) },
    fxWearCol: { value: hexLin(r.wearColor ?? 0x9aa0a6) },
    fxGrimeCol: { value: hexLin(r.grimeColor ?? 0x2a2520) },
    fxDustCol: { value: hexLin(r.dustColor ?? 0x9a8f80) },
    fxSplatCol: { value: hexLin(r.splatColor ?? 0xe8eaec) },
    fxAmt: { value: new THREE.Vector4(r.wear ?? 0.3, r.grime ?? 0.4, r.scratch ?? 0.4, r.dust ?? 0) },
    fxAmt2: { value: new THREE.Vector4(r.splat ?? 0, r.knurl ?? 0, r.edgeW ?? 0.0011, 0) },
    fxZ: { value: new THREE.Vector2(zRange[0], zRange[1]) },
  };
  mat.userData.fx = u;
  mat.onBeforeCompile = (shader) => patchShader(shader, mat.userData.fx);
  mat.customProgramCacheKey = () => "toolfx1";
  mat.needsUpdate = true;
}

/* ---------------------------------------------------------------------------------------------
 * 4. 공구별 레시피
 * ------------------------------------------------------------------------------------------- */

const BARE_STEEL = 0xa7adb3;
const OIL_GRIME = 0x1d1a16;
const BLAST_GRIT = 0x8a8072;
const GRIND_DUST = 0x5a554f;
const WHITE_EPOXY = 0xe9ebec;

/** 재질 키(end_effectors.json) 기본 레시피 */
function baseRecipe(matKey: string): FxRecipe | null {
  switch (matKey) {
    case "industrial_blue":
    case "safety_red":
    case "copper_orange":
      return { mode: FxMode.Paint, wear: 0.35, wearColor: BARE_STEEL, grime: 0.45, grimeColor: OIL_GRIME, scratch: 0.45 };
    case "machined_steel":
      return { mode: FxMode.Machined, grime: 0.35, grimeColor: OIL_GRIME, scratch: 0.35 };
    case "needle_steel":
      return { mode: FxMode.Needle, grime: 0.3, grimeColor: OIL_GRIME, scratch: 0.2 };
    case "dark_anodized":
      return { mode: FxMode.Anodized, wear: 0.3, wearColor: 0xb9bec4, grime: 0.35, grimeColor: OIL_GRIME, scratch: 0.4 };
    case "brushed_alu":
      return { mode: FxMode.Alu, grime: 0.3, grimeColor: OIL_GRIME, knurl: 0 };
    case "rubber_black":
      return { mode: FxMode.Rubber, grime: 0.25, grimeColor: 0x6a655e };
    case "brass":
      return { mode: FxMode.Brass, grime: 0.4, grimeColor: 0x2b2416 };
    case "abrasive_disc":
      return { mode: FxMode.Abrasive, grime: 0.2, grimeColor: OIL_GRIME };
    case "wire_steel":
      return { mode: FxMode.Wire, grime: 0.2, grimeColor: OIL_GRIME };
    case "vacuum_clear":
      return { mode: FxMode.Clear, dust: 0.5, dustColor: BLAST_GRIT, scratch: 0.4 };
    case "skirt_bristle":
      return { mode: FxMode.Bristle, dust: 0.7, dustColor: BLAST_GRIT };
    default:
      return null;
  }
}

/** 공구마다 덧입힐 사용 흔적 */
const TOOL_TWEAKS: Record<string, (k: string, r: FxRecipe) => void> = {
  // 공통 ATC: 정밀 부품이라 깨끗한 편, 손 닿는 링만 널링
  "00_atc_coupler": (k, r) => {
    r.wear = (r.wear ?? 0) * 0.5;
    r.grime = (r.grime ?? 0) * 0.6;
    r.scratch = (r.scratch ?? 0) * 0.6;
    if (k === "brushed_alu") r.knurl = 1;
  },
  // T2 니들 스케일러: 진동·타격으로 심하게 닳고, 슬래그 가루
  "01_needle_scaler": (k, r) => {
    r.wear = (r.wear ?? 0) * 1.7;
    r.scratch = (r.scratch ?? 0) * 1.5;
    r.grime = (r.grime ?? 0) * 1.25;
    r.dust = 0.45;
    r.dustColor = 0x6b625a;
    if (k === "brushed_alu") r.knurl = 1;
  },
  // T3 디스크 그라인더: 연마 분진, 가드 긁힘
  "02_disc_grinder": (k, r) => {
    r.wear = (r.wear ?? 0) * 1.4;
    r.scratch = (r.scratch ?? 0) * 1.6;
    r.dust = k === "abrasive_disc" ? 0.2 : 0.55;
    r.dustColor = GRIND_DUST;
    if (k === "brushed_alu") r.knurl = 1;
  },
  // T4 와이어 컵 브러시: 녹 가루, 빨간 컵 칠 벗겨짐
  "03_power_wire_brush": (k, r) => {
    r.wear = (r.wear ?? 0) * (k === "safety_red" ? 2.0 : 1.3);
    r.scratch = (r.scratch ?? 0) * 1.6;
    r.dust = 0.45;
    r.dustColor = 0x6e4a33;
    if (k === "brushed_alu") r.knurl = 1;
  },
  // T5 블라스팅 노즐: 그릿에 모래분사된 듯 무광 + 그릿 먼지
  "04_blasting_nozzle": (_k, r) => {
    r.wear = (r.wear ?? 0) * 1.2;
    r.dust = 0.8;
    r.dustColor = BLAST_GRIT;
    r.grime = (r.grime ?? 0) * 0.8;
  },
  // T6 진공 노즐: 투명 하우징 안팎 분진
  "05_vacuum_air_nozzle": (k, r) => {
    r.dust = k === "vacuum_clear" ? 0.65 : 0.55;
    r.dustColor = BLAST_GRIT;
  },
  // T7 롤러: 흰 도료 튐·흘림
  "06_pressure_fed_stripe_brush": (k, r) => {
    r.splat = k === "machined_steel" || k === "rubber_black" ? 0.6 : 0.45;
    r.splatColor = WHITE_EPOXY;
    r.grime = (r.grime ?? 0) * 0.8;
  },
  // T8 에어리스 스프레이건: 노즐 쪽 오버스프레이 미스트
  "07_airless_spray_gun": (_k, r) => {
    r.splat = 0.7;
    r.splatColor = WHITE_EPOXY;
    r.wear = (r.wear ?? 0) * 0.9;
  },
};

/** 한 공구 그룹의 모든 메시: 공구 전용 재질 복제본에 연출을 걸고, 모서리를 굽는다 */
export function applyToolSurfaceFX(
  toolId: string,
  grp: THREE.Object3D,
  matKeyOf: (m: THREE.Material) => string | null
): void {
  if (FX_OFF) return;
  const seed = [...toolId].reduce((a, c) => a + c.charCodeAt(0), 0);
  const perTool = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const zr = new Map<THREE.Material, [number, number]>();
  const meshes: THREE.Mesh[] = [];
  grp.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !(m.material instanceof THREE.MeshStandardMaterial)) return;
    meshes.push(m);
  });
  // 재질별 z 범위 (공구 좌표) — 니들 끝·도료 튐 방향에 쓴다
  const box = new THREE.Box3();
  grp.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(grp.matrixWorld).invert();
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const cur = zr.get(m.material as THREE.Material);
    zr.set(m.material as THREE.Material, cur ? [Math.min(cur[0], box.min.z), Math.max(cur[1], box.max.z)] : [box.min.z, box.max.z]);
  }
  // 공구 전체 z 범위 (도료 튐은 공구 전체 기준)
  let gz0 = Infinity, gz1 = -Infinity;
  for (const [a, b] of zr.values()) { gz0 = Math.min(gz0, a); gz1 = Math.max(gz1, b); }

  for (const m of meshes) {
    const src = m.material as THREE.MeshStandardMaterial;
    // 롤러 커버는 RollerToolBuilder가 만든 전용 재질: 그 자리에서 털 + 굳은 도료로
    if (m.name === "roller_cover") {
      if (!src.userData.fx) {
        ensureBaked(m);
        applyFx(src, { mode: FxMode.RollerNap, edgeW: 0.0015 }, seed, [-0.01, 0.01]);
      }
      continue;
    }
    if (src.userData.fx) continue; // ToolEffects가 따로 복제한 재질 등은 이미 처리됐거나 건드리지 않음
    const k = matKeyOf(src);
    if (!k) continue;
    const r = baseRecipe(k);
    if (!r) continue;
    TOOL_TWEAKS[toolId]?.(k, r);
    let dst = perTool.get(src);
    if (!dst) {
      dst = src.clone();
      dst.clippingPlanes = src.clippingPlanes; // clone()은 절단면을 복사해 버려 수납 절단이 안 따라온다
      const z = r.mode === FxMode.Needle || r.mode === FxMode.Wire || r.mode === FxMode.Bristle ? zr.get(src)! : [gz0, gz1];
      applyFx(dst, r, seed, z as [number, number]);
      perTool.set(src, dst);
    }
    ensureBaked(m);
    m.material = dst;
  }
}

/** 계측 장비(검사 리볼버·오버헤드 갠트리·와이퍼): 이미 텍스처가 있는 장비 재질 위에 가벼운 사용감 */
export function applyDeviceSurfaceFX(root: THREE.Object3D, seed = 7): void {
  if (FX_OFF) return;
  const done = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.Material;
    if (!(mat instanceof THREE.MeshStandardMaterial) || mat instanceof THREE.MeshPhysicalMaterial) return;
    if (mat.transparent || mat.emissiveIntensity > 0 && mat.emissive.getHex() !== 0) return; // 렌즈·확산판·발광부 제외
    if (mat.metalness > 0.9 && mat.roughness < 0.1) return; // 유리·게르마늄 렌즈
    if (!done.has(mat) && !mat.userData.fx) {
      const metal = mat.metalness >= 0.8;
      const lum = mat.color.r * 0.3 + mat.color.g * 0.6 + mat.color.b * 0.1;
      let r: FxRecipe;
      if (metal) r = { mode: FxMode.Machined, grime: 0.25, grimeColor: OIL_GRIME, scratch: 0.25 };
      else if (mat.roughness >= 0.88) {
        if (lum > 0.12 && !mat.map) return; // 펠트·천: 그대로
        r = { mode: FxMode.Rubber, grime: 0.2, grimeColor: 0x6a655e };
      } else r = { mode: FxMode.Device, wear: 0.15, wearColor: 0x9aa0a6, grime: 0.3, grimeColor: OIL_GRIME, scratch: 0.25, edgeW: 0.0008 };
      applyFx(mat, r, seed, [-0.2, 0.2]);
      done.add(mat);
    }
    if (mat.userData.fx) ensureBaked(m);
  });
}
