const params = new URLSearchParams(location.search);
const appEl = document.querySelector(".app");
if (appEl && params.get("compact") === "1") {
  appEl.classList.add("compact");
}

function post(msg) {
  if (window.parent && window.parent !== window) {
    window.parent.postMessage(msg, "*");
  }
}

let renderedManifest = null;
const manifestPromise = fetch("/assets/rendered_tiles/manifest.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    renderedManifest = data;
    return data;
  })
  .catch(() => null);

let renderedAtlas = null;
const atlasPromise = fetch("/assets/rendered_tiles/atlas.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    renderedAtlas = data;
    return data;
  })
  .catch(() => null);

let insetTimer = null;
function pushInset(delayMs = 160) {
  if (insetTimer) {
    clearTimeout(insetTimer);
    insetTimer = null;
  }
  const run = () => {
    insetTimer = null;
    try {
      const K = window.KCS;
      if (!K || !K.captureTablet || !K.selected || !K.selected()) return;
      const cur = K.selected();
      if (renderedManifest?.tiles?.[cur.id]) return; // Final render already synchronized
      const shot = K.captureTablet();
      if (shot && shot.dataUrl) {
        post({
          type: "kcs:inset",
          tileId: shot.tileId,
          dataUrl: shot.dataUrl,
          regions: shot.regions || [],
        });
      }
    } catch {
      // Head-cam capture optional before hull textures finish
    }
  };
  if (delayMs <= 0) {
    run();
  } else {
    insetTimer = setTimeout(run, delayMs);
  }
}

function sendTile(tile) {
  const K = window.KCS;
  if (!K || !tile) return;
  const pose = K.robot ? K.robot.getPose() : null;
  post({
    type: "kcs:tile",
    tile: {
      id: tile.id,
      side: tile.side,
      block: tile.block,
      x: tile.x,
      z: tile.z,
      reach: tile.reach,
    },
    pose,
  });
}

const QUAD_UV_BOUNDS = {
  q1: [0.0, 0.0, 0.5, 0.5],
  q2: [0.5, 0.0, 1.0, 0.5],
  q3: [0.0, 0.5, 0.5, 1.0],
  q4: [0.5, 0.5, 1.0, 1.0],
};

let activeQuadrant = "q1";
let quadGroup = null;

function clearQuadGroup() {
  if (!quadGroup) return;
  for (const child of quadGroup.children) {
    child.geometry?.dispose?.();
    child.material?.dispose?.();
  }
  quadGroup.clear();
  quadGroup.visible = false;
}

function renderQuadrantOverlay(tile, q) {
  const K = window.KCS;
  if (!K || !K.ship || !K.THREE) return;
  const THREE = K.THREE;
  if (!quadGroup) {
    quadGroup = new THREE.Group();
    K.ship.add(quadGroup);
  }
  clearQuadGroup();
  if (!tile || !tile.grid || !q || q === "full") {
    K.req();
    return;
  }

  quadGroup.visible = true;
  const off = 0.022;
  const evalPt = (u, v) => {
    if (K.evalTilePoint) return K.evalTilePoint(tile, u, v, off);
    const p = tile.grid[4];
    return [p[0] + tile.n[0] * off, p[1] + tile.n[1] * off, p[2] + tile.n[2] * off];
  };

  const pushSubdividedLine = (arr, u0, v0, u1, v1, segs = 8) => {
    let prev = evalPt(u0, v0);
    for (let i = 1; i <= segs; i++) {
      const f = i / segs;
      const next = evalPt(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f);
      arr.push(...prev, ...next);
      prev = next;
    }
  };

  // Curved cyan 2x2 cross divider hugging the hull surface
  const crossPts = [];
  pushSubdividedLine(crossPts, 0.5, 0.0, 0.5, 1.0, 8);
  pushSubdividedLine(crossPts, 0.0, 0.5, 1.0, 0.5, 8);
  const crossGeo = new THREE.BufferGeometry();
  crossGeo.setAttribute("position", new THREE.Float32BufferAttribute(crossPts, 3));
  quadGroup.add(
    new THREE.LineSegments(
      crossGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58 })
    )
  );

  // Curved amber highlight perimeter around the selected sub-quadrant
  const qb = QUAD_UV_BOUNDS[q];
  if (qb) {
    const [u0, v0, u1, v1] = qb;
    const hlPts = [];
    pushSubdividedLine(hlPts, u0, v0, u1, v0, 8);
    pushSubdividedLine(hlPts, u1, v0, u1, v1, 8);
    pushSubdividedLine(hlPts, u1, v1, u0, v1, 8);
    pushSubdividedLine(hlPts, u0, v1, u0, v0, 8);
    const hlGeo = new THREE.BufferGeometry();
    hlGeo.setAttribute("position", new THREE.Float32BufferAttribute(hlPts, 3));
    quadGroup.add(
      new THREE.LineSegments(
        hlGeo,
        new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.96 })
      )
    );
  }
  K.req();
}

