/**
 * B안: 같은 양 지도를 RGBA 텍스처 3장(4종류씩)에 채널로 묶어 GPU에만 둔다.
 *  - 지우기: 공구 띠를 그 텍스처에 곱하기 블렌딩으로 그림 (dst × (1 − 비율)) → CPU 픽셀 루프 없음
 *  - 분진 뿌리기: 더하기 블렌딩
 *  - 표시: 셰이더가 깨끗한 판 위에 종류별 색을 양만큼 덮음 (A안과 같은 식)
 *  - 판정(남은 양): readRenderTargetPixels로 상자만 읽어 옴 (GPU 대기 비용 있음)
 */
import * as THREE from "three";
import { CONTAM_OPACITY, CONTAM_TYPES, H, NT, PX_PER_MM, TI, W, type Seg, type ToolDef } from "./catalog";
import { boxPx, MB, RGBA_BYTES, type ContamEngine, type MemReport } from "./engine";
import { TILE, type PlateSource } from "./source";

const NTEX = Math.ceil(NT / 4); // 9종류 → 3장

function dataTex(data: Uint8Array | Uint8ClampedArray, w: number, h: number, srgb = false): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), w, h, THREE.RGBAFormat);
  t.flipY = false;
  t.generateMipmaps = false;
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const DISPLAY_FS = /* glsl */ `
precision highp float;
precision highp sampler2DArray;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uClean, uPhoto, uA0, uA1, uA2;
uniform sampler2DArray uTiles;
uniform float uOpacity[${NT}];
uniform vec2 uSize;
void main() {
  vec2 st = vec2(vUv.x, 1.0 - vUv.y);
  ivec2 p = ivec2(min(st * uSize, uSize - 1.0));
  vec4 a0 = texelFetch(uA0, p, 0), a1 = texelFetch(uA1, p, 0), a2 = texelFetch(uA2, p, 0);
  float am[${NT}];
  am[0]=a0.r; am[1]=a0.g; am[2]=a0.b; am[3]=a0.a;
  am[4]=a1.r; am[5]=a1.g; am[6]=a1.b; am[7]=a1.a;
  am[8]=a2.r;
  vec3 c = texelFetch(uClean, p, 0).rgb;
  vec4 ph = texelFetch(uPhoto, p, 0);
  int pt = int(ph.a * 255.0 + 0.5);
  vec2 tuv = (vec2(p) + 0.5) / ${TILE}.0;
  for (int i = 0; i < ${NT}; i++) {
    float a = am[i];
    if (a < 8.0 / 255.0) continue;
    vec3 col = (pt == i) ? ph.rgb : texture(uTiles, vec3(tuv, float(i))).rgb;
    c = mix(c, col, a * uOpacity[i]);
  }
  // 사진 값(sRGB)을 그대로 섞어 그대로 내보낸다 (A안·지금 방식과 같은 값)
  outColor = vec4(c, 1.0);
}`;

const VS = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** 공구 띠 지우기: 출력 = 채널별 남길 비율 (곱하기 블렌딩) */
const ERASE_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform vec4 uSeg;   // 픽셀
uniform float uR;    // 픽셀
uniform vec4 uKeep;  // 채널별 (1 − 제거 비율)
void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 a = uSeg.xy, b = uSeg.zw, v = b - a;
  float l2 = dot(v, v);
  float t = l2 > 0.0 ? clamp(dot(p - a, v) / l2, 0.0, 1.0) : 0.0;
  float d = length(p - (a + v * t));
  if (d > uR) discard;
  outColor = uKeep;
}`;

/** 분진 뿌리기: 더하기 블렌딩 */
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
  float add = uAmount * fall * fall * (0.4 + hash(floor(p) + uSeed) * 1.2);
  outColor = vec4(add, 0.0, 0.0, 0.0);
}`;

/** 처음 한 번: DataTexture → 렌더 타깃 복사 */
const COPY_FS = /* glsl */ `
precision highp float;
out vec4 outColor;
uniform sampler2D uSrc;
void main() { outColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }`;

