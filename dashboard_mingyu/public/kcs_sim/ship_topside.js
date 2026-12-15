// ship_topside.js — LNG 운반선 상부 구조물(거주구·브리지·연돌·마스트·구명정)과 갑판(트렁크·돔·파이프랙·매니폴드·캣워크·계류·난간)
// ⚠ 추정 모델: KCS 공개 선형에는 거주구·갑판 의장 도면이 없음. 일반적인 17만 m³급 멤브레인형 LNG선 GA 비율을
//   hull_structure.json의 기관실(x 10–35.6 m)·화물창(x 38–206 m)·격벽 위치에 맞춰 배치. 로고·선명 없음.
// 독립 모듈: index.html의 선체·텍스처 코드는 건드리지 않음. GLB의 옛 상부 구조물 메시는 레이어로만 숨기고,
//   새 그룹을 그 메시의 자식으로 붙여 기존 '상부 구조물' 체크박스와 'LNG/컨테이너' 전환을 그대로 따름.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const VERSION = 'topside-v3';
const HIDE_LAYER = 31;

// ───────────────────────── 선체 기준 함수 (ship 로컬 좌표, x 선수 +, y 위, 갑판 y=19) ─────────────────────────
const MID = 115, D = 19.0;
const X = X_AP => X_AP - MID;                       // hull_structure.json의 선미수선 기준 x → 로컬 x
const TANKS = [[38, 72.8], [75.2, 116.8], [119.2, 160.8], [163.2, 206]].map(([a, b]) => [X(a), X(b)]);
const ER = [X(10), X(35.6)];                        // 기관실 (거주구가 그 위)
// 갑판 끝 반폭 (DECK_main 정점에서 뽑음)
const HW_T = [[74, 16.1], [76, 16.08], [78, 16.01], [80, 15.89], [82, 15.72], [84, 15.51], [86, 15.25], [88, 14.78], [90, 14.51], [92, 14.12], [94, 13.63], [96, 13.15], [98, 12.63], [100, 12.0], [102, 11.39], [104, 10.75], [106, 9.97], [108, 9.14], [110, 8.35], [112, 7.39], [114, 6.42], [116, 5.34], [118, 4.22], [120, 3.0], [122, 1.79], [123, 1.1]];
function hw(x) { if (x <= 74) return 16.1; for (let i = 0; i < HW_T.length - 1; i++) { const [a, p] = HW_T[i], [b, q] = HW_T[i + 1]; if (x <= b) return p + (q - p) * (x - a) / (b - a) } return 1.1 }
function deckY(x) { return x <= 61 ? D : x >= 74 ? 23.5 : D + (x - 61) * 4.5 / 13 }
const TRUNK = {x0: X(38) - 0.2, x1: 74, top: 23.5, wTop: 10.2, wBase: 13.1};
const trunkZ = y => TRUNK.wTop + (TRUNK.top - y) / (TRUNK.top - D) * (TRUNK.wBase - TRUNK.wTop);

