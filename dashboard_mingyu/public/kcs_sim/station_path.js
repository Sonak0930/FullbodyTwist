// 외판 작업 경로 (작업 단위 = 칸의 1/4 구역 1.49 × 1.05 m) 표시와 "경로대로 작업 시연".
// 규칙은 src/features/vessel/domain/workPath.ts 의 unitStationOrder 와 같다:
// 스테이션 = 칸 4열(단위 8열, 약 12 m), 선미 → 선수. 스테이션 안은 단위 열마다 세로 지그재그
// (붐 선회축이 없어 단위 열이 바뀔 때만 레일 대차가 1.49 m 이동). 선저 칸 제외.
// 공정: 블라스팅 → 세척 → 검사 → 국부 보수(오염 예측 높은 칸의 단위만) → 도장.
// 단위 이름: P-U050-07 = 현측-단위 열(000~163)-단위 줄(00~31).
// index.html 의 <script type="module" src="station_path.js"> 한 줄로 붙는다. 롤백: 그 줄을 지운다.
const STATION_COLS = 4;
const QS = ["q1", "q2", "q3", "q4"];
const UV = { q1: [0, 0, 0.5, 0.5], q2: [0.5, 0, 1, 0.5], q3: [0, 0.5, 0.5, 1], q4: [0.5, 0.5, 1, 1] };
const QNAME = { q1: "좌상", q2: "우상", q3: "좌하", q4: "우하" };
const PROCS = [
  { k: "blast", n: "블라스팅", c: 0x9aa1a8, dwell: 0.35 },
  { k: "clean", n: "세척", c: 0xd3dbe2, dwell: 0.2 },
  { k: "insp", n: "검사", c: 0x2f9e44, dwell: 0.15 },
  { k: "fix", n: "국부 보수", c: 0xff4d3d, dwell: 0.6, local: true },
  { k: "paint", n: "도장", c: 0x22314d, dwell: 0.3 },
];
const stationIndex = (col) => Math.floor(col / STATION_COLS);
const unitId = (side, uc, ur) => `${side}-U${String(uc).padStart(3, "0")}-${String(ur).padStart(2, "0")}`;
const toUnit = (t, q) => { const uc = t.col * 2 + (q === "q2" || q === "q4" ? 1 : 0), ur = t.row * 2 + (q === "q3" || q === "q4" ? 1 : 0); return { tile: t, q, uc, ur, id: unitId(t.side, uc, ur) }; };
function unitStationOrder(tiles, side, index) {
  const units = [];
  for (const t of tiles) if (t.side === side && t.reach !== "bottom" && stationIndex(t.col) === index) for (const q of QS) units.push(toUnit(t, q));
  const cols = [...new Set(units.map((u) => u.uc))].sort((a, b) => a - b), out = [];
  cols.forEach((c, i) => out.push(...units.filter((u) => u.uc === c).sort((a, b) => (i % 2 === 0 ? a.ur - b.ur : b.ur - a.ur))));
  return out;
}
const localCellIds = (K, tiles) => {
  if (!K.contamScore || !tiles.length) return new Set();
  const sc = tiles.map((t) => K.contamScore(t));
  const cut = Math.max(6, [...sc].sort((a, b) => b - a)[Math.floor(sc.length * 0.15)] ?? 99);
  return new Set(tiles.filter((t, i) => sc[i] >= cut).map((t) => t.id));
};

