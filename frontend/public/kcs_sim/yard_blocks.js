// 선박 블록 (조립 블록) 절차적 모델 — 야드 트랜스포터 적재·블록 대기장용
//
// 실제 블록은 상자가 아니라 "배를 잘라 낸 한 토막"이다:
//  · 바깥 외판(곡면 포함) + 안쪽 내판(이중저 내저판·호퍼 경사판·내측 선각)
//  · 그 사이를 채우는 늑판/웨브 프레임(맨홀 구멍 뚫린 판), 거더, 외판·내판에 붙은 종늑골(론지)
//  · 블록 끝(절단면)은 열려 있어 내부 골조가 그대로 보임, 위쪽에 탑재용 러그(lifting lug)
//  · 도장: 공장 프라이머(적갈색·회색), 용접선만 살짝 어두움
// LNG선(멤브레인형) 기준 3종 [치수는 공개 사진·일반 선체 구조 기준 추정, 실제 도면 아님]:
//  'hopper' 이중선측 하부 + 호퍼 + 빌지 곡외판 블록 (단면 12 × 9 m)
//  'db'     이중저 블록 (폭 14 m, 높이 3 m) — 내저판·외판·늑판·거더
//  'deck'   상갑판 블록, 뒤집어 운반 (갑판판 아래, 갑판 횡늑골·론지 위)
// buildShipBlock(type, opts) → { group, height }  (group 원점 = 블록 바닥 중심, 길이 방향 = 로컬 x)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const T_PL = 0.045; // 판 두께 (렌더용, 실제 15–25 mm보다 약간 두껍게 — 깜빡임 방지)
const UV_M = 0.35; // uv / m

