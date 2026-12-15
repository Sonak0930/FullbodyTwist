// 삼성중공업 거제조선소 드라이도크 야드 · 골리앗 크레인 · 반목 무간섭(Zero-Overlap) 리모델링 & 실사 PBR
import * as THREE from 'three';
import { createYardTextures } from './yard_textures.js';
import { buildShipyardBuildings } from './yard_buildings.js';
import { addBlockTransporter, setTransporterLamps } from './yard_transporter.js';
import { buildShipBlock } from './yard_blocks.js';

function initSamsungShipyard() {
  const K = window.KCS;
  if (!K || !K.scene || !K.req || !K.dock) {
    setTimeout(initSamsungShipyard, 120);
    return;
  }

  const scene = K.scene;
  const yard = new THREE.Group();
  yard.name = 'SHI_GEOJE_YARD';
  scene.add(yard);

  const tex = createYardTextures(() => K.req());

  const freezeStatic = (obj, shadows = false) => {
    obj.castShadow = shadows;
    obj.receiveShadow = shadows;
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
    return obj;
  };

  const addStatic = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = yard, shadows = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    freezeStatic(m, shadows);
    parent.add(m);
    return m;
  };

  const addInstanced = (geo, mat, transforms, parent = yard, shadows = false) => {
    if (!transforms.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, transforms.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < transforms.length; i++) {
      const t = transforms[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(t.rx || 0, t.ry || 0, t.rz || 0);
      dummy.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    freezeStatic(im, shadows);
    parent.add(im);
    return im;
  };

  const addStrut = (imList, a, b, sx, sz) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return;
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    imList.push({ x: mid.x, y: mid.y, z: mid.z, rx: e.x, ry: e.y, rz: e.z, sx, sy: len, sz });
  };

  // Builds an axis-aligned-end sheared quad prism (horizontal bottom & top faces) so sloped legs meet caps flush with zero overlap
  const buildPrismaticBeamGeo = (ax, ay, az, aw, ad, bx, by, bz, bw, bd) => {
    const hwa = aw * 0.5, hda = ad * 0.5;
    const hwb = bw * 0.5, hdb = bd * 0.5;
    const verts = [
      ax - hwa, ay, az - hda, // 0
      ax + hwa, ay, az - hda, // 1
      ax + hwa, ay, az + hda, // 2
      ax - hwa, ay, az + hda, // 3
      bx - hwb, by, bz - hdb, // 4
      bx + hwb, by, bz - hdb, // 5
      bx + hwb, by, bz + hdb, // 6
      bx - hwb, by, bz + hdb, // 7
    ];
    // Outward CCW faces verified by cross-product (p1 - p0) x (p2 - p0)
    const quads = [
      [1, 0, 4, 5], // -Z side (outward -Z)
      [2, 1, 5, 6], // +X side (outward +X)
      [3, 2, 6, 7], // +Z side (outward +Z)
      [0, 3, 7, 4], // -X side (outward -X)
      [7, 6, 5, 4], // top (outward +Y)
      [0, 1, 2, 3], // bottom (outward -Y)
    ];
    const vRep = Math.max(1, Math.abs(by - ay) / 8.0);
    const uvs = [0, 0, 1, 0, 1, vRep, 0, vRep];
    const pos = [];
    const uv = [];
    for (const [i0, i1, i2, i3] of quads) {
      const p0 = [verts[i0 * 3], verts[i0 * 3 + 1], verts[i0 * 3 + 2]];
      const p1 = [verts[i1 * 3], verts[i1 * 3 + 1], verts[i1 * 3 + 2]];
      const p2 = [verts[i2 * 3], verts[i2 * 3 + 1], verts[i2 * 3 + 2]];
      const p3 = [verts[i3 * 3], verts[i3 * 3 + 1], verts[i3 * 3 + 2]];
      pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      uv.push(uvs[0], uvs[1], uvs[2], uvs[3], uvs[4], uvs[5], uvs[0], uvs[1], uvs[4], uvs[5], uvs[6], uvs[7]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    return geo;
  };

  // ---------- 1. Exact-Fit Drydock Floor (x ∈ [-175.0, +170.2], z ∈ [-36.0, +36.0]) & Non-Intersecting Keel Blocks ----------
  const dockFloorMesh = K.dock.getObjectByName('DOCK_FLOOR');
  if (dockFloorMesh) {
    dockFloorMesh.geometry.dispose();
    dockFloorMesh.geometry = new THREE.PlaneGeometry(345.2, 72.0);
    dockFloorMesh.position.set(-2.4, 0, 0);
    dockFloorMesh.rotation.set(-Math.PI / 2, 0, 0);
  }
  if (K.dockFloorMat) {
    K.dockFloorMat.color.setHex(0xffffff);
    K.dockFloorMat.map = tex.drydockFloor.map;
    K.dockFloorMat.bumpMap = null;
    K.dockFloorMat.normalMap = tex.drydockFloor.normalMap;
    K.dockFloorMat.normalScale = new THREE.Vector2(0.85, 0.85);
    K.dockFloorMat.roughnessMap = tex.drydockFloor.roughnessMap;
    K.dockFloorMat.roughness = 0.94;
    K.dockFloorMat.metalness = 0.05;
    K.dockFloorMat.needsUpdate = true;
  }

  if (Array.isArray(K.keelBlocks) && K.keelBlocks.length > 0) {
    for (let i = K.dock.children.length - 1; i >= 0; i--) {
      const ch = K.dock.children[i];
      if (ch.userData && ch.userData.isKeelBlock) {
        K.dock.remove(ch);
        ch.material?.dispose?.();
      }
    }

    // 1.6 cm top clearance prevents Z-fighting with the hull bottom plane (y = LIFT)
    const lift = K.LIFT || 1.6;
    const totalH = Math.max(0.4, lift - 0.016);
    const hBase = totalH * 0.65;
    const hTimber = totalH * 0.35;
    const concBlocks = [];
    const timberBlocks = [];

    for (const kb of K.keelBlocks) {
      let effSz = kb.sz;
      if (Math.abs(kb.z) < 0.1) {
        if (kb.x > 74) {
          effSz = Math.max(0.44, kb.sz * Math.max(0.42, 1 - (kb.x - 74) / 55));
        } else if (kb.x < -90) {
          effSz = Math.max(0.55, kb.sz * 0.78);
        }
      }
      concBlocks.push({
        x: kb.x,
        y: hBase * 0.5,
        z: kb.z,
        sx: kb.sx,
        sy: hBase,
        sz: effSz,
      });
      timberBlocks.push({
        x: kb.x,
        y: hBase + hTimber * 0.5,
        z: kb.z,
        sx: kb.sx * 0.92,
        sy: hTimber,
        sz: effSz * 0.92,
      });
    }

    const keelConcreteMat = new THREE.MeshStandardMaterial({
      map: tex.keelConcrete.map,
      normalMap: tex.keelConcrete.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: tex.keelConcrete.roughnessMap,
      roughness: 0.9,
      metalness: 0.04,
    });
    const keelTimberMat = new THREE.MeshStandardMaterial({
      map: tex.keelTimber.map,
      normalMap: tex.keelTimber.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: tex.keelTimber.roughnessMap,
      roughness: 0.86,
      metalness: 0.03,
    });

    addInstanced(new THREE.BoxGeometry(1, 1, 1), keelConcreteMat, concBlocks, K.dock, true);
    addInstanced(new THREE.BoxGeometry(1, 1, 1), keelTimberMat, timberBlocks, K.dock, true);
  }

  // ---------- 2. Photorealistic Coastal Sky Dome (Cloud FBM) & Horizon Fog ----------
  const fog = new THREE.FogExp2(0x90a8bf, 0.00046);
  scene.fog = fog;

  const skyUniforms = {
    uTopColor: { value: new THREE.Color(0x28588c) },
    uMidColor: { value: new THREE.Color(0x709bc6) },
    uHorizonColor: { value: new THREE.Color(0xcbdbe9) },
    uSunDir: { value: new THREE.Vector3(0.45, 0.45, 0.77).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4de) },
    uSunGlow: { value: 0.45 },
    uCloudTint: { value: new THREE.Color(0xf6f8fb) },
    uCloudVis: { value: 1.0 },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunGlow;
      uniform vec3 uCloudTint;
      uniform float uCloudVis;
      varying vec3 vDir;

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash2(i);
        float b = hash2(i + vec2(1.0, 0.0));
        float c = hash2(i + vec2(0.0, 1.0));
        float d = hash2(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
        col = mix(col, uTopColor, smoothstep(0.20, 0.85, h));

        // Coastal cloud layer smoothly projected onto dome
        if (d.y > 0.03) {
          vec2 uv = d.xz / (d.y + 0.18) * 1.15;
          float c = fbm(uv + vec2(2.4, -1.7));
          float cloudMask = smoothstep(0.46, 0.78, c) * smoothstep(0.03, 0.26, d.y) * 0.42 * uCloudVis;
          col = mix(col, mix(uHorizonColor, uCloudTint, 0.75), cloudMask);
        }

        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * (pow(sunAmt, 14.0) * 0.26 + pow(sunAmt, 140.0) * 0.65) * uSunGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  addStatic(new THREE.SphereGeometry(1650, 28, 16), skyMat, 0, 0, 0);

  // ---------- 3. Photorealistic Geoje Coastal Mountains (Alpha Silhouette) & Seamless Sea ----------
  const mtnGeo = new THREE.CylinderGeometry(1140, 1140, 144, 64, 1, true);
  const mtnMat = new THREE.MeshLambertMaterial({
    map: tex.mountain.map,
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.08,
    side: THREE.BackSide,
  });
  addStatic(mtnGeo, mtnMat, 0, 62, 0); // bottom = -10, water = +7.2, top = +134

  const seaMat = new THREE.MeshStandardMaterial({
    map: tex.sea.map,
    normalMap: tex.sea.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: tex.sea.roughnessMap,
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.34,
  });
  // 물결: 노멀맵을 서로 다른 방향·속도로 두 번 읽어 섞는다 (같은 무늬가 미끄러져 보이지 않게)
  const seaTime = { value: 0 };
  seaMat.onBeforeCompile = (sh) => {
    sh.uniforms.uSeaTime = seaTime;
    sh.fragmentShader = 'uniform float uSeaTime;\n' + sh.fragmentShader.replace(
      'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
      `vec2 uvA = vNormalMapUv + vec2( uSeaTime * 0.011, uSeaTime * 0.006 );
       vec2 uvB = vNormalMapUv * 1.73 + vec2( -uSeaTime * 0.008, uSeaTime * 0.013 );
       vec3 nA = texture2D( normalMap, uvA ).xyz * 2.0 - 1.0;
       vec3 nB = texture2D( normalMap, uvB ).xyz * 2.0 - 1.0;
       vec3 mapN = normalize( vec3( nA.xy + nB.xy, nA.z * nB.z ) );`
    );
  };
  {
    let last = 0;
    const tick = (t) => {
      requestAnimationFrame(tick);
      if (document.hidden || t - last < 100) return; // 약 10 fps: 물결이 움직일 때마다 선박 화면 전체를 다시 그리므로 아낀다
      last = t;
      seaTime.value = t / 1000;
      K.req();
    };
    requestAnimationFrame(tick);
  }
  // Exact zero-overlap sea apron touching outer quay walls at x = -231, x = +175, z = ±175
  addStatic(new THREE.PlaneGeometry(1400, 2400), seaMat, 875, 7.2, 0, -Math.PI / 2);
  addStatic(new THREE.PlaneGeometry(1100, 2400), seaMat, -781, 7.2, 0, -Math.PI / 2);
  addStatic(new THREE.PlaneGeometry(406, 1025), seaMat, -28, 7.2, -687.5, -Math.PI / 2);
  addStatic(new THREE.PlaneGeometry(406, 1025), seaMat, -28, 7.2, 687.5, -Math.PI / 2);

  // ---------- 4. Shared PBR Materials ----------
  const dockWallMat = new THREE.MeshStandardMaterial({
    map: tex.dockWall.map,
    normalMap: tex.dockWall.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: tex.dockWall.roughnessMap,
    roughness: 0.9,
    metalness: 0.05,
  });
  const yardApronMat = new THREE.MeshStandardMaterial({
    map: tex.yardApron.map,
    normalMap: tex.yardApron.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: tex.yardApron.roughnessMap,
    roughness: 0.9,
    metalness: 0.04,
  });
  // ---------- 크레인 도장 텍스처 (월드 좌표 트라이플래너) ----------
  // 인스턴스 상자를 크게 늘려 쓰므로 UV 텍스처는 늘어난다. 그래서 월드 좌표로 찍는다:
  //  · CC0 도장 강판(tex/pbr/painted_steel) 결 → 색 얼룩·거칠기·미세 요철
  //  · 강판 이음 용접선(약 3 m × 2 m 격자) 은은하게
  //  · 녹물·때 자국(세로로 흘러내린 줄무늬, 아래쪽일수록 조금 더) ← tex/pbr/rust 색
  const craneTL = new THREE.TextureLoader();
  const loadRep = (u, srgb) => { const t = craneTL.load(u, () => K.req()); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const CRANE_TEX = {
    pc: loadRep('tex/pbr/painted_steel/color_1k.jpg', true),
    ph: loadRep('tex/pbr/painted_steel/height_1k.jpg', false),
    pr: loadRep('tex/pbr/painted_steel/roughness_1k.jpg', false),
    rc: loadRep('tex/pbr/rust/color_1k.jpg', true),
  };
  const craneTri = (mat, o = {}) => {
    o = Object.assign({ scale: 1 / 2.5, grain: 0.6, grime: 0.5, seam: 0.2, bump: 0.003 }, o);
    mat.onBeforeCompile = (sh) => {
      const U = sh.uniforms;
      U.cPC = { value: CRANE_TEX.pc }; U.cPH = { value: CRANE_TEX.ph }; U.cPR = { value: CRANE_TEX.pr }; U.cRC = { value: CRANE_TEX.rc };
      U.cA = { value: new THREE.Vector4(o.scale, o.grain, o.grime, o.seam) }; U.cB = { value: o.bump };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCW;varying vec3 vCN;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
 { vec4 cw = vec4(transformed, 1.0); vec3 cn = objectNormal;
   #ifdef USE_INSTANCING
   cw = instanceMatrix * cw; cn = mat3(instanceMatrix) * cn;
   #endif
   vCW = (modelMatrix * cw).xyz; vCN = normalize(mat3(modelMatrix) * cn); }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vCW;varying vec3 vCN;uniform sampler2D cPC;uniform sampler2D cPH;uniform sampler2D cPR;uniform sampler2D cRC;uniform vec4 cA;uniform float cB;float cHt=0.;float cGm=0.;
float cHash(vec3 p){p=fract(p*0.3183099+.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float cNoise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(cHash(i),cHash(i+vec3(1,0,0)),f.x),mix(cHash(i+vec3(0,1,0)),cHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(cHash(i+vec3(0,0,1)),cHash(i+vec3(1,0,1)),f.x),mix(cHash(i+vec3(0,1,1)),cHash(i+vec3(1,1,1)),f.x),f.y),f.z);}
vec3 cW(){vec3 w=pow(abs(normalize(vCN)),vec3(4.0));return w/(w.x+w.y+w.z);}
vec3 cTri(sampler2D t,vec3 p,vec3 w,float s){return texture2D(t,p.zy*s).rgb*w.x+texture2D(t,p.xz*s).rgb*w.y+texture2D(t,p.xy*s).rgb*w.z;}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
 { vec3 w=cW(); vec3 c=cTri(cPC,vCW,w,cA.x); float l=dot(c,vec3(.299,.587,.114));
   vec3 c2=cTri(cPC,vCW*.29+.41,w,cA.x); float l2=dot(c2,vec3(.299,.587,.114));
   float lv=clamp((l/.061-1.)*1.6+(l2/.061-1.)*.8,-.6,.6); diffuseColor.rgb*=1.+lv*cA.y*.5;
   // 강판 이음 용접선: 면의 주축 좌표로 3 m × 2 m 격자
   vec2 g = w.x>.5 ? vCW.zy : (w.y>.5 ? vCW.xz : vCW.xy);
   vec2 fg = abs(fract(g/vec2(3.0,2.0))-.5)*vec2(3.0,2.0);
   float sm = 1.-smoothstep(1.44,1.5,max(fg.x,fg.y*1.5));
   diffuseColor.rgb*=1.-cA.w*sm;
   // 녹물·때: 세로로 늘인 노이즈 + 아래쪽 가중
   float n=cNoise(vCW*vec3(.7,.05,.7))*.45+cNoise(vCW*vec3(4.3,.11,4.3))*.55;
   float low=1.-smoothstep(12.,60.,vCW.y)*.55;
   cGm=smoothstep(.45,.8,n)*cA.z*low*(1.-w.y*.5);
   vec3 rc=cTri(cRC,vCW,w,cA.x*1.7);
   diffuseColor.rgb=mix(diffuseColor.rgb,rc*1.15,cGm*.7);
   cHt=cTri(cPH,vCW,w,cA.x).r-sm*.35; }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
 { float rr=cTri(cPR,vCW,cW(),cA.x).r; roughnessFactor=clamp(roughnessFactor*(.7+rr*.6)+cGm*.35,.04,1.); }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
 { vec3 vp=-vViewPosition;vec3 dpx=dFdx(vp),dpy=dFdy(vp);float hx=dFdx(cHt*cB),hy=dFdy(cHt*cB);vec3 r1=cross(dpy,normal),r2=cross(normal,dpx);float det=dot(dpx,r1);vec3 gr=sign(det)*(hx*r1+hy*r2);normal=normalize(abs(det)*normal-gr); }`);
    };
    mat.customProgramCacheKey = () => 'craneTri|' + o.scale + '|' + o.grain + '|' + o.grime + '|' + o.seam + '|' + o.bump;
    return mat;
  };

  const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x353e49, roughness: 0.44, metalness: 0.66 });
  const gateMat = new THREE.MeshStandardMaterial({
    map: tex.caissonGate.map,
    normalMap: tex.caissonGate.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.caissonGate.roughnessMap,
    roughness: 0.54,
    metalness: 0.44,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    map: tex.hazardStripe.map,
    normalMap: tex.hazardStripe.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.52,
    metalness: 0.16,
  });
  const safetyYellowMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.48, metalness: 0.12 });
  const shiBlueMat = new THREE.MeshStandardMaterial({ color: 0x0e4da4, roughness: 0.42, metalness: 0.24 });
  // 크레인 주황 도장: 예전 리벳 판 사진(UV, 늘어남) 대신 용접 강판 + 월드 좌표 도장 결/녹물 (craneTri)
  const orangeGirderMat = craneTri(new THREE.MeshStandardMaterial({ color: 0xe65616, roughness: 0.5, metalness: 0.22 }), { grime: 0.45 });
  const orangeLegMat = orangeGirderMat;
  const craneWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.46, metalness: 0.15 });
  // 크레인 전용 (건물과 공유하지 않음)
  const craneWhiteTriMat = craneTri(new THREE.MeshStandardMaterial({ color: 0xe2e6ea, roughness: 0.5, metalness: 0.15 }), { grime: 0.55, grain: 0.55 });
  const craneDarkTriMat = craneTri(new THREE.MeshStandardMaterial({ color: 0x3a434e, roughness: 0.5, metalness: 0.6 }), { grime: 0.5, grain: 0.6, seam: 0.0 });
  const craneBlueTriMat = craneTri(new THREE.MeshStandardMaterial({ color: 0x0e4da4, roughness: 0.45, metalness: 0.24 }), { grime: 0.35, seam: 0.0 });
  const windowGlassMat = new THREE.MeshStandardMaterial({ color: 0x13202e, roughness: 0.14, metalness: 0.78 });
  const shedWallMat = new THREE.MeshStandardMaterial({
    map: tex.shedWall.map,
    normalMap: tex.shedWall.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.shedWall.roughnessMap,
    roughness: 0.62,
    metalness: 0.2,
  });
  const shedRoofMat = new THREE.MeshStandardMaterial({
    map: tex.shedRoof.map,
    normalMap: tex.shedRoof.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.shedRoof.roughnessMap,
    roughness: 0.56,
    metalness: 0.26,
  });
  const blockRedMat = new THREE.MeshStandardMaterial({
    map: tex.hullBlockRed.map,
    normalMap: tex.hullBlockRed.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.hullBlockRed.roughnessMap,
    roughness: 0.66,
    metalness: 0.24,
  });
  const blockGreyMat = new THREE.MeshStandardMaterial({
    map: tex.hullBlockGrey.map,
    normalMap: tex.hullBlockGrey.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.hullBlockGrey.roughnessMap,
    roughness: 0.62,
    metalness: 0.32,
  });

  // ---------- 5. Zero-Overlap Drydock Walls, Headwall, Aprons, Sea Quay Skirts & Stepped Caisson Gate ----------
  for (const sg of [-1, 1]) {
    // Lower step wall: x ∈ [-175, 175], y ∈ [0, 4.2], |z| ∈ [36, 42]
    addStatic(new THREE.BoxGeometry(350, 4.2, 6.0), dockWallMat, 0, 2.1, sg * 39.0);
    // Upper quay wall: x ∈ [-175, 175], y ∈ [0, 10.5], |z| ∈ [42, 46]
    addStatic(new THREE.BoxGeometry(350, 10.5, 4.0), dockWallMat, 0, 5.25, sg * 44.0);
    // Yard apron slab: x ∈ [-175, 175], y = 10.5, |z| ∈ [46, 175] (zero Z-fighting with quay wall or headwall!)
    addStatic(new THREE.PlaneGeometry(350, 129), yardApronMat, 0, 10.5, sg * 110.5, -Math.PI / 2);
    // Outer sea-facing quay concrete retaining skirts (height 10.48 so top sits cleanly beneath apron plane y = 10.5)
    addStatic(new THREE.BoxGeometry(2.0, 10.48, 127.0), dockWallMat, 174.0, 5.24, sg * 109.5);
    addStatic(new THREE.BoxGeometry(350.0, 10.48, 2.0), dockWallMat, 0, 5.24, sg * 174.0);
  }
  // Single stern headwall block: x ∈ [-231, -175], y ∈ [0, 10.5], z ∈ [-175, +175]
  addStatic(new THREE.BoxGeometry(56, 10.5, 350), dockWallMat, -203.0, 5.25, 0);

  // Stepped Welded Steel Caisson Gate: x ∈ [170.2, 175.0]
  addStatic(new THREE.BoxGeometry(4.8, 4.2, 72.0), gateMat, 172.6, 2.1, 0, 0, 0, 0, yard, true); // lower bay |z| <= 36
  addStatic(new THREE.BoxGeometry(4.8, 6.6, 84.0), gateMat, 172.6, 7.5, 0, 0, 0, 0, yard, true); // upper bay |z| <= 42
  for (const fx of [170.05, 175.15]) {
    addStatic(new THREE.BoxGeometry(0.30, 0.48, 71.8), darkSteelMat, fx, 2.2, 0);
    addStatic(new THREE.BoxGeometry(0.30, 0.48, 83.8), darkSteelMat, fx, 5.6, 0);
    addStatic(new THREE.BoxGeometry(0.30, 0.48, 83.8), darkSteelMat, fx, 8.8, 0);
  }
  // Hazard-striped caisson top walkway ON TOP (y ∈ [10.80, 11.24])
  addStatic(new THREE.BoxGeometry(4.8, 0.44, 84.0), hazardMat, 172.6, 11.02, 0);

  // Dock floor corridor markings + Goliath rail track plinths & twin steel rails
  for (const sg of [-1, 1]) {
    addStatic(new THREE.BoxGeometry(320, 0.03, 0.26), safetyYellowMat, -2.4, 0.015, sg * 20.0);
    addStatic(new THREE.BoxGeometry(320, 0.03, 0.26), safetyYellowMat, -2.4, 0.015, sg * 28.0);
    addStatic(new THREE.BoxGeometry(340, 0.14, 1.8), dockWallMat, 0, 10.57, sg * 58.0);
    addStatic(new THREE.BoxGeometry(340, 0.14, 0.24), darkSteelMat, 0, 10.71, sg * 58.0 - 0.45);
    addStatic(new THREE.BoxGeometry(340, 0.14, 0.24), darkSteelMat, 0, 10.71, sg * 58.0 + 0.45);
  }

  // Hazard curbs, bollards & two-flight wall-mounted access ladders (with rungs!)
  const curbs = [];
  const bollards = [];
  const ladderParts = [];
  for (const sg of [-1, 1]) {
    for (let x = -170; x <= 164; x += 6) {
      curbs.push({ x, y: 10.63, z: sg * 42.35, sx: 4.5, sy: 0.26, sz: 0.55 });
    }
    for (let x = -162; x <= 162; x += 18) {
      bollards.push({ x, y: 10.95, z: sg * 43.2 });
    }
    for (let x = -135; x <= 135; x += 45) {
      // Lower wall ladder (y ∈ [0.1, 4.2], flush against |z| = 35.88)
      ladderParts.push({ x: x - 0.35, y: 2.15, z: sg * 35.88, sx: 0.07, sy: 4.1, sz: 0.10 });
      ladderParts.push({ x: x + 0.35, y: 2.15, z: sg * 35.88, sx: 0.07, sy: 4.1, sz: 0.10 });
      for (let ry = 0.45; ry < 4.05; ry += 0.45) {
        ladderParts.push({ x, y: ry, z: sg * 35.88, sx: 0.63, sy: 0.05, sz: 0.06 });
      }
      // Upper wall ladder (y ∈ [4.2, 10.5], flush against |z| = 41.88)
      ladderParts.push({ x: x - 0.35, y: 7.35, z: sg * 41.88, sx: 0.07, sy: 6.3, sz: 0.10 });
      ladderParts.push({ x: x + 0.35, y: 7.35, z: sg * 41.88, sx: 0.07, sy: 6.3, sz: 0.10 });
      for (let ry = 4.65; ry < 10.35; ry += 0.45) {
        ladderParts.push({ x, y: ry, z: sg * 41.88, sx: 0.63, sy: 0.05, sz: 0.06 });
      }
    }
  }
  addInstanced(new THREE.BoxGeometry(1, 1, 1), hazardMat, curbs);
  addInstanced(new THREE.CylinderGeometry(0.32, 0.42, 0.9, 10), darkSteelMat, bollards);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, ladderParts);

  // ---------- 6. Iconic SHI Geoje Safety-Orange Goliath Cranes (×2 at cx = -62, +54) — Zero-Overlap Remodel ----------

  const goliathGirderOrange = [];
  const goliathLegPrisms = [];
  const goliathWhiteBoxes = [];
  const goliathHazardBoxes = [];
  const goliathDarkBoxes = [];
  const goliathCabins = [];
  const goliathCables = [];
  const goliathWheels = [];
  const goliathLegTubes = [];
  const goliathPins = [];
  const obstLights = []; // 항공 장애표시등 위치 (거더 윗면 양 끝)

  // 골리앗 윗부분 (실사 사진 기준 재모델링):
  //  · 하나의 깊은 상자형 주거더(폭 9 m, 높이 9 m), 양 끝은 아래가 짧은 사다리꼴로 깎임
  //  · 거더 윗면: 양쪽 점검 통로(그레이팅) + 난간, 트롤리 레일, 한쪽 끝 기계실
  //  · 거더 아래에 매달린 트롤리 2대(회색 하우스, 운전실 창) + 트롤리마다 와이어 다발 2줄 → 훅 블록
  const G_TOP = 85.0, G_BOT = 76.0, G_HALF_W = 4.5, G_HALF_L = 68.0, G_TAPER = 9.0;
  const SIGN_HALF = 23.0; // 로고 판 반폭 (46 m)
  // 삼성 로고 (민규 요청으로 복원, 2026-12-15): 배경 없이 흰 글자만 → 뒤의 주황 도장 텍스처가 그대로 보임
  const signCv = document.createElement('canvas');
  signCv.width = 2048; signCv.height = 232;
  {
    const ctx = signCv.getContext('2d');
    ctx.clearRect(0, 0, signCv.width, signCv.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 176px "Arial Black", "Segoe UI Black", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const word = 'SAMSUNG', gap = 0.28; // 글자 사이 간격(글자 폭 비율)
    const ws = [...word].map((ch) => ctx.measureText(ch).width);
    const total = ws.reduce((a, b) => a + b, 0) * (1 + gap) - ws[ws.length - 1] * gap;
    let x = signCv.width / 2 - total / 2;
    [...word].forEach((ch, i) => { ctx.fillText(ch, x + ws[i] / 2, signCv.height / 2 + 8); x += ws[i] * (1 + gap); });
  }
  const signTex = new THREE.CanvasTexture(signCv);
  signTex.colorSpace = THREE.SRGBColorSpace;
  signTex.anisotropy = 8;
  const samsungSignMat = new THREE.MeshStandardMaterial({ map: signTex, transparent: true, alphaTest: 0.35, roughness: 0.42, metalness: 0.1, depthWrite: false });
  const girderShape = new THREE.Shape();
  girderShape.moveTo(-G_HALF_L + G_TAPER, G_BOT);
  girderShape.lineTo(G_HALF_L - G_TAPER, G_BOT);
  girderShape.lineTo(G_HALF_L, G_TOP - 2.2);
  girderShape.lineTo(G_HALF_L, G_TOP);
  girderShape.lineTo(-G_HALF_L, G_TOP);
  girderShape.lineTo(-G_HALF_L, G_TOP - 2.2);
  girderShape.closePath();
  const girderGeo = new THREE.ExtrudeGeometry(girderShape, { depth: G_HALF_W * 2, bevelEnabled: false });
  girderGeo.translate(0, 0, -G_HALF_W);
  girderGeo.rotateY(Math.PI / 2); // 모양의 x → 월드 -z, 돌출 방향 → 월드 x
  const trolleyGreyMat = craneTri(new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.55, metalness: 0.25 }), { grime: 0.5, seam: 0.15 });
  const railingMat = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.5, metalness: 0.3 });
  const gratingMat = new THREE.MeshStandardMaterial({ color: 0x5b636c, roughness: 0.8, metalness: 0.5 });
  const railingBoxes = [];
  const gratingBoxes = [];
  const trolleyBoxes = [];

  for (const cx of [-62, 54]) {
    // 1. 주거더 (사다리꼴 끝단 상자형)
    addStatic(girderGeo, orangeGirderMat, cx, 0, 0, 0, 0, 0, yard, true);
    // 거더 옆면 보강 리브 (세로 스티프너, 5 m 간격)
    // 로고(가운데 46 m) 뒤에는 리브를 두지 않는다: 리브 바깥면(4.66 m)과 로고 면(4.70 m)이 4 cm 차이라 멀리서 깜빡였음(z-fighting)
    for (let z = -G_HALF_L + G_TAPER + 2; z <= G_HALF_L - G_TAPER - 2; z += 5) {
      if (Math.abs(z) < SIGN_HALF + 0.5) continue;
      for (const sx of [-1, 1]) goliathGirderOrange.push({ x: cx + sx * (G_HALF_W + 0.08), y: (G_TOP + G_BOT) / 2, z, sx: 0.16, sy: G_TOP - G_BOT - 0.4, sz: 0.35 });
    }
    // 로고: 거더 옆면에서 20 cm 띄움
    addStatic(new THREE.PlaneGeometry(SIGN_HALF * 2, 5.2), samsungSignMat, cx - G_HALF_W - 0.2, 80.6, 0, 0, -Math.PI / 2);
    addStatic(new THREE.PlaneGeometry(SIGN_HALF * 2, 5.2), samsungSignMat, cx + G_HALF_W + 0.2, 80.6, 0, 0, Math.PI / 2);
    // 끝단 경광등
    for (const dz of [-G_HALF_L + 1, G_HALF_L - 1]) {
      // 항공 장애표시등 (중광도형, 렌즈 지름 약 0.28 m): 받침판 + 짧은 파이프 기둥 + 회색 하우징 + 빨간 렌즈 + 위 뚜껑
      obstLights.push({ x: cx, z: dz });
    }

    // 2. 윗면 점검 통로(그레이팅) + 바깥 난간 (기둥 2 m 간격, 손잡이·중간대)
    for (const sx of [-1, 1]) {
      gratingBoxes.push({ x: cx + sx * (G_HALF_W - 0.7), y: G_TOP + 0.05, z: 0, sx: 1.3, sy: 0.1, sz: G_HALF_L * 2 - 1 });
      const rx = cx + sx * (G_HALF_W - 0.06);
      for (let z = -G_HALF_L + 1; z <= G_HALF_L - 1; z += 2) railingBoxes.push({ x: rx, y: G_TOP + 0.55, z, sx: 0.06, sy: 1.1, sz: 0.06 });
      railingBoxes.push({ x: rx, y: G_TOP + 1.1, z: 0, sx: 0.07, sy: 0.07, sz: G_HALF_L * 2 - 2 });
      railingBoxes.push({ x: rx, y: G_TOP + 0.6, z: 0, sx: 0.05, sy: 0.05, sz: G_HALF_L * 2 - 2 });
    }
    // 끝단 가로 난간
    for (const dz of [-G_HALF_L + 0.06, G_HALF_L - 0.06]) {
      railingBoxes.push({ x: cx, y: G_TOP + 1.1, z: dz, sx: G_HALF_W * 2 - 0.1, sy: 0.07, sz: 0.07 });
      railingBoxes.push({ x: cx, y: G_TOP + 0.6, z: dz, sx: G_HALF_W * 2 - 0.1, sy: 0.05, sz: 0.05 });
    }

    // 3. 기계실 (거더 위 한쪽 끝, 주황 하우스 + 지붕 냉각기)
    goliathGirderOrange.push({ x: cx, y: G_TOP + 2.6, z: -57.0, sx: 5.6, sy: 5.2, sz: 10.0 });
    goliathWhiteBoxes.push({ x: cx, y: G_TOP + 5.5, z: -57.0, sx: 5.0, sy: 0.6, sz: 9.0 });
    goliathDarkBoxes.push({ x: cx + 1.2, y: G_TOP + 6.3, z: -55.0, sx: 1.6, sy: 1.0, sz: 1.6 });
    // 창 유리 판은 벽에서 바깥면까지 15 cm 띄움 (5 cm였을 때 멀리서 벽과 깜빡임)
    goliathCabins.push({ x: cx + 2.95, y: G_TOP + 3.0, z: -57.0, sx: 0.06, sy: 1.4, sz: 6.0 });

    // 4. 거더 아래 트롤리 레일 (하부 플랜지 양옆)
    for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 3.6, y: G_BOT - 0.2, z: 0, sx: 0.5, sy: 0.4, sz: (G_HALF_L - G_TAPER) * 2 - 2 });

    // 5. 트롤리: 실물 골리앗(공개 카탈로그·Rosyth·대우 옥포 900 t 사례)처럼
    //    상부 트롤리 1대(거더 윗면 레일 주행, 거더 양옆으로 훅 2개) + 하부 트롤리 1대(거더 아래, 훅 1개).
    //    상부 훅 2개가 블록 한쪽, 하부 훅이 다른 쪽을 잡고 공중에서 블록을 뒤집는다(turn-over).
    //    상부 트롤리 치수·위치는 사진 기준 추정.
    {
      const tz = -18, hookY = 47.0, SX = 5.7; // SX: 훅 줄이 내려가는 거더 바깥 x (거더 옆면 4.5, 리브 4.66)
      // 윗면 트롤리 레일 (기계실 z -62~-52 앞에서 끝남)
      for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 2.4, y: G_TOP + 0.2, z: 7.5, sx: 0.4, sy: 0.4, sz: 117 });
      // 주행 새들(바퀴 대차)
      for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 2.4, y: G_TOP + 1.0, z: tz, sx: 1.0, sy: 1.2, sz: 9.0 });
      // 프레임: 난간(높이 G_TOP+1.14) 위로 지나가도록 G_TOP+1.6부터
      trolleyBoxes.push({ x: cx, y: G_TOP + 2.4, z: tz, sx: 13.0, sy: 1.6, sz: 10.0 });
      // 권상 기계 하우스 + 창 띠
      trolleyBoxes.push({ x: cx, y: G_TOP + 5.2, z: tz, sx: 9.0, sy: 4.0, sz: 8.0 });
      for (const sx of [-1, 1]) goliathCabins.push({ x: cx + sx * 4.6, y: G_TOP + 5.8, z: tz, sx: 0.06, sy: 0.9, sz: 6.0 });
      goliathDarkBoxes.push({ x: cx, y: G_TOP + 7.5, z: tz + 1.5, sx: 2.0, sy: 0.6, sz: 2.0 });
      for (const sx of [-1, 1]) {
        // 거더 바깥으로 내민 시브 상자
        goliathDarkBoxes.push({ x: cx + sx * SX, y: G_TOP + 1.1, z: tz, sx: 1.6, sy: 1.0, sz: 3.2 });
        // 와이어 4가닥 → 훅 블록 (거더 옆면 바깥으로 내려감)
        for (const [ox, oz] of [[-0.5, -1.0], [0.5, -0.4], [-0.5, 0.4], [0.5, 1.0]]) {
          addStrut(goliathCables, new THREE.Vector3(cx + sx * SX + ox, G_TOP + 0.6, tz + oz), new THREE.Vector3(cx + sx * SX + ox * 0.7, hookY + 2.2, tz + oz * 0.7), 0.09, 0.09);
        }
        goliathHazardBoxes.push({ x: cx + sx * SX, y: hookY + 1.2, z: tz, sx: 1.4, sy: 2.0, sz: 2.8 });
        goliathDarkBoxes.push({ x: cx + sx * SX, y: hookY - 0.3, z: tz, sx: 0.5, sy: 1.0, sz: 0.5 });
      }
    }
    {
      // 하부 트롤리 (거더 아래 레일에 매달림, 훅 1개 · 가장 큰 훅)
      const tz = 14, hookY = 54.0;
      for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 3.6, y: G_BOT - 0.9, z: tz, sx: 1.2, sy: 1.0, sz: 7.6 });
      trolleyBoxes.push({ x: cx, y: G_BOT - 3.4, z: tz, sx: 8.6, sy: 4.0, sz: 7.0 });
      goliathDarkBoxes.push({ x: cx, y: G_BOT - 5.8, z: tz, sx: 7.4, sy: 0.8, sz: 5.6 });
      // 운전실 (한쪽 옆에 매달린 유리창 캡)
      trolleyBoxes.push({ x: cx - 5.6, y: G_BOT - 4.2, z: tz + 1.5, sx: 2.6, sy: 2.6, sz: 3.0 });
      goliathCabins.push({ x: cx - 7.05, y: G_BOT - 4.0, z: tz + 1.5, sx: 0.06, sy: 1.5, sz: 2.6 });
      goliathCabins.push({ x: cx - 5.6, y: G_BOT - 4.0, z: tz + 3.15, sx: 2.2, sy: 1.5, sz: 0.06 });
      for (const sx of [-1, 1]) goliathCabins.push({ x: cx + sx * 4.45, y: G_BOT - 2.6, z: tz, sx: 0.06, sy: 0.8, sz: 5.4 });
      const yTop = G_BOT - 6.2;
      for (const [ox, oz] of [[-1.2, -0.9], [-0.4, 0.9], [0.4, -0.9], [1.2, 0.9], [-1.2, 0.3], [1.2, -0.3]]) {
        addStrut(goliathCables, new THREE.Vector3(cx + ox, yTop, tz + oz), new THREE.Vector3(cx + ox * 0.7, hookY + 2.4, tz + oz * 0.7), 0.09, 0.09);
      }
      goliathHazardBoxes.push({ x: cx, y: hookY + 1.3, z: tz, sx: 3.2, sy: 2.2, sz: 2.4 });
      goliathDarkBoxes.push({ x: cx, y: hookY - 0.4, z: tz, sx: 0.7, sy: 1.2, sz: 0.7 });
    }

    // 8. 다리: 실물처럼 비대칭.
    //    z+ 쪽 = 강성다리(rigid leg): 거더에 고정된 굵은 상자형 A다리 + 무릎 버팀대 + 계단탑. 바람·제동 같은 수평력을 받음.
    //    z- 쪽 = 유연다리(flexible leg): 가는 원형 강관 다리, 위끝이 핀(힌지)으로 거더에 연결 → 레일 오차·열팽창 흡수.
    //    두께·버팀대 배치는 사진 기준 추정 (공개 도면 없음).
    for (const sg of [-1, 1]) {
      const topZ = sg * 46.5;
      const botZ = sg * 58.0;
      const rigid = sg === 1;
      const legSpanY = 75.20 - 14.60;
      const zAtY = (y) => botZ + ((y - 14.60) / legSpanY) * (topZ - botZ);

      // 주행 대차: 대차 4개 × 바퀴 2개 × 레일 2줄 = 다리 쪽당 16륜 (실물 900 t급 64륜, 1,650 t급 96륜)
      for (const bx of [-7.6, -3.2, 3.2, 7.6]) {
        for (const pz of [-0.75, 0.75]) goliathDarkBoxes.push({ x: cx + bx, y: 11.225, z: botZ + pz, sx: 3.2, sy: 0.55, sz: 0.15 });
        for (const wx of [-0.8, 0.8]) for (const rz of [-0.45, 0.45]) {
          goliathWheels.push({ x: cx + bx + wx, y: 11.18, z: botZ + rz, rx: Math.PI / 2, sx: 0.4, sy: 0.24, sz: 0.4 });
        }
      }
      // Hazard-striped equalizer sill beam (y ∈ [11.50, 13.70])
      goliathHazardBoxes.push({ x: cx, y: 12.60, z: botZ, sx: 20.0, sy: 2.20, sz: 4.2 });
      // Leg base shoes (y ∈ [13.70, 14.60])
      for (const lx of [-6.8, 6.8]) {
        goliathDarkBoxes.push({ x: cx + lx, y: 14.15, z: botZ, sx: 3.4, sy: 0.90, sz: 3.6 });
      }
      // Top saddle cap beam below twin girders (y ∈ [75.20, 78.60])
      goliathGirderOrange.push({ x: cx, y: (75.2 + G_BOT) / 2, z: topZ, sx: 10.4, sy: G_BOT - 75.2 + 0.02, sz: 5.4 });

      const legX = (lx, f) => cx + lx * (1 - 0.48 * f);
      const FLEX_R = 0.85;
      if (rigid) {
        // 강성다리: 굵은 상자형 (아래 2.8×3.0 → 위 2.4×2.6 m)
        for (const lx of [-6.8, 6.8]) {
          goliathLegPrisms.push(buildPrismaticBeamGeo(cx + lx, 14.60, botZ, 2.8, 3.0, cx + lx * 0.52, 75.20, topZ, 2.4, 2.6));
          // 무릎 버팀대: 다리 위쪽 → 거더 아래면 바깥쪽 (강결합 표시)
          const f = (64 - 14.6) / legSpanY;
          addStrut(goliathGirderOrange, new THREE.Vector3(legX(lx, f), 64, zAtY(64) + sg * 0.6), new THREE.Vector3(cx + lx * 0.52, G_BOT + 0.05, sg * 57.5), 1.2, 1.2);
        }
      } else {
        // 유연다리: 원형 강관 + 위끝 힌지(러그 2장 + x축 핀)
        for (const lx of [-6.8, 6.8]) {
          addStrut(goliathLegTubes, new THREE.Vector3(cx + lx, 14.3, zAtY(14.3)), new THREE.Vector3(cx + lx * 0.52, 74.3, zAtY(74.3)), FLEX_R, FLEX_R);
          goliathDarkBoxes.push({ x: cx + lx * 0.52, y: 74.55, z: topZ, sx: 2.2, sy: 1.3, sz: 1.5 });
        }
        goliathPins.push({ x: cx, y: 74.55, z: topZ, rz: Math.PI / 2, sx: 0.38, sy: 9.8, sz: 0.38 });
      }

      // 가로 연결보 (다리 안쪽 면 사이)
      const tLevels = [0.36, 0.68].map((frac) => {
        const yB = 14.60 + frac * legSpanY;
        const zB = botZ + frac * (topZ - botZ);
        const legHalfW = rigid ? (2.8 * (1 - frac) + 2.4 * frac) * 0.5 : FLEX_R;
        const xCenter = 6.8 * (1 - 0.48 * frac);
        const innerW = Math.max(1.2, 2 * (xCenter - legHalfW));
        goliathWhiteBoxes.push({ x: cx, y: yB, z: zB, sx: innerW, sy: 1.10, sz: 1.50 });
        if (rigid) {
          // 강성다리 모서리 가새: 다리 안쪽 면(연결보 8 m 아래) → 연결보 밑면 (가운데 계단탑 |x|<0.63 은 비움)
          const fLow = (yB - 8 - 14.6) / legSpanY;
          for (const sx of [-1, 1]) {
            const inner = Math.abs(legX(6.8, fLow) - cx) - (2.8 * (1 - fLow) + 2.4 * fLow) * 0.5;
            const tieInner = xCenter - legHalfW;
            addStrut(goliathGirderOrange, new THREE.Vector3(cx + sx * (inner - 0.3), yB - 8, zAtY(yB - 8)), new THREE.Vector3(cx + sx * Math.max(tieInner - 3.0, 1.6), yB - 0.55, zAtY(yB - 0.55)), 0.8, 0.8);
          }
        }
        return { frac, yB, zB };
      });

      // Side-1 stair/elevator tower cleanly split into 3 non-overlapping bays between sill, ties, and saddle
      if (sg === 1) {
        const pts = [
          { y0: 13.70, z0: botZ + (13.70 - 14.60) * ((topZ - botZ) / legSpanY), y1: tLevels[0].yB - 0.55 },
          { y0: tLevels[0].yB + 0.55, y1: tLevels[1].yB - 0.55 },
          { y0: tLevels[1].yB + 0.55, y1: 75.20 },
        ];
        const zAt = (y) => botZ + ((y - 14.60) / legSpanY) * (topZ - botZ);
        for (const bay of pts) {
          addStatic(
            buildPrismaticBeamGeo(cx, bay.y0, zAt(bay.y0), 1.25, 1.25, cx, bay.y1, zAt(bay.y1), 1.25, 1.25),
            craneWhiteTriMat,
            0,
            0,
            0,
            0,
            0,
            0,
            yard,
            true
          );
        }
      }
    }
  }

  addInstanced(new THREE.BoxGeometry(1, 1, 1), orangeGirderMat, goliathGirderOrange, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), railingMat, railingBoxes, yard, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), gratingMat, gratingBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), trolleyGreyMat, trolleyBoxes, yard, true);
  for (const lgGeo of goliathLegPrisms) {
    addStatic(lgGeo, orangeLegMat, 0, 0, 0, 0, 0, 0, yard, true);
  }
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneWhiteTriMat, goliathWhiteBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), hazardMat, goliathHazardBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneDarkTriMat, goliathDarkBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), windowGlassMat, goliathCabins);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), darkSteelMat, goliathCables);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 14), darkSteelMat, goliathWheels);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 18), orangeLegMat, goliathLegTubes, yard, true);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 12), darkSteelMat, goliathPins, yard, true);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xff2020,
    emissiveIntensity: 1.2,
    roughness: 0.3,
  });
  {
    const y0 = G_TOP; // 거더 윗면
    const at = (list, dy) => list.map((o) => ({ x: o.x, y: y0 + dy, z: o.z }));
    const lightHousingMat = new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.5, metalness: 0.6 });
    addInstanced(new THREE.BoxGeometry(0.36, 0.03, 0.36), darkSteelMat, at(obstLights, 0.015)); // 받침판
    addInstanced(new THREE.CylinderGeometry(0.045, 0.045, 0.55, 10), darkSteelMat, at(obstLights, 0.03 + 0.275), yard, true); // 파이프 기둥
    addInstanced(new THREE.CylinderGeometry(0.16, 0.13, 0.1, 18), lightHousingMat, at(obstLights, 0.58 + 0.05), yard, true); // 아래 하우징
    addInstanced(new THREE.CylinderGeometry(0.13, 0.14, 0.22, 18), beaconMat, at(obstLights, 0.68 + 0.11)); // 빨간 렌즈
    addInstanced(new THREE.CylinderGeometry(0.06, 0.15, 0.06, 18), lightHousingMat, at(obstLights, 0.9 + 0.03)); // 위 뚜껑
  }

  // ---------- 7. 도크 지브 크레인 (×4): 레일 주행 포털 + 이중붐(구스넥) 수평인입 ----------
  // 근거(공개 자료, 실제 도면 아님): 조선소 이중붐 수평인입 크레인 = 용량 ~250 t, 반경 ~70 m, 인양높이 ~70 m,
  // 포털 궤간 8~18 m (제작사 카탈로그) · 이중붐 도크 크레인 반경 37.5~72.5 m, 인양높이 50 m (Cranes Today).
  // 여기서는 궤간 7 m 단선 레일 2줄(z = ±46.5, ±53.5), 포털 높이 약 14 m, 최대 반경 약 47 m로 도크 폭(72 m)의 절반 이상을 덮는다.
  // 붐 각도·부재 단면·평형추 크기는 사진 기준 추정.
  const JIB_CZ = 50.0, JIB_HG = 3.5; // 레일 중심, 궤간/2
  for (const sg of [-1, 1]) {
    for (const rz of [JIB_CZ - JIB_HG, JIB_CZ + JIB_HG]) {
      addStatic(new THREE.BoxGeometry(340, 0.14, 1.2), dockWallMat, 0, 10.57, sg * rz);
      addStatic(new THREE.BoxGeometry(340, 0.14, 0.24), darkSteelMat, 0, 10.71, sg * rz);
    }
  }
  const jibWhite = [], jibOrange = [], jibDark = [], jibBlue = [], jibGlass = [], jibRopes = [], jibWheels = [], jibHook = [];
  const jibLegGeos = [];
  const cranePositions = [
    // x: 투광등 기둥(x = -140, -100, … 40 m 간격)과 골리앗(x -62 / 54 ± 11) 피해서 배치. yaw = 붐 방향(x축 기준, 라디안)
    { x: -148, sg: -1, yaw: Math.atan2(0.523, 0.853) },
    { x: -30, sg: 1, yaw: Math.atan2(-0.523, 0.853) },
    { x: 118, sg: -1, yaw: Math.atan2(0.523, -0.853) },
    { x: 132, sg: 1, yaw: Math.atan2(-0.523, -0.853) },
  ];
  const D2R = Math.PI / 180;
  for (const jc of cranePositions) {
    const cz = jc.sg * JIB_CZ;
    const dx = Math.cos(jc.yaw), dz = Math.sin(jc.yaw);
    const px = -dz, pz = dx;
    const W = (r, y, s = 0) => new THREE.Vector3(jc.x + r * dx + s * px, y, cz + r * dz + s * pz);
    const box = (list, r, y, s, lr, ly, ls) => { const v = W(r, y, s); list.push({ x: v.x, y: v.y, z: v.z, ry: -jc.yaw, sx: lr, sy: ly, sz: ls }); };

    // --- 포털 (레일 방향 x에 고정) ---
    for (const ex of [-4.5, 4.5]) {
      for (const ez of [-JIB_HG, JIB_HG]) {
        // 주행 대차 + 바퀴 2개
        jibDark.push({ x: jc.x + ex, y: 11.43, z: cz + ez, sx: 2.6, sy: 1.15, sz: 0.9 });
        for (const wx of [-0.7, 0.7]) for (const wz of [-0.52, 0.52]) jibWheels.push({ x: jc.x + ex + wx, y: 11.16, z: cz + ez + wz, rx: Math.PI / 2, sx: 0.38, sy: 0.12, sz: 0.38 });
        // 포털 다리 (아래 넓고 위로 모임)
        jibLegGeos.push(buildPrismaticBeamGeo(jc.x + ex, 12.0, cz + ez, 1.1, 1.1, jc.x + ex * 0.58, 24.0, cz + ez * 0.74, 0.9, 0.9));
      }
    }
    for (const ez of [-JIB_HG, JIB_HG]) jibWhite.push({ x: jc.x, y: 12.45, z: cz + ez, sx: 7.9, sy: 0.9, sz: 0.8 }); // 레일 위 실 보 (y 12.0~12.9)
    jibWhite.push({ x: jc.x, y: 24.6, z: cz, sx: 7.0, sy: 1.2, sz: 6.0 }); // 포털 머리 (y 24.0~25.2)
    jibBlue.push({ x: jc.x, y: 25.6, z: cz, sx: 2.9, sy: 0.8, sz: 2.9 }); // 선회 링 (y 25.2~26.0)

    // --- 선회부 (붐 방향으로 회전) ---
    box(jibWhite, -1.5, 28.5, 0, 10.0, 5.0, 5.4); // 기계실 r -6.5~3.5, y 26~31
    box(jibDark, -7.85, 28.0, 0, 2.5, 5.0, 5.0); // 평형추 r -9.1~-6.6
    box(jibWhite, 4.8, 28.6, 2.0, 2.4, 3.0, 2.2); // 운전실 (앞 왼쪽)
    box(jibGlass, 6.05, 29.0, 2.0, 0.08, 1.6, 1.8);
    box(jibGlass, -1.5, 29.6, 2.75, 7.0, 0.7, 0.06); // 기계실 창 띠
    box(jibDark, 3.0, 32.2, 0, 2.2, 2.4, 3.0); // 붐 발 받침 (y 31~33.4)
    // A프레임 (지붕 위 4다리 → 꼭짓점)
    const AP = W(-1.0, 47.0);
    for (const [rr, ss] of [[-5.0, -2.2], [-5.0, 2.2], [2.0, -2.2], [2.0, 2.2]]) addStrut(jibWhite, W(rr, 31.0, ss), W(-1.0 + rr * 0.08, 46.6, ss * 0.35), 0.7, 0.7);
    box(jibWhite, -1.0, 47.0, 0, 2.2, 0.9, 2.2);

    // --- 이중붐: 주붐(62°, 36 m) + 지브(-6°, 앞 30 m / 뒤 9 m) + 타이로드 ---
    const th = 62 * D2R, ph = -6 * D2R;
    const P = { r: 3.0, y: 33.4 };
    const T = { r: P.r + 36 * Math.cos(th), y: P.y + 36 * Math.sin(th) };
    const F = { r: T.r + 30 * Math.cos(ph), y: T.y + 30 * Math.sin(ph) };
    const Rr = { r: T.r - 9 * Math.cos(ph), y: T.y - 9 * Math.sin(ph) };
    for (const ss of [-0.9, 0.9]) addStrut(jibOrange, W(P.r, P.y, ss * 1.4), W(T.r, T.y, ss * 0.6), 0.75, 0.75); // 주붐 양쪽 현재(弦材)
    for (let k = 1; k <= 5; k++) { // 주붐 가로 연결재
      const t = k / 6, r = P.r + (T.r - P.r) * t, y = P.y + (T.y - P.y) * t, w = 1.4 + (0.6 - 1.4) * t;
      box(jibOrange, r, y, 0, 0.45, 0.45, 2 * 0.9 * w);
    }
    addStrut(jibOrange, W(Rr.r, Rr.y), W(T.r, T.y), 1.3, 1.3); // 지브 뒤 팔
    addStrut(jibOrange, W(T.r, T.y), W(F.r, F.y), 1.1, 1.1); // 지브 앞 팔
    box(jibDark, T.r, T.y, 0, 1.8, 1.8, 2.4); // 주붐-지브 핀 하우징
    box(jibDark, F.r + 0.4, F.y, 0, 1.4, 1.2, 1.2); // 끝단 시브
    addStrut(jibRopes, W(Rr.r, Rr.y), AP, 0.28, 0.28); // 타이로드 (지브 뒤끝 → A프레임 꼭짓점)
    // 평형추 레버 (A프레임 꼭짓점 → 뒤쪽) + 추
    const L2 = W(-9.0, 50.5);
    addStrut(jibOrange, AP, L2, 0.8, 0.8);
    box(jibDark, -9.6, 50.0, 0, 2.6, 2.6, 3.0);
    // 권상 와이어 → 훅 (y 40: 도크 바닥 레일 로봇 머리 위로 충분히 띄움)
    const hookY = 40.0;
    for (const ss of [-0.35, 0.35]) addStrut(jibRopes, W(F.r + 0.4, F.y - 0.6, ss), W(F.r + 0.4, hookY + 1.4, ss), 0.06, 0.06);
    addStrut(jibRopes, W(Rr.r, Rr.y + 0.2), W(F.r, F.y + 0.6), 0.05, 0.05); // 지브 위 와이어 (뒤 → 끝)
    box(jibHook, F.r + 0.4, hookY + 0.7, 0, 1.0, 1.4, 1.4);
    box(jibDark, F.r + 0.4, hookY - 0.3, 0, 0.35, 0.7, 0.35);
  }
  for (const g of jibLegGeos) addStatic(g, craneWhiteTriMat, 0, 0, 0, 0, 0, 0, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneWhiteTriMat, jibWhite, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), orangeGirderMat, jibOrange, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneDarkTriMat, jibDark, yard, true);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 24), craneBlueTriMat, jibBlue);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), windowGlassMat, jibGlass);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), darkSteelMat, jibRopes);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 12), darkSteelMat, jibWheels);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), hazardMat, jibHook);

  // ---------- 8. Blueprint-Grade Shipyard Halls, Office Annexes, Baghouse & Tank Farm ----------
  buildShipyardBuildings(yard, tex, {
    shedWallMat,
    shedRoofMat,
    dockWallMat,
    darkSteelMat,
    craneWhiteMat,
    windowGlassMat,
    shiBlueMat,
    hazardMat,
    safetyYellowMat,
  });

  // ---------- 야드 적치물: 블록 트랜스포터·강판 더미·H형강/철근 다발·강관 다발·대기 블록 ----------
  // 예전에는 같은 상자 14개였다. 실제 도크 옆 야드처럼 종류별로 바꾼다.
  //  · 블록 트랜스포터: 조선소 블록 운반차(약 28 × 7 m, 축선 10줄, 한쪽 끝 운전실) 위에 블록 적재 [치수 추정]
  //  · 강판 더미: 길이 12 m × 폭 3 m 후판을 각목 받침 위에 층층이 쌓음
  //  · H형강·철근 다발: 거치대(랙) 위 긴 부재 다발, 철근은 묶음 띠
  //  · 강관 다발: 지름 0.6 m 관을 피라미드로 쌓고 쐐기로 고정
  const rustBlocks = [];
  const steelBlocks = [];
  const blockSkids = [];
  const plates = [], dunnage = [], hbeams = [], rebar = [], straps = [], pipes = [], racks = [];
  const rebarMat = new THREE.MeshStandardMaterial({ color: 0x6b4a36, roughness: 0.82, metalness: 0.45 });
  const plateMat = new THREE.MeshStandardMaterial({ map: tex.hullBlockGrey.map, normalMap: tex.hullBlockGrey.normalMap, color: 0x9aa2aa, roughness: 0.6, metalness: 0.55 });
  const pipeMat = new THREE.MeshStandardMaterial({ map: tex.hullBlockRed.map, color: 0xb9876a, roughness: 0.7, metalness: 0.4 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.6, metalness: 0.1 });
  const G0 = 10.5; // 야드 바닥 높이

  // 선박 블록 놓기 (yard_blocks.js: 외판·내판·웨브 프레임·론지·러그가 있는 실제 블록 토막)
  const placeShipBlock = (spec, x, y, z, ry) => {
    const { group } = buildShipBlock(spec.type, spec);
    group.position.set(x, y, z);
    group.rotation.y = ry;
    group.updateMatrixWorld(true);
    yard.add(group);
  };
  const addTransporter = (bx, bz, ry, block) => {
    // 실물 사양 기반 자항식 트랜스포터 (yard_transporter.js): 데크 24 × 6.2 m, 데크 윗면 바닥+1.85 m
    const { deckTopY } = addBlockTransporter(yard, bx, G0, bz, ry);
    if (block) {
      // 받침 각목 위에 블록 (블록 폭이 데크보다 넓게 걸쳐 실림 — 실제 운반 모습)
      for (const off of [-6, 0, 6]) {
        blockSkids.push({ x: bx + off * Math.cos(ry), y: deckTopY + 0.2, z: bz - off * Math.sin(ry), ry, sx: 0.8, sy: 0.4, sz: 6.0 });
      }
      placeShipBlock(block, bx, deckTopY + 0.4, bz, ry);
    }
  };

  const addPlateStack = (bx, bz, ry, n) => {
    for (const off of [-4.5, 0, 4.5]) dunnage.push({ x: bx + off * Math.cos(ry), y: G0 + 0.15, z: bz - off * Math.sin(ry), ry, sx: 0.25, sy: 0.3, sz: 3.6 });
    for (let k = 0; k < n; k++) {
      const jitter = ((k * 37) % 7) * 0.05 - 0.15;
      plates.push({ x: bx + jitter, y: G0 + 0.32 + k * 0.042, z: bz - jitter * 0.6, ry: ry + jitter * 0.02, sx: 12, sy: 0.04, sz: 3.0 });
    }
  };

  const addBeamRack = (bx, bz, ry, kind) => {
    // 랙: 기둥 쌍 3개 + 가로대
    for (const off of [-5, 0, 5]) {
      const cx = bx + off * Math.cos(ry), cz = bz - off * Math.sin(ry);
      racks.push({ x: cx, y: G0 + 0.6, z: cz, ry, sx: 0.3, sy: 0.3, sz: 3.4 });
      for (const side of [-1.6, 1.6]) racks.push({ x: cx + side * Math.sin(ry), y: G0 + 1.1, z: cz + side * Math.cos(ry), ry, sx: 0.2, sy: 1.4, sz: 0.2 });
    }
    if (kind === 'H') {
      // H형강 12 m: 웨브 + 플랜지 2장, 2단 × 5개
      for (let r = 0; r < 2; r++) for (let c = 0; c < 5; c++) {
        const dz = -1.2 + c * 0.6, y = G0 + 0.95 + r * 0.42;
        const x = bx + dz * Math.sin(ry), z = bz + dz * Math.cos(ry);
        hbeams.push({ x, y, z, ry, sx: 12, sy: 0.36, sz: 0.02 });
        hbeams.push({ x, y: y + 0.18, z, ry, sx: 12, sy: 0.025, sz: 0.3 });
        hbeams.push({ x, y: y - 0.18, z, ry, sx: 12, sy: 0.025, sz: 0.3 });
      }
    } else {
      // 철근 다발: D25 철근 묶음 4개 (묶음마다 가는 봉 다발 + 파란 띠 3곳)
      for (let c = 0; c < 4; c++) {
        const dz0 = -1.1 + c * 0.75;
        for (let i = 0; i < 18; i++) {
          const dz = dz0 + ((i % 6) - 2.5) * 0.06, y = G0 + 0.86 + Math.floor(i / 6) * 0.06;
          rebar.push({ x: bx + dz * Math.sin(ry), y, z: bz + dz * Math.cos(ry), ry, rz: Math.PI / 2, sx: 0.025, sy: 11.6, sz: 0.025 });
        }
        for (const off of [-4, 0, 4]) straps.push({ x: bx + off * Math.cos(ry) + dz0 * Math.sin(ry), y: G0 + 0.92, z: bz - off * Math.sin(ry) + dz0 * Math.cos(ry), ry, sx: 0.08, sy: 0.24, sz: 0.42 });
      }
    }
  };

  const addPipeBundle = (bx, bz, ry) => {
    for (const off of [-4, 0, 4]) dunnage.push({ x: bx + off * Math.cos(ry), y: G0 + 0.15, z: bz - off * Math.sin(ry), ry, sx: 0.25, sy: 0.3, sz: 3.8 });
    const r = 0.3;
    for (let row = 0; row < 3; row++) for (let c = 0; c < 5 - row; c++) {
      const dz = (c - (4 - row) / 2) * 2 * r;
      const y = G0 + 0.3 + r + row * r * 1.732;
      pipes.push({ x: bx + dz * Math.sin(ry), y, z: bz + dz * Math.cos(ry), ry, rz: Math.PI / 2, sx: r, sy: 10, sz: r });
    }
  };

  // ---------- 야드 배치: 차량 통로와 자재 적치장을 분리 (민규 실제 도크 견학, 2026-12-15) ----------
  // 실제 도크 옆 야드: 도크 쪽부터 [크레인 레일] → [보행자 통로] → [차량 통로(양방향 2차선)] → [자재 적치장] → [공장동].
  // 트랜스포터는 차선 위에서 선박 블록 위주로 옮기고, 자재는 종류별 구역(노란 테두리 + 구역 이름) 안에만 둔다.
  // 공장 출입문 앞은 비워 두고(문 앞 진입로), 차선과 이어지게 한다. 치수는 사진·현장 설명 기준 추정.
  const LANE = { walk0: 61.5, walk1: 63.5, in0: 64.5, mid: 72.5, out1: 80.5, zone0: 82.5, zone1: 96.5 };
  const LANE_IN = (LANE.in0 + LANE.mid) / 2, LANE_OUT = (LANE.mid + LANE.out1) / 2; // 차선 중심 68.5 / 76.5
  const X0 = -172, X1 = 168; // 통로 x 범위 (선미 끝벽 ~ 케이슨 게이트 앞)
  // 공장 출입문 x (yard_buildings.js halls 의 x + doors.dx)
  const DOORS = { '-1': [-142, -94, -22, 58], '1': [-128, -62, 15, 77] };
  const DOOR_HALF = 11; // 문 앞 진입로 반폭
  // 구역: 문 앞 진입로 사이 빈칸에 종류별로 묶어 배치
  const ZONES = [
    { sg: -1, x0: -170, x1: -155, kind: 'pipe', name: 'S-1 강관' },
    { sg: -1, x0: -129, x1: -107, kind: 'H', name: 'S-2 H형강' },
    { sg: -1, x0: -81, x1: -35, kind: 'block', name: 'S-3 블록 대기장' },
    { sg: -1, x0: -9, x1: 45, kind: 'plate', name: 'S-4 강판 적치장' },
    { sg: -1, x0: 71, x1: 112, kind: 'container', name: 'S-5 자재 컨테이너' },
    { sg: -1, x0: 116, x1: 166, kind: 'block', name: 'S-6 블록 대기장' },
    { sg: 1, x0: -170, x1: -141, kind: 'plate', name: 'N-1 강판 적치장' },
    { sg: 1, x0: -115, x1: -75, kind: 'R', name: 'N-2 철근' },
    { sg: 1, x0: -49, x1: 2, kind: 'pipe', name: 'N-3 강관' },
    { sg: 1, x0: 28, x1: 64, kind: 'container', name: 'N-4 자재 컨테이너' },
    { sg: 1, x0: 90, x1: 166, kind: 'block', name: 'N-5 블록 대기장' },
  ];

  // --- 바닥 도색 (한 장의 캔버스 텍스처, 한쪽당 x 350 m × z 38 m, 10 px/m) ---
  const PPM = 10, MZ0 = 60, MZ1 = 98;
  const paintSide = (sg) => {
    const W = 350 * PPM, H = (MZ1 - MZ0) * PPM;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const X = (x) => (x + 175) * PPM, Y = (d) => (d - MZ0) * PPM; // d = |z|
    const hline = (d, x0, x1, w, col, dash) => { c.strokeStyle = col; c.lineWidth = w * PPM; c.setLineDash(dash ? dash.map((v) => v * PPM) : []); c.beginPath(); c.moveTo(X(x0), Y(d)); c.lineTo(X(x1), Y(d)); c.stroke(); };
    const rect = (x0, x1, d0, d1, w, col) => { c.strokeStyle = col; c.lineWidth = w * PPM; c.setLineDash([]); c.strokeRect(X(x0), Y(d0), (x1 - x0) * PPM, (d1 - d0) * PPM); };
    const text = (s, x, d, size, col, rot = 0, align = 'center') => {
      c.save(); c.translate(X(x), Y(d)); c.rotate(rot); if (sg < 0) c.scale(1, -1); // z- 쪽은 도크 쪽에서 읽히게
      c.fillStyle = col; c.font = `700 ${size * PPM}px "Malgun Gothic","Noto Sans KR","Apple SD Gothic Neo","WenQuanYi Zen Hei",sans-serif`;
      c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, 0, 0); c.restore();
    };
    const arrow = (x, d, dir) => { // 차선 진행 방향 화살표 (길이 6 m)
      c.save(); c.translate(X(x), Y(d)); c.scale(dir, 1); c.fillStyle = 'rgba(245,245,240,0.9)';
      c.beginPath(); const p = PPM;
      c.moveTo(-3 * p, -0.35 * p); c.lineTo(1 * p, -0.35 * p); c.lineTo(1 * p, -1.1 * p); c.lineTo(3 * p, 0); c.lineTo(1 * p, 1.1 * p); c.lineTo(1 * p, 0.35 * p); c.lineTo(-3 * p, 0.35 * p);
      c.closePath(); c.fill(); c.restore();
    };
    const doors = DOORS[String(sg)];
    // 보행자 통로 (녹색)
    c.fillStyle = 'rgba(34,139,84,0.55)'; c.fillRect(X(X0), Y(LANE.walk0), (X1 - X0) * PPM, (LANE.walk1 - LANE.walk0) * PPM);
    hline(LANE.walk0, X0, X1, 0.2, '#f5c518');
    for (let x = X0 + 20; x < X1; x += 45) text('보행자 통로', x, (LANE.walk0 + LANE.walk1) / 2, 1.3, 'rgba(255,255,255,0.92)');
    // 차량 통로 바탕 (약간 어두운 포장) + 문 앞 진입로
    c.fillStyle = 'rgba(46,50,54,0.48)';
    c.fillRect(X(X0), Y(LANE.in0), (X1 - X0) * PPM, (LANE.out1 - LANE.in0) * PPM);
    for (const dx of doors) c.fillRect(X(dx - DOOR_HALF), Y(LANE.out1), DOOR_HALF * 2 * PPM, (MZ1 - LANE.out1) * PPM);
    // 차선: 바깥 흰 실선, 가운데 노란 점선
    hline(LANE.in0, X0, X1, 0.25, '#f4f4f0');
    hline(LANE.mid - 0.15, X0, X1, 0.15, '#f5c518', [3, 3]);
    hline(LANE.mid + 0.15, X0, X1, 0.15, '#f5c518', [3, 3]);
    // 바깥 경계선: 문 앞 진입로는 끊는다
    let xs = X0;
    for (const dx of [...doors].sort((a, b) => a - b)) { hline(LANE.out1, xs, dx - DOOR_HALF, 0.25, '#f4f4f0'); xs = dx + DOOR_HALF; }
    hline(LANE.out1, xs, X1, 0.25, '#f4f4f0');
    // 문 앞 진입로 테두리 + 정지선 + 보행자 횡단보도
    for (const dx of doors) {
      for (const ex of [dx - DOOR_HALF, dx + DOOR_HALF]) { c.strokeStyle = '#f4f4f0'; c.lineWidth = 0.25 * PPM; c.setLineDash([]); c.beginPath(); c.moveTo(X(ex), Y(LANE.out1)); c.lineTo(X(ex), Y(MZ1)); c.stroke(); }
      hline(LANE.out1 + 1.0, dx - DOOR_HALF, dx + DOOR_HALF, 0.5, '#f4f4f0');
      c.fillStyle = 'rgba(245,245,240,0.85)';
      for (let x = dx - DOOR_HALF + 1; x < dx + DOOR_HALF - 0.5; x += 1.5) c.fillRect(X(x), Y(LANE.out1 + 2.2), 0.75 * PPM, 3.0 * PPM);
      text('출입로', dx, LANE.out1 + 9, 1.8, 'rgba(255,255,255,0.9)');
    }
    // 진행 방향 화살표 + 차선 글씨 (우측통행 기준 안쪽 차선 +x, 바깥 차선 −x)
    const dirIn = sg > 0 ? -1 : 1;
    for (let x = X0 + 14; x < X1 - 6; x += 32) { arrow(x, LANE_IN, dirIn); arrow(x + 16, LANE_OUT, -dirIn); }
    for (let x = X0 + 30; x < X1 - 10; x += 96) { text('차량 통로 · 트랜스포터', x, LANE_IN, 1.6, 'rgba(245,245,240,0.85)'); text('제한속도 10 km/h', x + 48, LANE_OUT, 1.6, 'rgba(245,245,240,0.85)'); }
    // 차선과 적치장 사이 완충 띠 (노랑 실선)
    hline(LANE.zone0 - 0.6, X0, X1, 0.15, '#f5c518');
    // 적치 구역: 노란 테두리 + 옅은 바탕 + 구역 이름
    for (const zn of ZONES.filter((q) => q.sg === sg)) {
      c.fillStyle = 'rgba(250,204,21,0.10)';
      c.fillRect(X(zn.x0), Y(LANE.zone0), (zn.x1 - zn.x0) * PPM, (LANE.zone1 - LANE.zone0) * PPM);
      rect(zn.x0, zn.x1, LANE.zone0, LANE.zone1, 0.45, '#ffd21a');
      // 모서리 빗금(안전 표시)
      c.save(); c.beginPath(); c.rect(X(zn.x0), Y(LANE.zone0), 2.2 * PPM, (LANE.zone1 - LANE.zone0) * PPM); c.clip();
      c.strokeStyle = 'rgba(245,197,24,0.9)'; c.lineWidth = 0.3 * PPM;
      for (let k = -6; k < 20; k++) { c.beginPath(); c.moveTo(X(zn.x0), Y(LANE.zone0 + k)); c.lineTo(X(zn.x0 + 3), Y(LANE.zone0 + k + 3)); c.stroke(); }
      c.restore();
      text(zn.name, zn.x0 + 3, LANE.zone0 + 1.5, 1.9, '#ffd21a', 0, 'left');
    }
    // 끝 처리: 선미 쪽 회차 구역 표시
    text('회차', X0 + 4, (LANE.in0 + LANE.out1) / 2, 2.2, 'rgba(245,245,240,0.8)', sg > 0 ? -Math.PI / 2 : Math.PI / 2);
    const tx = new THREE.CanvasTexture(cv);
    tx.colorSpace = THREE.SRGBColorSpace;
    tx.anisotropy = 8;
    const g = new THREE.BufferGeometry();
    const zA = sg * MZ0, zB = sg * MZ1;
    // uv: u = x, v = 1 − (|z| − MZ0)/(MZ1 − MZ0)  (캔버스 위쪽 = 도크 쪽)
    g.setAttribute('position', new THREE.Float32BufferAttribute([-175, 0, zA, 175, 0, zA, 175, 0, zB, -175, 0, zB], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex(sg > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
    const m = new THREE.MeshStandardMaterial({ map: tx, transparent: true, roughness: 0.82, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.y = G0 + 0.012;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.name = 'YARD_MARKINGS_' + (sg > 0 ? 'N' : 'S');
    yard.add(mesh);
  };
  paintSide(-1);
  paintSide(1);

  // --- 적치 구역 채우기 (종류별로 줄 맞춰) ---
  const containers = [], containerMats = [];
  const blockStools = [];
  const ROW_A = LANE.zone0 + 3.6, ROW_B = LANE.zone1 - 3.6; // 구역 안 두 줄 (|z| 86.1, 92.9)
  const fillZone = (zn) => {
    const { sg, x0, x1, kind } = zn;
    const zA = sg * ROW_A, zB = sg * ROW_B;
    if (kind === 'plate') {
      for (let x = x0 + 8.5; x + 6.5 <= x1; x += 13.5) {
        addPlateStack(x, zA, 0, 8 + ((x * 7) & 7));
        addPlateStack(x, zB, 0, 12 + ((x * 3) & 3));
      }
    } else if (kind === 'H' || kind === 'R') {
      for (let x = x0 + 8.5; x + 6.5 <= x1; x += 13.5) { addBeamRack(x, zA, 0, kind); addBeamRack(x, zB, 0, kind); }
    } else if (kind === 'pipe') {
      for (let x = x0 + 7; x + 5.5 <= x1; x += 12) { addPipeBundle(x, zA, 0); addPipeBundle(x, zB, 0); }
    } else if (kind === 'container') {
      // 20 ft 컨테이너(6.06 × 2.44 × 2.59 m) 3줄, 일부 2단
      let n = 0;
      for (let x = x0 + 5; x + 3.5 <= x1; x += 7.6) {
        for (const d of [LANE.zone0 + 3.0, LANE.zone0 + 7.0, LANE.zone0 + 11.0]) {
          const k = n++ % 4;
          containers.push({ k, x, y: G0 + 1.295, z: sg * d, sx: 6.06, sy: 2.59, sz: 2.44 });
          if ((n * 5) % 7 === 0) containers.push({ k: (k + 1) % 4, x, y: G0 + 1.295 + 2.59, z: sg * d, sx: 6.06, sy: 2.59, sz: 2.44 });
        }
      }
    } else if (kind === 'block') {
      // 대기 블록: 받침대(스툴) 위에 종류별 실제 블록 (이중저·호퍼·뒤집은 갑판 블록)
      const kinds = [
        { type: 'db', length: 16, primer: 'red' },
        { type: 'hopper', length: 16, primer: 'red', mirror: sg > 0 },
        { type: 'deck', length: 16, primer: 'grey' },
        { type: 'hopper', length: 16, primer: 'grey', mirror: sg < 0 },
      ];
      let n = (x0 > 0 ? 1 : 0);
      const zc = sg * (LANE.zone0 + LANE.zone1) / 2;
      for (let x = x0 + 10; x + 9 <= x1; x += 19) {
        for (const ox of [-6, 0, 6]) for (const oz of [-4.5, -1.5, 1.5]) blockStools.push({ x: x + ox, y: G0 + 0.45, z: zc + oz, sx: 1.0, sy: 0.9, sz: 1.0 });
        placeShipBlock(kinds[n % kinds.length], x, G0 + 0.9, zc, 0);
        n++;
      }
    }
  };
  for (const zn of ZONES) fillZone(zn);

  // --- 트랜스포터: 차선 위에서 선박 블록 운반 (빈 차는 블록 받으러 가는 중) ---
  // 우측통행: 안쪽 차선 진행 방향 = z− 쪽 +x, z+ 쪽 −x (바닥 화살표와 같음)
  addTransporter(-40, -LANE_IN, 0, { type: 'hopper', length: 16, primer: 'red' });
  addTransporter(100, -LANE_OUT, Math.PI, null);
  addTransporter(-110, LANE_IN, Math.PI, { type: 'db', length: 18, primer: 'grey' });
  addTransporter(120, LANE_OUT, 0, null);
  // 공장(N 둘째 동) 문에서 블록을 싣고 차선으로 나오는 차 — 뒤집은 상갑판 블록
  addTransporter(-62, 91.5, -Math.PI / 2, { type: 'deck', length: 18, primer: 'red' });

  const containerPalette = [0x1f5fa8, 0x2f7d4f, 0xb4532a, 0x8a8f96];
  const corrCv = document.createElement('canvas'); corrCv.width = 256; corrCv.height = 64;
  {
    const c = corrCv.getContext('2d');
    for (let i = 0; i < 256; i += 8) { c.fillStyle = (i / 8) % 2 ? '#d9d9d9' : '#ffffff'; c.fillRect(i, 0, 8, 64); }
    c.fillStyle = '#9a9a9a'; c.fillRect(0, 0, 256, 3); c.fillRect(0, 61, 256, 3);
  }
  const corrTex = new THREE.CanvasTexture(corrCv);
  corrTex.colorSpace = THREE.SRGBColorSpace;
  containerPalette.forEach((col, k) => {
    const mat = new THREE.MeshStandardMaterial({ color: col, map: corrTex, roughness: 0.7, metalness: 0.35 });
    addInstanced(new THREE.BoxGeometry(1, 1, 1), mat, containers.filter((t) => t.k === k), yard, true);
  });

  const skidTimberMat = new THREE.MeshStandardMaterial({
    map: tex.keelTimber.map,
    normalMap: tex.keelTimber.normalMap,
    roughness: 0.86,
    metalness: 0.04,
  });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  addInstanced(unitBox, skidTimberMat, blockSkids);
  addInstanced(unitBox, skidTimberMat, dunnage);
  addInstanced(unitBox, darkSteelMat, blockStools, yard, true);
  addInstanced(unitBox, blockRedMat, rustBlocks, yard, true);
  addInstanced(unitBox, blockGreyMat, steelBlocks, yard, true);
  addInstanced(unitBox, plateMat, plates, yard, true);
  addInstanced(unitBox, darkSteelMat, hbeams, yard, true);
  addInstanced(unitBox, darkSteelMat, racks, yard, true);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), rebarMat, rebar, yard, true);
  addInstanced(unitBox, strapMat, straps);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 20, 1, true), pipeMat, pipes, yard, true);

  // Yard Floodlight Masts (Z = ±44.5 m) — cross-arm bracket ON TOP of pole, housing clear in front
  const poles = [];
  const brackets = [];
  const lampHeads = [];
  for (const sg of [-1, 1]) {
    for (let x = -140; x <= 140; x += 40) {
      poles.push({ x, y: 24.5, z: sg * 44.5, sx: 0.35, sy: 28.0, sz: 0.35 }); // y ∈ [10.5, 38.5]
      brackets.push({ x, y: 38.65, z: sg * 44.1, sx: 1.4, sy: 0.30, sz: 1.5 }); // y ∈ [38.5, 38.8]
      lampHeads.push({ x, y: 39.25, z: sg * 43.8, sx: 2.2, sy: 0.90, sz: 0.9 }); // y ∈ [38.8, 39.7] flush atop bracket!
    }
  }
  addInstanced(new THREE.CylinderGeometry(0.28, 0.45, 1, 8), darkSteelMat, poles);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, brackets);
  const floodLampMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xffe4b5,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });
  addInstanced(new THREE.BoxGeometry(1, 1, 1), floodLampMat, lampHeads);

  // ---------- 9. Time-of-Day Atmosphere Sync ----------
  const dayTop = new THREE.Color(0x28588c);
  const dayMid = new THREE.Color(0x709bc6);
  const dayHor = new THREE.Color(0xcbdbe9);
  const duskTop = new THREE.Color(0x243356);
  const duskMid = new THREE.Color(0x885c6b);
  const duskHor = new THREE.Color(0xe39b66);
  const nightTop = new THREE.Color(0x060b16);
  const nightMid = new THREE.Color(0x0d182d);
  const nightHor = new THREE.Color(0x182a45);

  const seaDay = new THREE.Color(0xffffff);
  const seaDusk = new THREE.Color(0xd1b39d);
  const seaNight = new THREE.Color(0x2d425c);

  const mtnDay = new THREE.Color(0xf4f7fa);
  const mtnDusk = new THREE.Color(0xc8a391);
  const mtnNight = new THREE.Color(0x2a394d);

  function updateAtmosphere(day, low, el, az) {
    skyUniforms.uSunDir.value
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
      .normalize();
    skyUniforms.uSunGlow.value = 0.25 + 0.75 * day;
    skyUniforms.uSunColor.value.setRGB(1.0, 0.95 - 0.35 * low, 0.85 - 0.55 * low);

    const nightFrac = Math.max(0, Math.min(1, 1 - day * 1.4));
    const duskFrac = Math.max(0, Math.min(1, low * (1 - nightFrac * 0.7)));

    skyUniforms.uTopColor.value.copy(nightTop).lerp(dayTop, day).lerp(duskTop, duskFrac * 0.6);
    skyUniforms.uMidColor.value.copy(nightMid).lerp(dayMid, day).lerp(duskMid, duskFrac * 0.7);
    skyUniforms.uHorizonColor.value.copy(nightHor).lerp(dayHor, day).lerp(duskHor, duskFrac * 0.78);
    skyUniforms.uCloudTint.value.copy(nightHor).lerp(new THREE.Color(0xf8fafc), day).lerp(duskHor, duskFrac * 0.55);
    skyUniforms.uCloudVis.value = 0.18 + 0.82 * day;

    fog.color.copy(skyUniforms.uHorizonColor.value);
    fog.density = 0.00046 + 0.00018 * nightFrac;

    seaMat.color.copy(seaNight).lerp(seaDay, day).lerp(seaDusk, duskFrac * 0.55);
    mtnMat.color.copy(mtnNight).lerp(mtnDay, day).lerp(mtnDusk, duskFrac * 0.45);

    const lampOn = Math.max(0, Math.min(1, 1.0 - day * 1.15));
    floodLampMat.emissiveIntensity = 0.2 + 2.4 * lampOn;
    beaconMat.emissiveIntensity = 0.7 + 1.8 * lampOn;
    setTransporterLamps(lampOn);
    K.req();
  }

  K.onTimeChange = updateAtmosphere;
  updateAtmosphere(0.94, 0.0, 0.45, 2.55);
}

initSamsungShipyard();
