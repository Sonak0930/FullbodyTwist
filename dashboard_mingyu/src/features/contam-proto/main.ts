/**
 * 오염물 표현 방식 비교 페이지: /contam.html?mode=current|a|b&tile=P-c14-r10
 * 판 위를 끌면 고른 공구로 작업. '데모'는 백청 위 분진 → 진공 → 와이어 순서를 자동으로 돈다.
 * window.__contam 으로 벤치·데모를 바깥(playwright)에서 부를 수 있다.
 */
import * as THREE from "three";
import { CONTAM_KO, CONTAM_TYPES, H, PAINT_MAX_CONTAM, PX_PER_MM, TOOLS, TOOL_BY_ID, TI, W, type Seg, type ToolDef } from "./catalog";
import type { ContamEngine } from "./engine";
import { MB } from "./engine";
import { createCurrentEngine } from "./engineCurrent";
import { createEngineA } from "./engineA";
import { createEngineB } from "./engineB";
import { loadPlateSource, type PlateSource } from "./source";

const params = new URLSearchParams(location.search);
const mode = (params.get("mode") ?? "a") as "current" | "a" | "b";
const tileId = params.get("tile") ?? "P-c14-r10";

const root = document.getElementById("contam-root")!;
root.innerHTML = `
<div class="wrap">
  <div class="left">
    <div class="modes">
      ${(["current", "a", "b"] as const)
        .map((m) => `<a class="mode ${m === mode ? "on" : ""}" href="?mode=${m}&tile=${tileId}">${m === "current" ? "현재 방식" : m === "a" ? "A안 종류별 레이어" : "B안 RGBA 채널 묶음"}</a>`)
        .join("")}
    </div>
    <div class="stage"><canvas id="view"></canvas><div id="box"></div></div>
    <div id="msg" class="msg"></div>
  </div>
  <div class="right">
    <h3>공구</h3>
    <div id="tools" class="tools"></div>
    <h3>상자 안 남은 양 <small id="boxname"></small></h3>
    <table id="amt" class="amt"></table>
    <div class="btns">
      <button id="demo">데모: 백청 위 분진 → 진공 → 와이어</button>
      <button id="bench">측정</button>
      <button id="reset">처음으로</button>
    </div>
    <pre id="out"></pre>
  </div>
</div>`;

const canvas = document.getElementById("view") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.autoClear = false;
const gl = renderer.getContext();
const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(0, W, H, 0, -1, 1);
const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, H));
plate.position.set(W / 2, H / 2, 0);
scene.add(plate);

let src: PlateSource;
let engine: ContamEngine;
let tool: ToolDef = TOOL_BY_ID["02_disc_grinder"];
let watchBox: [number, number, number, number] = [0, 0, 10, 10];
const msg = document.getElementById("msg")!;
const out = document.getElementById("out")!;

function build(): number {
  const t0 = performance.now();
  engine = mode === "current" ? createCurrentEngine(src) : mode === "a" ? createEngineA(src) : createEngineB(src, renderer);
  plate.material = engine.material;
  engine.beforeRender();
  renderFrame();
  gl.finish();
  return performance.now() - t0;
}

function renderFrame() {
  engine.beforeRender();
  renderer.setRenderTarget(null);
  renderer.clear();
  renderer.render(scene, cam);
}

function showBox() {
  const el = document.getElementById("box")!;
  const r = canvas.getBoundingClientRect();
  const s = r.width / W;
  const k = PX_PER_MM * s;
  Object.assign(el.style, {
    left: `${watchBox[0] * k}px`, top: `${watchBox[1] * k}px`,
    width: `${(watchBox[2] - watchBox[0]) * k}px`, height: `${(watchBox[3] - watchBox[1]) * k}px`,
  });
}

function updateTable() {
  const a = engine.amountsIn(watchBox);
  const rows = CONTAM_TYPES.map((t, i) => {
    const v = a[i];
    const sup = engine.supports.has(t) || (t === "dust" && engine.supports.has("dust(그림만)"));
    return `<tr class="${v > 0.005 ? "on" : ""}"><td>${CONTAM_KO[t]}</td><td>${sup ? (v * 100).toFixed(1) + " %" : "표현 못 함"}</td><td><i style="width:${Math.min(100, v * 100 * 3)}%"></i></td></tr>`;
  });
  document.getElementById("amt")!.innerHTML = rows.join("");
  return a;
}

function strokeLine(x0: number, y0: number, x1: number, y1: number, step = 1.5) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.max(1, Math.ceil(len / step));
  for (let i = 0; i < n; i++) {
    const seg: Seg = {
      x0: x0 + ((x1 - x0) * i) / n, y0: y0 + ((y1 - y0) * i) / n,
      x1: x0 + ((x1 - x0) * (i + 1)) / n, y1: y0 + ((y1 - y0) * (i + 1)) / n,
    };
    applyStroke(seg);
  }
}