// ───────────────────────── 재질: 실제 PBR 사진 텍스처(tex/pbr)를 월드 좌표 트라이플래너로 ─────────────────────────
const TL = new THREE.TextureLoader();
const req = () => window.KCS && window.KCS.req && window.KCS.req();
function pbrSet(n) { const L = u => { const t = TL.load(`tex/pbr/${n}/${u}_1k.jpg`, req); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t }; return {c: L('color'), h: L('height'), r: L('roughness')} }
let SETS = null;
const GLSL_NOISE = `float tsH(vec3 p){p=fract(p*0.3183099+.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float tsN(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(tsH(i),tsH(i+vec3(1,0,0)),f.x),mix(tsH(i+vec3(0,1,0)),tsH(i+vec3(1,1,0)),f.x),f.y),mix(mix(tsH(i+vec3(0,0,1)),tsH(i+vec3(1,0,1)),f.x),mix(tsH(i+vec3(0,1,1)),tsH(i+vec3(1,1,1)),f.x),f.y),f.z);}`;
// o: scale(1/m), col(사진색 섞임), rough(거칠기 변화), bump, desat, grime(세로면 얼룩), vary(큰 얼룩), grate(격자 그레이팅)
function tsMat(color, set, o = {}, extra = {}) {
  o = Object.assign({scale: 1 / 2.5, col: .25, rough: .45, bump: .0012, desat: 1, grime: 0, vary: .05, grate: 0, seam: 0, wear: 0, rust: 0}, o);
  const m = new THREE.MeshStandardMaterial(Object.assign({color, roughness: .55, metalness: .08}, extra));
  if (!set) return m;
  m.onBeforeCompile = sh => {
    const U = sh.uniforms; U.tC = {value: set.c}; U.tH = {value: set.h}; U.tR = {value: set.r}; U.tS = {value: o.scale};
    U.tA = {value: new THREE.Vector4(o.col, o.rough, o.bump, o.desat)}; U.tB = {value: new THREE.Vector4(o.grime, o.vary, o.grate, 0)}; U.tD = {value: new THREE.Vector4(o.seam, o.wear, o.rust, 0)};
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 tPW;varying vec3 tPN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\ntPW=(modelMatrix*vec4(transformed,1.0)).xyz;tPN=normalize(mat3(modelMatrix)*objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 tPW;varying vec3 tPN;uniform sampler2D tC;uniform sampler2D tH;uniform sampler2D tR;uniform float tS;uniform vec4 tA;uniform vec4 tB;uniform vec4 tD;float tHt=0.;float tSeam=0.;
${GLSL_NOISE}
vec3 tTri(sampler2D t,vec3 p,vec3 w){return texture2D(t,p.zy*tS).rgb*w.x+texture2D(t,p.xz*tS).rgb*w.y+texture2D(t,p.xy*tS).rgb*w.z;}
vec3 tW(){vec3 w=pow(abs(normalize(tPN)),vec3(4.0));return w/(w.x+w.y+w.z);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
 {vec3 w=tW();vec3 c=tTri(tC,tPW,w);float l=dot(c,vec3(.299,.587,.114));vec3 cd=mix(c,vec3(l),tA.w);
  diffuseColor.rgb*=mix(vec3(1.),cd/max(.08,l)*(.8+.4*l),tA.x);
  float v=tsN(tPW*.09)*.6+tsN(tPW*.31)*.4;diffuseColor.rgb*=1.-tB.y+2.*tB.y*v;
  vec3 nn=normalize(tPN);float vert=1.-abs(nn.y);
  float hu=abs(nn.x)>abs(nn.z)?tPW.z:tPW.x;               // 세로면의 가로 좌표
  if(tB.x>0.){float st=tsN(vec3(hu*2.2,tPW.y*.07,hu*.3))*.7+tsN(vec3(hu*6.,tPW.y*.25,1.))*.3;float rs=smoothstep(.5,.85,st)*vert;
   float fall=smoothstep(.0,1.,fract(tPW.y/2.8));        // 층 이음 아래로 흘러내린 자국
   diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.72,.64,.55),rs*tB.x*(.55+.45*fall));}
  if(tD.x>0.){float S=tD.x;bool vv=vert>.4;vec2 uv2=vv?vec2(hu,tPW.y):vec2(tPW.x,tPW.z);
   vec2 q=abs(fract(uv2/vec2(S,S*(vv?.62:3.6))+.5)-.5)*vec2(S,S*(vv?.62:3.6));
   float d=min(q.x,q.y);tSeam=1.-smoothstep(.012,.04,d);diffuseColor.rgb*=1.-tSeam*.32;}
  if(tD.y>0.&&nn.y>.6){float wn=tsN(tPW*.45)*.6+tsN(tPW*1.9)*.4;float wr=smoothstep(.52,.78,wn);
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.33)))*vec3(.82,.8,.74),wr*tD.y);
   float sc=smoothstep(.7,.95,tsN(vec3(tPW.x*.25,0.,tPW.z*3.)));diffuseColor.rgb*=1.-sc*tD.y*.25;}
  if(tD.z>0.){float rn=tsN(tPW*1.3)*.5+tsN(tPW*4.1)*.5;float rr2=smoothstep(.68,.86,rn)*(vert>.5?1.:.6);
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.24,.12),rr2*tD.z);}
  if(tB.z>0.){float gx=step(.72,fract(tPW.x*14.)),gz=step(.86,fract(tPW.z*3.3));diffuseColor.rgb*=1.-tB.z*max(gx*.55,gz*.35);}
  tHt=tTri(tH,tPW,w).r+tSeam*.6;}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
 {float rr=tTri(tR,tPW,tW()).r;roughnessFactor=clamp(roughnessFactor*mix(1.,.55+rr*.9,tA.y),.04,1.);}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
 {vec3 vp=-vViewPosition;vec3 dpx=dFdx(vp),dpy=dFdy(vp);float hx=dFdx(tHt*tA.z),hy=dFdy(tHt*tA.z);vec3 r1=cross(dpy,normal),r2=cross(normal,dpx);float det=dot(dpx,r1);vec3 g=sign(det)*(hx*r1+hy*r2);normal=normalize(abs(det)*normal-g);}`);
  };
  const key = 'ts|' + JSON.stringify(o); m.customProgramCacheKey = () => key;
  return m;
}
function makeMats() {
  SETS = {paint: pbrSet('painted_steel'), blast: pbrSet('blasted_steel'), primer: pbrSet('primer'), rust: pbrSet('rust')};
  const P = SETS.paint;
  return {
    house: tsMat(0xe1e2dd, P, {scale: 1 / 2.2, col: .55, rough: .7, bump: .0028, grime: 1.0, vary: .06, seam: 2.4, rust: .25}, {roughness: .5}),
    houseDeck: tsMat(0x9ea6a3, P, {scale: 1 / 2.0, col: .6, rough: .6, bump: .003, vary: .08, wear: .6, seam: 2.4}, {roughness: .8}),
    trim: tsMat(0xd9dbd8, P, {scale: 1 / 2, col: .5, grime: .8, rust: .25}, {roughness: .55}),
    frame: tsMat(0x3c454c, P, {col: .15}, {roughness: .45, metalness: .3}),
    glass: new THREE.MeshStandardMaterial({color: 0x3d5b70, roughness: .12, metalness: .55, envMapIntensity: 1.6, emissive: 0x0a141c}),
    funnel: tsMat(0xe0ddd5, P, {scale: 1 / 2.2, col: .5, rough: .7, bump: .0026, grime: 1.2, vary: .06, seam: 2.0, rust: .2}, {roughness: .5}),
    soot: tsMat(0x1c1e20, SETS.blast, {scale: 1 / 1.5, col: .3, bump: .0015}, {roughness: .7, metalness: .2}),
    mast: tsMat(0xf1f1ec, P, {scale: 1 / 1.5, col: .2}, {roughness: .5}),
    dark: tsMat(0x2b3034, P, {scale: 1 / 1.5, col: .2}, {roughness: .5, metalness: .3}),
    radar: new THREE.MeshStandardMaterial({color: 0xe9ecee, roughness: .35, metalness: .05}),
    boat: tsMat(0xf0651a, P, {scale: 1 / 1.2, col: .3, vary: .05, grime: .4}, {roughness: .35}),
    boatW: new THREE.MeshStandardMaterial({color: 0xf3f2ee, roughness: .4}),
    davit: tsMat(0xe4e4dd, P, {scale: 1 / 1.5, col: .45, grime: .9, rust: .3}, {roughness: .5}),
    wire: new THREE.MeshStandardMaterial({color: 0x3b3b3b, roughness: .5, metalness: .7}),
    mainDeck: tsMat(0x2c6345, P, {scale: 1 / 3, col: .7, rough: .7, bump: .0035, desat: .35, vary: .1, wear: .75, seam: 2.4, rust: .35}, {roughness: .78, side: THREE.DoubleSide}),
    deck: tsMat(0x2c6345, P, {scale: 1 / 3, col: .7, rough: .7, bump: .0035, desat: .35, vary: .1, wear: .7, seam: 2.4, rust: .3}, {roughness: .78, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}),
    walk: tsMat(0x4a8b5e, P, {scale: 1 / 3, col: .65, rough: .7, bump: .0035, desat: .35, vary: .08, wear: .8}, {roughness: .85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2}),
    line: tsMat(0xe2b52a, P, {scale: 1 / 3, col: .5, desat: .4, wear: .6}, {roughness: .7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}),
    trunkW: tsMat(0xdcdcd6, P, {scale: 1 / 2.5, col: .6, rough: .7, bump: .0035, grime: 1.1, vary: .07, seam: 2.4, rust: .3}, {roughness: .5}),
    pipe: tsMat(0xdadddd, P, {scale: 1 / 1.2, col: .4, rough: .6, bump: .002, grime: .6, vary: .05, rust: .2}, {roughness: .45, metalness: .1}),
    pipeV: tsMat(0xc9b98a, P, {scale: 1 / 1.2, col: .15}, {roughness: .45}),
    valve: tsMat(0xb81f1d, P, {scale: 1 / 1.0, col: .45, bump: .002, rust: .15}, {roughness: .4, metalness: .1}),
    rack: tsMat(0xe8e8e2, P, {scale: 1 / 1.5, col: .45, rough: .6, bump: .002, grime: .8, rust: .35}, {roughness: .5}),
    grate: tsMat(0x7f898c, SETS.blast, {scale: 1 / 1.2, col: .3, grate: .9, vary: .03}, {roughness: .6, metalness: .35}),
    rail: tsMat(0xefeee6, P, {scale: 1 / 1.2, col: .15}, {roughness: .45}),
    mach: tsMat(0x4d6e5e, P, {scale: 1 / 1.2, col: .5, rough: .6, bump: .002, grime: .7, rust: .3}, {roughness: .45}),
    drum: tsMat(0x34393c, SETS.blast, {scale: 1 / 1.0, col: .35}, {roughness: .55, metalness: .4}),
    rope: new THREE.MeshStandardMaterial({color: 0xc9b07a, roughness: .9}),
    bitt: tsMat(0x2d3032, SETS.blast, {scale: 1 / 1.0, col: .6, bump: .003, rust: .5}, {roughness: .6, metalness: .3}),
    crane: tsMat(0xe8e6de, P, {scale: 1 / 1.5, col: .45, grime: .9, rust: .25}, {roughness: .5}),
    craneY: tsMat(0xe4b419, P, {scale: 1 / 1.2, col: .2}, {roughness: .45}),
    louver: tsMat(0x5a6266, P, {scale: 1 / 1.0, col: .2, grate: .6}, {roughness: .5, metalness: .3}),
  };
}

// ───────────────────────── 지오메트리 수집기 (재질별로 모아서 한 번에 합침) ─────────────────────────
const BUCKET = {};
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function put(mat, g, m4) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (m4) g.applyMatrix4(m4);
  (BUCKET[mat] || (BUCKET[mat] = [])).push(g);
}
const box = (mat, cx, cy, cz, sx, sy, sz, ry = 0, rx = 0, rz = 0) => put(mat, new THREE.BoxGeometry(sx, sy, sz), _m.compose(_v.set(cx, cy, cz), _q.setFromEuler(new THREE.Euler(rx, ry, rz)), _s.set(1, 1, 1)));
// 아래 면 기준 상자 (y0 ~ y1)
const blk = (mat, x0, x1, y0, y1, z0, z1) => box(mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
function tube(mat, a, b, r, seg = 8, cap = false) {
  const d = _v.subVectors(b, a), L = d.length(); if (L < 1e-4) return;
  const g = new THREE.CylinderGeometry(r, r, L, seg, 1, !cap);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, d.clone().normalize());
  put(mat, g, new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(.5), q, _s.set(1, 1, 1)));
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function cylY(mat, x, y0, z, r, h, seg = 16, rTop) { put(mat, new THREE.CylinderGeometry(rTop ?? r, r, h, seg), _m.compose(_v.set(x, y0 + h / 2, z), _q.identity(), _s.set(1, 1, 1))) }
function cylX(mat, x0, x1, y, z, r, seg = 16) { tube(mat, V(x0, y, z), V(x1, y, z), r, seg, true) }
function cylZ(mat, x, y, z0, z1, r, seg = 16) { tube(mat, V(x, y, z0), V(x, y, z1), r, seg, true) }

// 난간: 기둥 1.5 m 간격, 손잡이 1.0 m + 중간대 0.5 m (SOLAS 일반 높이)
function railing(pts, {mat = 'rail', h = 1.0, step = 1.5, closed = false} = {}) {
  const P = closed ? [...pts, pts[0]] : pts; let acc = step;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], L = a.distanceTo(b);
    for (const k of [h, h * .5]) tube(mat, V(a.x, a.y + k, a.z), V(b.x, b.y + k, b.z), k === h ? .03 : .022, 6);
    if (i === 0) tube(mat, a, V(a.x, a.y + h, a.z), .028, 6);
    while (acc <= L) { const p = a.clone().lerp(b, acc / L); tube(mat, p, V(p.x, p.y + h, p.z), .025, 6); acc += step }
    acc -= L;
  }
  const e = P[P.length - 1]; tube(mat, e, V(e.x, e.y + h, e.z), .028, 6);
}
const rectPts = (x0, x1, z0, z1, y) => [V(x0, y, z0), V(x1, y, z0), V(x1, y, z1), V(x0, y, z1)];

// ═════════════════════════ 1. 거주구 (데크하우스) ═════════════════════════
// 층고 2.8 m. 아래 두 층은 넓고(구명정 갑판), 위로 갈수록 좁아짐. 앞면(+x)이 화물구역 쪽.
const TH = 2.8;
const TIERS = [ // [x 뒤, x 앞, 반폭]
  [-112.0, -88.0, 14.5],   // 0 Upper deck
  [-111.0, -88.6, 11.6],   // 1 A deck (구명정 갑판 위층)
  [-104.4, -89.0, 11.6],   // 2 B
  [-103.6, -89.2, 11.0],   // 3 C
  [-102.6, -89.6, 10.5],   // 4 D
  [-101.6, -90.0, 10.0],   // 5 E (선장실)
];
const BRIDGE = {x0: -100.0, x1: -90.4, hw: 10.0, y0: D + TH * 6, h: 3.2};   // 항해 선교
const WING = {x0: -95.6, x1: -90.4, hw: 16.75};
const yOf = i => D + TH * i;

function windowsOnFace(axis, fixed, from, to, y, {w = 1.1, h = 1.15, gap = 2.3, sgn = 1, margin = 1.4, skip = () => false} = {}) {
  const L = to - from - 2 * margin; if (L < w) return;
  const n = Math.max(1, Math.floor(L / gap) + 1), st = n > 1 ? L / (n - 1) : 0;
  for (let k = 0; k < n; k++) {
    const t = from + margin + (n > 1 ? st * k : L / 2);
    if (skip(t)) continue;
    if (axis === 'x') { // 앞/뒤 면: x = fixed, 창은 z를 따라
      box('frame', fixed + sgn * .03, y, t, .08, h + .2, w + .2); box('glass', fixed + sgn * .08, y, t, .04, h, w);
      box('trim', fixed + sgn * .12, y - h / 2 - .14, t, .1, .06, w + .3);
    } else { // 옆면: z = fixed, 창은 x를 따라
      box('frame', t, y, fixed + sgn * .03, w + .2, h + .2, .08); box('glass', t, y, fixed + sgn * .08, w, h, .04);
      box('trim', t, y - h / 2 - .14, fixed + sgn * .12, w + .3, .06, .1);
    }
  }
}
function door(axis, fixed, t, y0, sgn) { // 수밀문 (회색 문짝 + 문틀)
  if (axis === 'z') { box('frame', t, y0 + 1.0, fixed + sgn * .04, 1.0, 2.0, .1); box('trim', t, y0 + 2.08, fixed + sgn * .1, 1.2, .12, .12) }
  else { box('frame', fixed + sgn * .04, y0 + 1.0, t, .1, 2.0, 1.0); box('trim', fixed + sgn * .1, y0 + 2.08, t, .12, .12, 1.2) }
}

function buildHouse() {
  TIERS.forEach(([x0, x1, w], i) => {
    const y0 = yOf(i), y1 = y0 + TH;
    blk('house', x0, x1, y0, y1 - .25, -w, w);
    // 층 바닥/지붕 슬래브: 0.25 m, 앞·옆으로 0.5 m 내밀어 갑판 통로가 됨
    const nx = TIERS[i + 1] || [BRIDGE.x0, BRIDGE.x1, BRIDGE.hw];
    blk('trim', x0 - .3, x1 + .5, y1 - .25, y1, -w - .5, w + .5);
    blk('houseDeck', x0 - .3, x1 + .5, y1, y1 + .02, -w - .5, w + .5);
    // 노출 갑판 가장자리에 난간
    const yy = y1 + .02;
    if (x1 + .5 - nx[1] > .8) railing([V(x1 + .45, yy, -w - .45), V(x1 + .45, yy, w + .45)]);
    if (w + .5 - nx[2] > .8) for (const s of [-1, 1]) railing([V(x0 - .25, yy, s * (w + .45)), V(x1 + .45, yy, s * (w + .45))]);
    if (nx[0] - (x0 - .3) > .8) railing([V(x0 - .25, yy, -w - .45), V(x0 - .25, yy, w + .45)]);
    // 창문: 앞면, 옆면, 뒷면(일부)
    const wy = y0 + 1.45;
    windowsOnFace('x', x1, -w, w, wy, {sgn: 1, gap: i === 0 ? 3.0 : 2.4, margin: 1.3});
    for (const s of [-1, 1]) windowsOnFace('z', s * w, x0, x1, wy, {sgn: s, gap: 2.6, margin: 2.4, skip: t => t < x0 + 4.4 && i < 2});
    if (i >= 2) windowsOnFace('x', x0, -w, w, wy, {sgn: -1, gap: 3.0, margin: 1.6, skip: t => Math.abs(t) < 4.2});
    for (const s of [-1, 1]) door('z', s * w, x0 + 2.4, y0, s);
    if (i === 0) for (const s of [-1, 1]) door('x', x1, s * 4.5, y0, 1);
  });
  // 항해 선교: 앞면 경사 유리 띠(연속창), 차양
  const {x0, x1, hw: w, y0, h} = BRIDGE, y1 = y0 + h;
  blk('house', x0, x1 - .6, y0, y1, -w, w);
  blk('house', x1 - .6, x1, y0, y0 + 1.05, -w, w);          // 창 아래 벽
  blk('house', x1 - .6, x1, y1 - .45, y1, -w, w);           // 창 위 벽
  const panes = 13;
  for (let k = 0; k < panes; k++) {
    const z = -w + .5 + (2 * w - 1) * (k + .5) / panes;
    box('glass', x1 - .25, y0 + 1.05 + (h - 1.5) / 2, z, .05, h - 1.55, (2 * w - 1) / panes - .12, 0, 0, -.18);
    box('frame', x1 - .25, y0 + 1.05 + (h - 1.5) / 2, z + (2 * w - 1) / panes / 2, .14, h - 1.5, .12, 0, 0, -.18);
  }
  // 브리지 옆·뒤 창
  for (const s of [-1, 1]) windowsOnFace('z', s * w, x0, x1 - .6, y0 + 1.75, {sgn: s, w: 1.3, h: 1.4, gap: 1.9, margin: 1.2});
  windowsOnFace('x', x0, -w, w, y0 + 1.75, {sgn: -1, w: 1.2, h: 1.2, gap: 2.4, margin: 1.5, skip: t => Math.abs(t) < 3});
  blk('trim', x0 - .3, x1 + 1.1, y1, y1 + .3, -w - .4, w + .4);       // 나침갑판(compass deck) + 앞 차양
  blk('houseDeck', x0 - .3, x1 + 1.1, y1 + .3, y1 + .32, -w - .4, w + .4);
  railing(rectPts(x0 - .25, x1 + 1.05, -w - .35, w + .35, y1 + .32), {closed: true});
  // 브리지 윙: 측면 끝까지 뻗은 개방형 윙 + 끝단 조타 콘솔·불워크
  for (const s of [-1, 1]) {
    const zi = s * w, zo = s * WING.hw;
    blk('trim', WING.x0, WING.x1 + .3, y0 - .3, y0, Math.min(zi, zo), Math.max(zi, zo));
    blk('houseDeck', WING.x0, WING.x1 + .3, y0, y0 + .02, Math.min(zi, zo), Math.max(zi, zo));
    blk('house', WING.x0, WING.x1 + .3, y0, y0 + 1.15, zo - s * .12, zo);                 // 끝 불워크
    blk('house', WING.x1 + .18, WING.x1 + .3, y0, y0 + 1.15, Math.min(zi, zo), Math.max(zi, zo)); // 앞 불워크
    blk('trim', WING.x0, WING.x1 + .3, y0 + 1.15, y0 + 1.22, Math.min(zi, zo) , Math.max(zi, zo));
    blk('house', WING.x0, WING.x0 + .12, y0, y0 + 1.1, Math.min(zi, zo), Math.max(zi, zo));
    blk('frame', WING.x1 - 1.4, WING.x1 - .4, y0, y0 + 1.1, zo - s * 1.6, zo - s * .7);   // 윙 콘솔
    // 아래 받침 브래킷 (삼각 니)
    for (const xx of [WING.x0 + .4, WING.x1 - .2]) for (let k = 0; k < 3; k++) {
      const zz = s * (w + 1.6 + k * 1.75);
      tube('trim', V(xx, y0 - .3, zz), V(xx, y0 - 2.2, s * (w + .05)), .09, 6);
    }
    // 측면 날개 위 노출 계단: 브리지 → 아래층
  }
  // 외부 계단 (뒷면, 층마다 지그재그)
  for (let i = 1; i < TIERS.length; i++) {
    const [xa] = TIERS[i], ya = yOf(i), s = i % 2 ? 1 : -1, z = s * 6.2;
    const x0s = xa - .4, x1s = xa - 3.6 + (i >= 2 ? 0 : 0);
    if (TIERS[i - 1][0] > x1s - .5) continue;     // 아래층 슬래브가 충분히 뒤로 있어야 함
    const a = V(x0s, ya + TH, z), b = V(x1s, ya, z);
    for (const dz of [-.5, .5]) tube('rail', V(a.x, a.y, z + dz), V(b.x, b.y, z + dz), .05, 6);
    const n = 13; for (let k = 0; k < n; k++) { const p = a.clone().lerp(b, (k + .5) / n); box('grate', p.x, p.y, z, .26, .04, 1.0) }
    for (const dz of [-.55, .55]) tube('rail', V(a.x, a.y + 1, z + dz), V(b.x, b.y + 1, z + dz), .025, 6);
  }
  // 하우스 앞 기둥형 환기구·통풍통
  for (const s of [-1, 1]) { cylY('house', -88.6 + .8, yOf(2), s * 8.4, .45, 1.6, 12); box('frame', -88.6 + .8, yOf(2) + 1.75, s * 8.4, 1.1, .3, 1.1) }
}

// ═════════════════════════ 2. 연돌 (펀넬) ═════════════════════════
function stadium(Lx, Wz, r) {
  const s = new THREE.Shape(), hx = Lx / 2, hz = Wz / 2;
  s.moveTo(-hx + r, -hz); s.lineTo(hx - r, -hz); s.absarc(hx - r, -hz + r, r, -Math.PI / 2, 0); s.lineTo(hx, hz - r); s.absarc(hx - r, hz - r, r, 0, Math.PI / 2);
  s.lineTo(-hx + r, hz); s.absarc(-hx + r, hz - r, r, Math.PI / 2, Math.PI); s.lineTo(-hx, -hz + r); s.absarc(-hx + r, -hz + r, r, Math.PI, Math.PI * 1.5); return s;
}
function extrudeUp(mat, shape, x, y0, z, h, rake = 0, taper = 1) {
  const g = new THREE.ExtrudeGeometry(shape, {depth: h, bevelEnabled: false, curveSegments: 10});
  g.rotateX(-Math.PI / 2);   // shape (x, y) → (x, -z), 높이 +y
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) / h, k = 1 + (taper - 1) * t; p.setX(i, p.getX(i) * k - rake * p.getY(i)); p.setZ(i, p.getZ(i) * k) }
  g.computeVertexNormals(); g.translate(x, y0, z); put(mat, g);
}
function buildFunnel() {
  const x = -107.6, y0 = yOf(2), h = 19.4, rake = .09, L = 7.2, W = 5.6;
  extrudeUp('funnel', stadium(L, W, 2.2), x, y0, 0, h - 1.9, rake, .9);
  const k = .9 + (1 - .9) * 0;  // 위쪽 검은 띠
  const topX = x - rake * (h - 1.9);
  extrudeUp('soot', stadium(L * .903, W * .903, 2.0), topX, y0 + h - 1.9, 0, 1.9, rake, .98);
  // 배기관 (주기관 1, 발전기 2, 보일러 1)
  const ty = y0 + h, tx = x - rake * h;
  [[.0, -.9, .62], [-1.4, 1.1, .38], [.9, 1.1, .38], [-1.4, -1.6, .3]].forEach(([dx, dz, r]) => {
    tube('soot', V(tx + dx + .12, ty - 1.2, dz), V(tx + dx - .05, ty + 1.7, dz), r, 14, true);
    tube('dark', V(tx + dx - .04, ty + 1.45, dz), V(tx + dx - .06, ty + 1.75, dz), r + .07, 14, true);
  });
  // 상부 작업대 + 난간, 기적(혼), 사다리
  blk('grate', tx - 2.6, tx + 2.6, ty - .05, ty + .05, -2.0, 2.0);
  railing(rectPts(tx - 2.6, tx + 2.6, -2.0, 2.0, ty + .05), {closed: true, h: .9});
  cylX('dark', x + 2.8, x + 3.8, y0 + 12, 0, .18, 10);
  for (let k2 = 0; k2 < 30; k2++) box('rail', x + L / 2 * .93 + .1 - rake * (k2 * .5), y0 + 2 + k2 * .5, 2.1, .05, .04, .45);
  // 연돌 옆 환기 루버
  for (const s of [-1, 1]) for (let r = 0; r < 3; r++) box('louver', x + .4 - rake * (4 + r * 1.2), y0 + 4 + r * 1.2, s * W / 2 * .97, 3.0, .7, .08);
}

// ═════════════════════════ 3. 마스트·레이더·안테나 ═════════════════════════
function buildMast() {
  const yb = BRIDGE.y0 + BRIDGE.h + .32, mx = -94.0;
  // 상자형 레이더 마스트 (아래 넓고 위로 가늘어짐)
  put('mast', (() => { const g = new THREE.CylinderGeometry(.42, .62, 8.6, 4, 1); g.rotateY(Math.PI / 4); g.translate(mx, yb + 4.3, 0); return g })());
  // 야드암, 신호등, 기적 받침
  blk('mast', mx - .15, mx + .15, yb + 7.0, yb + 7.25, -4.2, 4.2);
  for (const s of [-1, 1]) { tube('mast', V(mx, yb + 5.2, 0), V(mx, yb + 7.0, s * 3.2), .07, 6); box('valve', mx + .2, yb + 7.4, s * 4.0, .25, .25, .25); tube('dark', V(mx, yb + 7.25, s * 3.6), V(mx, yb + 10.5, s * 3.6), .03, 5) }
  tube('mast', V(mx, yb + 8.6, 0), V(mx, yb + 11.4, 0), .08, 8); box('boatW', mx, yb + 11.5, 0, .25, .3, .25);
  // 레이더 플랫폼 (마스트 앞) + X-band 스캐너
  blk('grate', mx + .4, mx + 3.0, yb + 4.6, yb + 4.75, -1.4, 1.4); railing(rectPts(mx + .45, mx + 2.95, -1.35, 1.35, yb + 4.75), {closed: true, h: .9});
  tube('mast', V(mx + 2.9, yb + 4.6, 0), V(mx + .6, yb + 1.8, 0), .1, 6);
  cylY('dark', mx + 1.7, yb + 4.75, 0, .32, .6, 12); box('radar', mx + 1.7, yb + 5.5, 0, .38, .32, 4.0);
  // S-band 스캐너 (나침갑판 뒤쪽 받침대)
  blk('mast', -98.4, -97.4, yb, yb + 1.8, -.5, .5); cylY('dark', -97.9, yb + 1.8, 0, .36, .55, 12); box('radar', -97.9, yb + 2.55, 0, .45, .38, 4.2);
  // 위성 통신 레이돔 (흰 구), GPS·VHF 안테나
  for (const s of [-1, 1]) {
    cylY('mast', -99.0, yb, s * 6.8, .16, 1.6, 10); put('radar', (() => { const g = new THREE.SphereGeometry(.85, 20, 14); g.translate(-99.0, yb + 2.35, s * 6.8); return g })());
    for (let k = 0; k < 3; k++) tube('dark', V(-92 + k * .9, yb, s * (8.6 - k * .3)), V(-92 + k * .9, yb + 3.2 + k * .5, s * (8.6 - k * .3)), .025, 5);
    put('radar', (() => { const g = new THREE.SphereGeometry(.18, 12, 8); g.translate(-96.5, yb + 1.25, s * 3.5); return g })()); cylY('dark', -96.5, yb, s * 3.5, .05, 1.1, 6);
  }
  // 브리지 앞 탐조등·혼
  for (const s of [-1, 1]) { cylY('dark', BRIDGE.x1 + .5, BRIDGE.y0 + BRIDGE.h + .32, s * 4.5, .08, .8, 8); cylX('dark', BRIDGE.x1 + .25, BRIDGE.x1 + .75, BRIDGE.y0 + BRIDGE.h + 1.2, s * 4.5, .2, 10) }
}

// ═════════════════════════ 4. 구명정·대빗 ═════════════════════════
function lifeboat(cx, by, cz, L = 8.5, B = 3.0, open = false) {
  const H = open ? 1.1 : 2.9;
  // 선체: 아래 둥근 캡슐 반쪽
  const hull = new THREE.CapsuleGeometry(B / 2, L - B, 6, 18); hull.rotateZ(Math.PI / 2); hull.scale(1, (open ? 1.1 : 1.25) / (B / 2), 1);
  const p = hull.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, open ? 0 : p.getY(i) * .25);
  hull.computeVertexNormals(); hull.translate(cx, by + (open ? 1.1 : 1.25), cz); put('boat', hull);
  // 흰 방현 띠
  put('boatW', (() => { const g = new THREE.CapsuleGeometry(B / 2 + .05, L - B, 4, 18); g.rotateZ(Math.PI / 2); g.scale(1, .12 / (B / 2 + .05), 1); g.translate(cx, by + (open ? 1.05 : 1.3), cz); return g })());
  if (open) { blk('boatW', cx - L / 2 + .9, cx - L / 2 + 1.5, by + .6, by + 1.3, cz - .5, cz + .5); return }
  // 덮개(캐노피): 위쪽 둥근 지붕
  const top = new THREE.CapsuleGeometry(B / 2 - .1, L - B - .2, 6, 18); top.rotateZ(Math.PI / 2); top.scale(1, 1.15 / (B / 2 - .1), 1);
  const q = top.attributes.position; for (let i = 0; i < q.count; i++) if (q.getY(i) < 0) q.setY(i, 0);
  top.computeVertexNormals(); top.translate(cx, by + 1.35, cz); put('boat', top);
  // 조타석 돔, 창, 해치
  blk('boat', cx - L / 2 + 1.4, cx - L / 2 + 2.7, by + 2.3, by + 3.0, cz - .7, cz + .7);
  for (const s of [-1, 1]) { box('glass', cx - L / 2 + 2.05, by + 2.72, cz + s * .71, .9, .28, .03); for (let k = 0; k < 4; k++) box('glass', cx - L / 2 + 3.2 + k * 1.15, by + 1.85, cz + s * (B / 2 - .12), .55, .3, .05, 0, s * .4, 0) }
  box('boatW', cx + .8, by + 2.52, cz, 1.6, .06, .8);
}
function davitPair(cx, L, cz, s, by, deckY0) {
  // 중력식 대빗: 갑판 위 경사 레일(트랙) + 위로 들린 팔(암) + 위 끝 도르래, 와이어 폴, 보트 윈치
  const zi = s * (Math.abs(cz) - 2.0), zt = cz + s * .1, top = by + 4.3;
  for (const dx of [-L / 2 + 1.0, L / 2 - 1.0]) {
    const x = cx + dx;
    tube('davit', V(x, deckY0 + .1, zi - s * .6), V(x, deckY0 + 3.4, zi + s * .5), .2, 4, true);        // 트랙 프레임(경사)
    tube('davit', V(x, deckY0 + .1, zi + s * .9), V(x, deckY0 + 3.4, zi + s * .5), .16, 4, true);       // 앞 다리
    tube('davit', V(x, deckY0 + 3.4, zi + s * .5), V(x, top, zt), .2, 4, true);                          // 암
    tube('davit', V(x, deckY0 + 1.6, zi), V(x, top - .6, zt - s * .5), .12, 4, true);                    // 암 보강
    cylX('dark', x - .2, x + .2, top, zt, .22, 12);                                                     // 도르래
    tube('wire', V(x, top - .1, zt), V(x, by + 2.9, cz), .025, 4);                                       // 폴
    box('dark', x, by + 2.85, cz, .3, .2, .3);
    blk('dark', x - .45, x + .45, deckY0, deckY0 + .18, zi - s * .9, zi + s * 1.1);                     // 받침판
  }
  tube('wire', V(cx - L / 2 + 1.0, top + .25, zt), V(cx + L / 2 - 1.0, top + .25, zt), .03, 4);         // 스팬 와이어
  box('mach', cx, deckY0 + .5, s * (Math.abs(cz) - 2.6), 1.2, 1.0, .8);                                   // 대빗 윈치
  cylZ('drum', cx, deckY0 + .6, s * (Math.abs(cz) - 2.2), s * (Math.abs(cz) - 1.8), .3, 12);
}
function buildBoats() {
  const by = yOf(1) + .45;      // A 갑판 위 (Upper deck 지붕)
  for (const s of [-1, 1]) {
    const cz = s * 13.3, cx = -98.0;
    lifeboat(cx, by, cz);
    davitPair(cx, 8.5, cz, s, by, yOf(1));
    for (const dx of [-2.2, 2.2]) blk('dark', cx + dx - .15, cx + dx + .15, yOf(1), by + .4, cz - 1.0, cz + 1.0);   // 크래들
  }
  // 구조정 (좌현 뒤, 1팔 대빗)
  const rx = -108.0, rz = -13.4;
  lifeboat(rx, yOf(1) + .5, rz, 6.0, 2.4, true);
  tube('davit', V(rx + 3.6, yOf(1), -11.9), V(rx + 3.6, yOf(1) + 4.6, -12.2), .2, 8, true);
  tube('davit', V(rx + 3.6, yOf(1) + 4.6, -12.2), V(rx, yOf(1) + 5.2, rz), .15, 8, true);
  tube('wire', V(rx, yOf(1) + 5.1, rz), V(rx, yOf(1) + 1.6, rz), .025, 4);
}

// ═════════════════════════ 5. 갑판 (도장·통로 라인) ═════════════════════════
// 실제 주갑판(DECK_main) 윗면 높이: 갑판에 캠버·시어가 있어서 deckY(평평)만 쓰면 통로 띠가 갑판 속에 묻혀 깜빡였다(z-fighting).
// build()에서 DECK_ROOF를 채우면 strip이 1 m 간격으로 실제 갑판 높이를 따라간다. 못 찾으면 deckY로 돌아간다.
let DECK_ROOF = null;
function deckTop(x, z) {
  if (DECK_ROOF) { const h = DECK_ROOF(x, z); if (h !== null) return h }
  return deckY(x);
}
function strip(mat, x0, x1, z0, z1, y = .02) {  // 갑판 위 얇은 띠 (현호·캠버 따라 높이 맞춤)
  const n = Math.max(1, Math.ceil(x1 - x0)), zs = Math.abs(z1 - z0) > .5 ? [z0, (z0 + z1) / 2, z1] : [z0, z1], m = zs.length, pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; for (const z of zs) { pos.push(x, deckTop(x, z) + y, z); uv.push(0, 0) } }
  for (let i = 0; i < n; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, a + 1, b + 1, b) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals(); if (g.attributes.normal.getY(0) < 0) { g.setIndex(idx.map((v, k) => k % 3 === 1 ? idx[k + 1] : k % 3 === 2 ? idx[k - 1] : v)); g.computeVertexNormals() } put(mat, g);
}
function flatStrip(mat, x0, x1, z0, z1, y) { const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, y, (z0 + z1) / 2); put(mat, g) }
function walkway(x0, x1, z0, z1, flatY) {   // 밝은 녹색 통로 + 노란 경계선 (폭 0.1 m)
  const f = flatY === undefined ? (m, a, b, c, d, dy) => strip(m, a, b, c, d, dy) : (m, a, b, c, d, dy) => flatStrip(m, a, b, c, d, flatY + dy);
  f('walk', x0, x1, z0, z1, .03);
  f('line', x0, x1, z0, z0 + .1, .045); f('line', x0, x1, z1 - .1, z1, .045);
}
function buildDeckMarks() {
  // 주갑판 옆 통로 (트렁크 경사면 ~ 현측 난간 사이)
  for (const s of [-1, 1]) {
    const a = s * 13.55, b = s * 15.55; walkway(-86.5, 60.5, Math.min(a, b), Math.max(a, b));
  }
  // 거주구 앞 가로 통로, 선미 계류 갑판 둘레
  walkway(-87.6, -86.0, -15.6, 15.6);
  walkway(-120.4, -112.6, -15.6, -14.0); walkway(-120.4, -112.6, 14.0, 15.6);
  // 트렁크 갑판 위 통로 (파이프랙 양옆)
  walkway(TRUNK.x0 + 1, 72, -9.4, -7.6, TRUNK.top); walkway(TRUNK.x0 + 1, 72, 7.6, 9.4, TRUNK.top);
}

// ═════════════════════════ 6. 트렁크 데크 + 화물 돔 ═════════════════════════
function buildTrunk() {
  const {x0, x1, top} = TRUNK; const n = Math.ceil((x1 - x0) / 1.0);
  const side = [], tops = [];
  for (const s of [-1, 1]) {
    const pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, yb = Math.min(deckY(x), top - .02);
      pos.push(x, top, s * TRUNK.wTop, x, yb - .05, s * trunkZ(yb));
    }
    for (let i = 0; i < n; i++) { const a = 2 * i; s > 0 ? idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) : idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    put('trunkW', g);
    // 경사면 위 가장자리 코밍 띠, 아래 굽도리
    blk('trim', x0, x1, top - .18, top + .06, s > 0 ? TRUNK.wTop - .05 : -TRUNK.wTop - .12, s > 0 ? TRUNK.wTop + .12 : -TRUNK.wTop + .05);
  }
  // 상부 갑판 (녹색), 뒤끝 벽
  flatStrip('deck', x0, x1 + 1.5, -TRUNK.wTop - .1, TRUNK.wTop + .1, top);
  put('trunkW', (() => { const s = new THREE.Shape(); s.moveTo(-TRUNK.wBase, D); s.lineTo(TRUNK.wBase, D); s.lineTo(TRUNK.wTop, top); s.lineTo(-TRUNK.wTop, top); s.closePath();
    const g = new THREE.ShapeGeometry(s); g.rotateY(-Math.PI / 2); g.translate(x0, 0, 0); return g })());
  // 화물창 경계(코퍼댐)마다 경사면 보강 띠 + 탱크 사이 표시
  for (let i = 0; i < TANKS.length - 1; i++) {
    const xc = (TANKS[i][1] + TANKS[i + 1][0]) / 2;
    for (const s of [-1, 1]) { const g = new THREE.BufferGeometry(); const y0 = D;
      const P = [xc - 1.2, top + .01, s * (TRUNK.wTop + .03), xc + 1.2, top + .01, s * (TRUNK.wTop + .03), xc - 1.2, y0, s * (trunkZ(y0) + .03), xc + 1.2, y0, s * (trunkZ(y0) + .03)];
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(s > 0 ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2]); g.computeVertexNormals(); put('trim', g) }
    blk('trim', xc - 1.2, xc + 1.2, top, top + .05, -TRUNK.wTop, TRUNK.wTop);
  }
  // 트렁크 경사면을 오르는 사다리·계단 (탱크마다 한 쌍)
  TANKS.forEach(([a, b], i) => { if (b > 70) b = 70; for (const s of [-1, 1]) { const x = a + 6 + (s > 0 ? 0 : 3);
    const p0 = V(x, D, s * (TRUNK.wBase + .6)), p1 = V(x + 4.2, top, s * (TRUNK.wTop + .6));
    for (const dz of [-.45, .45]) tube('rail', V(p0.x, p0.y, p0.z + dz), V(p1.x, p1.y, p1.z + dz), .05, 6);
    for (let k = 0; k < 14; k++) { const p = p0.clone().lerp(p1, (k + .5) / 14); box('grate', p.x, p.y, p.z, .25, .04, .9) }
    for (const dz of [-.5, .5]) tube('rail', V(p0.x, p0.y + 1, p0.z + dz), V(p1.x, p1.y + 1, p1.z + dz), .025, 6);
  } });
}
// 액체 돔 (탱크 뒤쪽, 펌프 타워 위) / 가스 돔 (탱크 앞쪽), 벤트 마스트
const DOME_Z = 2.6;
function liquidDome(x) {
  const y = TRUNK.top;
  put('trunkW', (() => { const g = new THREE.CylinderGeometry(2.4, 2.6, 1.2, 8); g.rotateY(Math.PI / 8); g.translate(x, y + .6, DOME_Z); return g })());
  put('rack', (() => { const g = new THREE.CylinderGeometry(2.25, 2.4, .5, 8); g.rotateY(Math.PI / 8); g.translate(x, y + 1.45, DOME_Z); return g })());
  blk('grate', x - 3.2, x + 3.2, y + 2.6, y + 2.7, DOME_Z - 3.0, DOME_Z + 3.0);
  railing(rectPts(x - 3.15, x + 3.15, DOME_Z - 2.95, DOME_Z + 2.95, y + 2.7), {closed: true, h: 1.0});
  for (const dx of [-2.9, 2.9]) for (const dz of [-2.7, 2.7]) tube('rack', V(x + dx, y, DOME_Z + dz), V(x + dx, y + 2.6, DOME_Z + dz), .09, 6);
  // 펌프 배출관 3개 (흰 관 + 빨간 밸브) → 파이프랙으로
  [-1.2, 0, 1.2].forEach((dx, k) => {
    tube('pipe', V(x + dx, y + 1.7, DOME_Z - .4), V(x + dx, y + 2.2, DOME_Z - .4), .22, 12, true);
    tube('pipe', V(x + dx, y + 2.2, DOME_Z - .4), V(x + dx, y + 2.2, RACK.z1 - .1), .2, 12, true);
    box('valve', x + dx, y + 2.2, DOME_Z - 1.4, .55, .62, .55); cylY('valve', x + dx, y + 2.5, DOME_Z - 1.4, .05, .5, 6); cylZ('valve', x + dx, y + 3.0, DOME_Z - 1.75, DOME_Z - 1.05, .05, 6);
  });
  cylY('pipe', x, y + 1.7, DOME_Z + 1.2, .3, 1.3, 12); box('valve', x, y + 3.1, DOME_Z + 1.2, .6, .3, .6);
}
function gasDome(x) {
  const y = TRUNK.top;
  cylY('trunkW', x, y, DOME_Z, 1.5, 1.4, 24); cylY('rack', x, y + 1.4, DOME_Z, 1.55, .18, 24);
  tube('pipeV', V(x, y + 1.58, DOME_Z), V(x, y + 2.4, DOME_Z), .4, 14, true);
  tube('pipeV', V(x, y + 2.4, DOME_Z), V(x, y + 2.4, RACK.z1 - .1), .38, 14, true);
  box('valve', x, y + 2.4, DOME_Z - 1.2, .9, .95, .9);
  // 벤트 마스트 (탱크 안전밸브 배출, 높이 약 14 m)
  const vx = x - 2.5, vz = 6.6;
  cylY('pipe', vx, y, vz, .42, 14.5, 16); cylY('dark', vx, y + 14.5, vz, .48, .35, 16);
  tube('pipe', V(x, y + 1.0, DOME_Z + 1.4), V(vx, y + 1.0, vz - .4), .22, 10, true);
  blk('grate', vx - 1.2, vx + 1.2, y + 7.0, y + 7.1, vz - 1.2, vz + 1.2); railing(rectPts(vx - 1.15, vx + 1.15, vz - 1.15, vz + 1.15, y + 7.1), {closed: true, h: .9});
  for (let k = 0; k < 24; k++) box('rail', vx - .6, y + .3 * k + .2, vz - .52, .04, .04, .4);
  for (const dz of [-.72, -.32]) tube('rail', V(vx - .6, y, vz + dz), V(vx - .6, y + 7.1, vz + dz), .03, 5);
  // 탱크 압력 계기함, 작은 밸브
  box('frame', x + 1.9, y + .7, DOME_Z + 1.2, .5, 1.4, .4);
}
function buildDomes() {
  TANKS.forEach(([a, b]) => { liquidDome(a + 5.2); gasDome(Math.min(b, 70) - 6.5) });
}

// ═════════════════════════ 7. 파이프랙 · 캣워크 · 매니폴드 ═════════════════════════
const RACK = {z0: -5.6, z1: -1.4, x0: TRUNK.x0 + 1.5, x1: 71.0, h: 2.6};
function buildRack() {
  const y = TRUNK.top, {z0, z1, x0, x1, h} = RACK;
  // 포털 프레임 6 m 간격
  for (let x = x0; x <= x1 + .01; x += 6) {
    for (const z of [z0, z1]) blk('rack', x - .14, x + .14, y, y + h, z - .14, z + .14);
    blk('rack', x - .16, x + .16, y + h - .3, y + h, z0 - .2, z1 + .2);
    blk('rack', x - .12, x + .12, y + 1.15, y + 1.35, z0, z1);
    blk('rack', x - .3, x + .3, y, y + .06, z0 - .3, z0 + .3); blk('rack', x - .3, x + .3, y, y + .06, z1 - .3, z1 + .3);
  }
  for (const z of [z0, z1]) blk('rack', x0, x1, y + h - .25, y + h - .05, z - .1, z + .1);
  // 길이 방향 배관 (액체관·증기관·스프레이관·질소관·연료가스관)
  const lines = [ // [z, 높이, 반지름, 재질]
    [-4.9, 1.35 + .42, .4, 'pipe'], [-3.85, 1.35 + .42, .4, 'pipe'], [-2.8, 1.35 + .55, .55, 'pipeV'], [-1.95, 1.35 + .2, .17, 'pipe'],
    [-5.0, h + .22, .2, 'pipe'], [-4.4, h + .16, .13, 'pipeY' in {} ? 'pipe' : 'pipe'], [-2.1, h + .2, .18, 'pipe'],
    [-4.4, .55, .28, 'pipe'], [-2.6, .5, .22, 'pipe'],
  ];
  for (const [z, yy, r, m] of lines) {
    cylX(m, x0 - 1.5, x1, y + yy, z, r, 14);
    for (let x = x0 + 18; x < x1; x += 30) {     // 신축 이음 (루프 대신 벨로즈 표시)
      cylX('dark', x - .25, x + .25, y + yy, z, r + .05, 14);
    }
    for (let x = x0 + 3; x < x1; x += 12) cylX('pipe', x - .06, x + .06, y + yy, z, r + .07, 14);   // 플랜지
  }
  // 캣워크: 랙 위 1.2 m 그레이팅 통로 + 양쪽 난간
  const cw = y + h + .55, cz0 = -4.05, cz1 = -2.75;
  blk('grate', x0 - 2, x1, cw - .06, cw, cz0, cz1);
  for (let x = x0; x <= x1; x += 6) { blk('rack', x - .08, x + .08, y + h, cw - .06, cz0 + .1, cz0 + .26); blk('rack', x - .08, x + .08, y + h, cw - .06, cz1 - .26, cz1 - .1) }
  for (const z of [cz0, cz1]) railing([V(x0 - 2, cw, z), V(x1, cw, z)], {step: 2.0});
  // 캣워크 오르내리는 사다리 (돔마다)
  TANKS.forEach(([a]) => { const x = a + 9.5; for (let k = 0; k < 11; k++) box('rail', x, y + .3 + k * .3, cz1 + .35, .05, .04, .45); for (const dz of [.12, .58]) tube('rail', V(x, y, cz1 + dz), V(x, cw + 1.0, cz1 + dz), .03, 5) });
  // 앞쪽: 랙 끝 → 선수루 / 뒤쪽: 압축기실로 내려가는 관
  for (const [z, yy, r, m] of lines.slice(0, 4)) tube(m, V(x0 - 1.5, y + yy, z), V(x0 - 1.5, y + .35, z), r, 12, true);
}
function buildManifold() {
  // 중앙부(2·3번 탱크 사이) 양현 매니폴드: 액체 4 + 증기 1 (가운데)
  const y = TRUNK.top, xs = [-3.6, -1.8, 0, 1.8, 3.6].map(d => d + 1.0), H = 1.55;
  xs.forEach((x, k) => {
    const m = k === 2 ? 'pipeV' : 'pipe', r = k === 2 ? .3 : .26;
    const zr = k === 2 ? -2.8 : (k % 2 ? -4.9 : -3.85);
    tube(m, V(x, y + 1.77, zr), V(x, y + H + 1.3, zr), r, 12, true);
    for (const s of [-1, 1]) {
      const zEdge = s * 15.25, ztop = s > 0 ? TRUNK.wTop + .6 : -TRUNK.wTop - .6, yDeck = D + 1.45;
      const zStart = s > 0 ? zr : zr;
      tube(m, V(x, y + H + 1.3, zStart), V(x, y + H + 1.3, s * (TRUNK.wTop - .3)), r, 12, true);
      tube(m, V(x, y + H + 1.3, s * (TRUNK.wTop - .3)), V(x, yDeck, s * (TRUNK.wBase + .3)), r, 12, true);
      tube(m, V(x, yDeck, s * (TRUNK.wBase + .3)), V(x, yDeck, zEdge), r, 12, true);
      box('valve', x, yDeck, s * 14.3, .75, .78, .9);                               // 매니폴드 밸브(유압)
      cylY('valve', x, yDeck + .38, s * 14.3, .12, .55, 8);
      cylZ('pipe', x, yDeck, zEdge - s * .05, zEdge + s * .1, r + .2, 20);           // 접속 플랜지(블라인드)
      box('valve', x, y + H + 1.3, s * 6.0, .6, .66, .7);                          // 트렁크 위 차단 밸브
      for (const zz of [s * 12.0, s * 13.8]) blk('rack', x - .1, x + .1, D, yDeck - r, zz - .1, zz + .1);   // 받침
    }
  });
  for (const s of [-1, 1]) {
    // 드립 트레이(코밍 달린 물받이) + 작업 플랫폼
    const z0 = s * 13.35, z1 = s * 15.9, a = Math.min(z0, z1), b = Math.max(z0, z1);
    blk('dark', xs[0] - 1.2, xs[4] + 1.2, D, D + .04, a, b);
    for (const xx of [xs[0] - 1.2, xs[4] + 1.15]) blk('trim', xx, xx + .05, D, D + .3, a, b);
    blk('trim', xs[0] - 1.2, xs[4] + 1.2, D, D + .3, s > 0 ? a : b - .05, s > 0 ? a + .05 : b);
    blk('grate', xs[0] - 1.0, xs[4] + 1.0, D + .55, D + .62, a + .15, b - .15);
    // 호스 처리 크레인 (트렁크 위)
    const cx = xs[4] + 4.5, cz = s * 7.6, cy = y;
    cylY('crane', cx, cy, cz, .55, 3.6, 16); cylY('crane', cx, cy + 3.6, cz, .75, .9, 16); blk('frame', cx - .9, cx + .2, cy + 3.7, cy + 4.6, cz - .6, cz + .6);
    tube('craneY', V(cx, cy + 4.4, cz), V(xs[2], cy + 9.0, s * 13.5), .28, 10, true);
    tube('wire', V(xs[2], cy + 9.0, s * 13.5), V(xs[2], D + 3.2, s * 13.5), .025, 4); box('dark', xs[2], D + 3.1, s * 13.5, .35, .45, .35);
  }
}
// 압축기실 (트렁크 뒤끝, 주갑판 위)
function buildCompressorHouse() {
  const x0 = -87.4, x1 = TRUNK.x0 + .02, w = 9.2, y1 = D + 7.0;
  blk('house', x0, x1, D, y1, -w, w);
  blk('trim', x0 - .3, x1 + .3, y1, y1 + .25, -w - .3, w + .3); blk('houseDeck', x0 - .3, x1 + .3, y1 + .25, y1 + .27, -w - .3, w + .3);
  railing(rectPts(x0 - .25, x1 + .25, -w - .25, w + .25, y1 + .27), {closed: true});
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) box('louver', x0 + 1.6 + k * 2.3, D + 4.6, s * (w + .05), 1.5, 1.2, .08);
    door('z', s * w, x1 - 1.5, D, s); door('z', s * w, x0 + 1.5, D, s);
    for (let k = 0; k < 2; k++) { cylY('house', x0 + 2.5 + k * 4.6, y1 + .27, s * 5.5, .55, 2.2, 14); put('house', (() => { const g = new THREE.CylinderGeometry(.95, .6, .6, 14, 1, true); g.translate(x0 + 2.5 + k * 4.6, y1 + 2.7, s * 5.5); return g })()) }
  }
  // 지붕 위 배관 연결 (랙 → 압축기실)
  for (const z of [-4.9, -3.85, -2.8]) { tube('pipe', V(RACK.x0 - 1.5, TRUNK.top + .35, z), V(x1 - .2, TRUNK.top + .35, z), .3, 12, true) }
  // 연료가스관: 압축기실 → 기관실 (하우스 앞면 따라)
  tube('pipeV', V(x0 + .3, y1 - 1.2, 0), V(-88.0 + .3, y1 - 1.2, 0), .22, 10, true);
}

// ═════════════════════════ 8. 계류 장비 (윈치·비트·초크) ═════════════════════════
function winch(x, y, z, s, rot = 0) {   // 이중 드럼 계류 윈치: 프레임·드럼·브레이크 밴드·모터
  const g = new THREE.Group();
  const P = (m, f) => f();
  blk('mach', x - 1.3, x + 1.3, y, y + .35, z - 2.1, z + 2.1);
  for (const dz of [-1.75, 0, 1.75]) blk('mach', x - .9, x + .9, y + .35, y + 1.9, z + dz - .15, z + dz + .15);
  for (const dz of [-.88, .88]) {
    cylZ('drum', x, y + 1.15, z + dz - .7, z + dz + .7, .55, 20);
    cylZ('rope', x, y + 1.15, z + dz - .62, z + dz + .62, .78, 20);
    cylZ('mach', x, y + 1.15, z + dz - .74, z + dz - .66, .98, 20); cylZ('mach', x, y + 1.15, z + dz + .66, z + dz + .74, .98, 20);
  }
  blk('mach', x - .6, x + .6, y + .35, y + 1.5, z + s * 2.2, z + s * 3.4);   // 감속기·모터
  cylZ('dark', x, y + 1.0, z + s * 3.4, z + s * 3.9, .45, 14);
  blk('frame', x + 1.0, x + 1.3, y + .35, y + 1.6, z - .3, z + .3);         // 조작대
}
function bitt(x, y, z, r = .32, h = .9) { blk('bitt', x - .9, x + .9, y, y + .12, z - .4, z + .4); for (const dx of [-.5, .5]) { cylY('bitt', x + dx, y + .12, z, r, h, 16); cylY('bitt', x + dx, y + .12 + h, z, r + .08, .1, 16) } }
function chock(x, y, z, s) { // 파나마 초크 (현측)
  blk('bitt', x - .7, x + .7, y, y + 1.1, z - s * .35, z + s * .05);
  put('dark', (() => { const g = new THREE.TorusGeometry(.35, .1, 8, 16); g.translate(x, y + .65, z - s * .15); return g })());
}
function rollerFairlead(x, y, z) { blk('bitt', x - .5, x + .5, y, y + .2, z - .4, z + .4); for (const dx of [-.3, .3]) cylY('dark', x + dx, y + .2, z, .2, .6, 14) }
function buildMooring() {
  // 선미 계류 갑판
  const ya = D;
  for (const s of [-1, 1]) { winch(-116.2, ya, s * 7.6, s); bitt(-119.0, ya, s * 14.2); bitt(-113.8, ya, s * 14.8); rollerFairlead(-117.5, ya, s * 11.4); chock(-120.3, ya, s * 9.5, s > 0 ? -1 : 1) }
  for (const s of [-1, 1]) { chock(-114.5, ya, s * 15.95, s); chock(-119.6, ya, s * 15.95, s) }
  cylY('dark', -120.2, ya, 0, .35, .9, 14);    // 선미 중앙 초크(스턴 페어리드)
  // 중앙부 계류 (매니폴드 앞뒤, 옆 통로)
  for (const x of [-30, -16, 18, 32]) for (const s of [-1, 1]) { bitt(x, D, s * 14.7, .26, .75); chock(x + 2.2, D, s * 15.95, s) }
  for (const x of [-22, 24]) for (const s of [-1, 1]) winch(x, TRUNK.top, s * 6.5, s);
  // 선수루 (앵커 양묘기 뒤·앞)
  const yf = 23.5;
  for (const s of [-1, 1]) { winch(86.5, yf, s * 7.6, s); bitt(101.0, yf, s * (hw(101) - 1.3)); bitt(108.0, yf, s * (hw(108) - 1.3)); chock(104.5, yf, s * (hw(104.5) - .15), s); rollerFairlead(95.5, yf, s * (hw(95.5) - 3.0)) }
  chock(121.6, yf, 0, 1);
}

// ═════════════════════════ 9. 난간·불워크 (현측) ═════════════════════════
function buildRails() {
  for (const s of [-1, 1]) {
    // 주갑판 현측 난간: 선미 ~ 선수루 시작
    const pts = []; for (let x = -120.7; x <= 74; x += 2) pts.push(V(x, deckY(x), s * (hw(x) - .12)));
    railing(pts);
    // 선수루 불워크 (흰색 판 + 상단 레일) + 난간
    const P = []; for (let x = 74; x <= 122.5; x += 1) P.push([x, s * (hw(x) - .08)]);
    for (let i = 0; i < P.length - 1; i++) { const [xa, za] = P[i], [xb, zb] = P[i + 1];
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([xa, 23.5, za, xb, 23.5, zb, xa, 24.8, za, xb, 24.8, zb], 3));
      g.setIndex([0, 1, 2, 1, 3, 2]); g.computeVertexNormals(); put('trunkW', g);
      tube('trim', V(xa, 24.85, za), V(xb, 24.85, zb), .09, 6);
      if (i % 2 === 0) blk('trim', xa - .1, xa + .1, 23.5, 24.8, za - s * .25, za);   // 불워크 지지대
    }
  }
  railing([V(-120.75, D, -16.0), V(-120.75, D, 16.0)]);           // 선미 끝
  // 트렁크 갑판 가장자리 난간
  for (const s of [-1, 1]) railing([V(TRUNK.x0 + .3, TRUNK.top + .06, s * (TRUNK.wTop + .02)), V(74, TRUNK.top + .06, s * (TRUNK.wTop + .02))]);
}

// ═════════════════════════ 10. 갑판 크레인 (식료품 적재) ═════════════════════════
function buildCranes() {
  for (const s of [-1, 1]) {
    const x = -86.0, z = s * 12.6, y = yOf(1);
    cylY('crane', x, D, z, .5, y - D + 2.0, 16); blk('frame', x - .8, x + .5, y + 2.0, y + 3.1, z - .6, z + .6);
    tube('craneY', V(x + .2, y + 2.8, z), V(x + 9.5, y + 5.8, z - s * 1.0), .2, 10, true);
    tube('wire', V(x + 9.5, y + 5.8, z - s * 1.0), V(x + 9.5, D + 1.6, z - s * 1.0), .02, 4); box('dark', x + 9.5, D + 1.5, z - s * 1.0, .3, .4, .3);
  }
}

// ───────────────────────── 조립 ─────────────────────────
function mergeBuckets(mats, filter) {
  const g = new THREE.Group();
  for (const [k, list] of Object.entries(BUCKET)) {
    if (!list.length) continue;
    const geo = mergeGeometries(list, false); if (!geo) { console.warn('[TS] merge failed', k); continue }
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mats[k] || mats.house); m.name = 'TOPSIDE_' + k; m.castShadow = k !== 'line' && k !== 'walk'; m.receiveShadow = true; g.add(m);
  }
  for (const k of Object.keys(BUCKET)) delete BUCKET[k];
  return g;
}
const HIDE_RE = /^EXTRA_(deckhouse|deckh_(windows|mast|lifeboats|davits|mooring|bollards|rails|cranes)|funnel|funnel_top|LNG_.*)$/;
function attachSourceNote() {
  const ul = document.querySelector('ul.src'); if (!ul || ul.querySelector('[data-topside]')) return;
  const li = document.createElement('li'); li.dataset.topside = '1';
  li.innerHTML = '<span class="tag est">추정</span>거주구·브리지·연돌·마스트·구명정, 트렁크 갑판·돔·파이프랙·매니폴드·캣워크·계류 장비·난간(2026-12-11 재구성): KCS 자료에 거주구 치수가 없어 일반 17만 m³급 멤브레인 LNG선 배치 비율을 기관실(x 10–35.6 m)·화물창 격벽 위치에 맞춘 추정 모델. 층고 2.8 m, 6층 + 선교, 로고 없음.';
  ul.appendChild(li);
}
function build(K) {
  let house = null, trunk = null; const hide = [];
  K.ship.traverse(o => { if (!o.isMesh) return; if (o.name === 'EXTRA_deckhouse') house = o; if (o.name === 'EXTRA_LNG_trunkdeck') trunk = o; if (HIDE_RE.test(o.name)) hide.push(o) });
  if (!house || !trunk) return false;
  const mats = makeMats();
  // 공통(두 갑판 종류 모두): 거주구·연돌·마스트·구명정·계류·현측 난간·크레인
  buildHouse(); buildFunnel(); buildMast(); buildBoats(); buildCranes(); buildMooring(); buildRails();
  const common = mergeBuckets(mats); common.name = 'TOPSIDE_common';
  // LNG 갑판 전용: 트렁크·돔·파이프랙·캣워크·매니폴드·압축기실·통로 표시
  {
    // 통로 띠 높이를 실제 주갑판 윗면에 맞추려고 DECK_main을 위에서 아래로 쏴서 잰다 (배 기준 좌표)
    let dm = null; K.ship.traverse(o => { if (o.isMesh && o.name === 'DECK_main') dm = o });
    if (dm) {
      K.ship.updateMatrixWorld(true);
      const rc = new THREE.Raycaster(), o = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
      DECK_ROOF = (x, z) => { o.set(x, 60, z); K.ship.localToWorld(o); down.set(0, -1, 0).transformDirection(K.ship.matrixWorld);
        rc.set(o, down); const h = rc.intersectObject(dm, false)[0]; if (!h) return null; return K.ship.worldToLocal(h.point.clone()).y };
    }
  }
  buildTrunk(); buildDomes(); buildRack(); buildManifold(); buildCompressorHouse(); buildDeckMarks();
  DECK_ROOF = null;
  const lng = mergeBuckets(mats); lng.name = 'TOPSIDE_lng';
  K.ship.updateMatrixWorld(true);
  for (const g of [common, lng]) { K.ship.add(g); g.updateMatrixWorld(true) }
  house.attach(common); trunk.attach(lng);          // 부모 visible(체크박스·LNG/컨테이너 전환)을 그대로 따름
  for (const o of hide) o.layers.set(HIDE_LAYER);
  // 주갑판(DECK_main): 같은 메시에 재질만 교체 → 철판 이음선·마모·녹 (index.html 수정 없음, 원래 재질은 K.topside.deckMatOrig)
  let deckOrig = null; K.ship.traverse(o => { if (o.isMesh && o.name === 'DECK_main') { deckOrig = o.material; o.material = mats.mainDeck } });
  // 남겨 둔 선수 의장(앞 마스트·방파판, 양묘기)도 같은 재질 계열로 맞춤
  K.ship.traverse(o => { if (!o.isMesh) return; if (o.name === 'EXTRA_deckh_foremast') o.material = mats.trunkW; if (o.name === 'EXTRA_ANCHOR_windlass') o.material = mats.mach });   // 옛 단순 모델은 렌더·그림자·클릭에서 제외 (지오메트리는 그대로)
  attachSourceNote();
  K.topside = {version: VERSION, common, lng, hidden: hide.map(o => o.name), deckMatOrig: deckOrig};
  console.log(`[TS] ${VERSION} built: common ${common.children.length} meshes, lng ${lng.children.length} meshes`);
  K.req && K.req();
  return true;
}
(function wait(n = 0) {
  const K = window.KCS;
  if (K && K.ship && build(K)) return;
  if (n < 600) setTimeout(() => wait(n + 1), 250);
})();
