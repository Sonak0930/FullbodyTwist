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

  await page.goto(`http://localhost:${webPort}/index.html`);
  await page.waitForTimeout(4000);
  const tabs = page.locator(".tab-nav .tab-btn");
  const n = await tabs.count();
  if (n < 4) errors.push(`탭 버튼이 ${n}개뿐 (4개여야 함): 화면이 안 그려졌을 수 있음`);
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(1500);
    console.log(`  탭 ${(await tabs.nth(i).innerText()).trim()} 열림`);
  }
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
