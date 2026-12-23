// STEP 5 발표용: 판에 수평인 낮은 옆 시점으로 비드가 그라인더에 깎이는 5~6초 장면 녹화.
//   node record_bead_grind.mjs [shots]      (frontend 폴더에서. shots 를 주면 녹화 대신 단계별 스크린샷만 찍는다)
// 결과: ../docs/video/08b_bead_grind.webm , ../docs/img/08b_bead_grind.jpg
import { spawn, execSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, copyFileSync, readdirSync } from "node:fs";
import { chromium } from "playwright-core";

const FRONTEND = import.meta.dirname;
const OUT = `${FRONTEND}/../docs`;
const ss0 = (x) => x.toFixed(2);
const SHOTS = process.argv[2] === "shots";
const TMP = `${FRONTEND}/.rec_tmp`;
mkdirSync(TMP, { recursive: true });
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const kill = (p) => { try { execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: "ignore" }); } catch { p.kill(); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const webPort = await freePort();
const web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(webPort), "--strictPort"], {
  cwd: FRONTEND, env: { ...process.env, VITE_API_TARGET: "http://127.0.0.1:9" },
});
let browser;
try {
  for (let i = 0; i < 300; i++) { try { await fetch(`http://localhost:${webPort}/`); break; } catch { await sleep(100); } }
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-gl=angle", "--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] });
  const BLOCK = /\/api\/robot|\/api\/tablet_state|\/supervisor-runs|\/detection-node|\/ollama|\/tablet-log/;
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, ...(SHOTS ? {} : { recordVideo: { dir: TMP, size: { width: 1600, height: 900 } } }) });
  await ctx.route((u) => BLOCK.test(u.pathname + u.search), (r) => r.abort());
  const tPage = Date.now();
  const dash = await ctx.newPage();
  dash.on("pageerror", (e) => console.log("pageerror", e.message));
  await dash.goto(`http://localhost:${webPort}/index.html`);
  const tctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await tctx.route((u) => BLOCK.test(u.pathname + u.search), (r) => r.abort());
  const tab = await tctx.newPage();
  await tab.goto(`http://localhost:${webPort}/tablet.html`);
  const bus = (msg) => tab.evaluate(async (m) => {
    const id = Math.random().toString(36).slice(2);
    await fetch("/tablet-relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...m, _from: id, _id: `${id}-1` }) });
  }, msg);
  const shot = (n) => dash.screenshot({ path: `${TMP}/${n}.png` });

  await dash.waitForFunction(() => window.__so101, null, { timeout: 60000 });
  await sleep(3000);
  // 3D 장면을 화면 가득 (녹화 화면에는 장면만)
  await dash.evaluate(() => {
    const s = window.__so101, c = s.renderer.domElement, box = c.parentElement;
    Object.assign(box.style, { position: "fixed", inset: "0", zIndex: "99999", width: "100vw", height: "100vh", background: "#05080f" });
    box.querySelectorAll("button,.mc-label").forEach((b) => (b.style.display = "none"));
    window.dispatchEvent(new Event("resize"));
  });
  await sleep(1500);
  if (SHOTS) await shot("1_fullscreen");

  // 판(요철 메시)의 세계 좌표·긴 축을 읽어 카메라를 판과 수평에 가까운 낮은 옆 시점으로 둔다
  const info = await dash.evaluate(() => {
    const s = window.__so101, m = s.reliefMesh; m.updateWorldMatrix(true, false);
    const e = m.matrixWorld.elements;
    return { pos: [e[12], e[13], e[14]], ax: [e[0], e[1], e[2]], ay: [e[4], e[5], e[6]], az: [e[8], e[9], e[10]] };
  });
  console.log(JSON.stringify(info));
  // ax = 메시 x축(긴 변 300mm)의 세계 방향, az = 판 법선(위)
  const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const up = norm(info.az), along = norm(info.ax), side = norm(cross(up, along));
  const SIDE = Number(process.env.SIDE ?? 0.15), HIGH = Number(process.env.HIGH ?? 0.02), TURN = Number(process.env.TURN ?? 0.5), ZS = Number(process.env.ZS ?? 2.2);
  const at = (a, s2, u) => info.pos.map((c, k) => c + along[k] * a + side[k] * s2 + up[k] * u);
  const setCam = (a, s2, u, ta = 0) => dash.evaluate(([p, t]) => { const s = window.__so101; s.camera.position.set(...p); s.controls.target.set(...t); s.controls.update(); }, [at(a, s2, u), at(ta, 0, 0.004)]);
  // 비드가 눈에 띄게 높이만 키운다 (녹화용)
  await dash.evaluate((z) => { window.__so101.reliefMesh.scale.z = z; }, ZS);
  // 비드가 있는 줄(태블릿 y mm)을 높이로 찾는다
  // 비드는 폭 ~34mm 의 긴 띠라서 줄 최댓값(다른 결함 봉우리에 속음) 대신 줄 평균 높이가 가장 큰 곳(= 띠 중심선)을 쓴다
  const bead = await dash.evaluate(() => {
    const s = window.__so101; const prof = []; let best = [0, -1];
    for (let y = 10; y < 190; y += 2) { let m = 0, n = 0; for (let x = 60; x < 240; x += 5) { m += s.surfaceZMm(x, y); n++; } m /= n; prof.push(`${y}:${m.toFixed(2)}`); if (m > best[1]) best = [y, m]; }
    best.push(prof.join(" "));
    return best;
  });
  console.log("bead row", JSON.stringify(bead.slice(0, 2)), "\nrowmean", bead[2]);
  const BEADY = bead[0];
  // 원인(2): 남은 결함 높이를 '결함 전체 진행률'로 한꺼번에 낮추기 때문에(setReliefDefects), 그라인더가 아직 안 간 구간도 같이 낮아진다.
  // 녹화에서는 진행률 보정을 끄고(항상 원래 높이), 실제로 지나간 픽셀의 깎임(removed)만 높이에 반영한다.
  if (process.env.FREEZE !== "0") await dash.evaluate(async () => {
    const s = window.__so101;
    const mod = await import("/src/features/surface/infrastructure/SurfaceWorkRenderer.ts");
    const orig = s.eraseAlong.bind(s);
    s.eraseAlong = (...a) => {
      const n = orig(...a);
      mod.setReliefDefects(s.baseSurface, s.contam?.relief ?? null, s.activeDefects.map((d) => ({ id: d.id, cls: d.cls, removed: false, progress: 0 })));
      return n;
    };
  });
  await setCam(-SIDE * TURN, SIDE, HIGH);
  await sleep(800);
  if (SHOTS) await shot("2_low_side");
  // 그라인더가 실제로 닿는 곳에서만 깎이게: 팔을 한 칸 옮기고 멈출 때까지 기다린 뒤 그 칸을 깎는다
  const tip = () => dash.evaluate(() => { const s = window.__so101; const v = new s.tmpTipWorld.constructor(); s.effTip.getWorldPosition(v); return [v.x, v.y, v.z]; });
  const settle = async (maxMs = 1800, need = 3) => {
    let prev = await tip(), calm = 0; const t = Date.now();
    while (Date.now() - t < maxMs) {
      await sleep(40);
      const cur = await tip();
      calm = Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]) < 0.0006 ? calm + 1 : 0;
      prev = cur;
      if (calm >= need) break;
    }
  };
  const move = (x, y, c) => dash.evaluate(([x, y, c]) => window.__so101.moveToTabletPoint(x, y, c), [x, y, c]);
  const X_START = Number(process.env.X0 ?? 70), X_END = Number(process.env.X1 ?? 220), N = Number(process.env.N ?? 28);
  // 펜을 뗀 획 하나: 대시보드가 자동 재생(공구 순환)을 끄고 그라인더로 고정한다
  await bus({ type: "work_stroke", source: "tablet", toolId: "02_disc_grinder", x0: X_START, y0: BEADY, x1: X_START, y1: BEADY, contact: false, pressure: 0.9 });
  await dash.waitForSelector('.mc-work-area[data-tool="02_disc_grinder"]', { state: "attached", timeout: 20000 }).catch(() => console.log("공구 표시 확인 실패"));
  await sleep(5000); // 공구 교체 동작이 끝나고 팔이 가만히 있을 때까지
  await move(X_START, BEADY, false);
  await settle(5000, 10); // 시작 위치에 완전히 도착할 때까지
  await sleep(500);
  if (process.env.PROBE) console.log("probe ready", JSON.stringify(await dash.evaluate(([y]) => [80, 110, 140, 170, 200, 215].map((x) => +window.__so101.surfaceZMm(x, y).toFixed(2)).concat([window.__so101.activeDefects.filter(d=>d.removed).length, window.__so101.activeDefects.length]), [BEADY])));
  if (SHOTS) await shot("3_ready");
  const tStart = (Date.now() - tPage) / 1000;
  console.log("strokeStartSec", tStart.toFixed(2));
  const zAt = (x) => dash.evaluate(([x, y]) => window.__so101.surfaceZMm(x, y), [x, BEADY]);
  let tSafe = (Date.now() - tPage) / 1000;
  for (let i = 0; i < N; i++) {
    const xa = X_START + ((X_END - X_START) * i) / N, xb = X_START + ((X_END - X_START) * (i + 1)) / N;
    await move(xb, BEADY, true);
    await settle(450, 1); // 한 칸마다 오래 서지 않고 이어서 간다
    await bus({ type: "work_stroke", source: "tablet", toolId: "02_disc_grinder", x0: xa, y0: BEADY, x1: xb, y1: BEADY, contact: true, pressure: 0.9 });
    await sleep(Number(process.env.DWELL ?? 0));
    // 시뮬레이터는 구역 작업이 모두 끝나면 판을 처음 상태로 되돌린다 → 되돌아가기 직전까지만 쓴다
    if (i > 2 && (await zAt(X_START)) > 2) { console.log("판 초기화 감지, 획", i); break; }
    tSafe = (Date.now() - tPage) / 1000;
    if (process.env.PROBE && (i % 4 === 3 || i > 21)) console.log("probe", i, JSON.stringify(await dash.evaluate(([y]) => [80, 110, 140, 170, 200, 215].map((x) => +window.__so101.surfaceZMm(x, y).toFixed(2)).concat([window.__so101.activeDefects.filter(d=>d.removed).length, window.__so101.activeDefects.length]), [BEADY])));
    if (SHOTS && i % 4 === 3) await shot(`4_stroke_${i}`);
  }
  const tEnd = tSafe - 0.3;
  console.log("strokeEndSec", tEnd.toFixed(2));
  await sleep(700);
  if (SHOTS) await shot("5_end");
  if (!SHOTS) {
    const v = dash.video();
    await ctx.close();
    const path = await v.path();
    mkdirSync(`${OUT}/video`, { recursive: true });
    const ff = process.env.FFMPEG;
    if (ff) {
      const ss = Math.max(0, tStart + 0.6), dur = tEnd - tStart - 0.6 + 1.0; // 첫 획에서 니들→그라인더 교체가 보이지 않게 0.6초 뒤부터
      execSync(`"${ff}" -y -loglevel error -ss ${ss.toFixed(2)} -i "${path}" -t ${dur.toFixed(2)} -vf "setpts=PTS/${process.env.SPEED ?? 1.4},fps=30" -c:v libx264 -pix_fmt yuv420p -crf 20 -movflags +faststart -an "${OUT}/video/08b_bead_grind.mp4"`);
      console.log("saved mp4", dur.toFixed(1), "s");
    } else { copyFileSync(path, `${OUT}/video/08b_bead_grind_raw.webm`); console.log("saved raw (FFMPEG 환경변수 없음)", ss0(tStart), tEnd); }
  }
} catch (e) {
  console.error("실패:", e.message);
} finally {
  await browser?.close();
  kill(web);
}
