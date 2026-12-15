// 자항식 블록 트랜스포터 (조선소 블록 운반차) — 실물 사양 기반 절차적 모델 + 캔버스 PBR 텍스처
//
// 참고한 실물 사양 (제조사 로고는 넣지 않음):
//  · 산업용 리프트 트랜스포터(IHT) 카탈로그: 적재 40–400 t, 축선 2–12줄, 데크 높이 1.2–1.8 m,
//    운전실은 데크 위(TC)·데크 아래(UC)·없음(NC) 중 선택, 유압 리프트로 블록 밑에 들어가 들어 올림
//  · 조선소 트랜스포터 사양표: 데크 폭 5.1–8.0 m, 축간 1.4–1.5 m, 데크 높이 1950 ± 350 mm,
//    속도 공차 10 km/h · 만재 5 km/h
//  · 사진 참고(사용자 제공): 노란 다축 저상 데크, 앞쪽 데크 아래 낮은 운전실, 앞·뒤 모서리 경고 줄무늬,
//    축선마다 쌍바퀴 보기(진자 차축) 여러 개
// 이 모델: 300 t급, 데크 24.0 × 6.2 m, 데크 윗면 1.85 m, 축선 12줄(간격 1.55 m),
//   축선당 보기 4개 × 쌍바퀴(지름 0.9 m), 앞쪽 2줄 뒤 빈칸에 운전실(좌)·파워팩(우). 치수는 위 범위 안의 추정값.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TRANSPORTER_SPEC = {
  length: 24.0,
  width: 6.2,
  deckTop: 1.85,
  axleLines: 12,
  axlePitch: 1.55,
  tireD: 0.9,
};

