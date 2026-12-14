// 삼성중공업 거제조선소 드라이도크 야드 · 골리앗 크레인 · 반목 무간섭(Zero-Overlap) 리모델링 & 실사 PBR
import * as THREE from 'three';
import { createYardTextures } from './yard_textures.js';
import { buildShipyardBuildings } from './yard_buildings.js';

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
      if (document.hidden || t - last < 50) return; // 약 20 fps면 물결엔 충분, 노트북 부담 줄임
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
  const orangeGirderMat = new THREE.MeshStandardMaterial({
    map: tex.orangeSteel.map,
    normalMap: tex.orangeSteel.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: tex.orangeSteel.roughnessMap,
    roughness: 0.44,
    metalness: 0.28,
  });
  const orangeLegMat = new THREE.MeshStandardMaterial({
    map: tex.orangeLeg.map,
    normalMap: tex.orangeLeg.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: tex.orangeLeg.roughnessMap,
    roughness: 0.46,
    metalness: 0.26,
  });
  const craneWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.46, metalness: 0.15 });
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
  const samsungSignMat = new THREE.MeshStandardMaterial({
    map: tex.samsungSign.map,
    normalMap: tex.samsungSign.normalMap,
    roughness: 0.38,
    metalness: 0.24,
  });

  const goliathGirderOrange = [];
  const goliathLegPrisms = [];
  const goliathWhiteBoxes = [];
  const goliathHazardBoxes = [];
  const goliathDarkBoxes = [];
  const goliathCabins = [];
  const goliathCables = [];
  const goliathBeacons = [];

  // 골리앗 윗부분 (실사 사진 기준 재모델링):
  //  · 하나의 깊은 상자형 주거더(폭 9 m, 높이 9 m), 양 끝은 아래가 짧은 사다리꼴로 깎임
  //  · 거더 윗면: 양쪽 점검 통로(그레이팅) + 난간, 트롤리 레일, 한쪽 끝 기계실
  //  · 거더 아래에 매달린 트롤리 2대(회색 하우스, 운전실 창) + 트롤리마다 와이어 다발 2줄 → 훅 블록
  const G_TOP = 85.0, G_BOT = 76.0, G_HALF_W = 4.5, G_HALF_L = 68.0, G_TAPER = 9.0;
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
  const trolleyGreyMat = new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.55, metalness: 0.25 });
  const railingMat = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.5, metalness: 0.3 });
  const gratingMat = new THREE.MeshStandardMaterial({ color: 0x5b636c, roughness: 0.8, metalness: 0.5 });
  const railingBoxes = [];
  const gratingBoxes = [];
  const trolleyBoxes = [];

  for (const cx of [-62, 54]) {
    // 1. 주거더 (사다리꼴 끝단 상자형)
    addStatic(girderGeo, orangeGirderMat, cx, 0, 0, 0, 0, 0, yard, true);
    // 거더 옆면 보강 리브 (세로 스티프너, 5 m 간격)
    for (let z = -G_HALF_L + G_TAPER + 2; z <= G_HALF_L - G_TAPER - 2; z += 5) {
      for (const sx of [-1, 1]) goliathGirderOrange.push({ x: cx + sx * (G_HALF_W + 0.08), y: (G_TOP + G_BOT) / 2, z, sx: 0.16, sy: G_TOP - G_BOT - 0.4, sz: 0.35 });
    }
    // 기존 로고 판은 거더 옆면에 그대로
    addStatic(new THREE.PlaneGeometry(46, 5.2), samsungSignMat, cx - G_HALF_W - 0.2, 80.6, 0, 0, -Math.PI / 2);
    addStatic(new THREE.PlaneGeometry(46, 5.2), samsungSignMat, cx + G_HALF_W + 0.2, 80.6, 0, 0, Math.PI / 2);
    // 끝단 경광등
    for (const dz of [-G_HALF_L + 1, G_HALF_L - 1]) {
      goliathDarkBoxes.push({ x: cx, y: G_TOP + 0.6, z: dz, sx: 0.22, sy: 1.2, sz: 0.22 });
      goliathBeacons.push({ x: cx, y: G_TOP + 1.9, z: dz });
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
    goliathCabins.push({ x: cx + 2.82, y: G_TOP + 3.0, z: -57.0, sx: 0.06, sy: 1.4, sz: 6.0 });

    // 4. 거더 아래 트롤리 레일 (하부 플랜지 양옆)
    for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 3.6, y: G_BOT - 0.2, z: 0, sx: 0.5, sy: 0.4, sz: (G_HALF_L - G_TAPER) * 2 - 2 });

    // 5. 매달린 트롤리 2대 (사진처럼 회색 하우스가 거더 아래에 붙어 움직임)
    for (const [tz, hookY] of [[-16, 40.0], [10, 52.0]]) {
      // 휠 새들(레일을 감싸는 주행 대차)
      for (const sx of [-1, 1]) goliathDarkBoxes.push({ x: cx + sx * 3.6, y: G_BOT - 0.9, z: tz, sx: 1.2, sy: 1.0, sz: 7.6 });
      // 하우스 본체
      trolleyBoxes.push({ x: cx, y: G_BOT - 3.4, z: tz, sx: 8.6, sy: 4.0, sz: 7.0 });
      // 아래 기어 박스·드럼 덮개
      goliathDarkBoxes.push({ x: cx, y: G_BOT - 5.8, z: tz, sx: 7.4, sy: 0.8, sz: 5.6 });
      // 운전실 (한쪽 옆에 매달린 유리창 캡)
      trolleyBoxes.push({ x: cx - 5.6, y: G_BOT - 4.2, z: tz + 1.5, sx: 2.6, sy: 2.6, sz: 3.0 });
      goliathCabins.push({ x: cx - 6.92, y: G_BOT - 4.0, z: tz + 1.5, sx: 0.06, sy: 1.5, sz: 2.6 });
      goliathCabins.push({ x: cx - 5.6, y: G_BOT - 4.0, z: tz + 3.02, sx: 2.2, sy: 1.5, sz: 0.06 });
      // 하우스 옆 창 띠
      for (const sx of [-1, 1]) goliathCabins.push({ x: cx + sx * 4.32, y: G_BOT - 2.6, z: tz, sx: 0.06, sy: 0.8, sz: 5.4 });
      // 와이어 다발 2줄 (줄마다 4가닥) → 훅 블록
      const yTop = G_BOT - 6.2;
      for (const bz of [-2.0, 2.0]) {
        for (const [ox, oz] of [[-0.9, -0.35], [-0.3, 0.35], [0.3, -0.35], [0.9, 0.35]]) {
          addStrut(goliathCables, new THREE.Vector3(cx + ox, yTop, tz + bz + oz), new THREE.Vector3(cx + ox * 0.7, hookY + 2.2, tz + bz + oz * 0.7), 0.09, 0.09);
        }
        // 훅 블록 (시브 상자 + 훅)
        goliathHazardBoxes.push({ x: cx, y: hookY + 1.2, z: tz + bz, sx: 2.6, sy: 2.0, sz: 1.4 });
        goliathDarkBoxes.push({ x: cx, y: hookY - 0.3, z: tz + bz, sx: 0.5, sy: 1.0, sz: 0.5 });
      }
    }

    // 8. A-Frame Portal Legs, Bogies, Sills, Horizontal Tie Beams & Non-Intersecting Stair Core
    for (const sg of [-1, 1]) {
      const topZ = sg * 46.5;
      const botZ = sg * 58.0;

      // Wheel bogie trucks on rails (y ∈ [10.78, 11.50])
      for (const bx of [-7.6, -3.2, 3.2, 7.6]) {
        goliathDarkBoxes.push({ x: cx + bx, y: 11.14, z: botZ, sx: 3.2, sy: 0.72, sz: 2.2 });
      }
      // Hazard-striped equalizer sill beam (y ∈ [11.50, 13.70])
      goliathHazardBoxes.push({ x: cx, y: 12.60, z: botZ, sx: 20.0, sy: 2.20, sz: 4.2 });
      // Leg base shoes (y ∈ [13.70, 14.60])
      for (const lx of [-6.8, 6.8]) {
        goliathDarkBoxes.push({ x: cx + lx, y: 14.15, z: botZ, sx: 3.4, sy: 0.90, sz: 3.6 });
      }
      // Top saddle cap beam below twin girders (y ∈ [75.20, 78.60])
      goliathGirderOrange.push({ x: cx, y: (75.2 + G_BOT) / 2, z: topZ, sx: 10.4, sy: G_BOT - 75.2 + 0.02, sz: 5.4 });

      // True prismatic sloped legs: flush horizontal bottom y = 14.60 and top y = 75.20 (ZERO corner poke!)
      for (const lx of [-6.8, 6.8]) {
        goliathLegPrisms.push(
          buildPrismaticBeamGeo(cx + lx, 14.60, botZ, 2.2, 2.5, cx + lx * 0.52, 75.20, topZ, 2.0, 2.3)
        );
      }

      // Horizontal tie beams spanning exact inner face-to-face width between sloped orange legs
      const legSpanY = 75.20 - 14.60;
      const tLevels = [0.36, 0.68].map((frac) => {
        const yB = 14.60 + frac * legSpanY;
        const zB = botZ + frac * (topZ - botZ);
        const legHalfW = (2.2 * (1 - frac) + 2.0 * frac) * 0.5;
        const xCenter = 6.8 * (1 - 0.48 * frac);
        const innerW = Math.max(1.2, 2 * (xCenter - legHalfW));
        goliathWhiteBoxes.push({ x: cx, y: yB, z: zB, sx: innerW, sy: 1.10, sz: 1.50 });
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
            craneWhiteMat,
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
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneWhiteMat, goliathWhiteBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), hazardMat, goliathHazardBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, goliathDarkBoxes, yard, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), windowGlassMat, goliathCabins);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), darkSteelMat, goliathCables);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xff2020,
    emissiveIntensity: 1.2,
    roughness: 0.3,
  });
  addInstanced(new THREE.SphereGeometry(0.7, 10, 8), beaconMat, goliathBeacons);

  // ---------- 7. Dockside Jib Cranes (×4) — Flush Aligned & Zero-Overlap ----------
  const jibBoomList = [];
  const jibCables = [];
  const jibPedestals = [];
  const jibTowers = [];
  const jibCollars = [];
  const jibCabs = [];
  const jibMasts = [];
  const cranePositions = [
    { x: -148, z: -48, yaw: 0.45 },
    { x: -36, z: 48, yaw: -2.4 },
    { x: 118, z: -48, yaw: 0.85 },
    { x: 132, z: 48, yaw: -2.1 },
  ];
  for (const jc of cranePositions) {
    const dirX = Math.cos(jc.yaw);
    const dirZ = Math.sin(jc.yaw);
    const ryCab = Math.atan2(dirX, dirZ); // local +Z aligns cleanly along (dirX, dirZ)
    jibPedestals.push({ x: jc.x, y: 11.35, z: jc.z, sx: 4.4, sy: 1.7, sz: 4.4 }); // y ∈ [10.50, 12.20]
    jibTowers.push({ x: jc.x, y: 20.30, z: jc.z }); // y ∈ [12.20, 28.40]
    jibCollars.push({ x: jc.x, y: 29.00, z: jc.z }); // y ∈ [28.40, 29.60]
    jibCabs.push({ x: jc.x, y: 31.40, z: jc.z, ry: ryCab }); // y ∈ [29.60, 33.20]
    jibMasts.push({ x: jc.x, y: 35.20, z: jc.z, ry: ryCab }); // y ∈ [33.20, 37.20]

    const tipX = jc.x + dirX * 22.0;
    const tipZ = jc.z + dirZ * 22.0;
    addStrut(
      jibBoomList,
      new THREE.Vector3(jc.x + dirX * 3.25, 31.0, jc.z + dirZ * 3.25),
      new THREE.Vector3(tipX, 57.5, tipZ),
      1.25,
      1.25
    );
    addStrut(
      jibCables,
      new THREE.Vector3(jc.x + dirX * 0.95, 37.2, jc.z + dirZ * 0.95),
      new THREE.Vector3(tipX, 57.5, tipZ),
      0.09,
      0.09
    );
  }
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, jibPedestals);
  addInstanced(new THREE.CylinderGeometry(1.15, 1.75, 16.2, 12), craneWhiteMat, jibTowers);
  addInstanced(new THREE.CylinderGeometry(1.48, 1.48, 1.2, 14), shiBlueMat, jibCollars);
  addInstanced(new THREE.BoxGeometry(4.6, 3.6, 6.4), craneWhiteMat, jibCabs);
  addInstanced(new THREE.BoxGeometry(2.0, 4.0, 2.0), craneWhiteMat, jibMasts);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), orangeGirderMat, jibBoomList);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), darkSteelMat, jibCables);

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
  const tpDeck = [], tpDark = [], tpTire = [], tpCab = [], tpGlass = [], tpBeacon = [];
  const plates = [], dunnage = [], hbeams = [], rebar = [], straps = [], pipes = [], racks = [];
  const rebarMat = new THREE.MeshStandardMaterial({ color: 0x6b4a36, roughness: 0.82, metalness: 0.45 });
  const plateMat = new THREE.MeshStandardMaterial({ map: tex.hullBlockGrey.map, normalMap: tex.hullBlockGrey.normalMap, color: 0x9aa2aa, roughness: 0.6, metalness: 0.55 });
  const pipeMat = new THREE.MeshStandardMaterial({ map: tex.hullBlockRed.map, color: 0xb9876a, roughness: 0.7, metalness: 0.4 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.92, metalness: 0.0 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.6, metalness: 0.1 });
  const G0 = 10.5; // 야드 바닥 높이

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const addTransporter = (bx, bz, ry, withBlock, blockMatList, bh) => {
    const L = 28, W = 6.8, deckY = G0 + 1.55;
    const rot = (dx, dz) => [bx + dx * Math.cos(ry) + dz * Math.sin(ry), bz - dx * Math.sin(ry) + dz * Math.cos(ry)];
    // 적재 데크 (노란 상판) + 측면 프레임
    tpDeck.push({ x: bx, y: deckY, z: bz, ry, sx: L, sy: 0.7, sz: W });
    tpDark.push({ x: bx, y: deckY - 0.6, z: bz, ry, sx: L - 1.0, sy: 0.5, sz: W - 1.4 });
    // 축선 10줄 × 바퀴 쌍 4개 (스윙 차축)
    for (let k = 0; k < 10; k++) {
      const dx = -L / 2 + 1.8 + k * ((L - 3.6) / 9);
      for (const dz of [-2.6, -0.9, 0.9, 2.6]) {
        const [x, z] = rot(dx, dz);
        tpTire.push({ x, y: G0 + 0.48, z, ry, rx: Math.PI / 2, sx: 0.48, sy: 0.9, sz: 0.48 });
        const [x2, z2] = rot(dx, dz);
        tpDark.push({ x: x2, y: G0 + 1.0, z: z2, ry, sx: 0.5, sy: 0.4, sz: 0.5 });
      }
    }
    // 운전실 (앞쪽 끝, 데크 아래로 낮게 붙음) + 창 + 경광등
    {
      const [x, z] = rot(L / 2 + 1.0, -W / 2 + 1.3);
      tpCab.push({ x, y: G0 + 1.7, z, ry, sx: 2.0, sy: 2.2, sz: 2.4 });
      const [gx, gz] = rot(L / 2 + 2.02, -W / 2 + 1.3);
      tpGlass.push({ x: gx, y: G0 + 2.1, z: gz, ry, sx: 0.05, sy: 1.0, sz: 2.0 });
      const [bx2, bz2] = rot(L / 2 + 1.0, -W / 2 + 1.3);
      tpBeacon.push({ x: bx2, y: G0 + 3.0, z: bz2 });
    }
    if (withBlock) {
      // 받침 각목 + 블록
      for (const off of [-8, 0, 8]) {
        const [x, z] = rot(off, 0);
        blockSkids.push({ x, y: deckY + 0.55, z, ry, sx: 0.8, sy: 0.4, sz: W - 0.4 });
      }
      blockMatList.push({ x: bx, y: deckY + 0.75 + bh / 2, z: bz, ry, sx: 22, sy: bh, sz: 9.5 });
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

  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const bx = -165 + i * 24;
    const bz = side * (78 + (i % 3) * 6);
    const ry = (i % 2) * 0.08 - 0.04;
    const kind = i % 7;
    // 블록 트랜스포터는 실제 도면이 없어 빼고, 그 자리에는 강판 더미를 둔다 (사용자 결정 2026-12-11)
    if (kind === 0) addPlateStack(bx, bz, ry, 11);
    else if (kind === 3) addPlateStack(bx, bz, ry + 0.02, 7);
    else if (kind === 1) addPlateStack(bx, bz, ry, 14);
    else if (kind === 4) addPlateStack(bx, bz, ry, 9);
    else if (kind === 2) addBeamRack(bx, bz, ry, 'H');
    else if (kind === 5) addBeamRack(bx, bz, ry, 'R');
    else {
      addPipeBundle(bx - 3, bz, ry);
    }
  }
  const skidTimberMat = new THREE.MeshStandardMaterial({
    map: tex.keelTimber.map,
    normalMap: tex.keelTimber.normalMap,
    roughness: 0.86,
    metalness: 0.04,
  });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 18);
  addInstanced(unitBox, skidTimberMat, blockSkids);
  addInstanced(unitBox, skidTimberMat, dunnage);
  addInstanced(unitBox, blockRedMat, rustBlocks, yard, true);
  addInstanced(unitBox, blockGreyMat, steelBlocks, yard, true);
  addInstanced(unitBox, safetyYellowMat, tpDeck, yard, true);
  addInstanced(unitBox, darkSteelMat, tpDark, yard, true);
  addInstanced(unitCyl, tireMat, tpTire, yard, true);
  addInstanced(unitBox, safetyYellowMat, tpCab, yard, true);
  addInstanced(unitBox, windowGlassMat, tpGlass);
  addInstanced(unitBox, plateMat, plates, yard, true);
  addInstanced(unitBox, darkSteelMat, hbeams, yard, true);
  addInstanced(unitBox, darkSteelMat, racks, yard, true);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 6), rebarMat, rebar, yard, true);
  addInstanced(unitBox, strapMat, straps);
  addInstanced(new THREE.CylinderGeometry(1, 1, 1, 20, 1, true), pipeMat, pipes, yard, true);
  const tpBeaconMat = new THREE.MeshStandardMaterial({ color: 0xffa000, emissive: 0xff8a00, emissiveIntensity: 1.0, roughness: 0.3 });
  addInstanced(new THREE.SphereGeometry(0.25, 10, 8), tpBeaconMat, tpBeacon);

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

  const nightSky = new THREE.Color(0x7d93c4);
  const nightGnd = new THREE.Color(0x1a2333);
  const nightRig = { hemi: null, base: null,
    flood: new THREE.DirectionalLight(0xe8f0ff, 0), flood2: new THREE.DirectionalLight(0xdbe6ff, 0) };
  // 투광등: 골리앗 크레인 위 높은 곳에서 도크 바닥·양 현측을 비추는 백색광 (그림자 없음)
  nightRig.flood.position.set(-30, 160, 90); nightRig.flood.target.position.set(0, 0, 0);
  nightRig.flood2.position.set(40, 140, -90); nightRig.flood2.target.position.set(0, 0, 0);
  K.scene.add(nightRig.flood, nightRig.flood.target, nightRig.flood2, nightRig.flood2.target);

  function updateAtmosphere(day, low, el, az) {
    skyUniforms.uSunDir.value
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
      .normalize();
    const nightFrac = Math.max(0, Math.min(1, 1 - day * 1.4));
    // 밤: 노을(갈색) 기운을 완전히 빼고 차가운 남색 하늘 + 도크 투광등으로 (사용자: "밤일때 갈색이 너무 별로야")
    const duskFrac = Math.max(0, Math.min(1, low * (1 - nightFrac)));
    skyUniforms.uSunGlow.value = (0.25 + 0.75 * day) * (1 - nightFrac);
    skyUniforms.uSunColor.value.setRGB(1.0, 0.95 - 0.35 * low, 0.85 - 0.55 * low);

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
    // 밤 조명: 하늘빛은 차가운 남색, 바닥 반사는 어두운 청회색, 도크 투광등(백색 LED)으로 선체·작업 구역은 읽히게
    if (!nightRig.hemi) K.scene.traverse((o) => { if (o.isHemisphereLight && !nightRig.hemi) nightRig.hemi = o; });
    if (nightRig.hemi) {
      if (!nightRig.base) nightRig.base = { sky: nightRig.hemi.color.clone(), gnd: nightRig.hemi.groundColor.clone() };
      nightRig.hemi.color.copy(nightRig.base.sky).lerp(nightSky, nightFrac);
      nightRig.hemi.groundColor.copy(nightRig.base.gnd).lerp(nightGnd, nightFrac);
    }
    nightRig.flood.intensity = 1.35 * lampOn;
    nightRig.flood2.intensity = 0.55 * lampOn;
    beaconMat.emissiveIntensity = 0.7 + 1.8 * lampOn;
    K.req();
  }

  K.onTimeChange = updateAtmosphere;
  updateAtmosphere(0.94, 0.0, 0.45, 2.55);
}

initSamsungShipyard();
