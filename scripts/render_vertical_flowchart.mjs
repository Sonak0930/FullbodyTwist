/**
 * Render the coatingFlow.ts Mermaid definition as a vertical (TD) SVG.
 * Serves both HTML and mermaid from a local HTTP server for Playwright.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { createServer } from 'http';
import { resolve, extname, join } from 'path';

// Extract FLOW_MMD
const src = readFileSync('frontend/src/features/telemetry/flow/coatingFlow.ts', 'utf8');
const match = src.match(/export const FLOW_MMD = `([\s\S]*?)`;/);
if (!match) { console.error('FLOW_MMD not found'); process.exit(1); }
let mmd = match[1];
// 흐름도 선 모양: 원본의 %%{init}%% 지시문(linear)이 아래 설정을 덮어쓰지 않게 제거
mmd = mmd.replace(/^%%\{init:[^\r\n]*\}%%\r?\n/, '');
const CURVE = process.env.CURVE || 'step';
const OUT = process.env.OUT || 'docs/onbi_walkthrough/media/flowchart_vertical.svg';

// Dark theme classDefs
mmd = mmd
  .replace(/    classDef process fill:#eaf2fa[\s\S]*?classDef finish fill:#e8f3e9[^\n]*/,
    `    classDef process fill:#1e3a5f,stroke:#4a7ab5,color:#e2e8f0
    classDef decision fill:#0f1b2d,stroke:#4a7ab5,color:#e2e8f0
    classDef inspection fill:#1a3a35,stroke:#4a9a90,color:#a7d5cf
    classDef gate fill:#162e2a,stroke:#4a9a90,color:#a7d5cf
    classDef wait fill:#3a2e14,stroke:#c9a86a,color:#fde68a
    classDef finish fill:#1a3520,stroke:#4a8a55,color:#a7d5a0`)
  .replace(/    style P1 fill:#f7f9fc[\s\S]*?style P4 fill:#f7f9fc[^\n]*/,
    `    style P1 fill:#0d1926,stroke:#2a4a6b,stroke-dasharray:4 3,color:#94a3b8
    style P2 fill:#0d1926,stroke:#2a4a6b,stroke-dasharray:4 3,color:#94a3b8
    style P3 fill:#0d1926,stroke:#2a4a6b,stroke-dasharray:4 3,color:#94a3b8
    style P4 fill:#0d1926,stroke:#2a4a6b,stroke-dasharray:4 3,color:#94a3b8`);

const mermaidBase = '/tmp/node_modules';

// HTML page with inline mermaid import
const pageHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="background:#0a1220;margin:0;padding:20px">
<div id="out"></div>
<script type="module">
import mermaid from '/node_modules/mermaid/dist/mermaid.esm.min.mjs';
mermaid.initialize({
  startOnLoad: false,
  theme: 'dark',
  themeVariables: {
    primaryColor: '#1e3a5f', primaryTextColor: '#e2e8f0',
    primaryBorderColor: '#4a7ab5', lineColor: '#4a7ab5',
    secondaryColor: '#0d1926', tertiaryColor: '#162e2a',
    background: '#0a1220', mainBkg: '#0f1b2d',
    nodeBorder: '#4a7ab5', clusterBkg: '#0d1926', clusterBorder: '#2a4a6b',
    titleColor: '#94a3b8', edgeLabelBackground: '#0d1926',
    textColor: '#e2e8f0', fontSize: '15px',
    fontFamily: 'Noto Sans KR, NanumBarunGothic, sans-serif'
  },
  flowchart: { curve: '${CURVE}', nodeSpacing: 40, rankSpacing: 45, wrappingWidth: 400, htmlLabels: true }
});
const def = ${JSON.stringify(mmd)};
try {
  const { svg } = await mermaid.render('flowchart', def);
  document.getElementById('out').innerHTML = svg;
  window.__svgReady = 'ok';
} catch(e) {
  window.__svgReady = 'error:' + e.message;
}
<\/script>
</body></html>`;

// Serve everything through one HTTP server
const MIME_MAP = {
  '.html': 'text/html', '.mjs': 'application/javascript', '.js': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm'
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageHtml);
    return;
  }
  if (url.pathname.startsWith('/node_modules/')) {
    const filePath = join(mermaidBase, url.pathname.slice('/node_modules/'.length));
    if (!filePath.startsWith(mermaidBase)) { res.writeHead(403); res.end(); return; }
    try {
      const data = readFileSync(filePath);
      const ct = MIME_MAP[extname(filePath)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': ct, 'Access-Control-Allow-Origin': '*' });
      res.end(data);
    } catch(e) {
      // Try .mjs -> .js fallback
      console.error('404:', url.pathname, e.message?.slice(0, 60));
      res.writeHead(404); res.end();
    }
    return;
  }
  res.writeHead(404); res.end();
});

server.listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const port = server.address().port;
console.log(`Server on http://127.0.0.1:${port}`);

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox'],
  executablePath: '/opt/pw-browsers/chromium'
});
const page = await browser.newPage();

// Log console messages for debugging
page.on('console', msg => console.log('  [browser]', msg.type(), msg.text()));
page.on('pageerror', err => console.log('  [page-error]', err.message));

await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 30000 });
console.log('Page loaded, waiting for mermaid render...');
await page.waitForFunction(() => window.__svgReady, { timeout: 60000 });

const status = await page.evaluate(() => window.__svgReady);
if (status !== 'ok') {
  console.error('Mermaid render failed:', status);
  await browser.close(); server.close();
  process.exit(1);
}

const svgContent = await page.evaluate(() => {
  const svg = document.querySelector('#out svg');
  if (!svg) return null;
  svg.setAttribute('id', 's4fsvg');
  svg.classList.add('flowchart');
  // mermaid 가 만든 <style> 은 #flowchart 기준이라 id 를 바꾸면 적용되지 않는다 -> 같이 바꿔 준다
  svg.querySelectorAll('style').forEach(st => { st.textContent = st.textContent.split('#flowchart').join('#s4fsvg'); });
  return svg.outerHTML;
});

await browser.close();
server.close();

if (!svgContent) { console.error('No SVG found'); process.exit(1); }

writeFileSync(OUT, svgContent, 'utf8');
console.log('Saved! Size:', (svgContent.length / 1024).toFixed(1), 'KB');
const vb = svgContent.match(/viewBox="([^"]+)"/);
if (vb) console.log('viewBox:', vb[1]);