// ───────────────────────── 텍스처 ─────────────────────────
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, srgb, aniso = 8) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// 노란 도장 강판: 미세 오렌지필·롤러 자국·긁힘(하도 회색/녹 노출)·용접 이음 비드. 1장 = 2 m.
function paintedSteel(seed, base, { scratches = 60, rust = 0.5, seams = true, wear = 0 } = {}) {
  const S = 512;
  const [cc, c] = canvas(S, S);
  const [bc, b] = canvas(S, S);
  const [rc, r] = canvas(S, S);
  const R = rng(seed);
  c.fillStyle = base;
  c.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#7a7a7a';
  r.fillRect(0, 0, S, S);
  // 오렌지필(도막 미세 요철) + 색 얼룩
  for (let i = 0; i < 9000; i++) {
    const x = R() * S, y = R() * S, s = 1 + R() * 2.5;
    const v = (R() - 0.5) * 40;
    b.fillStyle = `rgba(${128 + v | 0},${128 + v | 0},${128 + v | 0},0.35)`;
    b.fillRect(x, y, s, s);
  }
  for (let i = 0; i < 70; i++) {
    const x = R() * S, y = R() * S, rad = 20 + R() * 90;
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    const dark = R() < 0.6;
    g.addColorStop(0, dark ? 'rgba(60,45,10,0.05)' : 'rgba(255,240,180,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // 롤러 붓 자국 (가로 결)
  for (let i = 0; i < 160; i++) {
    const y = R() * S;
    c.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},0.025)`;
    c.fillRect(0, y, S, 1 + R() * 3);
  }
  // 용접 이음 (판 이음 비드) — 1 m 간격 세로 줄
  if (seams) {
    for (const x of [0, S / 2]) {
      c.fillStyle = 'rgba(70,55,20,0.18)';
      c.fillRect(x - 1.5, 0, 3, S);
      for (let y = 0; y < S; y += 3) {
        b.fillStyle = `rgba(200,200,200,${0.5 + R() * 0.3})`;
        b.beginPath();
        b.ellipse(x, y, 3.5, 2, 0, 0, Math.PI * 2);
        b.fill();
      }
    }
  }
  // 긁힘: 하도(회색) → 일부 녹
  for (let i = 0; i < scratches; i++) {
    const x = R() * S, y = R() * S, len = 4 + R() * 26, ang = (R() - 0.5) * 0.8 + (R() < 0.5 ? 0 : Math.PI / 2);
    const w = 0.6 + R() * 1.2;
    const col = R() < rust ? `rgba(${110 + R() * 40 | 0},${55 + R() * 20 | 0},${25},0.55)` : 'rgba(120,122,118,0.5)';
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    c.stroke();
    b.strokeStyle = 'rgba(70,70,70,0.9)';
    b.lineWidth = w;
    b.beginPath();
    b.moveTo(x, y);
    b.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    b.stroke();
    r.strokeStyle = 'rgba(200,200,200,0.9)';
    r.lineWidth = w + 1;
    r.beginPath();
    r.moveTo(x, y);
    r.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    r.stroke();
  }
  // 데크 마모: 블록 받침 자리 넓게 벗겨짐 + 녹물 + 기름 얼룩
  for (let i = 0; i < wear; i++) {
    const x = R() * S, y = R() * S, rad = 25 + R() * 70;
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(95,78,52,0.55)');
    g.addColorStop(0.6, 'rgba(120,90,40,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    const gr = r.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(235,235,235,0.6)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    r.fillStyle = gr;
    r.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    for (let k = 0; k < 120; k++) {
      const a = R() * Math.PI * 2, d = R() * rad * 0.8;
      b.fillStyle = 'rgba(90,90,90,0.4)';
      b.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, 2 + R() * 4, 2 + R() * 4);
    }
  }
  for (let i = 0; i < wear / 2; i++) {
    const x = R() * S, y = R() * S, rad = 10 + R() * 30;
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(20,16,10,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    const gr = r.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(40,40,40,0.6)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    r.fillStyle = gr;
    r.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return { map: tex(cc, true), bumpMap: tex(bc, false), roughnessMap: tex(rc, false) };
}

// 경고 줄무늬 (45°, 폭 100 mm 급) + 모서리 마모. 1장 = 0.8 m.
function hazard(seed) {
  const S = 256;
  const [cc, c] = canvas(S, S);
  const [bc, b] = canvas(S, S);
  const R = rng(seed);
  c.fillStyle = '#f2b90c';
  c.fillRect(0, 0, S, S);
  c.fillStyle = '#16171a';
  for (let k = -S; k < S * 2; k += S / 4) {
    c.beginPath();
    c.moveTo(k, 0);
    c.lineTo(k + S / 8, 0);
    c.lineTo(k + S / 8 + S, S);
    c.lineTo(k + S, S);
    c.closePath();
    c.fill();
  }
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    const x = R() * S, y = R() * S, w = 1 + R() * 2, len = 5 + R() * 25;
    c.strokeStyle = 'rgba(140,140,135,0.8)';
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + len, y + (R() - 0.5) * 6);
    c.stroke();
    b.strokeStyle = 'rgba(60,60,60,0.9)';
    b.lineWidth = w;
    b.beginPath();
    b.moveTo(x, y);
    b.lineTo(x + len, y + (R() - 0.5) * 6);
    b.stroke();
  }
  return { map: tex(cc, true), bumpMap: tex(bc, false) };
}

// 타이어: u = 둘레(러그 반복), v = 단면 프로파일(옆면 → 트레드 → 옆면)
function tire(seed) {
  const W = 512, H = 128;
  const [cc, c] = canvas(W, H);
  const [bc, b] = canvas(W, H);
  const R = rng(seed);
  c.fillStyle = '#1b1c1e';
  c.fillRect(0, 0, W, H);
  b.fillStyle = '#707070';
  b.fillRect(0, 0, W, H);
  // 트레드 영역 v ≈ 0.28–0.72 → y 36–92
  const t0 = 34, t1 = 94, lugs = 16, lw = W / lugs;
  b.fillStyle = '#404040';
  b.fillRect(0, t0, W, t1 - t0);
  for (let i = 0; i < lugs; i++) {
    const x = i * lw;
    // 엇갈린 러그 블록 (산업용 솔리드 타이어 트래드)
    b.fillStyle = '#d8d8d8';
    b.beginPath();
    b.moveTo(x + 2, t0);
    b.lineTo(x + lw * 0.55, t0);
    b.lineTo(x + lw * 0.75, (t0 + t1) / 2 - 3);
    b.lineTo(x + lw * 0.2, (t0 + t1) / 2 - 3);
    b.closePath();
    b.fill();
    b.beginPath();
    b.moveTo(x + lw * 0.45, (t0 + t1) / 2 + 3);
    b.lineTo(x + lw * 1.0, (t0 + t1) / 2 + 3);
    b.lineTo(x + lw * 1.2, t1);
    b.lineTo(x + lw * 0.6, t1);
    b.closePath();
    b.fill();
  }
  // 옆면 동심 리브
  for (const y of [8, 14, 20, 108, 114, 120]) {
    b.fillStyle = '#9a9a9a';
    b.fillRect(0, y, W, 2);
    c.fillStyle = 'rgba(255,255,255,0.03)';
    c.fillRect(0, y, W, 2);
  }
  // 마모·흙먼지
  for (let i = 0; i < 1800; i++) {
    const x = R() * W, y = R() * H;
    c.fillStyle = `rgba(${90 + R() * 40 | 0},${80 + R() * 30 | 0},${65},${0.04 + R() * 0.08})`;
    c.fillRect(x, y, 1 + R() * 3, 1 + R() * 2);
  }
  // 트레드 접지면은 살짝 밝게 (닳은 고무)
  c.fillStyle = 'rgba(80,80,80,0.18)';
  c.fillRect(0, t0 + 4, W, t1 - t0 - 8);
  return { map: tex(cc, true), bumpMap: tex(bc, false) };
}

// 라디에이터 그릴 (파워팩) — 가로 루버
function grille() {
  const [cc, c] = canvas(128, 128);
  c.fillStyle = '#1c1f23';
  c.fillRect(0, 0, 128, 128);
  for (let y = 4; y < 128; y += 8) {
    const g = c.createLinearGradient(0, y, 0, y + 6);
    g.addColorStop(0, '#5b6168');
    g.addColorStop(1, '#202328');
    c.fillStyle = g;
    c.fillRect(0, y, 128, 5);
  }
  return tex(cc, true);
}

// ───────────────────────── 형상 도우미 ─────────────────────────
// 박스: 면마다 실제 크기 기준 UV(텍스처 1장 = tile m), 높이에 따른 오염 정점색(바닥 쪽 어둡게)
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
function shade(g, grime = 0.16) {
  g.computeBoundingBox();
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    // 지면(0)~1.2 m 구간은 흙먼지로 어둡게, 데크 위는 그대로
    const k = 1 - grime * Math.max(0, Math.min(1, (1.3 - y) / 1.3));
    col[i * 3] = k;
    col[i * 3 + 1] = k * 0.97;
    col[i * 3 + 2] = k * 0.92;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function box(w, h, d, x, y, z, { tile = 2, rx = 0, ry = 0, rz = 0, grime } = {}) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z (면당 정점 4)
  const span = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, (uv.getX(i) * span[f][0] + x * 0.37) / tile, (uv.getY(i) * span[f][1] + y * 0.53) / tile);
    }
  }
  _q.setFromEuler(_e.set(rx, ry, rz));
  _m.compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(_m);
  return shade(g.toNonIndexed(), grime);
}
function cyl(r0, r1, h, x, y, z, { axis = 'y', seg = 16, tile = 1, open = false, grime } = {}) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg, 1, open);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * Math.PI * 2 * r1) / tile, (uv.getY(i) * h) / tile);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return shade(g.index ? g.toNonIndexed() : g, grime);
}
function prism(pts2d, depth, x, y, z, { tile = 2, axis = 'z', grime } = {}) {
  // 단면(옆에서 본 xy 다각형)을 z 방향으로 depth 만큼 밀어낸 판 (앞 코 경사판 등)
  const sh = new THREE.Shape(pts2d.map(([a, b2]) => new THREE.Vector2(a, b2)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / tile, uv.getY(i) / tile);
  if (axis === 'x') g.rotateY(Math.PI / 2);
  g.translate(x, y, z);
  return shade(g.index ? g.toNonIndexed() : g, grime);
}
function lathe(profile, seg, x, y, z, uScale) {
  const g = new THREE.LatheGeometry(profile.map(([r0, a]) => new THREE.Vector2(r0, a)), seg);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * uScale);
  g.rotateX(Math.PI / 2); // 축 → z (차축 방향)
  g.translate(x, y, z);
  return shade(g.index ? g.toNonIndexed() : g, 0.0);
}

// ───────────────────────── 모델 ─────────────────────────
let TEMPLATE = null;

function buildTemplate() {
  const S = TRANSPORTER_SPEC;
  const L = S.length, W = S.width, H = S.deckTop;
  const hx = L / 2, hz = W / 2;
  const parts = {
    yellow: [], deck: [], dark: [], black: [], chrome: [], tire: [], hazard: [], glass: [],
    grille: [], red: [], amber: [], white: [], rubber: [],
  };
  const P = (k, g) => parts[k].push(g);

  // ── 데크 상판 + 측면 주거더(박스형) ──
  const girderD = 0.72; // 측면 거더 춤
  P('deck', box(L - 0.5, 0.06, W, -0.1, H - 0.03, 0, { tile: 3 }));
  // 운전실·파워팩 칸(앞 2줄 뒤 3.4 m): 측면 거더를 위로 따내서 운전실이 데크 밑에 바짝 붙게 함
  const bayX1 = hx - 1.6 - S.axlePitch - 0.6, bayX0 = bayX1 - 3.4;
  const girderSpans = [[-hx + 0.3, bayX0], [bayX1, hx - 0.5]];
  for (const sz of [-1, 1]) {
    for (const [x0, x1] of girderSpans) {
      const gl = x1 - x0, gx = (x0 + x1) / 2;
      P('yellow', box(gl, girderD, 0.03, gx, H - 0.06 - girderD / 2, sz * (hz - 0.015)));
      P('yellow', box(gl, 0.04, 0.42, gx, H - 0.06 - girderD + 0.02, sz * (hz - 0.21)));
      P('dark', box(gl, girderD - 0.04, 0.02, gx, H - 0.06 - girderD / 2, sz * (hz - 0.42)));
    }
    // 칸 위: 얕은 상부 띠(0.18 m)만 남김
    P('yellow', box(3.4, 0.18, 0.03, (bayX0 + bayX1) / 2, H - 0.15, sz * (hz - 0.015)));
    // 상판 가장자리 각재 (립)
    P('yellow', box(L - 0.6, 0.05, 0.08, -0.1, H + 0.025, sz * (hz - 0.04)));
    // 외판 보강 리브 + 고박 고리(D-ring) — 1.55 m 마다
    for (let i = 0; i < 15; i++) {
      const x = -hx + 1.2 + i * 1.55;
      if (x > hx - 0.8) break;
      if (x > bayX0 - 0.1 && x < bayX1 + 0.1) continue;
      P('yellow', box(0.08, girderD - 0.1, 0.05, x, H - 0.06 - girderD / 2, sz * (hz + 0.01)));
      P('dark', box(0.16, 0.05, 0.12, x + 0.6, H - 0.18, sz * (hz + 0.05)));
      P('dark', cyl(0.07, 0.07, 0.03, x + 0.6, H - 0.3, sz * (hz + 0.07), { axis: 'z', seg: 10 }));
      // 측면 반사판 (호박색, 3 m 간격)
      if (i % 2 === 0) P('amber', box(0.14, 0.06, 0.012, x + 0.95, H - 0.62, sz * (hz + 0.008)));
    }
  }
  // 하부 가로보(크로스멤버) + 중앙 척추 박스
  for (let i = 0; i < 16; i++) {
    const x = -hx + 0.9 + i * 1.48;
    if (x > bayX0 - 0.15 && x < bayX1 + 0.15) continue;
    P('dark', box(0.22, 0.5, W - 0.9, x, H - 0.36, 0));
  }
  P('dark', box(L - 1.2, 0.55, 1.0, -0.1, H - 0.4, 0));

  // ── 앞쪽 코(노즈): 경사판 + 경고 줄무늬 + 등화 ──
  // 측면에서 본 단면: 데크 앞끝(x=hx-0.35)에서 아래로 경사져 범퍼까지
  const noseX = hx - 0.35;
  P('yellow', prism([[0, 0], [0.5, 0], [0.5, -0.25], [0.15, -0.72], [0, -0.72]], W, noseX, H, 0, { axis: 'z' }));
  // 상단 모서리 경고판 (양쪽 끝 + 가운데 띠)
  for (const sz of [-1, 1]) {
    P('hazard', box(0.02, 0.22, 1.5, noseX + 0.505, H - 0.12, sz * (hz - 0.75), { tile: 0.8 }));
    P('hazard', box(0.02, 0.22, 1.5, -hx + 0.145, H - 0.12, sz * (hz - 0.75), { tile: 0.8 }));
  }
  P('hazard', box(0.02, 0.3, W - 0.2, noseX + 0.155 + 0.02, H - 0.6, 0, { tile: 0.8 }));
  // 앞 등화: 전조등(흰) · 방향지시(호박) · 미등(빨강), 양쪽
  for (const sz of [-1, 1]) {
    const lx = noseX + 0.45;
    P('dark', box(0.08, 0.2, 0.62, lx, H - 0.38, sz * (hz - 0.55)));
    P('white', box(0.03, 0.14, 0.18, lx + 0.045, H - 0.38, sz * (hz - 0.36)));
    P('amber', box(0.03, 0.14, 0.14, lx + 0.045, H - 0.38, sz * (hz - 0.56)));
    P('red', box(0.03, 0.14, 0.14, lx + 0.045, H - 0.38, sz * (hz - 0.74)));
  }
  // 앞·뒤 모서리 범퍼 가드: 데크 위로 솟은 경고 줄무늬 판 (사진의 노랑·검정 모서리 판)
  for (const ex of [hx - 0.1, -hx + 0.28]) {
    for (const sz of [-1, 1]) {
      P('hazard', box(1.3, 0.34, 0.16, ex - Math.sign(ex) * 0.65, H + 0.17, sz * (hz - 0.08), { tile: 0.8 }));
      P('hazard', box(0.16, 0.34, 1.2, ex, H + 0.17, sz * (hz - 0.6), { tile: 0.8 }));
      P('dark', box(0.2, 0.04, 0.2, ex, H + 0.36, sz * (hz - 0.08)));
    }
  }
  // ── 뒤쪽: 수직 끝판 + 범퍼 + 후미등 + 견인 고리 ──
  P('yellow', box(0.12, girderD + 0.06, W, -hx + 0.08, H - girderD / 2 - 0.03, 0));
  P('hazard', box(0.02, 0.28, W - 0.3, -hx + 0.02 - 0.01, H - 0.55, 0, { tile: 0.8 }));
  for (const sz of [-1, 1]) {
    P('dark', box(0.06, 0.2, 0.55, -hx + 0.0, H - 0.25, sz * (hz - 0.5)));
    P('red', box(0.03, 0.14, 0.2, -hx - 0.03, H - 0.25, sz * (hz - 0.38)));
    P('amber', box(0.03, 0.14, 0.14, -hx - 0.03, H - 0.25, sz * (hz - 0.62)));
  }
  P('dark', box(0.35, 0.18, 0.5, -hx - 0.1, H - 0.95, 0));
  P('chrome', cyl(0.05, 0.05, 0.42, -hx - 0.22, H - 0.95, 0, { axis: 'y', seg: 10 }));

  // ── 축선 + 진자 보기 ──
  const lineX = [];
  // 앞 2줄 → 운전실 칸(3.4 m) → 나머지 10줄
  lineX.push(hx - 1.6, hx - 1.6 - S.axlePitch);
  const after = hx - 1.6 - S.axlePitch - 3.4 - 0.6;
  for (let i = 0; i < 10; i++) lineX.push(after - i * S.axlePitch);
  const bogieZ = [-2.25, -0.78, 0.78, 2.25];
  const tR = S.tireD / 2, tW = 0.3;
  const tireProfile = [
    [0.26, -tW / 2], [0.33, -tW / 2], [0.39, -tW / 2 + 0.005], [0.43, -tW / 2 + 0.02], [tR, -tW / 2 + 0.05],
    [tR, tW / 2 - 0.05], [0.43, tW / 2 - 0.02], [0.39, tW / 2 - 0.005], [0.33, tW / 2], [0.26, tW / 2],
  ];
  for (const lx of lineX) {
    for (const bz of bogieZ) {
      // 선회 베어링(턴테이블) + 유압 서스펜션 실린더 + 스윙암 + 차축
      P('dark', cyl(0.42, 0.42, 0.1, lx, H - 0.68, bz, { seg: 20 }));
      P('yellow', box(0.62, 0.42, 0.62, lx, H - 0.94, bz));
      P('chrome', cyl(0.09, 0.09, 0.32, lx + 0.12, H - 1.28, bz, { seg: 12 }));
      P('dark', cyl(0.14, 0.14, 0.2, lx + 0.12, H - 1.15, bz, { seg: 12 }));
      P('yellow', box(0.78, 0.24, 0.34, lx - 0.06, tR + 0.42, bz, { rz: -0.32 }));
      P('dark', box(0.26, 0.26, 0.98, lx, tR, bz));
      // 쌍바퀴
      for (const dz of [-0.33, 0.33]) {
        P('tire', lathe(tireProfile, 30, lx, tR, bz + dz, 1));
        const side = Math.sign(dz);
        // 림(노란 휠 디스크) + 허브 캡 + 너트 원
        P('yellow', cyl(0.255, 0.255, tW - 0.03, lx, tR, bz + dz, { axis: 'z', seg: 22 }));
        P('dark', cyl(0.17, 0.17, tW - 0.01, lx, tR, bz + dz, { axis: 'z', seg: 18 }));
        P('chrome', cyl(0.08, 0.1, 0.04, lx, tR, bz + dz + side * (tW / 2 + 0.005), { axis: 'z', seg: 14 }));
        for (let n = 0; n < 8; n++) {
          const a = (n / 8) * Math.PI * 2;
          P('chrome', cyl(0.018, 0.018, 0.03, lx + Math.cos(a) * 0.135, tR + Math.sin(a) * 0.135, bz + dz + side * (tW / 2 - 0.005), { axis: 'z', seg: 6 }));
        }
      }
    }
  }

  // ── 운전실 (데크 아래, 좌측) ──
  const cx0 = hx - 1.6 - S.axlePitch - 0.6, cx1 = cx0 - 3.4; // 칸 앞뒤 끝
  const cabZ0 = -hz + 0.12, cabZ1 = -0.55;
  const cabW = cabZ1 - cabZ0, cabZc = (cabZ0 + cabZ1) / 2;
  const cabBot = 0.42, cabTop = H - 0.24;
  const cabL = 2.6, cabXc = cx0 - 0.25 - cabL / 2;
  // 몸체 (위쪽 2/3 는 유리 둘레 프레임)
  P('yellow', box(cabL, 0.45, cabW, cabXc, cabBot + 0.225, cabZc));
  P('yellow', box(cabL, 0.08, cabW, cabXc, cabTop - 0.04, cabZc));
  // 기둥 (A/B/C 필러)
  for (const [px, pz] of [[cabXc + cabL / 2 - 0.05, cabZ0 + 0.05], [cabXc + cabL / 2 - 0.05, cabZ1 - 0.05], [cabXc - cabL / 2 + 0.05, cabZ0 + 0.05], [cabXc - cabL / 2 + 0.05, cabZ1 - 0.05], [cabXc + 0.15, cabZ0 + 0.05]]) {
    P('yellow', box(0.1, cabTop - cabBot - 0.62, 0.1, px, (cabBot + 0.45 + cabTop) / 2, pz));
  }
  const gH = cabTop - 0.08 - (cabBot + 0.45);
  const gY = cabBot + 0.45 + gH / 2;
  P('glass', box(0.02, gH, cabW - 0.2, cabXc + cabL / 2 - 0.04, gY, cabZc)); // 앞유리
  P('glass', box(cabL - 0.2, gH, 0.02, cabXc, gY, cabZ0 + 0.04)); // 옆유리(바깥)
  P('glass', box(cabL - 0.2, gH, 0.02, cabXc, gY, cabZ1 - 0.04));
  P('glass', box(0.02, gH, cabW - 0.2, cabXc - cabL / 2 + 0.04, gY, cabZc));
  // 와이퍼, 문 손잡이·문틈, 계단, 사이드미러, 운전석 실루엣
  P('black', box(0.02, 0.02, 0.7, cabXc + cabL / 2 - 0.02, cabBot + 0.7, cabZc - 0.1, { rx: 0.5 }));
  P('black', box(0.9, 0.012, 0.012, cabXc - 0.4, cabBot + 0.55, cabZ0 - 0.004));
  P('black', box(0.012, 0.6, 0.012, cabXc - 0.85, cabBot + 0.31, cabZ0 - 0.004));
  P('black', box(0.012, 0.6, 0.012, cabXc + 0.05, cabBot + 0.31, cabZ0 - 0.004));
  P('chrome', box(0.14, 0.03, 0.03, cabXc - 0.15, cabBot + 0.45, cabZ0 - 0.02));
  P('dark', box(0.45, 0.04, 0.22, cabXc - 0.4, 0.28, cabZ0 - 0.06));
  P('dark', box(0.04, 0.16, 0.04, cabXc - 0.6, 0.36, cabZ0 - 0.06));
  P('dark', box(0.04, 0.16, 0.04, cabXc - 0.2, 0.36, cabZ0 - 0.06));
  P('dark', box(0.04, 0.04, 0.38, cabXc + cabL / 2 + 0.05, cabTop - 0.2, cabZ0 - 0.15));
  P('black', box(0.06, 0.26, 0.16, cabXc + cabL / 2 + 0.07, cabTop - 0.32, cabZ0 - 0.36));
  P('black', box(0.4, 0.6, 0.5, cabXc + 0.2, cabBot + 0.9, cabZc));
  // 운전실 위 경광등(호박색) 2개 + 작업등
  P('amber', cyl(0.07, 0.08, 0.12, cabXc + 0.6, cabTop + 0.06, cabZ0 + 0.3, { seg: 12 }));
  P('amber', cyl(0.07, 0.08, 0.12, cabXc - 0.6, cabTop + 0.06, cabZ0 + 0.3, { seg: 12 }));
  P('white', box(0.03, 0.1, 0.2, cabXc + cabL / 2 + 0.01, cabTop - 0.12, cabZ1 - 0.25));
  // ── 파워팩 (데크 아래 우측): 디젤 엔진 후드 + 라디에이터 + 배기 + 유압 탱크 ──
  const ppZ0 = 0.55, ppZ1 = hz - 0.12, ppZc = (ppZ0 + ppZ1) / 2, ppW = ppZ1 - ppZ0;
  P('yellow', box(2.9, cabTop - 0.35, ppW, cabXc, 0.35 + (cabTop - 0.35) / 2, ppZc));
  P('grille', box(1.1, 0.7, 0.02, cabXc + 0.6, 0.75, ppZ1 + 0.005, { tile: 0.8 }));
  P('grille', box(0.6, 0.45, 0.02, cabXc - 0.9, 0.8, ppZ1 + 0.005, { tile: 0.8 }));
  P('black', box(1.0, 0.012, 0.012, cabXc - 0.3, 0.38, ppZ1 + 0.006));
  P('chrome', box(0.14, 0.03, 0.03, cabXc - 0.6, 0.95, ppZ1 + 0.02));
  P('chrome', cyl(0.07, 0.07, 0.4, cabXc - 1.2, cabTop + 0.05, ppZ1 - 0.3, { seg: 10 }));
  P('dark', cyl(0.3, 0.3, 1.6, -hx + 1.25, H - 1.1, 1.4, { axis: 'x', seg: 18 })); // 연료 탱크
  P('dark', box(1.2, 0.6, 1.0, -hx + 1.0, H - 1.05, -1.4)); // 유압 탱크
  // 데크 위: 블록 받침 고무 패드 줄 + 리프트 포인트 표시
  for (let i = 0; i < 6; i++) {
    for (const pz of [-1.9, 0, 1.9]) P('rubber', box(0.5, 0.04, 0.5, -hx + 2.5 + i * 3.8, H + 0.02, pz));
  }

  // ── 재질 ──
  const T = {
    yellow: paintedSteel(11, '#ffc20e', { scratches: 22, rust: 0.3 }),
    deck: paintedSteel(29, '#f6b70a', { scratches: 90, rust: 0.5, wear: 14 }),
    dark: paintedSteel(41, '#33373c', { scratches: 30, rust: 0.7, seams: false }),
    hazard: hazard(7),
    tire: tire(3),
  };
  T.deck.map.repeat.set(1, 1);
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const mats = {
    yellow: std({ map: T.yellow.map, bumpMap: T.yellow.bumpMap, bumpScale: 0.6, roughnessMap: T.yellow.roughnessMap, roughness: 0.62, metalness: 0.15 }),
    deck: std({ map: T.deck.map, bumpMap: T.deck.bumpMap, bumpScale: 0.8, roughnessMap: T.deck.roughnessMap, roughness: 0.75, metalness: 0.2 }),
    dark: std({ map: T.dark.map, bumpMap: T.dark.bumpMap, bumpScale: 0.6, roughnessMap: T.dark.roughnessMap, roughness: 0.66, metalness: 0.4 }),
    black: std({ color: 0x141518, roughness: 0.7, metalness: 0.2 }),
    chrome: std({ color: 0xc9ced4, roughness: 0.22, metalness: 0.95 }),
    tire: std({ map: T.tire.map, bumpMap: T.tire.bumpMap, bumpScale: 2.0, roughness: 0.93, metalness: 0.0 }),
    hazard: std({ map: T.hazard.map, bumpMap: T.hazard.bumpMap, bumpScale: 0.5, roughness: 0.55, metalness: 0.1 }),
    glass: std({ color: 0x5d7a8c, roughness: 0.04, metalness: 0.55, envMapIntensity: 1.6 }),
    grille: std({ map: grille(), roughness: 0.55, metalness: 0.5 }),
    red: std({ color: 0xc81818, emissive: 0x7a0000, emissiveIntensity: 0.5, roughness: 0.3 }),
    amber: std({ color: 0xffa31a, emissive: 0xff7a00, emissiveIntensity: 0.6, roughness: 0.3 }),
    white: std({ color: 0xf5f5f0, emissive: 0xfff6dc, emissiveIntensity: 0.4, roughness: 0.2 }),
    rubber: std({ color: 0x3a3a38, roughness: 0.95, metalness: 0.0 }),
  };
  const meshes = [];
  for (const k of Object.keys(parts)) {
    if (!parts[k].length) continue;
    const g = mergeGeometries(parts[k], false);
    parts[k].forEach((p) => p.dispose());
    g.computeBoundingSphere();
    meshes.push({ g, m: mats[k], key: k });
  }
  return { meshes, mats };
}

/**
 * 블록 트랜스포터 1대를 만든다. (x, groundY, z) 에 바닥을 두고 ry 만큼 돌린다. 앞쪽 = 로컬 +x.
 * 반환: { group, deckTopY } — deckTopY 는 월드 높이(적재물 받침을 올릴 기준)
 */
export function addBlockTransporter(parent, x, groundY, z, ry) {
  if (!TEMPLATE) TEMPLATE = buildTemplate();
  const grp = new THREE.Group();
  grp.name = 'BLOCK_TRANSPORTER';
  for (const { g, m, key } of TEMPLATE.meshes) {
    const mesh = new THREE.Mesh(g, m);
    const shadows = key !== 'glass' && key !== 'red' && key !== 'amber' && key !== 'white';
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    grp.add(mesh);
  }
  grp.position.set(x, groundY, z);
  grp.rotation.y = ry;
  grp.updateMatrix();
  grp.matrixAutoUpdate = false;
  parent.add(grp);
  return { group: grp, deckTopY: groundY + TRANSPORTER_SPEC.deckTop };
}

/** 밤에 등화 밝기 조절 (0 = 낮, 1 = 밤) */
export function setTransporterLamps(nightK) {
  if (!TEMPLATE) return;
  const { red, amber, white } = TEMPLATE.mats;
  red.emissiveIntensity = 0.5 + 1.5 * nightK;
  amber.emissiveIntensity = 0.6 + 1.8 * nightK;
  white.emissiveIntensity = 0.4 + 2.0 * nightK;
}