function syncSelectedTile(tile) {
  const K = window.KCS;
  if (!K || !tile) return;
  if (insetTimer) {
    clearTimeout(insetTimer);
    insetTimer = null;
  }
  sendTile(tile);
  renderQuadrantOverlay(tile, activeQuadrant);
  const entry = renderedManifest?.tiles?.[tile.id];
  if (entry) {
    K.setDecalImage?.(entry.imgUrl, tile.id);
    post({
      type: "kcs:renderedTile",
      tileId: tile.id,
      imgUrl: entry.imgUrl,
      labelsUrl: entry.labelsUrl,
      weld_m: entry.weld_m,
      label_count: entry.label_count,
    });
  } else {
    K.setDecalImage?.(null, tile.id);
    pushInset(180);
  }
}

let atlasWrapUrl = "";
let atlasTileCount = 0;
let atlasEnabled = true;
let currentHullMode = "layout";

function updateAtlasVisibility() {
  const K = window.KCS;
  if (!K) return;
  const modeAllowed =
    currentHullMode === "layout" || currentHullMode === "build" || currentHullMode === "paint";
  if (atlasEnabled && modeAllowed && atlasWrapUrl) {
    K.setLayoutTexture?.(atlasWrapUrl);
  } else {
    K.resetLayoutTexture?.();
  }
}

function buildHullAtlasOverlay(K, atlasData) {
  if (!K || !atlasData) return 0;
  atlasWrapUrl = atlasData.hullWrap?.url || "";
  atlasTileCount = atlasData.hullWrap?.count || atlasData.totalTiles || 0;
  updateAtlasVisibility();
  post({ type: "kcs:atlas", count: atlasTileCount });
  return atlasTileCount;
}

// ---------- 다음 작업 경로 (src/lib/workPath.ts 와 같은 규칙) ----------
// 레일 정지 스테이션(칸 열 4개 ≈ 12 m) 단위, 선미 → 선수. 스테이션 안에서는 공정별 연속(블라스팅 → 세척 → 검사 → 국부 보수(결함 칸) → 도장),
// 칸 순서는 열마다 세로 지그재그(붐 선회축 없음). 선저 칸 제외. 롤백: bessa\_backup_station_path_20261212\kcs_bridge.js
const NEXT_PATH = true; // 롤백: false
const STATION_COLS = 4;
const stationIndex = (col) => Math.floor(col / STATION_COLS);
function stationOrder(tiles, side, index) {
  const mine = tiles.filter((t) => t.side === side && t.reach !== "bottom" && stationIndex(t.col) === index);
  // 붐 선회축이 없어 열이 바뀌면 대차가 움직이므로 열마다 세로 지그재그 (선회축 생기면 ROW_ZIGZAG = true)
  const ROW_ZIGZAG = false, kA = ROW_ZIGZAG ? "row" : "col", kB = ROW_ZIGZAG ? "col" : "row";
  const lines = [...new Set(mine.map((t) => t[kA]))].sort((a, b) => a - b);
  const out = [];
  lines.forEach((v, i) => out.push(...mine.filter((t) => t[kA] === v).sort((a, b) => (i % 2 === 0 ? a[kB] - b[kB] : b[kB] - a[kB]))));
  return out;
}
function nextWorkCells(tiles, cur, n = 5) {
  if (!cur) return [];
  const order = stationOrder(tiles, cur.side, stationIndex(cur.col));
  const i = order.findIndex((t) => t.id === cur.id);
  return i < 0 ? [] : order.slice(i + 1, i + 1 + n);
}
function labelTexture(THREE, text) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "rgba(4,47,58,0.92)"; x.fillRect(0, 0, 512, 128);
  x.lineWidth = 8; x.strokeStyle = "#7cf7ff"; x.strokeRect(4, 4, 504, 120);
  x.fillStyle = "#e6fdff"; x.font = "bold 58px sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let pathGroup = null;