function paintCheck(seg: Seg): string | null {
  const r = tool.r;
  const box: [number, number, number, number] = [
    Math.min(seg.x0, seg.x1) - r, Math.min(seg.y0, seg.y1) - r, Math.max(seg.x0, seg.x1) + r, Math.max(seg.y0, seg.y1) + r,
  ];
  const a = engine.amountsIn(box);
  const worst = a.map((v, i) => [v, i] as const).sort((p, q) => q[0] - p[0])[0];
  if (worst[0] > PAINT_MAX_CONTAM) return `도장 불가: ${CONTAM_KO[CONTAM_TYPES[worst[1]]]} ${(worst[0] * 100).toFixed(1)} % 남음`;
  return null;
}

function applyStroke(seg: Seg) {
  if (tool.paint) {
    const why = paintCheck(seg);
    msg.textContent = why ?? "도장 가능 (남은 오염 허용치 이하)";
    msg.className = why ? "msg bad" : "msg ok";
    return;
  }
  engine.stroke(tool, seg);
}

function serpentine(box: [number, number, number, number], pitch: number) {
  let dir = 1;
  for (let y = box[1]; y <= box[3] + 0.01; y += pitch) {
    const [a, b] = dir > 0 ? [box[0], box[2]] : [box[2], box[0]];
    strokeLine(a, y, b, y);
    dir = -dir;
  }
}

/** 데모에 쓸 백청 상자: 백청이 많고 둘레 15 mm 안에 다른 결함이 없는 것 (분진·백청만 보이게) */
let rustBoxCache: [number, number, number, number] | null = null;
function rustBox(): [number, number, number, number] {
  if (rustBoxCache) return rustBoxCache;
  const rust = src.amounts[TI.white_rust];
  let best: [number, number, number, number] = [0, 0, 10, 10], bestScore = -1e9;
  for (const d of src.defects) {
    if (d.cls !== "white_rust") continue;
    const b = d.boxMm;
    let rs = 0, other = 0;
    for (let y = Math.max(0, Math.floor((b[1] - 15) * PX_PER_MM)); y < Math.min(H, (b[3] + 15) * PX_PER_MM); y += 2)
      for (let x = Math.max(0, Math.floor((b[0] - 15) * PX_PER_MM)); x < Math.min(W, (b[2] + 15) * PX_PER_MM); x += 2) {
        const i = y * W + x;
        const inBox = x >= b[0] * PX_PER_MM && x <= b[2] * PX_PER_MM && y >= b[1] * PX_PER_MM && y <= b[3] * PX_PER_MM;
        if (inBox) rs += rust[i];
        for (let t = 0; t < CONTAM_TYPES.length; t++) if (t !== TI.white_rust && t !== TI.salt) other += src.amounts[t][i];
      }
    const score = rs - other * 4;
    if (score > bestScore) { bestScore = score; best = b; }
  }
  return (rustBoxCache = best);
}

function setTool(id: string) {
  tool = TOOL_BY_ID[id];
  document.querySelectorAll<HTMLButtonElement>(".tools button").forEach((b) => b.classList.toggle("on", b.dataset.id === id));
}

const DEMO_STEPS = ["시작", "그라인더가 옆을 지나감 → 분진이 백청 위로", "진공 흡입 → 분진만 빠짐", "와이어 브러시 → 백청만 빠짐", "도장 검사"];
function demoStep(i: number): { step: string; amounts: Record<string, number>; note?: string } {
  const R = rustBox();
  watchBox = R;
  document.getElementById("boxname")!.textContent = `(백청 ${R.map((v) => v.toFixed(0)).join(", ")} mm)`;
  showBox();
  let note: string | undefined;
  if (i === 1) {
    setTool("02_disc_grinder");
    // 백청을 건드리지 않게 상자 위·아래 7 mm 떨어진 줄을 지나간다 (그라인더 반지름 6 mm)
    strokeLine(R[0] - 12, R[1] - 7, R[2] + 12, R[1] - 7);
    strokeLine(R[2] + 12, R[3] + 7, R[0] - 12, R[3] + 7);
  } else if (i === 2) {
    setTool("05_vacuum_air_nozzle");
    serpentine([R[0] - 4, R[1] - 4, R[2] + 4, R[3] + 4], 5);
  } else if (i === 3) {
    setTool("03_power_wire_brush");
    serpentine([R[0], R[1], R[2], R[3]], 3);
  } else if (i === 4) {
    setTool("06_pressure_fed_stripe_brush");
    const cy = (R[1] + R[3]) / 2;
    note = paintCheck({ x0: R[0], y0: cy, x1: R[2], y1: cy }) ?? "백청 자리 도장 가능";
    msg.textContent = note;
    // 염분 구역도 검사
    // 염분이 가장 짙은 자리 (8 mm 칸으로 훑음)
    const sa = src.amounts[TI.salt];
    let bx = 0, by = 0, bv = -1;
    for (let y = 8; y < 196; y += 8)
      for (let x = 8; x < 292; x += 8) {
        const v = sa[Math.floor(y * PX_PER_MM) * W + Math.floor(x * PX_PER_MM)];
        if (v > bv) { bv = v; bx = x; by = y; }
      }
    const salt = paintCheck({ x0: bx - 5, y0: by, x1: bx + 5, y1: by });
    note += ` / 염분 자리(${bx}, ${by} mm): ${salt ?? "도장 가능"}`;
    msg.textContent = note;
  }
  renderFrame();
  const a = updateTable();
  return {
    step: DEMO_STEPS[i],
    amounts: Object.fromEntries(CONTAM_TYPES.map((t, k) => [t, +(a[k] * 100).toFixed(2)])),
    note,
  };
}

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { med: +q(0.5).toFixed(3), p95: +q(0.95).toFixed(3), mean: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3) };
}

