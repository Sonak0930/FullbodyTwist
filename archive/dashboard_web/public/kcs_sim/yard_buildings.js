// 삼성중공업 거제조선소 실제 공장·의장동·집진기·도료 탱크 야드 건축물 모듈 (무간섭/InstancedMesh 배칭)
import * as THREE from 'three';

function makeGableAtticGeo(w, h, d) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  // Local origin at bottom center of gable attic (y = 0 at eave, y = h at ridge)
  const verts = [
    [-hw, 0, -hd], // 0
    [hw, 0, -hd],  // 1
    [hw, 0, hd],   // 2
    [-hw, 0, hd],  // 3
    [-hw, h, 0],   // 4 ridge -X
    [hw, h, 0],    // 5 ridge +X
  ];
  const pos = [];
  const uv = [];
  const pushTri = (a, b, c, u0, v0, u1, v1, u2, v2) => {
    pos.push(...verts[a], ...verts[b], ...verts[c]);
    uv.push(u0, v0, u1, v1, u2, v2);
  };
  const pushQuad = (a, b, c, dIdx, su, sv) => {
    pushTri(a, b, c, 0, 0, su, 0, su, sv);
    pushTri(a, c, dIdx, 0, 0, su, sv, 0, sv);
  };
  // Endwall gables (outward CCW)
  pushTri(0, 3, 4, 0, 0, 1, 0, 0.5, 1); // -X gable
  pushTri(2, 1, 5, 0, 0, 1, 0, 0.5, 1); // +X gable
  // Underside floor (inward/bottom)
  pushQuad(0, 1, 2, 3, 1, 1);
  // Dual sloped top cap faces
  pushQuad(1, 0, 4, 5, w / 24, 1); // -Z slope
  pushQuad(3, 2, 5, 4, w / 24, 1); // +Z slope

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

function makePitchedRoofSlabGeo(w, gableH, d, overhangX = 1.1, overhangZ = 1.3, thick = 0.44) {
  const hw = w * 0.5 + overhangX;
  const hd = d * 0.5 + overhangZ;
  const slopeRatio = gableH / (d * 0.5);
  const eaveDrop = overhangZ * slopeRatio;
  const yEave = -eaveDrop;
  const yRidge = gableH;

  // Two clean non-overlapping solid pitched roof wings meeting seamlessly along ridge line (z = 0)
  const buildWing = (sgZ) => {
    const zOut = sgZ * hd;
    const b = [
      [-hw, yEave, zOut],
      [hw, yEave, zOut],
      [hw, yRidge, 0],
      [-hw, yRidge, 0],
    ];
    const t = b.map(([x, y, z]) => [x, y + thick, z]);
    const list = [b[0], b[1], b[2], b[3], t[0], t[1], t[2], t[3]];
    const pos = [];
    const uv = [];
    const pushQuad = (i0, i1, i2, i3, rx, rz) => {
      pos.push(...list[i0], ...list[i1], ...list[i2], ...list[i0], ...list[i2], ...list[i3]);
      uv.push(0, 0, rx, 0, rx, rz, 0, 0, rx, rz, 0, rz);
    };
    if (sgZ > 0) {
      pushQuad(4, 5, 6, 7, (hw * 2) / 14, 2); // top surface (+Y)
      pushQuad(3, 2, 1, 0, (hw * 2) / 14, 2); // soffit
      pushQuad(0, 1, 5, 4, (hw * 2) / 14, 0.3); // outer eave fascia (+Z)
      pushQuad(0, 4, 7, 3, 2, 0.3); // -X bargeboard
      pushQuad(1, 2, 6, 5, 2, 0.3); // +X bargeboard
    } else {
      pushQuad(7, 6, 5, 4, (hw * 2) / 14, 2); // top surface (+Y)
      pushQuad(0, 1, 2, 3, (hw * 2) / 14, 2); // soffit
      pushQuad(1, 0, 4, 5, (hw * 2) / 14, 0.3); // outer eave fascia (-Z)
      pushQuad(3, 7, 4, 0, 2, 0.3); // -X bargeboard
      pushQuad(2, 5, 6, 1, 2, 0.3); // +X bargeboard
    }
    return { pos, uv };
  };

  const wPos = buildWing(1);
  const wNeg = buildWing(-1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...wPos.pos, ...wNeg.pos], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([...wPos.uv, ...wNeg.uv], 2));
  geo.computeVertexNormals();
  return geo;
}

