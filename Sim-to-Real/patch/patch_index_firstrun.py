"""시뮬레이터 index.html: 튜토리얼 '실물 첫 연결' 장(서버가 감지하면 자동 체크) + 실물 로봇 패널 '정지 (그 자리 유지)' 버튼.
옛 '5 실물'·'6 안전' 단계를 바꿉니다. 다시 적용해도 안전 (이미 있으면 건너뜀). 다른 스레드가 index.html 을 바꿔도 앵커만 맞으면 됨."""
import sys, shutil, time
p = sys.argv[1]
raw = open(p, 'rb').read(); crlf = b'\r\n' in raw; s = raw.decode('utf-8').replace('\r\n', '\n')
if 'FR_TUT' in s:
    sys.exit('already patched')

HELPERS = r"""// ===== 튜토리얼 '실물 첫 연결': 서버(/api/robot/firstrun, llm_check/firstrun.py)가 파일·연결을 보고 체크를 켬 =====
const FR = { st: null, iv: null, err: '' };
const FR_NAME = { install: '프로그램 설치', ids: '서보 ID 1~5 응답', lerobot_calib: '0점·범위 캘리브레이션 파일', mirror: '실시간 표시 눈으로 확인', hw_check: '관절 방향 확인 (hw_check)',
  calibrate: '자동 캘리브레이션 (calibrate)', press: '펜 누르는 깊이 (press_check)', camera: '카메라 확인 (camera_check)', stop_test: '움직이는 중 정지 시험',
  replay: '재생 실행 (LLM 없이)', real_run: 'LLM 실물 실행', data: '데이터 수집' };
const FR_ORDER = Object.keys(FR_NAME), FR_MANUAL = { mirror: 1 };
const FR_STATE = { done: ['✓', '확인됨', 'ok'], fake: ['◐', '가짜 장치로만', 'fk'], warn: ['!', '확인 필요', 'wn'], todo: ['○', '아직', 'td'], manual: ['○', '직접 체크', 'td'] };
function frMan() { try { return JSON.parse(localStorage.getItem('so101.frManual') || '{}'); } catch (e) { return {}; } }
function frStep(k) { if (FR_MANUAL[k]) { const m = frMan()[k]; return { key: k, state: m ? 'done' : 'manual', detail: m ? `직접 체크함 (${m})` : '보고 나서 오른쪽 칸을 체크하세요' }; }
  return (FR.st && FR.st.steps || []).find(x => x.key === k) || { key: k, state: 'todo', detail: FR.err || '서버 응답 기다리는 중' }; }
const frBox = keys => `<div class="frchk" data-keys="${keys}"></div>`;
function frRender() { document.querySelectorAll('.frchk').forEach(el => { const keys = el.dataset.keys === 'all' ? FR_ORDER : el.dataset.keys.split(',');
  el.innerHTML = keys.map(k => { const x = frStep(k), [ic, lb, cl] = FR_STATE[x.state] || FR_STATE.todo;
    return `<div class="frrow ${cl}"><span class="fric">${ic}</span><b>${esc(FR_NAME[k] || k)}</b><span class="frlb">${lb}</span>${FR_MANUAL[k] ? `<label class="frman"><input type="checkbox" data-man="${k}" ${x.state === 'done' ? 'checked' : ''}> 확인함</label>` : ''}<div class="frdt">${esc(x.detail || '')}</div></div>`; }).join('')
    + (el.dataset.keys === 'all' && FR.st ? `<div class="frdt">기준 폴더 ${esc(FR.st.base || '')} · 1초마다 다시 봐요. ◐ = 가짜 장치로만 해 본 것 (실물에서 다시 해야 함)</div>` : '');
  el.querySelectorAll('[data-man]').forEach(cb => cb.onchange = () => { const m = frMan(); if (cb.checked) m[cb.dataset.man] = new Date().toLocaleString(); else delete m[cb.dataset.man]; try { localStorage.setItem('so101.frManual', JSON.stringify(m)); } catch (e) {} frRender(); }); }); }
async function frTick() { const s = TUT[TUTS.i]; if (!s || s.ch !== '실물 첫 연결' || $('tutBox').hidden) { clearInterval(FR.iv); FR.iv = null; return; }
  try { const r = await fetch('/api/robot/firstrun'); const j = await r.json(); if (j && j.steps) { FR.st = j; FR.err = ''; } else FR.err = (j && (j.msg || j.error)) || '서버가 이 기능을 몰라요 (sim_server 를 다시 켜 주세요)'; }
  catch (e) { FR.err = 'sim_server.py 로 띄운 주소(localhost:8770)에서만 자동 체크가 돼요'; }
  frRender(); }
function frGo() { if (!FR.iv) FR.iv = setInterval(frTick, 1000); setTimeout(frTick, 80); }
{ const st = document.createElement('style'); st.textContent = `.frchk{margin:6px 0;border:1px solid var(--line);border-radius:6px;padding:4px 8px;background:var(--bg)}
.frrow{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;padding:3px 0;border-bottom:1px dashed var(--line)}.frrow:last-of-type{border-bottom:0}
.fric{width:1.2em;text-align:center;font-weight:700}.frrow.ok .fric,.frrow.ok .frlb{color:#2f9e44}.frrow.fk .fric,.frrow.fk .frlb{color:#1971c2}.frrow.wn .fric,.frrow.wn .frlb{color:var(--warn)}.frrow.td .fric,.frrow.td .frlb{color:var(--mut,#868e96)}
.frlb{font-size:11.5px}.frman{margin-left:auto;font-size:12px}.frdt{flex-basis:100%;font-size:11.5px;color:var(--mut,#868e96);padding-left:1.7em}`; document.head.appendChild(st); }
const FR_FAKE = c => `<details class="frfake"><summary>팔 없이 미리 해 보기 (가짜 장치)</summary>${tutCmd(c)}</details>`;
const FR_TUT = [
  { ch: '실물 첫 연결', t: '0. 순서와 지금 상태', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p>SO-101 이 오면 이 순서대로 해요. 한 단계가 끝나면 서버가 파일과 연결을 보고 <b>✓</b> 를 켜 줘요. 사람이 눈으로 봐야 하는 단계만 직접 체크해요.</p>
        ${frBox('all')}
        <p>먼저 <code>시뮬레이터_실행.bat</code>(또는 <code>python llm_check/sim_server.py</code>)으로 이 화면을 띄워 두세요. 서버가 USB 서보 어댑터를 2초마다 찾고, 오른쪽 위 <b>실물 로봇</b> 칩에 상태가 나와요.</p>
        <p class="tutwarn">지금까지는 전부 <b>가짜 장치</b>로만 확인했어요. 실물에서는 각 단계의 "안 될 때"를 보면서 천천히 가세요. 터미널 명령은 전부 <code>so101_control</code> 폴더에서 실행해요.</p>` },
  { ch: '실물 첫 연결', t: '1. 프로그램 설치 · 전원', lay: 'run', hi: null, hw: 1, go: frGo,
    b: `<p><b>왜</b>: 우리 팔은 서보가 <b>5개</b>(그리퍼 없음)라 LeRobot 도구 대신 우리 코드가 서보를 직접 다뤄요. 필요한 건 pyserial(서보), opencv(카메라 그림), depthai(OAK-D)예요.</p>
        ${tutCmd('pip install pyserial opencv-contrib-python depthai')}
        ${frBox('install')}
        <ul><li>서보 전원: 서보 라벨에 적힌 전압과 같은 어댑터를 써요 (7.4 V 용과 12 V 용이 있어요). 전원 플러그는 손이 바로 닿는 곳에 두세요. <b>진짜 비상 정지는 이 플러그를 뽑는 것</b>이에요.</li>
          <li>USB 는 서보 어댑터 보드에, OAK-D Lite 는 PC 의 USB3 포트(파란색)에 꽂아요.</li></ul>
        <p><b>안 될 때</b>: 설치가 끝나면 서버를 다시 켜야 ✓ 가 바뀌어요. 서보 전압이 5 V 근처로 읽히면 어댑터가 틀린 거예요 (12 V 서보에 5 V 를 주면 힘이 모자라요).</p>` },
  { ch: '실물 첫 연결', t: '2. 포트 찾기', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 서보 어댑터가 몇 번 COM 포트인지 알아야 아래 명령에 넣을 수 있어요.</p>
        <p>오른쪽 위 <b>실물 로봇</b> 칩을 누르면 서버가 찾은 포트가 나와요 (예: <code>COM4</code>). 장치 관리자 → 포트(COM &amp; LPT) 의 "USB-SERIAL CH340/CH343" 도 같은 번호예요. 서버 없이 서보가 몇 개 대답하는지 보려면:</p>
        ${tutCmd('python bus_scan_standalone.py COM4 --quick')}
        <p class="tutwarn">서버가 포트를 쥐고 있으면 set_servo_ids · calibrate_range · bus_scan 이 포트를 못 열어요. 그 전에는 패널의 <b>포트 놓기</b>, 끝나면 <b>다시 찾기</b>를 눌러요. (real_run · calibrate · hw_check · press_check 는 알아서 넘겨받아요.)</p>
        <p>아래 명령의 <code>COM4</code> 는 전부 자기 포트 번호로 바꿔요.</p>` },
  { ch: '실물 첫 연결', t: '3. 서보 ID 설정 (한 번만)', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 새 STS3215 서보는 ID 가 모두 1이라 줄줄이 이으면 구분이 안 돼요. 하나씩 꽂아서 1~5 를 붙여요. 팔은 안 움직여요.</p>
        ${tutCmd('python set_servo_ids.py COM4')}
        <ol><li>화면이 손목 회전(5) → 손목 굽힘(4) → 팔꿈치(3) → 어깨 들기(2) → 어깨 회전(1) 순서로 물어요</li><li>매번 <b>전원 뽑기 → 그 서보 하나만 어댑터에 연결 → 전원 꽂기 → Enter</b></li><li>끝나면 서보를 줄줄이 잇고, 어댑터에는 어깨 회전(1) 쪽을 꽂아요</li></ol>
        <p>패널에서 <b>다시 찾기</b>를 누르면 아래가 ✓ 로 바뀌어야 해요.</p>
        ${frBox('ids')}
        <p><b>안 될 때</b>: 서보가 두 개 이상 연결돼 있으면 프로그램이 멈추고 다시 하라고 해요. 일부 ID 만 답하면 그 서보의 3핀 케이블과 전원을 봐요. LeRobot 의 <code>lerobot-setup-motors</code> 는 그리퍼(6번)를 찾다가 막혀서 쓰지 않아요.</p>` },
  { ch: '실물 첫 연결', t: '4. 0점 · 범위 캘리브레이션', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 서보의 숫자(0~4095)를 각도로 바꾸는 기준을 정해요. 이 파일이 있어야 시뮬레이터가 실물 각도를 제대로 보여 주고 우리 프로그램이 팔을 움직일 수 있어요. 방식은 LeRobot 캘리브레이션과 같아요.</p>
        <p>패널에서 <b>포트 놓기</b>를 누른 뒤:</p>
        ${tutCmd('python calibrate_range.py COM4')}
        <ol><li>Enter 를 누르면 토크가 꺼져 팔이 처져요. <b>손으로 받쳐요</b></li><li>팔을 <b>모든 관절 움직임 범위의 가운데</b> 자세에 두고 Enter (그 자세가 0°)</li><li>손목 회전을 뺀 4개 관절을 하나씩 <b>끝에서 끝까지</b> 천천히 돌리고 아무 키</li></ol>
        <p>서보에 0점을 저장하고 <code>%USERPROFILE%\\.cache\\huggingface\\lerobot\\calibration\\robots\\so101_follower\\so101_pen.json</code> 을 써요. 끝나면 패널 <b>다시 찾기</b>.</p>
        ${frBox('lerobot_calib')}` },
  { ch: '실물 첫 연결', t: '5. 시뮬레이터에 실물 각도 보기', lay: 'run', hi: '#rbChip', hw: 1, go: () => { frGo(); const p = rbEl('rbPanel'); if (p.hidden) rbEl('rbChip').click(); },
    b: `<p><b>왜</b>: 연결이 제대로 됐는지 움직이기 전에 눈으로 확인해요. 이 단계는 팔을 움직이지 않아요 (서버는 읽기만 해요).</p>
        <ol><li>패널에서 <b>3D 팔을 실물 각도로 움직이기</b>를 켜요</li><li>토크가 꺼진 팔을 손으로 천천히 움직여 봐요</li><li>3D 팔이 같은 쪽으로 따라오는지, 부하 · 온도 · 전압 숫자가 나오는지 봐요 (전압은 전원과 비슷해야 해요)</li></ol>
        ${frBox('mirror')}
        <p><b>안 될 때</b>: 3D 팔이 반대로 돌아도 괜찮아요. 다음 단계에서 고쳐요. 숫자가 멈춰 있으면 패널의 Hz 가 0 인지 보고 <b>다시 찾기</b>.</p>` },
  { ch: '실물 첫 연결', t: '6. 관절 방향 확인 (hw_check)', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: LeRobot 의 + 방향과 우리 계산(URDF)의 + 방향이 관절마다 다를 수 있어요. 틀리면 팔이 엉뚱한 쪽으로 가요.</p>
        <p>펜은 빼고, 주변을 비우고, 전원 플러그에 손을 둔 뒤:</p>
        ${tutCmd('python hw_check.py --port COM4 --nudge')}
        <ol><li>관절 하나씩 +5° 움직였다 돌아와요</li><li>그때마다 이 화면 3D 의 <b>관절</b> 조작에서 같은 관절을 + 로 돌렸을 때와 같은 방향인지 답해요 (Enter = 같음, n = 반대)</li><li>5개 다 답하면 <code>joint_map.json</code> 에 확인 기록이 남아요</li></ol>
        ${frBox('hw_check')}
        <p>0점(조금 어긋난 각도)은 여기서 손대지 말고 다음 단계가 찾게 둬요. 방향을 뒤집었으면 한 번 더 돌려 확인해요.</p>` },
  { ch: '실물 첫 연결', t: '7. 자동 캘리브레이션 (calibrate)', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 서보 0점이 1° 만 틀려도 펜 끝은 몇 mm 빗나가요. 팔이 태블릿 위 점들을 찍고, 태블릿이 잰 실제 위치와 비교해서 관절 0점 5개와 태블릿 위치·기울기를 한 번에 맞춰요.</p>
        <ol><li>펜(v4.1)을 끼워요</li><li>Kamvas 에 <code>http://localhost:8770/tablet_weld.html</code> 을 열고 <b>F</b>(전체 화면)</li><li>실행:</li></ol>
        ${tutCmd('python llm_check/calibrate.py --backend real --port COM4 --grid 4')}
        <p>16점을 찍는 동안 패널에 진행이 나와요. 끝나면 <code>joint_map.json</code>(원본 .bak), <code>tablet_pose.json</code>, <code>runs_real/calib_*.json</code> 이 생기고 같은 점을 다시 찍어 확인해요.</p>
        ${frBox('calibrate')}
        <p><b>좋은 값</b>: 보정 후 평균 빗나감 1.5 mm 이하 (가짜 팔: 6.0 → 0.2 mm). <b>안 될 때</b>: 점을 찍어도 접촉이 안 잡히면 태블릿의 필압 표시가 움직이는지(Windows Ink 켜기) 봐요.</p>
        ${FR_FAKE('python llm_check/calibrate.py --backend fake')}` },
  { ch: '실물 첫 연결', t: '8. 펜 누르는 깊이 (press_check)', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 펜은 스프링으로 최대 5 mm 밀려 올라가요. 얕으면 선이 끊기고, 깊으면 서보가 힘을 많이 써서 흔들려요. 세 군데에서 0.5 mm 씩 깊게 눌러 보고 <b>필압이 확실히 들어오는 가장 얕은 깊이 + 0.3 mm</b> 를 골라요.</p>
        ${tutCmd('python llm_check/press_check.py --backend real --port COM4')}
        <p>고른 값은 <code>tablet_pose.json</code> 의 <code>press_mm</code> 에 저장되고 real_run 이 자동으로 써요. 마지막에 40 mm 직선을 그어 끊김이 없는지도 봐요.</p>
        ${frBox('press')}
        <p><b>안 될 때</b>: 3.5 mm 까지 눌러도 안 잡히면 태블릿 위치가 틀린 거예요. 7단계를 다시 해요.</p>
        ${FR_FAKE('python llm_check/press_check.py --backend fake')}` },
  { ch: '실물 첫 연결', t: '9. 카메라 확인 (OAK-D)', lay: 'run', hi: null, hw: 1, go: frGo,
    b: `<p><b>왜</b>: 이제 재검사는 시나리오 값이 아니라 <b>카메라로 태블릿을 찍어서</b> 남은 결함을 재요. 카메라가 태블릿 네 모서리의 ArUco 마커를 봐야 사진을 작업 영역 mm 로 펼 수 있어요.</p>
        <ol><li>OAK-D Lite 를 태블릿 위에 내려다보게 고정해요 (팔이 지나가도 안 가리게)</li><li>태블릿에서 <b>M</b>(마커)이 켜져 있는지 봐요</li><li>위치를 맞추는 동안 2초마다 다시 찍는 모드로:</li></ol>
        ${tutCmd('python llm_check/camera_check.py --watch')}
        <p><code>runs_real/camera_check_top.png</code>(위에서 본 그림)를 열어 작업 영역이 반듯하게 펴졌는지 봐요.</p>
        ${frBox('camera')}
        <p><b>좋은 값</b>: 마커 4개 · 1 mm ≥ 3 px. 화면 반사가 심하면 카메라를 조금 기울이고 태블릿 밝기를 낮춰요. 선명도 기준은 대략이라 실물에서 다시 정해요.</p>
        ${FR_FAKE('python llm_check/camera_check.py --camera fake')}` },
  { ch: '실물 첫 연결', t: '10. 움직이는 중 정지 시험', lay: 'run', hi: '#rbChip', hw: 1, go: frGo,
    b: `<p><b>왜</b>: 이제 정지가 <b>움직이는 동작을 중간에 끊어요</b> (다음 관절 명령, 20 ms 안). 첫 실행 전에 실제로 멈추는지 꼭 봐요.</p>
        ${tutCmd('python llm_check/real_run.py --scenario W01 --model mock --backend real --port COM4 --no-confirm')}
        <p>팔이 슬래그를 치핑하는 동안 하나를 해 봐요.</p>
        <ul><li>패널의 <b>정지 (그 자리 유지)</b> 버튼: 토크를 유지한 채 그 자리에 서요</li><li>터미널에서 <b>스페이스</b>(또는 S) 키: 같은 정지</li><li><b>비상 정지</b>(Shift+Esc): 토크를 꺼서 팔이 내려앉아요. 받칠 준비를 하고 시험해요</li></ul>
        <p>멈춘 뒤에는 움직이는 명령을 더 받지 않고, 기록을 저장한 다음 "그대로 둘지 / 천천히 home 으로 갈지" 물어요.</p>
        ${frBox('stop_test')}
        ${FR_FAKE('python llm_check/real_run.py --scenario W01 --model mock --backend fake')}` },
  { ch: '실물 첫 연결', t: '11. 시뮬레이터 결과를 실물에서 재생', lay: 'run', hi: '#trjOpen', hw: 1, go: frGo,
    b: `<p><b>왜</b>: LLM 을 부르지 않고, 시뮬레이터에서 통과를 확인한 결과 파일의 호출을 그대로 다시 해요. 어떤 동작이 나올지 아는 상태라 가장 안전한 첫 실물 실행이에요. 움직이는 호출마다 Enter 로 허락해요.</p>
        ${tutCmd('python llm_check/real_run.py --replay runs_playground/결과.json --backend real --port COM4')}
        <p>재생도 재검사는 카메라로 해요. 그래서 "시뮬레이터에서는 통과했는데 실물에서는 불합격"이 나올 수 있어요. 그게 바로 보고 싶은 차이예요.</p>
        ${frBox('replay')}` },
  { ch: '실물 첫 연결', t: '12. 실물에서 LLM 이 판단', lay: 'run', hi: '#vw3d', hw: 1, go: frGo,
    b: `${tutCmd('python llm_check/real_run.py --scenario W06 --model qwen3.5:9b --backend real --port COM4')}
        <ul><li>시작하면 태블릿이 <b>실제 접촉 반영</b> 모드로 바뀌어요. 처음 결함만 그리고, 펜이 실제로 닿은 곳만 지워요. 시나리오 계산값은 안 써요.</li>
          <li><code>reinspect</code> 때마다 OAK-D 로 찍어서 남은 양(슬래그 덮인 비율, 스패터 개수, 비드 진하기)을 재고, 그 값으로 LLM 이 다시 판단해요.</li>
          <li>끝나면 <code>.actual.json</code> 으로 예상 vs 실제 경로를 겹쳐 봐요 (속성의 <b>예상 vs 실제 경로 → 실제 기록 열기</b>).</li></ul>
        <p class="tutwarn">한계: 카메라는 "얼마나 남았나"만 재요. 애매한 검출이 진짜 무엇인지(종류)는 아직 시나리오 값이에요 (YOLO 가 붙으면 바뀜). 비드 높이는 태블릿 그림의 진하기로 추정한 값이에요.</p>
        ${frBox('real_run')}
        ${FR_FAKE('python llm_check/real_run.py --scenario W06 --model mock --backend fake')}` },
  { ch: '실물 첫 연결', t: '13. 데이터 모으기', lay: 'run', hi: null, hw: 1, go: frGo,
    b: `<p>실행 한 번마다 <code>runs_real/</code> 에 이것들이 남아요.</p>
        <ul><li><code>시각_시나리오.json</code>: 도구 호출 · 결과 · 궤적 (시뮬레이터 '궤적 JSON 열기')</li><li><code>.actual.json</code>: 실제 관절 각도 (예상 vs 실제)</li>
          <li><code>시각_시나리오_inspect/</code>: 재검사마다 찍은 사진(<code>_frame.jpg</code>), 편 그림(<code>_top.png</code>), <code>inspect.jsonl</code>(잰 값 · 모델이 예상한 값 · 판정)</li></ul>
        <p><code>inspect.jsonl</code> 의 <b>measured</b>(카메라) 와 <b>model_predicted</b>(시뮬레이터 계산)의 차이가 "시뮬레이터가 현실과 얼마나 다른가"예요. 가짜 팔로 캘리브레이션 없이 돌렸을 때 비드가 예상 0.1 mm → 카메라 0.76 mm 로 나와 LLM 이 작업자를 불렀어요.</p>
        <p>추천 순서: W01 · W02 · W03 · W04 · W06 을 3번씩 → 결과를 같은 폴더에 모아 두기.</p>
        ${tutCmd('for %s in (W01 W02 W03 W04 W06) do python llm_check/real_run.py --scenario %s --model qwen3.5:9b --backend real --port COM4 --no-confirm')}
        ${frBox('data')}` },
  { ch: '실물 첫 연결', t: '14. 안전', lay: 'run', hi: null, hw: 1, go: frGo,
    b: `<ul><li><b>진짜 비상 정지는 서보 전원을 뽑는 것.</b> 실행할 때마다 전원에 한 손.</li>
        <li><b>정지 (그 자리 유지)</b> · 스페이스는 움직이는 중에도 20 ms 안에 멈추고 토크를 유지해요. <b>비상 정지</b>는 토크를 꺼요.</li>
        <li>LLM 이 부르는 <code>stop</code> 도구는 도구 호출 사이에서만 멈춰요 (LLM 이 생각하는 동안에는 팔이 서 있어요).</li>
        <li>프로그램을 끝내면 토크가 꺼져 <b>팔이 내려앉아요</b>. 받치거나 home 으로 보낸 뒤 종료.</li>
        <li>한 번에 12° 넘는 목표는 보내지 않고 멈춰요. 충돌 검사는 팔꿈치 · 손목이 태블릿에서 40 mm 이상인지만 봐요.</li>
        <li>첫 실행은 펜 없이 → 펜 끼우고 종이 위 → 태블릿 순서로, 느리게.</li></ul>` },
];
"""

