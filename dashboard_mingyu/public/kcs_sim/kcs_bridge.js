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

// 구역 이름은 두 가지: 대시보드·태블릿 = 판 그림 기준(밖에서 본 모습, 좌현 판은 좌우 반전해서 보여 줌),
// 3D = 칸 곡면 u 기준(u 증가 = 선수 쪽, 양현 같음). 좌현에선 좌우가 반대라 경계에서 q1↔q2, q3↔q4로 바꾼다 (2026-12-15)
let activeQuadrant = "q3"; // 대시보드(판 그림) 기준
const FLIP_Q = { q1: "q2", q2: "q1", q3: "q4", q4: "q3" };
const hullQ = (tile, q) => (tile && tile.side === "P" && FLIP_Q[q]) || q; // 판 기준 ↔ 3D 기준 (서로 역함수)
window.KCS_hullQ = hullQ;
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

// 선체에서 작업 단위(칸의 1/4)를 직접 클릭: 그 단위를 작업 구역으로 삼고 대시보드에도 알린다
window.addEventListener("kcs:pickunit", (e) => {
  const q = e.detail?.q;
  if (!QUAD_UV_BOUNDS[q]) return;
  const t = window.KCS?.selected();
  activeQuadrant = hullQ(t, q); // 3D에서 고른 구역 → 판 기준
  window.KCS?.robot?.setUnit?.(QUAD_UV_BOUNDS[q]);
  renderQuadrantOverlay(t, q);
  post({ type: "kcs:quadrant", quadrant: activeQuadrant });
});

function syncSelectedTile(tile) {
  const K = window.KCS;
  if (!K || !tile) return;
  if (insetTimer) {
    clearTimeout(insetTimer);
    insetTimer = null;
  }
  sendTile(tile);
  renderQuadrantOverlay(tile, hullQ(tile, activeQuadrant));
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
  };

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
    } else if (d.type === "parent:setAO") {
      K.setAO?.(Boolean(d.on));
    } else if (d.type === "parent:setProjection") {
      K.setProjection?.({ mode: d.mode, fov: d.fov });
    } else if (d.type === "parent:selectTile" && typeof d.tileId === "string") {
      K.selectById?.(d.tileId);
      if (!d.keepCamera) {
        setTimeout(() => K.robot.focusRobot(), 250);
      }
    } else if (d.type === "parent:setQuadrant" && typeof d.quadrant === "string") {
      activeQuadrant = d.quadrant;
      const hq = hullQ(K.selected(), activeQuadrant);
      renderQuadrantOverlay(K.selected(), hq);
      K.robot?.setUnit?.(QUAD_UV_BOUNDS[hq] || null);   // 로봇도 그 작업 단위 앞으로
    } else if (d.type === "parent:syncArm") {
      K.robot.setLiveArm(d.joints5, Boolean(d.contact), d.colorHex, d.toolYaw);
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
