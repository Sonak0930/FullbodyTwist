# SO-101 2차 표면처리 시뮬레이터

슬래그 제거 → 스패터 제거 → 비드 연삭(2차 표면처리)을 SO-101 팔과 로컬 LLM(Ollama)으로 돌려 보는 시뮬레이터입니다.
브라우저에서 3D 팔·태블릿 작업면을 보고, LLM 이 도구를 제대로 부르는지 채점하고, 실물 팔이 오면 같은 코드로 연결합니다.

> **2026-12-16 정리:** LangGraph(로컬 LLM) 그래프 실험(`bench.py` · `gate.py` · 그래프 실험 탭 · `real_run.py` · `tutorial_robot/`)은 수퍼바이저가 규칙 기반 판단을 쓰게 되어 [`archive/llm_graph/`](../archive/llm_graph/README.md)로 보관했어요.
> 아래 문서의 그래프 실험·필수 시험·LLM 채점 설명은 그 시점 기록이에요. 태블릿·외판 칸 장면은 `frontend/dev_simulator/server/tablet_scene.py`, 로봇 구동·연결 코드는 `backend/supervisor/nodes/control/robot/`에 있어요.


> **2026-12-16: 예전 `Sim-to-Real/` 폴더를 기능별로 나눴어요.** 이 폴더(`frontend/dev_simulator/`)에는 개발용 시뮬레이터만 남았어요.
> - 시뮬레이터 화면 `sim_local/`, 개발 서버 `server/sim_server.py`(8771), 태블릿·외판 칸 장면 `server/tablet_scene.py`, `시뮬레이터_실행.bat`
> - 로봇 연결 서버(8770)·구동 코드 → `backend/supervisor/nodes/control/robot/`
> - 보정·점검 스크립트 → `backend/supervisor/nodes/control/calibration/` (어디서 실행해도 보정 데이터 폴더에서 돌아요)
> - 보정 데이터(joint_map · tablet_pose · reg · residual_* · 학습기록 · runs_real) → `backend/supervisor/nodes/control/calib_data/`
> - Kamvas 펜 리더 → `device/kamvas_pen/pen_hid.py`
> - LangGraph 그래프 실험 → `archive/llm_graph/`, 예전 백업 → `archive/sim_to_real_leftovers/`
> 아래 문서의 `llm_check/…` 같은 예전 경로 설명은 그 시점 기록이에요.

---

## 설치 (처음 한 번, 약 15분)

### 1. Python 설치
- **Python 3.10 이상** (팀에서 쓰는 버전: 3.12 / 3.13)
- https://www.python.org/downloads/ 에서 받고, 설치 첫 화면에서 **"Add python.exe to PATH" 체크**
- 확인: 명령 프롬프트(cmd)에서 `python --version`

### 2. 이 폴더 받기
```bash
git clone -b simulator https://github.com/Sonak0930/FullbodyTwist.git
cd FullbodyTwist/simulator
```
(git 이 없으면 GitHub 화면에서 브랜치를 `simulator` 로 바꾸고 **Code → Download ZIP** 후 압축 풀기)

### 3. 파이썬 패키지 설치
```bash
pip install -r llm_check/requirements.txt
pip install pyserial          # 실물 SO-101 을 USB 로 연결할 때만 필요
```

### 4. Ollama + 모델 설치 (LLM 을 진짜로 돌릴 때)
- https://ollama.com/download 에서 설치 → 실행해 두면 됩니다 (오른쪽 아래 트레이에 라마 아이콘).
```bash
ollama pull qwen3.5:4b        # 약 3 GB, 빠름
ollama pull qwen3.5:9b        # 약 6 GB, 더 정확 (GPU 8 GB 에 들어감)
```
- Ollama 없이도 `mock`(가짜 LLM) 으로 화면·채점은 다 돌려 볼 수 있어요.

---

## 실행

**제일 쉬운 방법 (Windows):** `simulator` 폴더의 **`시뮬레이터_실행.bat` 을 더블클릭**하세요. 까만 창 두 개가 뜨고 브라우저가 열립니다.
- 서버가 두 개예요 (2026-12-16 나눔):
  - **로봇 연결 서버** `backend/supervisor/nodes/control/robot/robot_server.py` (8770): 실물 팔 연결 · 상태(`/ws/robot`) · 태블릿 펜 값 · 정지. 다시 켜지지 않아서 작업 중 연결이 안 끊김.
  - **개발 시뮬레이터 서버** `frontend/dev_simulator/server/sim_server.py` (8771): 시뮬레이터 화면 · 그래프 실험 · 필수 시험 · 재생. 코드가 바뀌면 스스로 다시 켜짐.
  - 8770 이 로봇 주소가 아닌 요청을 8771 로 넘겨서, 화면 주소·스크립트·대시보드 설정은 예전 그대로(localhost:8770).