const numTex = {};
function numberTexture(THREE, k) {
  if (numTex[k]) return numTex[k];
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "rgba(4,47,58,0.92)"; x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill();
  x.lineWidth = 9; x.strokeStyle = "#7cf7ff"; x.stroke();
  x.fillStyle = "#e6fdff"; x.font = "bold 76px sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(String(k), 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; numTex[k] = t; return t;
}
function renderNextPath(tile) {
  const K = window.KCS;
  if (!NEXT_PATH || !K || !K.ship || !K.THREE) return;
  const THREE = K.THREE;
  if (!pathGroup) { pathGroup = new THREE.Group(); K.ship.add(pathGroup); }
  for (const ch of [...pathGroup.children]) { pathGroup.remove(ch); ch.geometry?.dispose?.(); if (ch.material && !ch.isSprite) ch.material.dispose?.(); }
  if (!tile) { K.req(); return; }
  const nx = nextWorkCells(K.tiles(), tile, 5);
  const ctr = (t, off) => (K.evalTilePoint ? K.evalTilePoint(t, 0.5, 0.5, off) : t.c.map((v, j) => v + t.n[j] * off));
  const ctrUV = (t, u, v, off) => (K.evalTilePoint ? K.evalTilePoint(t, u, v, off) : t.c.map((w, j) => w + t.n[j] * off));
  // 스테이션 구역: 칸을 옅게 덮고, 구역 전체 지그재그 경로를 흐리게, 결함 많은 칸(국부 보수 대상)은 빨간 테, 레일 정지 위치 표시
  const sIdx = stationIndex(tile.col), sCells = stationOrder(K.tiles(), tile.side, sIdx);
  if (sCells.length) {
    const fp = [];
    const q = (t, k, off) => { const p = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ctrUV(t, 0.5 + (u - 0.5) * k, 0.5 + (v - 0.5) * k, off)); return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]; };
    for (const t of sCells) fp.push(...q(t, 0.96, 0.25));
    const fg = new THREE.BufferGeometry(); fg.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
    const fill = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0x7cf7ff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    fill.renderOrder = 18; pathGroup.add(fill);
    // 스테이션 바깥 경계선
    const inSt = new Set(sCells.map((t) => t.col + ":" + t.row)), ep = [];
    const E = [[[0, 0], [1, 0], 0, -1], [[1, 0], [1, 1], 1, 0], [[1, 1], [0, 1], 0, 1], [[0, 1], [0, 0], -1, 0]];
    for (const t of sCells) for (const [a, b, dc, dr] of E) if (!inSt.has((t.col + dc) + ":" + (t.row + dr))) ep.push(...ctrUV(t, a[0], a[1], 0.3), ...ctrUV(t, b[0], b[1], 0.3));
    const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
    const edge = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x7cf7ff, depthTest: false, transparent: true }));
    edge.renderOrder = 19; pathGroup.add(edge);
    const all = new THREE.Line(new THREE.BufferGeometry().setFromPoints(sCells.map((t) => new THREE.Vector3(...ctr(t, 0.3)))),
      new THREE.LineBasicMaterial({ color: 0x7cf7ff, transparent: true, opacity: 0.35, depthTest: false }));
    all.renderOrder = 19; pathGroup.add(all);
    if (K.contamScore) {
      const sc = sCells.map((t) => K.contamScore(t));
      const cut = Math.max(6, [...sc].sort((a, b) => b - a)[Math.floor(sc.length * 0.15)] ?? 99);
      const rp = [];
      sCells.forEach((t, i) => { if (sc[i] >= cut) rp.push(...q(t, 0.8, 0.32)); });
      if (rp.length) {
        const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3));
        const red = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xff4d3d, opacity: 0.45, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true }));
        red.renderOrder = 20; pathGroup.add(red);
      }
    }
    const xs = sCells.map((t) => ctr(t, 0)[0]), xm = (Math.min(...xs) + Math.max(...xs)) / 2;
    const zs = Math.sign(tile.c[2] || -1), floorY = -1.6 + 0.15, railZ = 24 * zs;
    const lowest = sCells.reduce((m, t) => (ctr(t, 0)[1] < ctr(m, 0)[1] ? t : m), sCells[0]);
    const lp = ctr(lowest, 0.3);
    const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(xm, floorY, railZ), new THREE.Vector3(xm, lp[1], lp[2])]),
      new THREE.LineDashedMaterial({ color: 0xffd43b, dashSize: 0.6, gapSize: 0.4, depthTest: false, transparent: true }));
    beam.computeLineDistances(); beam.renderOrder = 20; pathGroup.add(beam);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 40), new THREE.MeshBasicMaterial({ color: 0xffd43b, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(xm, floorY, railZ); ring.renderOrder = 21; pathGroup.add(ring);
    const maxCol = Math.max(...K.tiles().filter((t) => t.side === tile.side).map((t) => t.col));
    const lab = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(THREE, `레일 정지 S${sIdx + 1}/${stationIndex(maxCol) + 1}`), depthTest: false, transparent: true }));
    lab.position.set(xm, floorY + 3.2, railZ); lab.scale.set(8, 2, 1); lab.renderOrder = 22; pathGroup.add(lab);
  }
  const pts = [tile, ...nx].map((t) => new THREE.Vector3(...ctr(t, 0.35)));
  if (pts.length > 1) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: 0x7cf7ff, dashSize: 0.5, gapSize: 0.3, depthTest: false, transparent: true }));
    line.computeLineDistances(); line.renderOrder = 20; pathGroup.add(line);
    const a = pts[pts.length - 2], b = pts[pts.length - 1], dir = b.clone().sub(a).normalize();
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.8, 16), new THREE.MeshBasicMaterial({ color: 0x7cf7ff, depthTest: false, transparent: true }));
    head.position.copy(b).addScaledVector(dir, 0.9); head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); head.renderOrder = 21; pathGroup.add(head);
  }
  nx.forEach((t, i) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: numberTexture(THREE, i + 1), depthTest: false, transparent: true }));
    sp.position.copy(pts[i + 1]); sp.scale.setScalar(1.1); sp.renderOrder = 22; pathGroup.add(sp);
  });
  K.req();
}