E = []
# 1) 옛 '5 실물' · '6 안전' 단계를 새 장으로
a = s.find("  { ch: '5 실물', t: '시뮬레이터 결과를 실물에서 재생'")
b = s.find("];\nconst TUTS = { i: -1 };")
if a < 0 or b < 0 or b < a:
    sys.exit('anchor: 5 실물 / TUTS (%d, %d)' % (a, b))
s = s[:a] + "  ...FR_TUT,\n" + s[b:]
# 2) 도우미 코드는 TUT 앞에
anc = "const TUT = [\n  ...GATE_TUT,"
if s.count(anc) != 1:
    sys.exit('anchor: const TUT')
s = s.replace(anc, HELPERS + anc)
# 3) 실물 로봇 패널: 부드러운 정지 버튼
E.append(("""  <div class="row"><button id="rbStop" class="estop" type="button">비상 정지</button><button id="rbClear" type="button">정지 해제</button></div>""",
"""  <div class="row"><button id="rbSoft" type="button" title="움직이는 동작을 그 자리에서 멈춤. 토크는 유지 (터미널 스페이스와 같음)">정지 (그 자리 유지)</button></div>
  <div class="row"><button id="rbStop" class="estop" type="button">비상 정지</button><button id="rbClear" type="button">정지 해제</button></div>"""))
