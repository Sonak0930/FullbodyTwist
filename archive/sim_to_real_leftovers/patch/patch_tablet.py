"""tablet_weld.html 에 '실제 접촉 반영' 모드 추가 (다시 적용해도 안전: 이미 있으면 건너뜀)"""
import sys, shutil, time
p = sys.argv[1]
raw = open(p, 'rb').read(); crlf = b'\r\n' in raw; s = raw.decode('utf-8').replace('\r\n', '\n')
if 'WEAR_R' in s:
    sys.exit('already patched')
E = []
E.append(("""let INK = [], LOG = [], stroke = null;                       // 잉크(필압 굵기) · 기록""",
"""let INK = [], LOG = [], stroke = null;                       // 잉크(필압 굵기) · 기록
// 실제 접촉 반영 (real_run 이 켬, W 키): 처음 표면에서 펜이 '실제로' 닿은 곳만 지움. 시나리오 계산값은 안 씀 → 카메라 재검사가 진짜 결과를 봄
// 규칙은 llm_check/fake_tablet.py 와 같음: 발자국 반지름 WEAR_R, 한 칸을 지난 뒤 발자국 지름보다 멀리 갔다 다시 오면(또는 펜을 들었다 내리면) 1패스 더, 툴은 마지막으로 누른 툴 칸
const WEAR_R = 2.5, WEAR_CELL = 0.5, WNX = 601, WNY = 401, WTOOLS = ['needle_scaler', 'scraper', 'disc_grinder'];
const WEAR = { on: false, rec: false, run: null, cnt: {}, last: {}, stroke: 0, down: false, prev: null, n: 0, dist: 0 };
function wearReset(init) { WTOOLS.forEach(t => { WEAR.cnt[t] = new Int16Array(WNX * WNY); WEAR.last[t] = new Float64Array(WNX * WNY).fill(-1e9); }); WEAR.stroke = 0; WEAR.down = false; WEAR.prev = null; WEAR.n = 0; WEAR.dist = 0; if (!init) dirty = true; }
wearReset(true);
function wearStamp(x, y, t) { const r = Math.ceil(WEAR_R / WEAR_CELL), cx = Math.round(x / WEAR_CELL), cy = Math.round(y / WEAR_CELL), c = WEAR.cnt[t], l = WEAR.last[t];
  for (let j = Math.max(0, cy - r); j <= Math.min(WNY - 1, cy + r); j++) for (let i = Math.max(0, cx - r); i <= Math.min(WNX - 1, cx + r); i++) {
    const k = j * WNX + i; if ((i - cx) ** 2 + (j - cy) ** 2 <= r * r) { if (WEAR.dist - l[k] > 2 * WEAR_R + 1) c[k]++; l[k] = WEAR.dist; } } }
function wearAdd(bx, by, down, t) {
  if (!down || !WTOOLS.includes(t) || bx < 0 || bx > 300 || by < 0 || by > 200) { if (WEAR.down) { WEAR.stroke++; WEAR.dist += 1000; } WEAR.down = false; WEAR.prev = null; return; }
  WEAR.down = true; let pts = [[bx, by]];
  if (WEAR.prev) { const [px, py] = WEAR.prev, k = Math.floor(Math.hypot(bx - px, by - py) / WEAR_CELL); pts = []; for (let j = 1; j <= k + 1; j++) pts.push([px + (bx - px) * j / (k + 1), py + (by - py) * j / (k + 1)]); }
  let [qx, qy] = WEAR.prev || [bx, by]; pts.forEach(([x, y]) => { WEAR.dist += Math.hypot(x - qx, y - qy); qx = x; qy = y; wearStamp(x, y, t); }); WEAR.prev = [bx, by]; WEAR.n++; }
function wearPasses(x, y, tools) { const i = Math.round(Math.min(Math.max(x, 0), 300) / WEAR_CELL), j = Math.round(Math.min(Math.max(y, 0), 200) / WEAR_CELL); return tools.reduce((a, t) => a + WEAR.cnt[t][j * WNX + i], 0); }
function slagNeed(id, i) { const u = rnd(977 * (+id + 3) + 31 * i)(); return u < 0.7 ? 1 : u < 0.95 ? 2 : 3; }"""))
# 슬래그 딱지
E.append(("""    for (let i = 0; i < n; i++) { const r = 1.2 + R() * 2.2; c.fillStyle = R() < 0.5 ? '#4a3f38' : '#6f6155'; c.beginPath(); c.ellipse(a + R() * w, b + R() * h, r, r * (0.6 + R() * 0.5), R() * 3, 0, 7); c.fill(); }""",
"""    for (let i = 0; i < n; i++) { const r = 1.2 + R() * 2.2; c.fillStyle = R() < 0.5 ? '#4a3f38' : '#6f6155'; const ex = a + R() * w, ey = b + R() * h, ry = r * (0.6 + R() * 0.5), rot = R() * 3;
      if (WEAR.on && wearPasses(ex - S.OX, ey - S.OY, ['needle_scaler']) >= slagNeed(id, i)) continue;     // 실제로 니들이 지나간 딱지는 떨어짐
      c.beginPath(); c.ellipse(ex, ey, r, ry, rot, 0, 7); c.fill(); }"""))