- 끄려면 두 까만 창을 닫거나 `Ctrl + C`.
- 팔을 USB 로 꽂아 두면 자동으로 찾고, 없으면 시뮬레이터만 켜집니다. 가짜 팔로 실물 연결 화면을 보고 싶으면 명령창에서 `시뮬레이터_실행.bat --robot fake`.

**명령창으로 직접 켜기:** (창 두 개)
```bash
python ../backend/supervisor/nodes/control/robot/robot_server.py --robot fake   # 로봇 연결 서버 (8770)
python frontend/dev_simulator/server/sim_server.py                  # 개발 시뮬레이터 (8771)
```
- 브라우저가 자동으로 열립니다. 안 열리면 **http://localhost:8770/index.html** 을 직접 여세요.
- `--robot fake` : 팔이 없어도 가짜 SO-101 이 연결된 것처럼 동작 (지금은 이걸로).
- (`--robot` 옵션은 robot_server.py 에 줌) 실물 팔을 USB 로 꽂았으면 `--robot` 을 빼면 자동 감지 (`--robot COM5` 처럼 포트 지정도 됨, 끄기는 `--robot off`).
- 끄기: 명령창에서 `Ctrl + C`
- **자동 재시작 (개발 서버만):** 서버가 켜져 있는 동안 `.py` 파일이 바뀌면(git pull, 파일 덮어쓰기, 코드 수정) 서버가 알아서 다시 켜집니다. 껐다 켤 필요 없어요. 채점 중이면 끝난 뒤에 다시 켜집니다. 이 기능을 끄려면 `--no-reload`.
- 지금 서버 버전 확인: http://localhost:8770/api/server/info

### 화면에서 할 일
| 하고 싶은 것 | 어디서 |
|---|---|
| 팔·태블릿 3D 보기, 공정 재생 | 처음 화면 |
| 흐름도(그래프)를 고치고 LLM 으로 돌려 보기 | **그래프 실험** 탭 (`index.html#pg`) |
| 필수 시나리오 자동 채점, 버전별 시간·점수 비교 | 그래프 실험 탭의 **필수 시험 / 성적표** |
| 실물 팔 상태(각도·부하·온도) | 오른쪽 위 **실물 로봇** 칩 |

---

## 필수 시험 · 성적표 (명령창으로)

```bash
python archive/llm_graph/llm_check/gate.py --models mock                       # 설치 확인용, 몇 초
python archive/llm_graph/llm_check/gate.py --models qwen3.5:4b qwen3.5:9b --repeat 3   # 실제 모델, 3번 반복 모두 통과해야 ✓
python archive/llm_graph/llm_check/gate.py --watch                             # my_graphs/ 에 저장할 때마다 자동 시험
python archive/llm_graph/llm_check/gate.py --board                             # 시험 없이 성적표만 다시 열기
```
- 결과는 `gate/성적표.html` 에 쌓입니다 (코드 버전마다 한 줄: 통과 수·점수·걸린 시간).
- 내 흐름도는 `llm_check/my_graphs/` 에 `.py` 로 넣으면 시험 대상이 됩니다 (예시: `정지우선.py`).

---

## 캘리브레이션 (실물 팔이 오면)

```bash
python backend/supervisor/nodes/control/calibration/calibrate.py --backend fake                          # 팔 없이 순서만 확인
python backend/supervisor/nodes/control/calibration/calibrate.py --backend real --port COM5 --grid 4     # 실물 (태블릿에 tablet_weld.html 띄우고)
```
- 결과 파일: `joint_map.json`(관절 0점), `tablet_pose.json`(태블릿 위치·기울기) — 각자 PC 에만 저장되고 GitHub 에는 안 올라갑니다.
- 시뮬레이터 서버가 포트를 잡고 있어도 calibrate·real_run 이 알아서 넘겨받습니다.
- 가짜 실물로 한 번 돌려 보기: `python archive/llm_graph/llm_check/real_run.py --scenario W01 --model mock --backend fake`

---

## 잘 안 될 때
| 증상 | 해결 |
|---|---|
| `python` 을 못 찾음 | Python 설치 때 PATH 체크 안 함 → 다시 설치하거나 `py` 로 실행 |
| `No module named langgraph` | 3번 `pip install -r llm_check/requirements.txt` 다시 |
| 모델 목록이 비어 있음 / 연결 거부 | Ollama 를 켜고 `ollama list` 로 모델 확인 |
| 8770/8771 포트 사용 중 | 이미 켜진 서버가 있음 → 그 창에서 Ctrl+C. 예전 방식으로 sim_server.py 를 8770 에 띄워 둔 창이 있으면 먼저 끄기 |
| .bat 창에 오류가 나고 "서버가 꺼졌어요" | Python 설치 확인(1번), 3번 패키지 설치 확인 후 다시 더블클릭 |
| 3D 가 안 뜸 | `index.html` 파일을 더블클릭하지 말고 꼭 서버 주소(localhost:8770)로 열기 |