function boot() {
  const K = window.KCS;
  if (!K || !K.THREE || !K.ship || !K.tiles || !K.tiles().length || !K.selected()) return setTimeout(boot, 300);
  const THREE = K.THREE;
  const g = new THREE.Group(); K.ship.add(g);
  const demoG = new THREE.Group(); K.ship.add(demoG);
  const P = (t, u, v, off) => { const c = t.corners, n = t.n;
    return [0, 1, 2].map((j) => (c[0][j] * (1 - u) + c[1][j] * u) * (1 - v) + (c[3][j] * (1 - u) + c[2][j] * u) * v + n[j] * off); };
  const rect = (t, b, k, off) => { const cu = (b[0] + b[2]) / 2, cv = (b[1] + b[3]) / 2, hu = (b[2] - b[0]) / 2 * k, hv = (b[3] - b[1]) / 2 * k;
    const p = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => P(t, cu + a * hu, cv + d * hv, off)); return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]; };
  const mesh = (pos, color, op, order) => { const ge = new THREE.BufferGeometry(); ge.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    ge.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); ge.computeVertexNormals();
    const m = new THREE.Mesh(ge, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false })); m.renderOrder = order; return m; };
  const clear = (grp) => { for (const ch of [...grp.children]) { grp.remove(ch); ch.geometry?.dispose?.(); if (ch.material) { ch.material.map?.dispose?.(); ch.material.dispose?.(); } } };
  const texCache = {};
  const badge = (txt, w = 128) => { const key = txt + w; if (texCache[key]) return texCache[key];
    const cv = document.createElement("canvas"); cv.width = w; cv.height = 128; const x = cv.getContext("2d");
    x.fillStyle = "rgba(4,47,58,0.92)"; if (w === 128) { x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill(); x.lineWidth = 9; x.strokeStyle = "#7cf7ff"; x.stroke(); } else { x.fillRect(0, 0, w, 128); x.lineWidth = 8; x.strokeStyle = "#7cf7ff"; x.strokeRect(4, 4, w - 8, 120); }
    x.fillStyle = "#e6fdff"; x.font = `bold ${w === 128 ? 76 : 54}px sans-serif`; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(txt, w / 2, 70);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; texCache[key] = t; return t; };
  const sprite = (tex, pos, sx, sy) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })); s.position.set(...pos); s.scale.set(sx, sy, 1); s.renderOrder = 25; return s; };
  const uctr = (u, off = 0.35) => { const b = UV[u.q]; return new THREE.Vector3(...P(u.tile, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, off)); };

  // 대시보드 구역(판 그림 기준) ↔ 3D 구역(u 기준): 좌현만 좌우 반대 (kcs_bridge.js hullQ)
  const hq = (t, q) => (window.KCS_hullQ ? window.KCS_hullQ(t, q) : q);
  let curQ = "q1";
  function draw(tile, q) {
    clear(g);
    if (!tile || tile.reach === "bottom") { K.req(); return; }
    const tiles = K.tiles(), si = stationIndex(tile.col), units = unitStationOrder(tiles, tile.side, si);
    if (!units.length) return;
    const cells = [...new Set(units.map((u) => u.tile))];
    const fp = []; for (const t of cells) fp.push(...rect(t, [0, 0, 1, 1], 0.98, 0.2));
    g.add(mesh(fp, 0x7cf7ff, 0.16, 18));
    // 단위 격자선 (칸 안 십자)
    const gp = []; for (const t of cells) gp.push(...P(t, 0.5, 0, 0.26), ...P(t, 0.5, 1, 0.26), ...P(t, 0, 0.5, 0.26), ...P(t, 1, 0.5, 0.26));
    const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3));
    const grid = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x7cf7ff, transparent: true, opacity: 0.35, depthTest: false })); grid.renderOrder = 19; g.add(grid);
    const inSt = new Set(cells.map((t) => t.col + ":" + t.row)), ep = [];
    const E = [[[0, 0], [1, 0], 0, -1], [[1, 0], [1, 1], 1, 0], [[1, 1], [0, 1], 0, 1], [[0, 1], [0, 0], -1, 0]];
    for (const t of cells) for (const [a, b, dc, dr] of E) if (!inSt.has((t.col + dc) + ":" + (t.row + dr))) ep.push(...P(t, a[0], a[1], 0.3), ...P(t, b[0], b[1], 0.3));
    const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
    const edge = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x7cf7ff, depthTest: false, transparent: true })); edge.renderOrder = 19; g.add(edge);
    const loc = localCellIds(K, cells), lp = []; for (const t of cells) if (loc.has(t.id)) lp.push(...rect(t, [0, 0, 1, 1], 0.8, 0.28));
    if (lp.length) g.add(mesh(lp, 0xff4d3d, 0.4, 20));
    const all = new THREE.Line(new THREE.BufferGeometry().setFromPoints(units.map((u) => uctr(u))), new THREE.LineBasicMaterial({ color: 0x7cf7ff, transparent: true, opacity: 0.45, depthTest: false }));
    all.renderOrder = 21; g.add(all);
    const i = units.findIndex((u) => u.tile.id === tile.id && u.q === q), nx = i < 0 ? [] : units.slice(i + 1, i + 6);
    if (i >= 0) { const cp = rect(tile, UV[q], 0.92, 0.32); g.add(mesh(cp, 0xff8a1f, 0.75, 22)); }
    if (nx.length) {
      const pts = [units[i], ...nx].map((u) => uctr(u));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x7cf7ff, dashSize: 0.3, gapSize: 0.2, depthTest: false, transparent: true }));
      line.computeLineDistances(); line.renderOrder = 23; g.add(line);
      nx.forEach((u, k) => g.add(sprite(badge(String(k + 1)), pts[k + 1].toArray(), 0.75, 0.75)));
    }
    const xs = cells.map((t) => t.c[0]), xm = (Math.min(...xs) + Math.max(...xs)) / 2;
    const zs = Math.sign(tile.c[2] || -1), fy = -K.LIFT + 0.15, rz = 24 * zs;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 40), new THREE.MeshBasicMaterial({ color: 0xffd43b, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(xm, fy, rz); ring.renderOrder = 21; g.add(ring);
    const maxCol = Math.max(...tiles.filter((t) => t.side === tile.side).map((t) => t.col));
    g.add(sprite(badge(`스테이션 S${si + 1}/${stationIndex(maxCol) + 1}`, 512), [xm, fy + 3.2, rz], 8, 2));
    K.req();
  }
  try { g.visible = localStorage.getItem("kcs-path") !== "0"; } catch (e) {}
  let lastKey = null;
  const redraw = () => { const t = K.selected(); const key = t && t.id + curQ; if (t && key !== lastKey) { lastKey = key; draw(t, curQ); } };
  setInterval(redraw, 300);

  // ---------- 경로대로 작업 시연 ----------
  const ui = document.createElement("div");
  ui.innerHTML = `<button id="sp-run">▶ 경로대로 작업 시연</button><span id="sp-st"></span>`;
  Object.assign(ui.style, { position: "fixed", left: "12px", top: "64px", zIndex: 60, display: "flex", gap: "8px", alignItems: "center", font: "600 13px/1.3 system-ui, sans-serif" });
  document.body.appendChild(ui);
  const embedded = window.parent && window.parent !== window;
  const tell = (msg) => { if (embedded) window.parent.postMessage(msg, "*"); };
  const btn = ui.querySelector("#sp-run"), st = ui.querySelector("#sp-st");
  Object.assign(btn.style, { minHeight: "36px", padding: "0 14px", borderRadius: "6px", border: "1px solid #7cf7ff", background: "rgba(4,47,58,0.92)", color: "#e6fdff", font: "inherit", cursor: "pointer" });
  if (embedded) btn.style.display = "none";
  Object.assign(st.style, { padding: "6px 10px", borderRadius: "6px", background: "rgba(4,47,58,0.85)", color: "#cffafe", display: "none" });
  let run = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fast = document.getElementById("rb-fast"); if (fast) fast.checked = true;
  function setQ(q) { curQ = q; K.robot?.setUnit?.(UV[q]); tell({ type: "kcs:quadrant", quadrant: hq(K.selected(), q) }); }
  async function goTo(u) {
    setQ(u.q);
    if (K.selected()?.id !== u.tile.id) K.selectById(u.tile.id);
    await sleep(200);
    for (let k = 0; k < 600; k++) { const p = K.robot?.getPose?.(); if (!p || !p.anim) return !!p?.ok; await sleep(100); }
    return false;
  }
  async function demo(my) {
    const cur = K.selected(); if (!cur || cur.reach === "bottom") return;
    const tiles = K.tiles(), side = cur.side, maxSi = stationIndex(Math.max(...tiles.filter((t) => t.side === side).map((t) => t.col)));
    let si = stationIndex(cur.col), tools = 0;
    while (run === my && si <= maxSi) {
      const units = unitStationOrder(tiles, side, si), loc = localCellIds(K, [...new Set(units.map((u) => u.tile))]), skip = new Set();
      clear(demoG);
      for (let pi = 0; pi < PROCS.length && run === my; pi++) {
        const pr = PROCS[pi], seq = pr.local ? units.filter((u) => loc.has(u.tile.id)) : units;
        if (pi > 0) tools++;
        for (let ci = 0; ci < seq.length && run === my; ci++) {
          const u = seq[ci]; if (skip.has(u.id)) continue;
          st.textContent = `스테이션 S${si + 1} · ${pr.n} ${ci + 1}/${seq.length} · ${u.id} (c${u.tile.col}-r${String(u.tile.row).padStart(2, "0")} ${QNAME[u.q]}) · 공구 교체 ${tools}회`;
          const ok = await goTo(u);
          if (run !== my) break;
          if (!ok) { skip.add(u.id); continue; }
          await sleep(pr.dwell * 1000);
          demoG.add(mesh(rect(u.tile, UV[u.q], 0.9, 0.24), pr.c, pr.local ? 0.7 : 0.85, 24)); K.req();
        }
      }
      si++; if (run === my) tools++;
    }
    if (run === my) stop();
  }
  function stop() { run++; tell({ type: "kcs:stationDemo", running: false }); btn.textContent = "▶ 경로대로 작업 시연"; st.style.display = "none"; clear(demoG); K.req(); }
  btn.onclick = () => {
    if (btn.textContent.startsWith("■")) return stop();
    const my = ++run; tell({ type: "kcs:stationDemo", running: true }); btn.textContent = "■ 시연 멈춤"; st.style.display = ""; st.textContent = "시작…"; demo(my);
  };
  window.addEventListener("message", (ev) => {
    const d = ev.data; if (!d) return;
    if (d.type === "parent:stationDemo") { const on = btn.textContent.startsWith("■"); if (d.on && !on) btn.click(); else if (!d.on && on) stop(); }
    else if (d.type === "parent:setPathVisible") { g.visible = !!d.on; K.req(); }
    else if (d.type === "parent:setQuadrant" && UV[d.quadrant]) { curQ = hq(K.selected(), d.quadrant); redraw(); }
  });
  window.STATION_PATH = { g, demoG, start: () => btn.textContent.startsWith("▶") && btn.click(), stop, setQ };
}
boot();