# 스패터
E.append(("""    for (const [x, y, fused] of d.pts || []) { const [p, q] = W2S(x, y);""",
"""    for (const [x, y, fused] of d.pts || []) { const [p, q] = W2S(x, y);
      if (WEAR.on && wearPasses(x, y, fused ? ['disc_grinder'] : ['scraper', 'disc_grinder']) >= 1) continue;"""))
# 비드: 높이를 실제 그라인더 패스로
E.append(("""function drawRegion(c, id, d) {
  const [x0, y0, x1, y1] = d.bbox,""",
"""function wearBead(d) { const [x0, y0, x1, y1] = d.bbox, along = x1 - x0 >= y1 - y0, L0 = along ? x0 : y0, L1 = along ? x1 : y1, cc = along ? (y0 + y1) / 2 : (x0 + x1) / 2, ps = [];
  for (let s = L0 + 3; s <= L1 - 3 + 1e-6; s += 1) ps.push(along ? wearPasses(s, cc, ['disc_grinder']) : wearPasses(cc, s, ['disc_grinder']));
  if (!ps.length) ps.push(0); ps.sort((u, v) => u - v); const m = ps.length % 2 ? ps[(ps.length - 1) / 2] : (ps[ps.length / 2 - 1] + ps[ps.length / 2]) / 2;
  return Object.assign({}, d, { height: +((d.height || 0) - 0.6 * m).toFixed(2) }); }
function drawRegion(c, id, d) {
  if (WEAR.on && (d.kind === 'excess_weld' || d.kind === 'bead')) d = wearBead(d);
  const [x0, y0, x1, y1] = d.bbox,"""))
# 라벨·테두리: 실제 접촉 모드에서는 판정 색·양 숫자를 안 그림 (카메라가 재야 하므로)
E.append(("""  const col = d.held ? '#b45309' : d.pass && kind !== 'marking' ? '#15803d' : unsure ? KIND.unknown[1] : K[1];""",
"""  if (WEAR.on) { if (kind !== 'marking') { c.strokeStyle = '#a8a29e'; c.lineWidth = 0.4; c.strokeRect(a, b, w, h); } label(c, a, b, `${id} ${K[0]}`, '#78716c'); return; }
  const col = d.held ? '#b45309' : d.pass && kind !== 'marking' ? '#15803d' : unsure ? KIND.unknown[1] : K[1];"""))
# 펜 입력 → 접촉 기록, 잉크는 안 그림
E.append(("""    } else if (down && ev.pointerType === 'pen') { if (!stroke) { stroke = []; INK.push(stroke); } stroke.push([sx, sy, p]); }""",
"""    } else if (WEAR.on) { if (WEAR.rec || !WEAR.run) wearAdd(bx, by, down && !tb, ST.tool); }
    else if (down && ev.pointerType === 'pen') { if (!stroke) { stroke = []; INK.push(stroke); } stroke.push([sx, sy, p]); }"""))