async function initBridge() {
  const K = window.KCS;
  if (!K || !K.tiles || K.tiles().length === 0 || !K.robot || !K.selected()) {
    setTimeout(initBridge, 250);
    return;
  }

  await Promise.all([manifestPromise, atlasPromise]);
  if (renderedAtlas) {
    buildHullAtlasOverlay(K, renderedAtlas);
  }

  const prevOnSelect = K.onSelect;
  K.onSelect = (t) => {
    if (typeof prevOnSelect === "function") prevOnSelect(t);
    syncSelectedTile(t);
    renderNextPath(t);
  };
  renderNextPath(K.selected());

  // Refresh close-up tablet surface automatically for non-rendered tiles when internal KCS state changes
  const modeButtons = [
    ["m-build", "build"],
    ["m-paint", "paint"],
    ["m-block", "block"],
    ["m-tile", "tile"],
    ["m-reach", "reach"],
    ["m-contam", "contam"],
    ["m-layout", "layout"],
  ];
  for (const [id, mName] of modeButtons) {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", () => {
        currentHullMode = mName;
        updateAtlasVisibility();
        pushInset(200);
      });
    }
  }
  for (const id of ["g-block", "g-erected", "g-blasted", "c-shadow"]) {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", () => pushInset(200));
  }
  let suppressTimePost = false;
  const timeEl = document.getElementById("r-time");
  if (timeEl) {
    const syncFromInput = () => {
      pushInset(200);
      if (!suppressTimePost) {
        post({ type: "kcs:time", hour: Number(timeEl.value) });
      }
    };
    timeEl.addEventListener("change", syncFromInput);
    timeEl.addEventListener("input", syncFromInput);
  }

  window.addEventListener("message", (ev) => {
    const d = ev.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "parent:setCompact" && appEl) {
      appEl.classList.toggle("compact", Boolean(d.compact));
      window.dispatchEvent(new Event("resize"));
      K.req();
    } else if (d.type === "parent:setMode" && typeof d.mode === "string") {
      currentHullMode = d.mode;
      K.setMode?.(d.mode);
      updateAtlasVisibility();
      pushInset(200);
    } else if (d.type === "parent:setAtlasVisible") {
      atlasEnabled = Boolean(d.visible);
      updateAtlasVisibility();
    } else if (d.type === "parent:setCamera") {
      if (d.preset === "robot") K.robot.focusRobot();
      else if (d.preset === "head") K.robot.focusHead();
      else if (d.preset === "fit") document.getElementById("b-fit")?.click();
    } else if (d.type === "parent:selectTile" && typeof d.tileId === "string") {
      K.selectById?.(d.tileId);
      if (!d.keepCamera) {
        setTimeout(() => K.robot.focusRobot(), 250);
      }
    } else if (d.type === "parent:setQuadrant" && typeof d.quadrant === "string") {
      activeQuadrant = d.quadrant;
      renderQuadrantOverlay(K.selected(), activeQuadrant);
    } else if (d.type === "parent:syncArm") {
      K.robot.setLiveArm(d.joints5, Boolean(d.contact), d.colorHex, d.toolYaw, d.mountedToolId, d.atcBoom);
    } else if (d.type === "parent:setTool" && typeof d.toolId === "string") {
      K.robot.setActiveTool?.(d.toolId);
    } else if (d.type === "parent:setEstop") {
      K.robot.setEstop?.(Boolean(d.active));
    } else if (d.type === "parent:setDecalDataUrl" && typeof d.dataUrl === "string") {
      if (!d.tileId || d.tileId === K.selected()?.id) {
        K.setWorkOverlayImage?.(d.dataUrl, d.tileId);
      }
    } else if (d.type === "parent:setTime" && typeof d.hour === "number") {
      const rt = document.getElementById("r-time");
      if (rt) {
        suppressTimePost = true;
        rt.value = String(d.hour);
        rt.dispatchEvent(new Event("input"));
        suppressTimePost = false;
        pushInset(200);
      }
    } else if (d.type === "parent:requestInset") {
      const cur = K.selected();
      if (cur && renderedManifest?.tiles?.[cur.id]) {
        syncSelectedTile(cur);
      } else {
        pushInset(0);
      }
    }
  });

  // Switch to layout view, select photorealistic default Port weld tile P-c25-r03, focus robot, and push sync
  try {
    K.setMode?.("layout");
    const defaultId = renderedManifest?.defaultTile || "P-c25-r03";
    if (renderedManifest?.tiles?.[defaultId]) {
      K.selectById?.(defaultId);
    }
    setTimeout(() => {
      K.robot.focusRobot();
      syncSelectedTile(K.selected());
      setTimeout(() => pushInset(0), 1300);
      post({ type: "kcs:ready" });
    }, 300);
  } catch {
    post({ type: "kcs:ready" });
  }
}

void initBridge();