async function bench() {
  const memJs0 = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
  const buildMs = build();
  const memJs1 = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
  // 화면 그리기만 (바뀐 것 없음)
  const idle: number[] = [];
  for (let i = 0; i < 120; i++) {
    const t = performance.now();
    renderFrame();
    gl.finish();
    idle.push(performance.now() - t);
  }
  // 그라인더로 판 가운데 띠를 지그재그 (한 프레임에 조각 1개 = 1.5 mm)
  const g = TOOL_BY_ID["02_disc_grinder"];
  const segs: Seg[] = [];
  let dir = 1;
  for (let y = 40; y <= 160; y += 12) {
    const [a, b] = dir > 0 ? [10, 290] : [290, 10];
    const n = Math.ceil(Math.abs(b - a) / 1.5);
    for (let i = 0; i < n; i++) segs.push({ x0: a + ((b - a) * i) / n, y0: y, x1: a + ((b - a) * (i + 1)) / n, y1: y });
    dir = -dir;
  }
  const strokeCpu: number[] = [], strokeGpu: number[] = [], frame: number[] = [], total: number[] = [];
  for (const seg of segs) {
    gl.finish();
    const t0 = performance.now();
    engine.stroke(g, seg);
    const t1 = performance.now();
    gl.finish();
    const t2 = performance.now();
    renderFrame();
    gl.finish();
    const t3 = performance.now();
    strokeCpu.push(t1 - t0);
    strokeGpu.push(t2 - t1);
    frame.push(t3 - t2);
    total.push(t3 - t0);
  }
  // 판정용 읽기 (20 mm 상자)
  const rd: number[] = [];
  for (let i = 0; i < 30; i++) {
    const t = performance.now();
    engine.amountsIn([100, 80, 120, 100]);
    rd.push(performance.now() - t);
  }
  const mem = engine.memory();
  const res = {
    mode, engine: engine.name, tileId, segments: segs.length,
    buildMs: +buildMs.toFixed(1),
    memCpuMB: +(mem.cpu / MB).toFixed(1), memGpuMB: +(mem.gpu / MB).toFixed(1), memDetail: mem.detail,
    jsHeapDeltaMB: +((memJs1 - memJs0) / MB).toFixed(1),
    idleFrameMs: stats(idle),
    strokeCpuMs: stats(strokeCpu), strokeGpuWaitMs: stats(strokeGpu), frameAfterStrokeMs: stats(frame), strokeTotalMs: stats(total),
    readBox20mmMs: stats(rd),
    gpu: (() => {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "?";
    })(),
  };
  out.textContent = JSON.stringify(res, null, 1);
  return res;
}

// --- UI ---
document.getElementById("tools")!.innerHTML = TOOLS.map((t) => `<button data-id="${t.id}">${t.ko}</button>`).join("");
document.querySelectorAll<HTMLButtonElement>(".tools button").forEach((b) => (b.onclick = () => setTool(b.dataset.id!)));

let last: [number, number] | null = null;
function mm(e: PointerEvent): [number, number] {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * 300, ((e.clientY - r.top) / r.height) * 200];
}
canvas.addEventListener("pointerdown", (e) => { last = mm(e); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", (e) => {
  if (!last) return;
  const p = mm(e);
  strokeLine(last[0], last[1], p[0], p[1]);
  last = p;
  renderFrame();
});
canvas.addEventListener("pointerup", () => { last = null; updateTable(); });

let demoI = 0;
document.getElementById("demo")!.onclick = () => {
  const r = demoStep(demoI);
  out.textContent = JSON.stringify(r, null, 1);
  demoI = (demoI + 1) % DEMO_STEPS.length;
  (document.getElementById("demo") as HTMLButtonElement).textContent = `데모 다음: ${DEMO_STEPS[demoI]}`;
};
document.getElementById("bench")!.onclick = () => void bench();
document.getElementById("reset")!.onclick = () => location.reload();
window.addEventListener("resize", showBox);

(async () => {
  src = await loadPlateSource(tileId);
  build();
  setTool(tool.id);
  watchBox = rustBox();
  document.getElementById("boxname")!.textContent = "(백청)";
  showBox();
  updateTable();
  (window as unknown as Record<string, unknown>).__contam = { demoStep, bench, ready: true, rustBox, TI, W, H };
})();