E.append(("""function penOut() { PEN.state = 'out';""", """function penOut() { if (WEAR.on) wearAdd(0, 0, false, null); PEN.state = 'out';"""))
# 장면 바뀌면 접촉 초기화 (real_run 이 켠 게 아닐 때)
E.append(("""if (s.ok && s.ver !== ST.ver) { ST.ver = s.ver; if (s.scenario) { ST.scene = s; ST.tool = s.tool; } dirty = true; } } catch (e) {} }""",
"""if (s.ok && s.ver !== ST.ver) { ST.ver = s.ver; if (s.scenario) { ST.scene = s; ST.tool = s.tool; } if (WEAR.on && !WEAR.run) wearReset(); dirty = true; } } catch (e) {} }"""))
# 키
E.append(("""  else if (k === 'm') VIEW.aruco = !VIEW.aruco;""",
"""  else if (k === 'm') VIEW.aruco = !VIEW.aruco;
  else if (k === 'w') { WEAR.on = !WEAR.on; WEAR.run = null; WEAR.rec = false; wearReset(); ST.msg = WEAR.on ? '실제 접촉 반영: 펜이 닿은 곳만 결함이 지워져요 (툴은 툴 칸을 눌러 고름). 판정 색·숫자는 숨겨요 (카메라가 잼).' : '실제 접촉 반영을 껐어요.'; }"""))
E.append(("""  const m = { f: 'f', s: 's', h: 'h', m: 'm', g: 'g',""", """  const m = { w: 'w', f: 'f', s: 's', h: 'h', m: 'm', g: 'g',"""))
E.append(("""      <span class="sep"></span><button data-k="m" class="${VIEW.aruco ? 'on' : ''}">M 마커</button>""",
"""      <span class="sep"></span><button data-k="w" class="${WEAR.on ? 'on' : ''}" title="펜이 실제로 닿은 곳만 지움 (real_run 이 자동으로 켬)">W 실제 접촉${WEAR.on ? ` · ${WEAR.stroke}획` : ''}</button><button data-k="m" class="${VIEW.aruco ? 'on' : ''}">M 마커</button>"""))
# real_run 이 알리는 모드 따라가기
E.append(("""// 실물 연결: 펜 좌표·필압을 시뮬레이터 서버(sim_server.py)로 30 Hz 보냄""",
"""// real_run 이 '실제 접촉 반영' 모드를 켜고 끔 (/api/robot/state 의 tablet_mode)
(() => { if (!API) return; let fails = 0;
  setInterval(async () => { if (fails > 20) return; try { const r = await fetch('/api/robot/state'); if (!r.ok) { fails++; return; } const s = await r.json(); fails = 0; const tm = s.tablet_mode;
    if (tm && tm.run && tm.run !== WEAR.run) { WEAR.on = true; WEAR.rec = true; WEAR.run = tm.run; ST.follow = true; ST.ver = null; wearReset(); ST.msg = `실물 실행 ${tm.run}: 실제 접촉 반영 중 (펜이 닿은 곳만 지워짐)`; hudT = 0; }
    else if (!tm && WEAR.rec) { WEAR.rec = false; ST.msg = '실물 실행이 끝났어요. 지금 화면이 실제로 닿은 결과예요 (W = 끄기).'; hudT = 0; dirty = true; } } catch (e) { fails++; } }, 700); })();
// 실물 연결: 펜 좌표·필압을 시뮬레이터 서버(sim_server.py)로 30 Hz 보냄"""))
for a, b in E:
    if s.count(a) != 1:
        sys.exit('anchor count %d: %s' % (s.count(a), a[:80]))
    s = s.replace(a, b)
shutil.copy(p, p + '.bak_wear_' + time.strftime('%m%d%H%M%S'))
open(p, 'wb').write((s.replace('\n', '\r\n') if crlf else s).encode('utf-8'))
print('ok')