export function createEngineB(src: PlateSource, renderer: THREE.WebGLRenderer): ContamEngine {
  const rtOpts: THREE.RenderTargetOptions = {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    generateMipmaps: false,
  };
  const rts = Array.from({ length: NTEX }, () => new THREE.WebGLRenderTarget(W, H, rtOpts));

  // 패스용 장면: 화면 픽셀 좌표 = 렌더 타깃 픽셀 (y = 사진 행)
  const passCam = new THREE.OrthographicCamera(0, W, H, 0, -1, 1);
  const passScene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
  quad.frustumCulled = false;
  passScene.add(quad);

  // 1) 처음 양 채우기
  {
    const packed = Array.from({ length: NTEX }, () => new Uint8Array(W * H * 4));
    for (let t = 0; t < NT; t++) {
      const dst = packed[t >> 2], ch = t & 3, a = src.amounts[t];
      for (let i = 0; i < W * H; i++) dst[i * 4 + ch] = a[i];
    }
    const copyMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: COPY_FS,
      uniforms: { uSrc: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    quad.material = copyMat;
    quad.position.set(W / 2, H / 2, 0);
    quad.scale.set(W, H, 1);
    const prevTarget = renderer.getRenderTarget();
    for (let k = 0; k < NTEX; k++) {
      const dt = dataTex(packed[k], W, H);
      copyMat.uniforms.uSrc.value = dt;
      renderer.setRenderTarget(rts[k]);
      renderer.render(passScene, passCam);
      dt.dispose(); // GPU에 옮겼으니 CPU 쪽은 버린다
    }
    renderer.setRenderTarget(prevTarget);
    copyMat.dispose();
  }

  const eraseMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: ERASE_FS,
    uniforms: { uSeg: { value: new THREE.Vector4() }, uR: { value: 1 }, uKeep: { value: new THREE.Vector4(1, 1, 1, 1) } },
    depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor,
  });
  const spawnMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: SPAWN_FS,
    uniforms: { uSeg: { value: new THREE.Vector4() }, uR: { value: 1 }, uAmount: { value: 0 }, uSeed: { value: 0 } },
    depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });

  // 2) 화면 셰이더
  const tileArr = new Uint8Array(TILE * TILE * 4 * NT);
  src.tiles.forEach((t, i) => tileArr.set(t, i * TILE * TILE * 4));
  const tilesTex = new THREE.DataArrayTexture(tileArr, TILE, TILE, NT);
  tilesTex.format = THREE.RGBAFormat;
  tilesTex.wrapS = tilesTex.wrapT = THREE.RepeatWrapping;
  tilesTex.minFilter = THREE.LinearFilter;
  tilesTex.magFilter = THREE.LinearFilter;
  tilesTex.needsUpdate = true;
  const cleanTex = dataTex(src.clean, W, H);
  const photoTex = dataTex(src.photoCol, W, H);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: DISPLAY_FS,
    uniforms: {
      uClean: { value: cleanTex }, uPhoto: { value: photoTex },
      uA0: { value: rts[0].texture }, uA1: { value: rts[1].texture }, uA2: { value: rts[2].texture },
      uTiles: { value: tilesTex },
      uOpacity: { value: CONTAM_TYPES.map((t) => CONTAM_OPACITY[t]) },
      uSize: { value: new THREE.Vector2(W, H) },
    },
  });

  let seed = 0;
  function drawPass(mat: THREE.ShaderMaterial, rt: THREE.WebGLRenderTarget, seg: Seg, r: number) {
    const k = PX_PER_MM;
    const x0 = Math.min(seg.x0, seg.x1) * k - r * k, x1 = Math.max(seg.x0, seg.x1) * k + r * k;
    const y0 = Math.min(seg.y0, seg.y1) * k - r * k, y1 = Math.max(seg.y0, seg.y1) * k + r * k;
    quad.material = mat;
    quad.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    quad.scale.set(x1 - x0 + 2, y1 - y0 + 2, 1);
    mat.uniforms.uSeg.value.set(seg.x0 * k, seg.y0 * k, seg.x1 * k, seg.y1 * k);
    mat.uniforms.uR.value = r * k;
    renderer.setRenderTarget(rt);
    renderer.render(passScene, passCam);
  }

  const readBuf = new Uint8Array(W * H * 4);

  return {
    name: "B안 · RGBA 채널 묶음",
    material,
    supports: new Set(CONTAM_TYPES),
    stroke(tool: ToolDef, seg: Seg) {
      const prev = renderer.getRenderTarget();
      const keep = Array.from({ length: NTEX }, () => [1, 1, 1, 1]);
      let any = false;
      for (const [t, rate] of Object.entries(tool.remove)) {
        if (!rate) continue;
        const idx = TI[t as keyof typeof TI];
        // 남을 비율. 0.35처럼 조금씩 떼는 공구도 8비트에서 계속 줄어들도록 살짝 더 깎는다
        keep[idx >> 2][idx & 3] = Math.max(0, 1 - rate - 0.004);
        any = true;
      }
      if (any)
        for (let k = 0; k < NTEX; k++) {
          const kv = keep[k];
          if (kv.every((v) => v === 1)) continue;
          eraseMat.uniforms.uKeep.value.set(kv[0], kv[1], kv[2], kv[3]);
          drawPass(eraseMat, rts[k], seg, tool.r);
        }
      if (tool.spawnDust) {
        spawnMat.uniforms.uAmount.value = tool.spawnDust.amount;
        spawnMat.uniforms.uSeed.value = (seed = (seed + 0.137) % 1);
        // 분진 = 8번 종류 = 텍스처 2의 r 채널
        drawPass(spawnMat, rts[2], seg, tool.spawnDust.r);
      }
      renderer.setRenderTarget(prev);
    },
    beforeRender() {},
    amountsIn(box) {
      const [x0, y0, x1, y1] = boxPx(box);
      const w = x1 - x0 + 1, h = y1 - y0 + 1, n = w * h;
      const sums = new Array(NT).fill(0);
      for (let k = 0; k < NTEX; k++) {
        renderer.readRenderTargetPixels(rts[k], x0, y0, w, h, readBuf);
        for (let j = 0; j < n; j++)
          for (let c = 0; c < 4; c++) {
            const t = k * 4 + c;
            if (t >= NT) break;
            const v = readBuf[j * 4 + c];
            if (v >= 8) sums[t] += v / 255;
          }
      }
      return sums.map((s) => s / n);
    },
    memory(): MemReport {
      const rtB = NTEX * RGBA_BYTES;
      const stat = 2 * RGBA_BYTES;
      const tileB = NT * TILE * TILE * 4;
      return {
        cpu: stat + tileB, // three가 DataTexture 원본 배열을 들고 있음 (지워도 되는 사본)
        gpu: rtB + stat + tileB,
        detail: [
          `GPU 양 텍스처 ${NTEX}장(4종류씩) ${(rtB / MB).toFixed(1)} MB`,
          `GPU 깨끗한 판 + 사진 색 ${(stat / MB).toFixed(1)} MB`,
          `GPU 타일 배열 ${(tileB / MB).toFixed(2)} MB`,
          `CPU: 업로드한 원본 사본 ${(stat / MB).toFixed(1)} MB (버려도 됨)`,
        ],
      };
    },
  };
}
