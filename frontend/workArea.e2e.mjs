// 작업 영역 일치 시험: VESSEL LOCATOR(선박 위치) · 시뮬레이터(EXECUTION CELL 3D 판) · 태블릿(대시보드에 끼운 것 + 따로 연 Kamvas 화면)이
// 언제나 같은 칸·구역을 보여 주고, 태블릿이 시뮬레이터와 같은 판 그림(칠한 자국)·공구를 보여 주는지 본다.
// 선박 위치에서 칸·구역을 바꾸고, 화살표로 옆 구역·옆 칸으로 옮기고, 바깥(태블릿)에서 칸을 정한 뒤 다시 고르고, 태블릿에서 긋고 공구를 바꾼다.
// 한 번이라도 몇 초 안에 같아지지 않으면 실패. 백엔드·로봇 서버·실물 팔은 쓰지 않는다 (그 요청은 브라우저에서 끊는다).
//   node workArea.e2e.mjs        (frontend 폴더에서. 설치된 Chrome 을 쓴다. 다른 브라우저: CHROME_PATH=경로)
import { spawn, execSync } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright-core";

const FRONTEND = import.meta.dirname;
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const kill = (p) => { try { execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: "ignore" }); } catch { p.kill(); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUp(url, proc) {
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error("Vite 가 바로 꺼짐");
    try { await fetch(url); return; } catch { await sleep(100); }
  }
  throw new Error("Vite 가 30초 안에 안 뜸");
}