## 폴더 구성
| 폴더 | 내용 |
|---|---|
| `sim_local/` | 브라우저 시뮬레이터 (index.html, 태블릿 화면 tablet_weld.html, 3D 모델·텍스처, 브라우저용 파이썬 pyodide) |
| `llm_check/` | 서버(sim_server.py), 필수 시험(gate.py), 시나리오(scenarios_weld.json), 채점(score.py), 흐름도, 실물 연결·캘리브레이션 — 자세한 설명은 [`llm_check/README.md`](llm_check/README.md) |
| `../backend/supervisor/nodes/control/robot/` | **(옮김)** 로봇을 움직이는 코드는 `backend/supervisor/nodes/control/robot/` 에 있음: `so101_control/`(좌표 변환, IK, 경로, 공정 도구), `sts_bus.py`·`robot_drive.py`(실물 드라이버·정지·안전 감시)·`robot_fake.py`·`residual_apply.py`·`register_apply.py`, 보정 파일 위치 `robot_paths.py`. 수퍼바이저와 이 폴더의 보정 도구가 같은 한 벌을 씀 |
| `tests/` | `python tests/test_control.py` |
| `tutorial_robot/` | **(보관)** `archive/llm_graph/tutorial_robot/` 로 옮김 |

---

# 제어 코드 설명 (참고)


툴 v4.1(펜 45° 장착)로 Kamvas 태블릿 위 영역을 문질러 지우는 제어 코드입니다.
지금은 **시뮬레이션으로 바로 돌아가고**, SO-101 이 오면 백엔드만 바꿔 실물로 돌립니다.
필요한 것: Python 3.10+, numpy (실물은 추가로 `lerobot`).

```bash
cd ../robot && python -m so101_control --out demo_out    # 데모: 지우기 4번 + 궤적/경로 그림 저장 (so101_control 은 robot/ 에 있음)
python tests/test_control.py              # 테스트 7개
```

## 구성 (작업 순서대로)

| 단계 | 파일 | 하는 일 |
|---|---|---|
| 1 좌표 | `frames.py` | 화면 픽셀(1920×1080) ↔ 작업 영역 mm(300×200) ↔ 로봇 mm. 태블릿 경사·거리·좌우도 반영 |
| 2 IK | `kinematics.py` | URDF(so101_new_calib) 그대로의 FK, 펜촉 위치+펜 수직 방향 IK (감쇠 최소제곱 + 시작점 여러 개) |
| 3 경로 | `paths.py` | 지그재그(사각), 나선(원형 얼룩), 테두리, 재샘플 |
| 4 제어 | `controller.py` | 경로를 **전부 IK 로 계획한 뒤** 문제 없을 때만 실행. 들기 → 내리기 → 누르고 긋기 → 들기 |
| 4 도구 | `tools.py` | Supervisor 용 `home / move_to / erase_region / erase_spot / check_reachable / get_status / stop` + JSON 스키마 `TOOL_SPECS` |
| 5 실행 | `backends.py` | `SimBackend`(기록·JSON 내보내기), `LeRobotBackend`(STS3215), `JointMap`(URDF↔LeRobot 각도) |
| 실물 | `hw_check.py` | 도착 후 관절 방향·0점 확인 |

## Supervisor 에서 부르는 법 (박재홍 님)

```python
from so101_control.tools import ArmTools, TOOL_SPECS
arm = ArmTools()                                   # 시뮬레이션
r = arm.call("erase_region", {"x0": 1100, "y0": 500, "x1": 1300, "y1": 700, "units": "px"})
# r = {"ok": True, "duration_s": 80.0, "region_mm": [...], "clipped": False, "error": None, ...}
```
- 실패해도 예외 없이 `{"ok": False, "error": "도달 불가: …"}` 를 돌려주고, 이때 팔은 **움직이지 않았음**(`moved: False`).
- 검출 박스가 카메라 좌표라면 ArUco 호모그래피로 화면 픽셀로 바꾼 뒤 `units: "px"` 로 넘기면 됩니다.
- 실물: `ArmTools(ArmController(backend=LeRobotBackend("/dev/ttyACM0", joint_map=JointMap.load("joint_map.json"))))`
- 공정 툴 버전(그라인더·도장 분사기·검사기 선택): `so101_control/process_tools.py` 의 `ProcessArmTools`, `PROCESS_TOOL_SPECS`
- LangGraph 도구로 감싸기, 로컬 LLM 이 도구를 제대로 부르는지 채점·시뮬레이터 재생: [`llm_check/README.md`](llm_check/README.md)