E.append(("""비상 정지는 소프트웨어 정지예요. 서버가 포트를 쥐고 있으면 서보 토크를 끄고(팔이 내려앉음), real_run·calibrate 가 쥐고 있으면 다음 명령 전에 멈춰요.""",
"""'정지 (그 자리 유지)'는 real_run·calibrate·press_check 가 움직이는 중에도 20 ms 안에 그 자리에 세우고 토크를 유지해요. 비상 정지는 소프트웨어 정지예요. 서버가 포트를 쥐고 있으면 서보 토크를 끄고(팔이 내려앉음), real_run·calibrate 가 쥐고 있으면 다음 명령 전에 멈춰요."""))
E.append(("""rbEl('rbClear').onclick = () => rbPost('estop_clear');""",
"""rbEl('rbClear').onclick = () => rbPost('estop_clear');
if (rbEl('rbSoft')) rbEl('rbSoft').onclick = async () => { const r = await rbPost('stop', { why: '시뮬레이터 정지 버튼' }); say('정지: ' + (r.note || (r.ok === false ? '서버가 이 기능을 몰라요 (sim_server 를 다시 켜 주세요)' : '보냄'))); };"""))
for x, y in E:
    if s.count(x) != 1:
        sys.exit('anchor count %d: %s' % (s.count(x), x[:70]))
    s = s.replace(x, y)
shutil.copy(p, p + '.bak_firstrun_' + time.strftime('%m%d%H%M%S'))
open(p, 'wb').write((s.replace('\n', '\r\n') if crlf else s).encode('utf-8'))
print('ok')