export function buildShipyardBuildings(yard, _tex, mats) {
  const {
    shedWallMat,
    shedRoofMat,
    dockWallMat,
    darkSteelMat,
    craneWhiteMat,
    windowGlassMat,
    shiBlueMat,
    hazardMat,
    safetyYellowMat,
  } = mats;

  const skylightMat = new THREE.MeshStandardMaterial({
    color: 0xdbeafe,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.08,
    roughness: 0.24,
    metalness: 0.12,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    color: 0x2a333f,
    roughness: 0.56,
    metalness: 0.42,
  });
  const tankMat = new THREE.MeshStandardMaterial({
    color: 0xdce4ec,
    roughness: 0.4,
    metalness: 0.35,
  });
  const louvreMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.52,
    metalness: 0.48,
  });

  const freezeStatic = (obj, shadows = false) => {
    obj.castShadow = shadows;
    obj.receiveShadow = shadows;
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
    return obj;
  };

  const addInstanced = (geo, mat, transforms, shadows = false) => {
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
    yard.add(im);
    return im;
  };

  const baseY = 10.5;
  const shedBodies = [];
  const columnPlinths = [];
  const steelColumns = [];
  const downspouts = [];
  const ridgeWalls = [];
  const ridgeRoofs = [];
  const skylights = [];
  const doorPanels = [];
  const doorFrames = [];
  const doorHoods = [];
  const bollards = [];
  const officeWalls = [];
  const officePlinths = [];
  const officeRoofs = [];
  const officeGlass = [];
  const officeCanopies = [];
  const hvacUnits = [];
  const louverPanels = [];
  const utilityMeshes = [];
  const tankMeshes = [];

  const halls = [
    {
      x: -118,
      z: -124,
      w: 92,
      eaveH: 22,
      gableH: 5.5,
      d: 38,
      dockSide: 1,
      doors: [
        { dx: -24, dw: 15, dh: 16.5 },
        { dx: 24, dw: 15, dh: 16.5 },
      ],
      annex: null,
    },
    {
      x: 18,
      z: -126,
      w: 116,
      eaveH: 24,
      gableH: 6.0,
      d: 42,
      dockSide: 1,
      doors: [
        { dx: -40, dw: 17, dh: 18.0 },
        { dx: 40, dw: 17, dh: 18.0 },
      ],
      annex: { type: 'office', w: 34, d: 6.0, h: 9.2 },
    },
    {
      x: -95,
      z: 124,
      w: 105,
      eaveH: 23,
      gableH: 5.5,
      d: 38,
      dockSide: -1,
      doors: [
        { dx: -33, dw: 16, dh: 17.0 },
        { dx: 33, dw: 16, dh: 17.0 },
      ],
      annex: { type: 'utility', w: 38, d: 6.0, h: 9.8 },
    },
    {
      x: 46,
      z: 126,
      w: 98,
      eaveH: 20,
      gableH: 5.0,
      d: 36,
      dockSide: -1,
      doors: [
        { dx: -31, dw: 15, dh: 15.5 },
        { dx: 31, dw: 15, dh: 15.5 },
      ],
      annex: { type: 'office', w: 30, d: 6.0, h: 9.2 },
    },
  ];

  for (const h of halls) {
    // 1. Main hall body + pitched gable attic + custom continuous dual-slope roof
    shedBodies.push({ x: h.x, y: baseY + h.eaveH * 0.5, z: h.z, sx: h.w, sy: h.eaveH, sz: h.d });

    const attic = new THREE.Mesh(makeGableAtticGeo(h.w, h.gableH, h.d), shedWallMat);
    attic.position.set(h.x, baseY + h.eaveH, h.z);
    freezeStatic(attic, true);
    yard.add(attic);

    const roof = new THREE.Mesh(makePitchedRoofSlabGeo(h.w, h.gableH, h.d, 1.1, 1.3, 0.44), shedRoofMat);
    roof.position.set(h.x, baseY + h.eaveH, h.z);
    freezeStatic(roof, true);
    yard.add(roof);

    // 2. Full-length raised ridge ventilation monitor sitting flush atop roof apex
    const apexTopY = baseY + h.eaveH + h.gableH + 0.44;
    const monW = h.w * 0.72;
    ridgeWalls.push({ x: h.x, y: apexTopY + 1.0, z: h.z, sx: monW, sy: 2.0, sz: 3.4 });
    ridgeRoofs.push({ x: h.x, y: apexTopY + 2.18, z: h.z, sx: monW + 0.9, sy: 0.36, sz: 4.4 });

    // 3. Dual pitched translucent skylight bands sitting flush on top of each roof wing
    const halfD = h.d * 0.5;
    const slopeAng = Math.atan2(h.gableH, halfD);
    const skyZ = halfD * 0.46;
    const skyY = baseY + h.eaveH + h.gableH * (1 - skyZ / halfD) + 0.47;
    for (const sgZ of [-1, 1]) {
      skylights.push({
        x: h.x,
        y: skyY,
        z: h.z + sgZ * skyZ,
        rx: sgZ * slopeAng,
        sx: h.w * 0.78,
        sy: 0.08,
        sz: 3.0,
      });
    }

    // 4. Exterior H-beam structural columns on precast plinths + rainwater downspouts along both long walls
    const nCols = Math.max(5, Math.round(h.w / 18) + 1);
    for (const sgZ of [-1, 1]) {
      const colZ = h.z + sgZ * (halfD + 0.31);
      for (let i = 0; i < nCols; i++) {
        const localX = -h.w * 0.48 + (h.w * 0.96 * i) / (nCols - 1);
        const cx = h.x + localX;
        if (sgZ === h.dockSide) {
          const hitsDoor = h.doors.some((d) => Math.abs(localX - d.dx) <= d.dw * 0.5 + 1.2);
          const hitsAnnex = h.annex && Math.abs(localX) <= h.annex.w * 0.5 + 0.8;
          if (hitsDoor || hitsAnnex) continue;
        }
        columnPlinths.push({ x: cx, y: baseY + 0.8, z: colZ, sx: 0.78, sy: 1.6, sz: 0.62 });
        steelColumns.push({
          x: cx,
          y: baseY + 1.6 + (h.eaveH - 1.6) * 0.5,
          z: colZ,
          sx: 0.44,
          sy: h.eaveH - 1.6,
          sz: 0.44,
        });
        if (i > 0 && i < nCols - 1 && i % 2 === 1) {
          downspouts.push({
            x: cx + 1.1,
            y: baseY + h.eaveH * 0.5,
            z: h.z + sgZ * (halfD + 0.14),
            sx: 0.22,
            sy: h.eaveH,
            sz: 0.22,
          });
        }
      }
    }

    // 5. Recessed Mega Sliding Hangar Doors, Overhead Track Hood Canopies & Jamb Safety Bollards
    const wallFaceZ = h.z + h.dockSide * halfD;
    for (const d of h.doors) {
      const dx = h.x + d.dx;
      const dLeafZ = wallFaceZ + h.dockSide * 0.06;
      const hoodY = baseY + d.dh + 0.55;
      doorPanels.push({ x: dx, y: baseY + d.dh * 0.5, z: dLeafZ, sx: d.dw, sy: d.dh, sz: 0.12 });
      // Side jamb frames flanking outside the recessed leaf
      for (const sX of [-1, 1]) {
        doorFrames.push({
          x: dx + sX * (d.dw * 0.5 + 0.28),
          y: baseY + d.dh * 0.5,
          z: wallFaceZ + h.dockSide * 0.16,
          sx: 0.56,
          sy: d.dh,
          sz: 0.32,
        });
        bollards.push({
          x: dx + sX * (d.dw * 0.5 + 0.8),
          y: baseY + 0.75,
          z: wallFaceZ + h.dockSide * 1.15,
          sx: 0.36,
          sy: 1.5,
          sz: 0.36,
        });
      }
      // Cantilevered overhead sliding-track hood canopy above door
      doorHoods.push({
        x: dx,
        y: hoodY,
        z: wallFaceZ + h.dockSide * 0.65,
        sx: d.dw + 2.6,
        sy: 0.85,
        sz: 1.3,
      });
    }

    // 6. Dockside Control Office Wing OR Utility Lean-To Annex (flush butt joint on wallFaceZ)
    if (h.annex) {
      const a = h.annex;
      const az = wallFaceZ + h.dockSide * (a.d * 0.5);
      officePlinths.push({
        x: h.x,
        y: baseY + 0.45,
        z: wallFaceZ + h.dockSide * ((a.d + 0.3) * 0.5),
        sx: a.w + 0.4,
        sy: 0.9,
        sz: a.d + 0.3,
      });
      officeWalls.push({
        x: h.x,
        y: baseY + 0.9 + (a.h - 0.9) * 0.5,
        z: az,
        sx: a.w,
        sy: a.h - 0.9,
        sz: a.d,
      });
      officeRoofs.push({
        x: h.x,
        y: baseY + a.h + 0.25,
        z: wallFaceZ + h.dockSide * ((a.d + 0.5) * 0.5),
        sx: a.w + 0.8,
        sy: 0.5,
        sz: a.d + 0.5,
      });

      if (a.type === 'office') {
        const frontZ = wallFaceZ + h.dockSide * (a.d + 0.04);
        // 2-story glazed ribbon windows + entrance canopy
        for (const wy of [baseY + 3.0, baseY + 6.8]) {
          officeGlass.push({ x: h.x, y: wy, z: frontZ, sx: a.w * 0.86, sy: 1.85, sz: 0.08 });
        }
        officeCanopies.push({
          x: h.x,
          y: baseY + 4.35,
          z: wallFaceZ + h.dockSide * (a.d + 1.15),
          sx: 6.4,
          sy: 0.36,
          sz: 2.3,
        });
        // Rooftop HVAC chiller units sitting cleanly atop office roof parapet (y = baseY + a.h + 0.5)
        for (const hx of [-a.w * 0.26, 0, a.w * 0.26]) {
          hvacUnits.push({ x: h.x + hx, y: baseY + a.h + 0.5 + 0.7, z: az, sx: 3.4, sy: 1.4, sz: 2.4 });
        }
      } else {
        const frontZ = wallFaceZ + h.dockSide * (a.d + 0.04);
        for (const lx of [-a.w * 0.28, 0, a.w * 0.28]) {
          louverPanels.push({ x: h.x + lx, y: baseY + 5.2, z: frontZ, sx: 6.4, sy: 3.6, sz: 0.1 });
        }
        for (const hx of [-a.w * 0.22, a.w * 0.22]) {
          hvacUnits.push({ x: h.x + hx, y: baseY + a.h + 0.5 + 0.8, z: az, sx: 4.8, sy: 1.6, sz: 2.8 });
        }
      }
    }
  }

  // ---------- 7. Hall 1 Blasting Baghouse Dust-Collector Silos & Twin Stacks (x ∈ [-174, -164], z ∈ [-134, -114]) ----------
  {
    const padX = -169.75;
    const padZ = -124.0;
    utilityMeshes.push({ x: padX, y: baseY + 0.25, z: padZ, sx: 8.5, sy: 0.5, sz: 20.0 }); // base pad y ∈ [10.5, 11.0]
    for (const sz of [-130, -124, -118]) {
      // 4 support legs (y ∈ [11.0, 15.4])
      for (const lx of [-1.2, 1.2]) {
        for (const lz of [-1.2, 1.2]) {
          steelColumns.push({ x: -168.5 + lx, y: baseY + 0.5 + 2.2, z: sz + lz, sx: 0.28, sy: 4.4, sz: 0.28 });
        }
      }
      // Hopper cone + upper cylindrical filter house
      const hopper = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 0.5, 3.2, 16), shiBlueMat);
      hopper.position.set(-168.5, baseY + 0.5 + 4.4 + 1.6, sz);
      freezeStatic(hopper, true);
      yard.add(hopper);

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 7.2, 18), craneWhiteMat);
      drum.position.set(-168.5, baseY + 0.5 + 4.4 + 3.2 + 3.6, sz);
      freezeStatic(drum, true);
      yard.add(drum);

      // Rectangular overhead exhaust duct bridging Hall 1 (-X = -164.0) to baghouse (-166.6)
      utilityMeshes.push({ x: -165.3, y: baseY + 12.2, z: sz, sx: 2.6, sy: 1.4, sz: 1.4 });
    }
    // Twin tall blasting exhaust stacks (3 stacked flush sections: main + hazard collar + cap)
    for (const sz of [-128, -120]) {
      utilityMeshes.push({ x: -171.25, y: baseY + 10.5, z: sz, sx: 1.7, sy: 1.2, sz: 1.2 });
      const stackLower = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.85, 26.4, 16), craneWhiteMat);
      stackLower.position.set(-172.6, baseY + 0.5 + 13.2, sz); // y ∈ [11.0, 37.4]
      freezeStatic(stackLower, true);
      yard.add(stackLower);
      const stackBand = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 2.2, 16), hazardMat);
      stackBand.position.set(-172.6, baseY + 26.9 + 1.1, sz); // y ∈ [37.4, 39.6]
      freezeStatic(stackBand);
      yard.add(stackBand);
      const stackTip = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.74, 1.1, 16), darkSteelMat);
      stackTip.position.set(-172.6, baseY + 29.1 + 0.55, sz); // y ∈ [39.6, 40.7]
      freezeStatic(stackTip);
      yard.add(stackTip);
    }
  }

  // ---------- 8. Hall 4 Exterior Paint / Air Receiver Tank Farm (x ∈ [99, 111], z ∈ [118, 134]) ----------
  {
    const tfX = 105.0;
    const tfZ = 126.0;
    officePlinths.push({ x: tfX, y: baseY + 0.25, z: tfZ, sx: 12.0, sy: 0.5, sz: 16.0 }); // y ∈ [10.5, 11.0]
    for (const tz of [122.0, 130.0]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 11.2, 22), tankMat);
      tank.position.set(104.0, baseY + 0.5 + 5.6, tz);
      freezeStatic(tank, true);
      yard.add(tank);

      const dome = new THREE.Mesh(new THREE.SphereGeometry(2.4, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), shiBlueMat);
      dome.position.set(104.0, baseY + 0.5 + 11.2, tz);
      freezeStatic(dome, true);
      yard.add(dome);
    }
    // Overhead pipe rack bridging cleanly from Hall 4 (+X = 95.0) to Tank Farm (x = 101.6)
    tankMeshes.push({ x: 98.3, y: baseY + 8.6, z: 126.0, sx: 6.6, sy: 0.8, sz: 2.0 });
  }

  addInstanced(new THREE.BoxGeometry(1, 1, 1), shedWallMat, shedBodies, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), dockWallMat, columnPlinths, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, steelColumns, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, downspouts, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), louvreMat, ridgeWalls, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), shedRoofMat, ridgeRoofs, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), skylightMat, skylights, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), doorMat, doorPanels, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), shiBlueMat, doorFrames, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, doorHoods, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), safetyYellowMat, bollards, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), craneWhiteMat, officeWalls, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), dockWallMat, officePlinths, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), shiBlueMat, officeRoofs, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), windowGlassMat, officeGlass, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), shiBlueMat, officeCanopies, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, hvacUnits, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), louvreMat, louverPanels, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, utilityMeshes, true);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), darkSteelMat, tankMeshes, true);
}