## 기본값 (`ControlConfig`)
긋기 20 mm/s, 내리기 10 mm/s, 이동 높이 20 mm, 누름 1.5 mm(펜이 슬리브 안에서 최대 5 mm 밀림), 줄 간격 4 mm, 공중 관절 속도 60°/s, 50 Hz.
누름 깊이와 줄 간격은 실물에서 펜 압력·지우개 브러시 크기를 보고 조정해야 합니다.

## 확인한 것
- 평평한 태블릿 작업 영역 300×200 mm 전체(10 mm 격자)에서 펜을 수직으로 댈 수 있음, IK 오차 1 mm 이하.
- 좌표식은 시뮬레이터 `scRoot()` · tablet.html `W2S()` 와 같은 값 (테스트로 확인).
- 데모 궤적을 FK 로 다시 계산한 펜 경로: `demo_out/pen.png`.

## 아직 안 된 것 (실물 도착 후)
1. 모터 ID 설정·캘리브레이션(LeRobot), `hw_check.py` 로 `joint_map.json` 확정
2. 충돌 검사는 '관절이 태블릿 면에서 40 mm 이상'만 봄. 팔 링크 전체 메시 검사는 시뮬레이터 쪽
3. 서보 처짐(시뮬레이터 동역학 탭: 300 g 에 약 7.5 mm) 보정, 펜 압력 튜닝
4. 시뮬레이터에서 `trajectory.json` 재생 기능

## 실물 연결 · 자동 캘리브레이션 (2026-12-04, 실물 미확인)

```bash
python ../backend/supervisor/nodes/control/robot/robot_server.py                # USB 서보 어댑터 자동 감지 (기본 --robot auto) · 로봇 연결 서버 8770
python ../backend/supervisor/nodes/control/robot/robot_server.py --robot fake   # 팔 없이: 가짜 STS3215 6개가 태블릿에 원을 그림
python backend/supervisor/nodes/control/calibration/calibrate.py --backend fake    # 가짜 팔로 자동 캘리브레이션 흐름 확인
python backend/supervisor/nodes/control/calibration/calibrate.py --backend real --port COM5 --grid 4   # 실물 (태블릿에 tablet_weld.html 띄움)
python archive/llm_graph/llm_check/real_run.py --scenario W01 --model mock --backend fake   # 가짜 실물로 real_run
```
- 시뮬레이터 위쪽 **실물 로봇** 칩: 연결 상태, 관절 각도·부하·온도·전압, 서보 각도로 계산한 펜 끝 vs 태블릿이 잰 펜, 명령 대비 추종 오차, 캘리브레이션 진행. '3D 팔을 실물 각도로 움직이기'를 켜면 3D 팔이 실물을 따라 움직임.
- 비상 정지 버튼(Shift+Esc): 소프트웨어 정지. 진짜 비상 정지는 서보 전원 플러그를 뽑는 것.
- 서버가 포트를 쥐고 있으니 lerobot-calibrate·hw_check 를 쓸 땐 패널의 '포트 놓기' 먼저. real_run·calibrate 는 알아서 포트를 넘겨받음.
- calibrate.py 결과: `joint_map.json`(관절 0점, 이전 것은 .bak), `tablet_pose.json`(태블릿 좌우·거리·기울기, real_run 이 자동으로 읽음), `runs_real/calib_*.json`.
- 기준면은 `calibrate.RefSurface` 로 바꿔 끼움: 지금은 태블릿, 현장용은 강판 ArUco 기준점·터치 프로브(설계안).
- 파일: `backend/supervisor/nodes/control/robot/robot_link.py`(서버 쪽 연결 관리 RobotLink: 감지·상태·따라 움직이기·정지. 아래 모듈을 전부 다시 내보내서 `import robot_link as rl` 그대로 씀),
  `backend/supervisor/nodes/control/robot/robot_link_tools.py`(RobotLink 의 보정·태블릿 화면 기능). 구동 쪽은 `backend/supervisor/nodes/control/robot/`: `sts_bus.py`(STS3215 버스·레지스터·각도 변환·포트 찾기),
  `robot_drive.py`(팔을 움직이는 쪽: StsBackend·SimLink·EStop·LinkedBackend·make_real_backend, 안전 기능), `robot_fake.py`(가짜 팔·가짜 버스·FakeBackend),
  `residual_apply.py`·`register_apply.py`(배운 잔차·3점 맞추기 적용. 배우는 쪽은 `backend/supervisor/nodes/control/calibration/residual.py`·`register3.py`), `robot_paths.py`(보정 파일 위치 CALIB_DIR = Sim-to-Real/, 환경변수 ROBOT_CALIB_DIR), `backend/supervisor/nodes/control/calibration/calibrate.py`, `sim_server.py`·`real_run.py`·`sim_local/index.html`·`tablet_weld.html` 수정.
