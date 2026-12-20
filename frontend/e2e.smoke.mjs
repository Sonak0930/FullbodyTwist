// E2E 스모크: 빈 임시 DB 백엔드 + 따로 띄운 Vite(다른 포트)로 대시보드·태블릿 화면을 열고 탭을 모두 눌러 본다.
// 잡히지 않은 JS 오류(pageerror)가 하나라도 나면 실패. console.error 는 경고로만 보여 준다 (로봇 서버 8770 이 꺼져 있으면 나니까).
// 실물 팔·'작업 시작'은 건드리지 않는다. 쓰던 5174 대시보드·태블릿 중계와는 다른 서버라 섞이지 않는다.
//   node e2e.smoke.mjs        (frontend 폴더에서. 설치된 Chrome 을 쓴다)
import { spawn, execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const FRONTEND = import.meta.dirname;
const BACKEND = join(FRONTEND, "..", "backend");
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const kill = (p) => { try { execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: "ignore" }); } catch { p.kill(); } };
async function waitUp(url, proc, name) {
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error(`${name} 이 바로 꺼짐`);
    try { await fetch(url); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error(`${name} 이 30초 안에 안 뜸`);
}

const tmp = mkdtempSync(join(tmpdir(), "e2e-"));
const [apiPort, webPort] = [await freePort(), await freePort()];
const procs = [];
let browser, failed = false;
try {
  const api = spawn(join(BACKEND, ".venv", "Scripts", "python.exe"), ["-m", "uvicorn", "main:app", "--port", String(apiPort)], {
    cwd: BACKEND, env: { ...process.env, DB_PATH: join(tmp, "e2e.db"), IMAGE_DIR: join(tmp, "img"), ROBOT_SOURCE: "ingest", PROCESS_SOURCE: "ingest" },
  });
  const web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(webPort), "--strictPort"], {
    cwd: FRONTEND, env: { ...process.env, VITE_API_TARGET: `http://127.0.0.1:${apiPort}` },
  });
  procs.push(api, web);
  await waitUp(`http://127.0.0.1:${apiPort}/status`, api, "백엔드");
  await waitUp(`http://localhost:${webPort}/`, web, "Vite");

  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [], warns = [];
  page.on("pageerror", (e) => errors.push(`${page.url()} → ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") warns.push(m.text().slice(0, 160)); });
  // 실물로 이어지는 요청은 브라우저에서 끊는다: 로봇 연결 서버(8770), 수퍼바이저 실행(?detect= 는 실물 팔까지 돌릴 수 있음),
  // YOLO 탐지, LLM, 보정 폴더에 쓰는 로그. vite 프록시가 쓰던 것과 같은 곳을 가리키므로 테스트에서는 절대 나가면 안 된다
  const BLOCK = /\/api\/robot|\/api\/tablet_state|\/supervisor-runs\/[^?]*\?.*detect=|\/detection-node|\/ollama|\/tablet-log/;
  const blocked = new Set();
  await page.context().route((url) => BLOCK.test(url.pathname + url.search), (r) => { blocked.add(new URL(r.request().url()).pathname); return r.abort(); });
  page.context().on("page", (p) => p.close());          // 새 창(태블릿 화면 링크 등)은 바로 닫는다

  await page.goto(`http://localhost:${webPort}/index.html`);
  await page.waitForTimeout(4000);
  const tabs = page.locator(".tab-nav .tab-btn");
  const n = await tabs.count();
  if (n < 4) errors.push(`탭 버튼이 ${n}개뿐 (4개여야 함): 화면이 안 그려졌을 수 있음`);
  // 탭마다 보이는 버튼을 다 눌러 본다 (원숭이 테스트). 실물 작업·정지·삭제처럼 보이는 글자는 건너뛴다 (위 BLOCK 이 있어도 두 겹으로)
  const SKIP = /작업 시작|시작|정지|비상|estop|실물|삭제|지우기|초기화|보내기|태블릿 화면/i;
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(1500);
    const name = (await tabs.nth(i).innerText()).trim();
    const btns = page.locator("main button:visible, .main button:visible, [class*=content] button:visible");
    let pressed = 0;
    for (let k = 0, total = Math.min(await btns.count(), 60); k < total; k++) {
      const b = btns.nth(k);
      const label = ((await b.innerText().catch(() => "")) + " " + ((await b.getAttribute("title").catch(() => "")) ?? "")).trim();
      if (SKIP.test(label) || !(await b.isEnabled().catch(() => false))) continue;
      await b.click({ timeout: 2000 }).then(() => pressed++).catch(() => {});   // 사라진 버튼·가려진 버튼은 넘어감
      await page.waitForTimeout(150);
      if (!page.url().includes("index.html")) await page.goto(`http://localhost:${webPort}/index.html`);
    }
    console.log(`  탭 ${name}: 버튼 ${pressed}개 눌러 봄`);
  }
  if (blocked.size) console.log(`  막은 요청: ${[...blocked].slice(0, 8).join(", ")}`);
  await page.goto(`http://localhost:${webPort}/tablet.html`);
  await page.waitForTimeout(3000);
  console.log("  태블릿 화면 열림");

  if (warns.length) console.log(`경고 console.error ${warns.length}개 (처음 5개):\n  ` + [...new Set(warns)].slice(0, 5).join("\n  "));
  if (errors.length) { failed = true; console.error("실패: 잡히지 않은 오류\n  " + errors.join("\n  ")); }
  else console.log("E2E 스모크 통과");
} catch (e) {
  failed = true;
  console.error("실패:", e.message);
} finally {
  await browser?.close();
  procs.forEach(kill);
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);