const webPort = await freePort();
// 다른 쓰던 서버(8000·8770)로 새지 않게 없는 주소를 준다
const web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(webPort), "--strictPort"], {
  cwd: FRONTEND, env: { ...process.env, VITE_API_TARGET: "http://127.0.0.1:9" },
});
let browser, failed = false;
const fails = [];
try {
  await waitUp(`http://localhost:${webPort}/`, web);
  const exe = process.env.CHROME_PATH;
  browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : { channel: "chrome" }), headless: true,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  // 실물·로봇 서버·탐지로 이어지는 요청은 끊는다 (e2e.smoke.mjs 와 같은 목록)
  const BLOCK = /\/api\/robot|\/api\/tablet_state|\/supervisor-runs|\/detection-node|\/ollama|\/tablet-log/;
  await ctx.route((url) => BLOCK.test(url.pathname + url.search), (r) => r.abort());
  const errors = [];
  const dash = await ctx.newPage();
  dash.on("pageerror", (e) => errors.push(`대시보드 → ${e.message}`));
  // 커밋을 바꾼 뒤 처음 띄운 vite 는 의존성 미리 묶기로 첫 화면이 30초를 넘길 수 있다 (PC 12-22 1회차 실패)
  const GOTO = { timeout: 120_000 };
  await dash.goto(`http://localhost:${webPort}/index.html`, GOTO);
  // 따로 연 태블릿 화면. 실물 Kamvas 처럼 다른 크롬 프로필(다른 브라우저 문맥)이라 BroadcastChannel 이 안 닿고 중계로만 주고받는다
  const kctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await kctx.route((url) => BLOCK.test(url.pathname + url.search), (r) => r.abort());
  const tab = await kctx.newPage();
  tab.on("pageerror", (e) => errors.push(`태블릿 → ${e.message}`));
  await tab.goto(`http://localhost:${webPort}/tablet.html`, GOTO);

  const kcs = async () => {
    for (let i = 0; i < 200; i++) {
      const f = dash.frames().find((fr) => fr.url().includes("/kcs_sim/"));
      if (f && (await f.evaluate(() => Boolean(window.KCS?.selected?.() && window.KCS_workArea)).catch(() => false))) return f;
      await sleep(250);
    }
    throw new Error("선박 화면(kcs_sim)이 50초 안에 준비되지 않음");
  };
  const embed = () => dash.frames().find((fr) => /tablet\.html\?.*embed=1/.test(fr.url()));
  const attr = async (frameOrPage, sel, name) => frameOrPage?.locator(sel).first().getAttribute(name, { timeout: 1000 }).catch(() => null) ?? null;

  // 지금 각 화면이 보여 주는 작업 영역 "칸/구역"
  async function snapshot() {
    const f = await kcs();
    const lf = await f.evaluate(() => window.KCS_workArea());
    const emb = embed();
    return {
      "선박 화면(3D)": `${lf.tileId}/${lf.quadrant}`,
      "VESSEL LOCATOR": await attr(dash, ".mc-pane[data-work-area]", "data-work-area"),
      "시뮬레이터": await attr(dash, ".mc-work-area", "data-work-area"),
      "태블릿(대시보드 안)": emb ? await attr(emb, ".tablet-viewport", "data-work-area") : "(없음)",
      "태블릿 판 그림(대시보드 안)": emb ? await attr(emb, "img.tablet-mirror-img", "data-plate-area") : "(없음)",
      "태블릿(Kamvas)": await attr(tab, ".tablet-viewport", "data-work-area"),
      "태블릿 판 그림(Kamvas)": await attr(tab, "img.tablet-mirror-img", "data-plate-area"),
    };
  }
  // 모두 같은 값이 될 때까지 최대 12초 (칸 사진 읽기·중계 0.25초 주기 여유). want 를 주면 그 값이어야 함
  async function expectSame(label, want) {
    let s;
    for (let i = 0; i < 48; i++) {
      s = await snapshot();
      const vals = new Set(Object.values(s));
      if (vals.size === 1 && !vals.has(null) && (!want || vals.has(want))) {
        console.log(`  ✓ ${label}: ${[...vals][0]}`);
        return [...vals][0];
      }
      await sleep(250);
    }
    fails.push(`${label}: 화면마다 다름\n    ` + Object.entries(s).map(([k, v]) => `${k} = ${v}`).join("\n    "));
    console.log(`  ✗ ${label}`);
    return null;
  }
  // Kamvas 가 보내는 것처럼 중계(/tablet-relay)로 보낸다
  const bus = (msg) => tab.evaluate(async (m) => {
    const id = Math.random().toString(36).slice(2);
    await fetch("/tablet-relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...m, _from: id, _id: `${id}-1` }) });
  }, msg);

  // 0) 처음 화면
  await kcs();
  const first = await expectSame("처음 화면");

  // 1) 선박 위치에서 다른 칸 고르기 (그림 있는 칸)
  const f = await kcs();
  const rendered = await dash.evaluate(async () => (await (await fetch("/assets/rendered_tiles/manifest.json")).json()).orderedReachable ?? []);
  const cur = (first ?? "P-c25-r03/q3").split("/")[0];
  const next = rendered.find((t) => t !== cur && t.startsWith(cur[0])) ?? rendered[1];
  await f.evaluate((id) => window.KCS.selectById(id), next);
  await expectSame(`선박 위치에서 칸 고름 (${next})`, `${next}/q3`);

  // 2) 선박 위치에서 구역 바꾸기 (3D 선체에서 ¼ 구역 클릭)
  for (const q of ["q1", "q4"]) {
    await f.evaluate((hq) => window.dispatchEvent(new CustomEvent("kcs:pickunit", { detail: { q: hq } })), q);
    await expectSame(`선박 위치에서 구역 클릭 (선체 기준 ${q})`);
  }

  // 3) 선박 위치 화살표로 옆 구역·옆 칸으로 (오른쪽 대시보드의 화살표 버튼)
  for (const dir of ["왼쪽", "아래쪽", "왼쪽"]) {
    const btn = dash.locator(`button[title="${dir} 작업 구역"]`).first();
    if (await btn.isEnabled({ timeout: 1000 }).catch(() => false)) {
      await btn.click();
      await expectSame(`선박 위치 화살표 (${dir})`);
    }
  }

  // 4) 바깥(태블릿)에서 칸을 정한 뒤, 선박 위치에서 다른 칸을 다시 고르기
  //    (예전: 바깥에서 정한 칸이 남아 선박 위치가 그 칸으로 되돌아가 시뮬레이터와 달라졌다)
  const ext = rendered.find((t) => !(t === next || t === cur)) ?? rendered[2];
  await bus({ type: "scene_state", source: "tablet", tileId: ext });
  await expectSame(`태블릿이 칸 정함 (${ext})`);
  await f.evaluate((id) => window.KCS.selectById(id), cur);
  await sleep(1500); // 되돌아가는 일이 있으면 이 사이에 일어난다
  const back = await expectSame(`그 뒤 선박 위치에서 다시 고름 (${cur})`);
  if (back && !back.startsWith(`${cur}/`)) fails.push(`선박 위치에서 고른 칸 ${cur} 가 ${back} 로 되돌아감`);

  // 5) 태블릿에서 긋기 → 시뮬레이터가 칠하고, 두 태블릿이 시뮬레이터가 보낸 마지막 판 그림을 그대로 보여 줘야 한다
  // 시뮬레이터가 보낸 마지막 판 그림은 대시보드 쪽에서 엿듣는다 (같은 창의 다른 BroadcastChannel 은 받음)
  await dash.evaluate(() => {
    window.__lastPlate = null;
    const ch = new BroadcastChannel("hull-ai-tablet-sync");
    ch.onmessage = (e) => { if (e.data?.type === "plate_frame") window.__lastPlate = e.data; };
  });
  const tool = await attr(dash, ".mc-work-area", "data-tool");
  for (let i = 0; i < 12; i++) {
    await bus({ type: "work_stroke", source: "tablet", toolId: tool, x0: 60 + i * 15, y0: 80, x1: 75 + i * 15, y1: 120, contact: true, pressure: 0.8 });
    await sleep(60);
  }
  let paintOk = false, why = "";
  for (let i = 0; i < 40 && !paintOk; i++) {
    await sleep(250);
    const last = await dash.evaluate(() => window.__lastPlate && { url: window.__lastPlate.dataUrl, area: `${window.__lastPlate.tileId}/${window.__lastPlate.quadrant}` });
    const kamvas = await attr(tab, "img.tablet-mirror-img", "src");
    const inDash = embed() ? await attr(embed(), "img.tablet-mirror-img", "src") : null;
    const area = await attr(tab, ".tablet-viewport", "data-work-area"); // 첫 대시보드는 8) 에서 닫았으므로 Kamvas 기준
    why = !last ? "시뮬레이터가 판 그림을 안 보냄" : last.area !== area ? `판 그림 영역 ${last.area} ≠ 시뮬레이터 ${area}`
      : kamvas !== last.url ? "Kamvas 태블릿 그림 ≠ 시뮬레이터 마지막 그림" : inDash !== last.url ? "대시보드 안 태블릿 그림 ≠ 시뮬레이터 마지막 그림" : "";
    paintOk = !why;
  }
  if (paintOk) console.log("  ✓ 태블릿에서 그은 뒤 두 태블릿 = 시뮬레이터 판 그림");
  else fails.push(`태블릿에서 그은 뒤 판 그림 다름: ${why}`);

  // 6) 공구: 태블릿에서 공구를 바꾸면 시뮬레이터·두 태블릿 공구가 같아야 한다
  await bus({ type: "tool_change", source: "tablet", toolId: "03_power_wire_brush" });
  let toolOk = false, tools = [];
  for (let i = 0; i < 40 && !toolOk; i++) {
    await sleep(250);
    tools = [await attr(dash, ".mc-work-area", "data-tool"), embed() ? await attr(embed(), ".tablet-viewport", "data-tool") : null, await attr(tab, ".tablet-viewport", "data-tool")];
    toolOk = tools.every((t) => t === "03_power_wire_brush");
  }
  if (toolOk) console.log("  ✓ 공구 바꿈: 시뮬레이터 = 두 태블릿 (03_power_wire_brush)");
  else fails.push(`공구 다름: 시뮬레이터 ${tools[0]} · 대시보드 안 태블릿 ${tools[1]} · Kamvas ${tools[2]}`);
  // 와이어 브러시도 태블릿이 따로 그리지 않고 시뮬레이터 판 그림을 띄워야 한다 (예전에는 이 공구만 달랐다)
  await expectSame("와이어 브러시일 때도 판 그림 영역 같음");

  // 7) 실물 Kamvas 처럼 다른 크롬 프로필(중계 /tablet-relay 만)에서 온 블라스팅 획이 시뮬레이터 판 그림에 실제로 남아야 한다
  //    (12-21 실물 3차: 태블릿 작업층에는 그려지는데 대시보드가 보낸 판 그림에는 흔적이 없고, 작업층도 빈 그림으로 덮임)
  const relay = bus;
  await relay({ type: "tool_change", source: "tablet", toolId: "04_blasting_nozzle" });
  await sleep(2500);
  const before = await attr(tab, "img.tablet-mirror-img", "src");
  for (let i = 0; i < 20; i++) {
    await relay({ type: "work_stroke", source: "tablet", toolId: "04_blasting_nozzle", x0: 40 + i * 10, y0: 60 + (i % 2) * 40, x1: 50 + i * 10, y1: 100 - (i % 2) * 40, contact: true, pressure: 0.9 });
    await sleep(80);
  }
  // Kamvas 가 띄운 그림이 그은 뒤의 시뮬레이터 그림으로 바뀌고, 그 그림에 획이 보여야 한다 (12초 안)
  const pixDiff = (a, b) => tab.evaluate(async ([x, y]) => {
    const load = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = u; });
    const [ia, ib] = await Promise.all([load(x), load(y)]);
    const c = document.createElement("canvas"); c.width = 200; c.height = 133;
    const g = c.getContext("2d");
    g.drawImage(ia, 0, 0, c.width, c.height); const da = g.getImageData(0, 0, c.width, c.height).data;
    g.drawImage(ib, 0, 0, c.width, c.height); const db = g.getImageData(0, 0, c.width, c.height).data;
    let changed = 0;
    for (let k = 0; k < da.length; k += 4) if (Math.abs(da[k] - db[k]) + Math.abs(da[k + 1] - db[k + 1]) + Math.abs(da[k + 2] - db[k + 2]) > 30) changed++;
    return changed / (da.length / 4);
  }, [a, b]);
  let diff = -1, kamvasNow = null;
  for (let i = 0; i < 48 && diff <= 0.01; i++) {
    await sleep(250);
    kamvasNow = await attr(tab, "img.tablet-mirror-img", "src");
    if (before && kamvasNow && kamvasNow !== before) diff = await pixDiff(before, kamvasNow);
  }
  if (diff > 0.01) console.log(`  ✓ 중계로 온 블라스팅 획이 Kamvas 판 그림에 남음 (바뀐 픽셀 ${(diff * 100).toFixed(1)}%)`);
  else fails.push(`중계로 온 블라스팅 획이 12초 안에 Kamvas 판 그림에 안 남음 (바뀐 픽셀 ${(diff * 100).toFixed(2)}%)`);

  // 8) 대시보드 창이 가려졌다 깨어나며 늦은(빈) 작업층을 보내도 Kamvas 에서 방금 그은 획은 지워지지 않아야 한다
  //    (12-21 실물 3차: 최소화된 대시보드가 깨어나며 보낸 work_snapshot 이 태블릿 작업층을 비움, R34)
  const inked = () => tab.evaluate(() => {
    const c = document.querySelector("canvas.tablet-work-canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let k = 3; k < d.length; k += 16) if (d[k] > 20) n++; return n;
  });
  const tileNow = (await snapshot())["시뮬레이터"].split("/")[0];
  await dash.close(); // 대시보드가 멈춘 것처럼: 획을 받아 칠하지 못하고, 작업층도 안 보냄 (늦은 작업층은 아래에서 직접 보냄)
  const zone = await tab.locator(".tablet-work-zone").boundingBox();
  const blank = await tab.evaluate(() => { const c = document.createElement("canvas"); c.width = 1200; c.height = 800; return c.toDataURL("image/png"); });
  const staleBlank = () => bus({ type: "work_snapshot", source: "dashboard", tileId: tileNow, dataUrl: blank, applied: {} });
  await staleBlank(); // 앞 단계 자국을 비우고 시작
  await sleep(1500);
  const inkBefore = await inked();
  await tab.mouse.move(zone.x + zone.width * 0.2, zone.y + zone.height * 0.5);
  await tab.mouse.down();
  for (let i = 1; i <= 20; i++) await tab.mouse.move(zone.x + zone.width * (0.2 + i * 0.03), zone.y + zone.height * (0.5 + (i % 2) * 0.05));
  await tab.mouse.up();
  await sleep(300);
  const inkDrawn = await inked();
  await staleBlank();
  await sleep(1500);
  const inkAfter = await inked();
  if (inkDrawn > inkBefore && inkAfter >= inkDrawn * 0.8) console.log(`  ✓ 늦은 빈 작업층이 와도 Kamvas 에서 그은 획 남음 (${inkBefore} → ${inkDrawn} → ${inkAfter})`);
  else fails.push(`늦은 빈 작업층이 Kamvas 획을 지움: 칠한 점 ${inkBefore} → 그은 뒤 ${inkDrawn} → 덮은 뒤 ${inkAfter}`);

  // 9) 새로 연(또는 멈췄다 깨어난) 대시보드는 태블릿 작업층을 받아 3D 판이 태블릿 작업을 따라잡아야 한다
  //    (12-21 실물 5차: 실행 중 가려졌던 대시보드 3D 판이 끝난 뒤에도 작업 전 판, R37)
  const dash2 = await ctx.newPage();
  dash2.on("pageerror", (e) => errors.push(`새 대시보드 → ${e.message}`));
  await dash2.addInitScript(() => {
    window.__plates = [];
    const ch = new BroadcastChannel("hull-ai-tablet-sync");
    ch.onmessage = (e) => { if (e.data?.type === "plate_frame") window.__plates.push(e.data.dataUrl); };
  });
  await dash2.goto(`http://localhost:${webPort}/index.html`, GOTO);
  // 따라잡기 직전 판 그림과 그 뒤 판 그림을 비교한다: Kamvas 에서 그은 띠만큼 바뀌어야 한다
  let n0 = -1;
  for (let i = 0; i < 300 && n0 < 0; i++) {
    await sleep(100);
    const [c, n] = await dash2.evaluate(() => [document.querySelector(".mc-work-area")?.getAttribute("data-tablet-catchup"), window.__plates.length]);
    if (Number(c) > 0) n0 = n;
  }
  let caught = -1;
  for (let i = 0; n0 > 0 && i < 20 && caught <= 0.01; i++) { // 3D 판이 다시 그려져 그림이 올 때까지 (10초 안)
    await sleep(500);
    const [f0, f1] = await dash2.evaluate((k) => [window.__plates[k - 1], window.__plates.at(-1)], n0);
    if (f0 && f1) caught = await pixDiff(f0, f1);
  }
  if (caught > 0.01) console.log(`  ✓ 새로 연 대시보드 3D 판이 태블릿 작업을 따라잡음 (바뀐 픽셀 ${(caught * 100).toFixed(1)}%)`);
  else fails.push(n0 < 0 ? "새로 연 대시보드가 30초 안에 태블릿 작업층을 안 받음" : `새로 연 대시보드 3D 판이 태블릿 작업을 못 따라잡음 (따라잡기 전과 바뀐 픽셀 ${(caught * 100).toFixed(2)}%)`);

  // 10) 대시보드 창이 둘이어도(실행용 + 평소 창) Kamvas 는 한 창의 판 그림만 띄워야 한다 (번갈아 띄우면 깜빡임, R39)
  //     두 창이 판 그림을 번갈아 보내는 상황을 중계로 직접 만든다 (창 번호 _src 가 다른 두 대시보드)
  const area = await attr(tab, ".tablet-viewport", "data-work-area"); // 첫 대시보드는 8) 에서 닫았으므로 Kamvas 기준
  const [aTile, aQ] = area.split("/");
  const img = (color) => tab.evaluate((c) => { const k = document.createElement("canvas"); k.width = 60; k.height = 40; const g = k.getContext("2d"); g.fillStyle = c; g.fillRect(0, 0, 60, 40); return k.toDataURL("image/jpeg"); }, color);
  const frames = { winA: await img("#c33"), winB: await img("#33c") };
  const sendFrame = (src) => tab.evaluate(async ([m, sid]) => {
    const id = Math.random().toString(36).slice(2);
    await fetch("/tablet-relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...m, _from: id, _id: `${id}-1`, _src: sid }) });
  }, [{ type: "plate_frame", source: "dashboard", tileId: aTile, quadrant: aQ, dataUrl: frames[src] }, src]);
  const froms = [];
  for (let i = 0; i < 24; i++) {
    await sendFrame(i % 2 ? "winB" : "winA");
    await sleep(150);
    const f = await attr(tab, "img.tablet-mirror-img", "data-plate-from");
    if (f === "winA" || f === "winB") froms.push(f);
  }
  // 한 번 넘어가는 것(앞 창이 2초 넘게 안 보냄)은 괜찮고, 앞 창으로 되돌아오면(A→B→A) 깜빡임이다
  const runs = froms.filter((f, i) => i === 0 || f !== froms[i - 1]);
  const backs = runs.filter((f, i) => runs.indexOf(f) < i).length;
  if (froms.length && backs === 0) console.log(`  ✓ 두 대시보드 창이 판 그림을 번갈아 보내도 Kamvas 는 한 창 것만 (${runs.join(" → ")})`);
  else fails.push(`두 대시보드 창이 번갈아 보낼 때 Kamvas 판 그림이 창 사이를 오감 (${backs}번 되돌아옴): ${runs.join(" → ") || "그림 없음"}`);

  if (errors.length) fails.push("잡히지 않은 JS 오류\n    " + errors.slice(0, 5).join("\n    "));
  if (fails.length) { failed = true; console.error("\n실패: 작업 영역이 어긋남\n  " + fails.join("\n  ")); }
  else console.log("\n작업 영역 일치 시험 통과");
} catch (e) {
  failed = true;
  console.error("실패:", e.message);
} finally {
  await browser?.close();
  kill(web);
}
process.exit(failed ? 1 : 0);