// ───────── 프라이머 텍스처 (로고·글자 없음) ─────────
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function primerTex(base, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  const r = rng(seed);
  // 얼룩 (스프레이 겹침·먼지)
  for (let i = 0; i < 260; i++) {
    const x = r() * 512, y = r() * 512, rad = 8 + r() * 60;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() < 0.55;
    gr.addColorStop(0, dark ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.07)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // 용접선 (판 이음)
  g.strokeStyle = 'rgba(40,30,25,0.35)';
  g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, 256); g.lineTo(512, 256); g.moveTo(170, 0); g.lineTo(170, 512); g.stroke();
  // 녹 점·마킹 흔적
  for (let i = 0; i < 900; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(90,40,20,0.25)' : 'rgba(30,30,30,0.18)';
    g.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

let MATS = null;
function mats() {
  if (MATS) return MATS;
  MATS = {
    red: new THREE.MeshStandardMaterial({ map: primerTex('#8a3f2c', 7), roughness: 0.72, metalness: 0.2, side: THREE.DoubleSide }),
    grey: new THREE.MeshStandardMaterial({ map: primerTex('#7b8287', 11), roughness: 0.66, metalness: 0.28, side: THREE.DoubleSide }),
    inner: new THREE.MeshStandardMaterial({ map: primerTex('#a5a8a2', 19), roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide }),
    lug: new THREE.MeshStandardMaterial({ color: 0xd9a21b, roughness: 0.55, metalness: 0.3 }),
  };
  return MATS;
}

// ───────── 형상 도우미 ─────────
// 상자: uv 를 실제 크기(m)에 맞춰 다시 매김
function boxGeo(sx, sy, sz) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.attributes.uv;
  const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] * UV_M, uv.getY(i) * dims[f][1] * UV_M);
  }
  return g;
}
function place(g, x, y, z, rx = 0) {
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}
// 단면 폴리라인 [(z,y)…] 을 따라 길이 L 의 판 (세그먼트마다 얇은 상자)
function plateAlong(out, pts, L, x0 = 0, t = T_PL) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [z0, y0] = pts[i], [z1, y1] = pts[i + 1];
    const len = Math.hypot(z1 - z0, y1 - y0);
    const g = boxGeo(L, t, len + t * 0.6);
    g.rotateX(-Math.atan2(y1 - y0, z1 - z0));
    g.translate(x0, (y0 + y1) / 2, (z0 + z1) / 2);
    out.push(g);
  }
}
// 폴리라인 따라 일정 간격으로 종늑골(론지: 웨브 + 면재) — 법선 방향 nSide(+1/-1) 쪽으로 돋음
function longisAlong(out, pts, L, step, h, nSide, x0 = 0) {
  let acc = step * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const [z0, y0] = pts[i], [z1, y1] = pts[i + 1];
    const len = Math.hypot(z1 - z0, y1 - y0);
    const tz = (z1 - z0) / len, ty = (y1 - y0) / len;
    const nz = -ty * nSide, ny = tz * nSide;
    const ang = Math.atan2(ny, nz); // 법선 각
    while (acc < len) {
      const pz = z0 + tz * acc, py = y0 + ty * acc;
      const web = boxGeo(L, 0.028, h);
      web.rotateX(-(ang - Math.PI / 2));
      web.translate(x0, py + ny * h * 0.5, pz + nz * h * 0.5);
      out.push(web);
      const fl = boxGeo(L, 0.11, 0.025);
      fl.rotateX(-(ang - Math.PI / 2));
      fl.translate(x0, py + ny * h, pz + nz * h);
      out.push(fl);
      acc += step;
    }
    acc -= len;
  }
}
// 웨브 프레임/늑판: 외곽 폴리곤(z,y) + 맨홀 구멍 → x 위치에 두께 t 로 압출
function webFrame(out, poly, holes, x, t = 0.03) {
  // rotateY(+90°) 가 (X,Y,Z)→(Z,Y,−X) 이므로 단면 z 를 미리 −z 로 넣는다 (음수 스케일 없이 → 법선·감기 방향 유지)
  const s = new THREE.Shape(poly.map(([z, y]) => new THREE.Vector2(-z, y)).reverse());
  for (let [hz, hy, hw, hh] of holes) {
    hz = -hz;
    const p = new THREE.Path();
    const r = Math.min(hw, hh) * 0.5;
    // 둥근 직사각형 맨홀 (장축 hw × 단축 hh)
    p.moveTo(hz - hw / 2 + r, hy - hh / 2);
    p.lineTo(hz + hw / 2 - r, hy - hh / 2);
    p.absarc(hz + hw / 2 - r, hy, r, -Math.PI / 2, Math.PI / 2, false);
    p.lineTo(hz - hw / 2 + r, hy + hh / 2);
    p.absarc(hz - hw / 2 + r, hy, r, Math.PI / 2, Math.PI * 1.5, false);
    s.holes.push(p);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 8 });
  // 압출은 z 방향 → 로컬 (z,y) 단면이 블록 (z,y) 가 되도록 y축 90° 회전
  g.rotateY(Math.PI / 2);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * UV_M, uv.getY(i) * UV_M);
  g.translate(x - t / 2, 0, 0);
  out.push(g);
}
// 러그: 세운 판 + 핀 구멍 보강 링
function lug(out, x, y, z, ry = 0) {
  const p = boxGeo(0.55, 0.5, 0.06);
  if (ry) p.rotateY(ry);
  p.translate(x, y + 0.25, z);
  out.push(p);
  const ring = new THREE.CylinderGeometry(0.14, 0.14, 0.12, 12);
  ring.rotateX(Math.PI / 2);
  if (ry) ring.rotateY(ry);
  ring.translate(x, y + 0.32, z);
  out.push(ring);
}
const arc = (cz, cy, r, a0, a1, n) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push([cz + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
};

// ───────── 블록 3종 ─────────
function hopperBlock(L, P) {
  // 단면 (z: 선체 중심→바깥, y: 바닥→위). 블록 중심선이 원점에 오도록 z 는 나중에 −6 이동
  const R = 4.0;
  const outer = [[0, 0], [8, 0], ...arc(8, R, R, -Math.PI / 2, 0, 12).slice(1), [12, 9]];
  const DS = 2.4, DB = 3.0; // 이중선측 폭, 이중저 높이
  const inner = [[12 - DS, 9], [12 - DS, 7.6], [5.0, DB], [0, DB]];
  const zs = (pts) => pts.map(([z, y]) => [z - 6, y]);
  const o = zs(outer), n = zs(inner);
  plateAlong(P.shell, o, L);
  plateAlong(P.inner, n, L);
  longisAlong(P.frame, o, L, 0.8, 0.32, 1);   // 외판 론지 (안쪽으로)
  longisAlong(P.frame, n, L, 0.85, 0.3, 1);   // 내판 론지 (이중 공간 쪽으로)
  // 이중저 거더 (세로 판)
  for (const gz of [1.6, 3.6]) plateAlong(P.frame, [[gz - 6, 0.04], [gz - 6, DB - 0.04]], L);
  // 선측 스트링거 (수평 판)
  plateAlong(P.frame, [[12 - DS - 6, 8.3], [12 - 6, 8.3]], L);
  // 웨브 프레임: 외판 + 내판 사이 폴리곤, 맨홀
  const poly = [...o, ...[...n].reverse().map(([z, y]) => [z, y])];
  const holes = [[-4.6, 1.5, 0.8, 0.6], [-2.4, 1.5, 0.8, 0.6], [0.6, 1.5, 0.8, 0.6], [3.0, 2.6, 0.7, 0.55], [4.8, 5.2, 0.6, 0.9]];
  for (let x = -L / 2 + 1.6; x < L / 2 - 0.5; x += 3.2) webFrame(P.frame, poly, holes, x);
  // 러그: 내저판 위 + 선측 상단
  for (const x of [-L / 2 + 2.5, L / 2 - 2.5]) { lug(P.lug, x, DB, -4.0); lug(P.lug, x, 9, 12 - DS / 2 - 6, Math.PI / 2); }
  return 9;
}
function dbBlock(L, P) {
  const B = 14, H = 3.0;
  plateAlong(P.shell, [[-B / 2, 0], [B / 2, 0]], L);
  // 내저판은 외판보다 0.6 m 짧게 (블록 이음 엇갈림)
  plateAlong(P.inner, [[-B / 2, H], [B / 2, H]], L - 1.2);
  longisAlong(P.frame, [[-B / 2, 0], [B / 2, 0]], L, 0.85, 0.32, 1);
  longisAlong(P.frame, [[B / 2, H], [-B / 2, H]], L - 1.2, 0.85, 0.3, 1);
  for (const gz of [-4.9, -2.45, 0, 2.45, 4.9]) plateAlong(P.frame, [[gz, 0.04], [gz, H - 0.04]], L - 0.4);
  const poly = [[-B / 2, 0], [B / 2, 0], [B / 2, H], [-B / 2, H]];
  const holes = [];
  for (const hz of [-6.0, -3.65, -1.2, 1.2, 3.65, 6.0]) holes.push([hz, 1.5, 0.8, 0.6]);
  for (let x = -L / 2 + 1.2; x < L / 2 - 0.5; x += 2.4) webFrame(P.frame, poly, holes, x);
  for (const x of [-L / 2 + 2.5, L / 2 - 2.5]) for (const z of [-4.5, 4.5]) lug(P.lug, x, H, z);
  return H;
}
function deckBlock(L, P) {
  // 뒤집어서 운반: 갑판판이 아래, 갑판 횡늑골(깊은 T)·론지가 위로
  const B = 15, Hw = 1.3;
  plateAlong(P.shell, [[-B / 2, 0], [B / 2, 0]], L);
  longisAlong(P.frame, [[-B / 2, 0], [B / 2, 0]], L, 0.75, 0.38, 1);
  for (let x = -L / 2 + 1.6; x < L / 2 - 0.5; x += 3.2) {
    const web = boxGeo(0.03, Hw, B);
    web.translate(x, Hw / 2, 0);
    P.inner.push(web);
    const fl = boxGeo(0.4, 0.035, B);
    fl.translate(x, Hw, 0);
    P.inner.push(fl);
  }
  // 갑판 거더 (세로 깊은 T) 2줄 + 해치·파이프 관통부 보강
  for (const gz of [-3.8, 3.8]) {
    const w = boxGeo(L, Hw, 0.03); w.translate(0, Hw / 2, gz); P.inner.push(w);
    const f = boxGeo(L, 0.035, 0.45); f.translate(0, Hw, gz); P.inner.push(f);
  }
  // 양 끝 가장자리 코밍 (갑판 측 현측 후판)
  for (const ez of [-B / 2, B / 2]) plateAlong(P.frame, [[ez, 0], [ez, 0.9]], L);
  for (const x of [-L / 2 + 3.2, L / 2 - 3.2]) for (const z of [-3.8, 3.8]) lug(P.lug, x, Hw, z + 0.4, Math.PI / 2);
  return Hw;
}

const BUILD = { hopper: hopperBlock, db: dbBlock, deck: deckBlock };
const TEMPLATES = new Map();

export function buildShipBlock(type = 'hopper', { length = 16, primer = 'red', mirror = false } = {}) {
  const key = `${type}|${length}|${primer}|${mirror}`;
  let tpl = TEMPLATES.get(key);
  if (!tpl) {
    const P = { shell: [], inner: [], frame: [], lug: [] };
    const height = BUILD[type](length, P);
    const M = mats();
    const shellMat = primer === 'grey' ? M.grey : M.red;
    const parts = [
      [P.shell, shellMat],
      [P.inner, primer === 'grey' ? M.red : M.grey],
      [P.frame, M.inner],
      [P.lug, M.lug],
    ].filter(([a]) => a.length).map(([arr, m]) => {
      const nonIdx = arr.map((g) => (g.index ? g.toNonIndexed() : g));
      for (const g of nonIdx) { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); }
      const g = mergeGeometries(nonIdx, false);
      if (mirror) {
        // 좌우 반전: 음수 스케일 후 삼각형 감기 방향을 되돌려 법선·앞면 판정 유지
        g.scale(1, 1, -1);
        for (const k of ['position', 'normal', 'uv']) {
          const a = g.attributes[k], n = a.itemSize;
          for (let i = 0; i < a.count; i += 3) for (let c = 0; c < n; c++) {
            const v1 = a.array[(i + 1) * n + c];
            a.array[(i + 1) * n + c] = a.array[(i + 2) * n + c];
            a.array[(i + 2) * n + c] = v1;
          }
        }
      }
      g.computeBoundingSphere();
      return [g, m];
    });
    tpl = { parts, height };
    TEMPLATES.set(key, tpl);
  }
  const group = new THREE.Group();
  group.name = `SHIP_BLOCK_${type}`;
  for (const [g, m] of tpl.parts) {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return { group, height: tpl.height };
}
