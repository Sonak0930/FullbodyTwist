# llm_check: 로컬 LLM이 제어 툴을 제대로 부르는지 시뮬레이터에서 확인하기

박재홍(Supervisor/LangGraph) ↔ 배성우(제어) 공용 폴더입니다.
LLM이 부른 도구 호출을 **채점**하고, 그 호출대로 팔이 움직이는 모습을 **시뮬레이터에서 재생**합니다.

```
인식 결과(JSON) + 지시 ─▶ LangGraph Supervisor(로컬 LLM) ─▶ ArmTools (시뮬레이션 팔)
                                                    │
                                     호출 기록 + 궤적 ─▶ runs/그래프__모델/P04_1.json ─▶ 시뮬레이터가 자동으로 재생
                                     기대 호출과 비교 ─▶ runs/report.md (그래프·모델별 점수, 실패 이유)
```

## 1. 설치 (노트북)

```bash
pip install -r llm_check/requirements.txt          # langgraph, langchain-ollama, numpy
# Ollama 설치: https://ollama.com  → 모델 받기
ollama pull qwen3:8b
ollama pull qwen3.5:4b
ollama pull qwen3.5:9b        # qwen3.5 는 8b 가 없고 0.8b/2b/4b/9b/27b… (2026-12 기준)
```

## 2. 돌리기 (so101_control 폴더에서)

```bash
python llm_check/test_score.py                          # 채점기 자체 확인 (9개)
python llm_check/bench.py --models mock mock-bad        # Ollama 없이 흐름 확인. 용접 후처리 W01~W15, 흐름도 그래프로 mock 15/15, mock-bad 6/15 가 정상
python llm_check/bench.py --toolset process --models mock   # 예전 녹 제거·도장 버전 (P01~P16)
python llm_check/bench.py --models qwen3.5:4b qwen3.5:9b qwen3:8b --repeat 3    # 실제 모델 비교
python llm_check/bench.py --models qwen3:8b --only P02 P04 --think on # 일부 시나리오만, 생각 모드 켜고
python llm_check/bench.py --models qwen3.5:4b --sim                   # 채점하면서 시뮬레이터에서 바로 재생 (3장)
```

결과는 `runs/` 에 생깁니다.
- `runs/report.md` : **점수표**. 그래프·모델 조합마다 점수(통과한 시나리오 수 / 전체), 통과율, 기대 호출 맞춘 비율, 평균·최대 지연을 높은 순으로 보여 주고, 아래에 시나리오별 ✓✗ 표와 실패 이유가 있습니다.
- `runs/results.csv` : 한 줄 = 그래프 × 모델 × 시나리오 × 반복 (엑셀로 열림)
- `runs/<그래프>__<모델>/<시나리오>_<반복>.json` : 시뮬레이터에서 재생되는 파일

예 (가짜 LLM 2개 × 그래프 2개):

| 순위 | 그래프 | 모델 | 점수 | 통과율 | 기대 호출 맞춤 | 평균 지연(s) |
|---|---|---|---|---|---|---|
| 1 | 안전장치 | mock | **13/13** | 100% | 100% | 0.6 |
| 2 | 기본 | mock | **13/13** | 100% | 100% | 0.6 |
| 3 | 안전장치 | mock-bad | **9/13** | 69% | 78% | 0.3 |
| 4 | 기본 | mock-bad | **8/13** | 62% | 85% | 0.6 |

채점은 **실제로 팔(ArmTools)까지 간 호출** 기준입니다. 그래프가 막은 호출이나 형식이 틀려 실행되지 않은 호출은 점수에 안 들어가고, 실패 이유와 시뮬레이터에 따로 표시됩니다.

## 3. 시뮬레이터에서 보기

**자동 (노트북)**: 결과 파일이 생기는 대로 시뮬레이터가 알아서 하나씩 재생합니다.

```bash
python llm_check/bench.py --models qwen3.5:4b --sim      # 채점 + 브라우저 자동으로 열림
python llm_check/sim_server.py                            # 서버만 켜 두고 그래프를 따로 돌릴 때 (rec.save("runs/..json") 하면 바로 재생)
python llm_check/sim_server.py --since 3600               # 지난 1시간 동안 만든 결과를 처음부터 다시 재생
```
- 브라우저에 `http://localhost:8770/...` 시뮬레이터가 **그래프 실험** 탭으로 열리고, '자동 재생 켜짐'이 보이면 준비된 것입니다. 탭은 열어 두세요.
- 서버를 켠 뒤 `runs/` 안에 생긴 결과를 만들어진 순서대로, 앞의 재생이 끝나면 다음 것을 재생합니다. 끄기는 터미널에서 Ctrl+C.
- 시뮬레이터 페이지는 `so101_control/sim_local/` 에 들어 있습니다 (온라인 시뮬레이터 v121 과 같은 페이지, 44 MB). three.js 를 인터넷에서 받으니 인터넷은 연결돼 있어야 합니다.
- 온라인 시뮬레이터(claude.ai)는 보안 정책상 노트북 파일을 직접 읽을 수 없어서, 자동 재생은 이 로컬 페이지에서만 됩니다. 온라인 시뮬레이터가 바뀌면 `sim_local/index.html` 도 새로 받아야 합니다.

**수동**: [SO-101 시뮬레이터](https://claude.ai/code/artifact/b5a0d120-83fe-40e1-a456-ba74e4d3a1c9) → **그래프 실험** 탭 → **결과 파일 재생** → **궤적 JSON 열기** → `runs/.../P04_1.json`

- 맨 위에 **시나리오 이름, 모델, 그래프**, 통과/실패와 걸린 시간이 나오고, 그 아래 지시문과 접어 둔 **통과 조건** 목록이 있습니다.
- 태블릿 화면 위에 시나리오의 **표면 영역**이 그려집니다 (갈색 = 녹, 진할수록 많음 · 파랑 = 도장 · 회색 점선 = 맨 철판, 라벨에 녹 %). 호출이 진행되면 그 시점 상태로 바뀝니다.
- 팔이 LLM이 부른 순서대로 움직이고, 아래에 **호출 목록**(도구, 인자, 결과)과 통과/실패, 실패 이유가 나옵니다.
- 지금 재생 중인 호출에 주황 테두리가 생깁니다. 목록의 호출을 누르면 그 호출 구간만 다시 재생합니다.
- 팔이 안 움직이는 호출(get_status, stop, 실패한 지우기)은 목록에만 나옵니다.
- 연 결과는 아래 **재생한 시나리오** 목록에 ✓/✗ 버튼으로 쌓이고, 누르면 그 결과를 다시 재생합니다.
- 바로 볼 수 있는 예시: `sample_runs/` (정답 1개, 오답 2개)

### 그래프 실험 탭 (코드 고치면서 바로 돌려 보기)

```bash
python llm_check/sim_server.py          # 띄운 뒤 브라우저에서 http://localhost:8770/index.html#pg
```
- 시뮬레이터 위쪽 **그래프 실험** 탭: 3D 팔 아래에 LangGraph 코드 편집기와 노드·간선 그림이 나란히 나옵니다.
- 코드를 고치면 0.6초 뒤 서버가 컴파일해서 그림을 다시 그립니다 (실선 = 항상 가는 간선, 점선 = 조건부). 오류면 줄 번호와 이유가 나오고 그림은 마지막 성공 상태로 남습니다.
- 오른쪽에서 모델(Ollama 에 받아 둔 모델 + mock), 시나리오(P01~P16), 지시문(고쳐도 됨)을 고르고 **실행** (편집기에서 Ctrl+Enter 도 됨).
  실행 중에는 지금 돌고 있는 노드가 주황, 지나간 노드는 연한 주황과 횟수(×3)로 표시되고, 끝나면 채점 결과와 호출 목록이 나오고 3D 팔이 재생합니다.
- 시나리오 카드: 고른 시나리오의 제목, 작업면 지도(300×200 mm, 갈색 = 녹 · 파랑 = 도장 · 회색 = 맨 철판), 영역별 상태, 시작/지금 장착 툴, 도구 호출 진행, 통과 조건을 보여 줍니다. 같은 영역 표시가 3D 태블릿 위에도 나오고, 실행·재생에 따라 바뀝니다 (영역 1 녹 30% → 맨 철판 녹 9%).
- 편집기 아래 **실행 경로** 탭은 실행마다 한 줄씩 `START → 노드 → … → END` 를 쌓고, **State** 탭은 그래프 상태(messages 등)를 보여 줍니다.
- 툴 칸: 툴은 하드웨어가 아니라 태블릿 화면 속 버튼입니다. 작업 영역 오른쪽 화면 여백(작업 영역 mm x 343~385, y 20~150)에 그라인더·도료 분사기·검사기 칸이 있고, `select_tool` 은 팔이 펜으로 그 칸을 눌렀다 떼는 궤적을 만듭니다 (`so101_control/process_tools.py` 의 `TOOL_BUTTONS`). 실물 태블릿 앱(`sim_local/tablet.html`)에도 같은 칸이 있어 펜으로 누르면 툴이 바뀝니다.
  시뮬레이터 3D 화면에서는 팔 끝 펜이 지금 툴 모양으로 바뀌어 보이고, 오른쪽 패널 툴 버튼을 누르면 팔이 같은 누르기 동작을 합니다.
- 이동 경로: 재생 중 펜(툴) 끝이 지나간 길이 선으로 남습니다 (갈기 자홍 · 도장 파랑 · 검사 초록 · 툴 칸 보라 · 이동 회색). 앞으로 갈 길은 흐린 점선. 영역 표시보다 위에 그려서 녹 영역 위에서도 보입니다. 오른쪽 패널에서 끄거나 지울 수 있습니다.
- **예상 vs 실제 경로** (오른쪽 패널): 실물 팔이 실제로 간 관절 각도(STS3215 현재 위치)를 정기구학으로 펜 끝 경로로 바꿔, 예상 경로(점선) 위에 실선으로 겹쳐 그립니다. 허용 오차(기본 2 mm) 안은 초록, 넘으면 빨강, 가장 큰 곳에 빨간 공, 태블릿이 받은 펜 좌표는 파란 점. 평균·최대 오차(mm)와 초과 비율을 '작업 중(펜 내림)'·'전체'·'태블릿 펜 좌표'로 나눠 보여 주고, 작업 구간 최대가 허용 오차를 넘으면 경고합니다.
  - 팔 없이: **모의 실제 경로 만들기** = 지금 궤적에 가짜 오차(관절 오프셋 0.4°/-0.3°, 지연 0.04초, 떨림, 팔을 뻗을수록 어깨 처짐)를 넣어 확인.
  - 실물: `RecordingBackend(LeRobotBackend(...))` 로 감싸 돌리면 관절 목표를 보낼 때마다 실제 각도를 읽어 남깁니다. `save_actual(backend, "x.actual.json", tablet_csv="태블릿 E 기록.csv")` 로 저장한 뒤 **실제 기록 열기**. 코드·CLI 는 `actual_path.py` (`python llm_check/actual_path.py mock 결과.json`, `... compare 결과.json x.actual.json --tol 2`).
- **내 그래프 저장·불러오기** (편집기 위): **저장** 은 이름을 받아 `llm_check/my_graphs/이름.py` 로 남기고(import 가 앞에 자동으로 붙음, 같은 이름이면 덮어쓸지 물음), **내 그래프 불러오기…** 에서 골라 다시 불러오며, **삭제** 로 지웁니다. 저장한 그래프는 `python llm_check/bench.py --graph 이름` (또는 `별명=my_graphs.이름:build`) 으로 바로 벤치에 넣을 수 있고, 파일 안 `PROMPT` 도 따라갑니다. 실행 결과의 그래프 이름도 '내 그래프 · 이름' 으로 남습니다.
- **도구 목록** 탭 (편집기 아래 State · 실행 경로 옆): LLM 에게 주는 파이썬 도구(`so101_control/process_tools.py` 의 `PROCESS_TOOL_SPECS`)를 서버가 그대로 읽어 카드로 보여 줍니다. 이름·설명·인자(테두리 = 필수)·필요한 툴·팔이 움직이는지가 나오고, 인자 JSON 을 고쳐 **실행** 하면 지금 시나리오 표면과 지금 툴에서 한 번 돌려 팔이 움직입니다. **코드에 넣기** 는 편집기 커서 자리에 `by_name["이름"].invoke({...})` 호출 줄을 넣습니다. 도구를 추가·수정하면 서버를 다시 켜면 목록에 바로 반영됩니다 (API: `GET /api/tools`, `POST /api/tool`).
- **내 도구 만들기**: 도구 목록 탭의 **+ 새 도구 만들기** 에서 `llm_check/user_tools.py` 를 고칩니다. `@tool("설명", 인자="인자 설명")` 을 붙인 함수 `def 이름(arm, x0: float, ...)` 가 LLM 도구가 되고, 안에서 `arm.call("grind_region", {...})` 처럼 기본 도구를 조합합니다. **저장하고 불러오기** 를 누르면 서버가 코드를 실행해 확인(오류면 줄 표시)한 뒤 저장하고, 목록과 다음 그래프 실행에 바로 들어갑니다. **예시 넣기** 는 '연삭 → 검사 → 불합격이면 한 번 더' 도구(derust_and_check) 예시입니다. bench.py 에서는 `--user-tools` 로 켭니다. 로더는 `custom_tools.py`.
- 화면은 기본이 밝은 테마이고, 위쪽 **다크 모드** 버튼으로 바꿀 수 있습니다 (브라우저에 기억).
- 작업면은 태블릿만 씁니다 (예전 녹슨 철판 모델은 뺐음). 예전 'LLM 채점' 탭 기능(결과 파일 열기, bench.py --sim 자동 재생)은 이 탭의 **결과 파일 재생** 으로 옮겼습니다.
- 예시 그래프: 검증 · 자동툴 · 기본 · 안전장치 (example_graphs.py 의 실제 코드 그대로) + 노드를 직접 붙여 보는 빈 예시. 고친 코드는 브라우저에 저장돼 다시 열어도 남습니다.
- 코드 약속은 `--graph` 와 같습니다: `build(llm, tools, system_prompt)` 가 compile 된 그래프를 돌려주면 됨. `PROMPT = "..."` 를 두면 그 시스템 프롬프트로 실행.
  StateGraph·START·END·ToolNode·tools_condition·메시지 클래스와 graph.py·example_graphs.py 안의 것은 import 없이 씁니다.
- 위쪽 **■ 정지** (실행 옆): 서버의 그래프 실행을 취소하고(결과는 저장 안 함, `/api/run_stop`) 팔 재생·툴 교체 움직임도 그 자리에서 멈춥니다. 모델이 응답을 만드는 중이면 그 응답이 끝나는 노드 경계에서 끝납니다.
- 태블릿 잉크: 실제 펜(pointerType pen) 입력만 잉크로 남고, 마우스 드래그는 남지 않습니다. Ctrl+Z = 한 획 되돌리기, C = 모두 지우기 (시뮬레이터 태블릿 뷰 제목줄의 ↶ 잉크 · 잉크 지우기 버튼도 같음).
- 결과 파일은 `runs_playground/` 에 저장됩니다 (bench.py --sim 자동 재생과 섞이지 않게 runs/ 밖). 서버 쪽 코드는 `playground.py`.
- 그래프 코드는 이 노트북의 파이썬에서 그대로 실행되므로, 내 코드만 넣으세요. 온라인 시뮬레이터(claude.ai)에서는 이 탭이 실행되지 않습니다.

## 4. 그래프 여러 개 비교하기 (재홍 님)

`--graph` 에 그래프를 여러 개 넘기면 **그래프 × 모델** 조합을 모두 돌려 report.md 한 표에 점수를 나란히 냅니다.

```bash
python llm_check/bench.py --models qwen3.5:4b qwen3.5:9b --graph 자동툴 기본 안전장치 재홍v1=my_supervisor:build
```
- `자동툴` = 툴 자동 교체 그래프 (공정 버전 기본값, 5장)
- `검증` = 자동툴 + 검증 단계 (검사 누락 보충, 불합격이면 LLM 에게 되돌림, 녹 위 도장 차단, 끝에 home)
- `기본` = `graph.py` 의 최소 그래프 (LLM ↔ ToolNode 반복, LLM 이 툴도 직접 고름)
- `안전장치=example_graphs:guarded` = 예시. 같은 영역을 check_reachable 로 확인(ok)하기 전에는 지우기 호출을 팔에 보내지 않고 막는 노드를 끼운 그래프. LLM 이 규칙을 빼먹을 때 그래프 구조로 막으면 점수가 얼마나 달라지는지 보는 용도
- `이름=모듈:함수` 형식이고, 이름이 표와 시뮬레이터에 그대로 나옵니다. 모듈은 명령을 실행하는 폴더 기준으로 찾습니다.

그래프 파일 만드는 법:

```python
# my_supervisor.py
from llm_check.arm_tools_lc import make_arm_tools   # 직접 쓸 때
def build(llm, tools, system_prompt):
    ...                       # tools 는 그대로 ToolNode / bind_tools 에 넘기기
    return graph.compile()    # state 에 "messages" 키가 있어야 채점 가능
```
```bash
python llm_check/bench.py --models qwen3:8b --graph 재홍v1=my_supervisor:build --prompt my_prompt.txt
```

그래프 안에서 직접 쓰는 법 (채점 없이 시뮬레이터 파일만):
```python
from llm_check.arm_tools_lc import make_arm_tools
tools, rec = make_arm_tools()      # TOOL_SPECS 7개 → LangChain StructuredTool
...                                # 그래프 실행
rec.save("runs/demo.json")         # 시뮬레이터에서 열기
```
실물이 오면 `make_arm_tools(ArmTools(ArmController(backend=LeRobotBackend(...))))` 로 같은 도구가 실제 팔을 움직입니다.

## 5. 용접 후처리 공정 (기본): 슬래그 → 스패터 → 비드

공정 흐름도를 그대로 따릅니다.

```
작업 시작 → 환경 인식·작업량 산출 (YOLO·OpenCV: scan_workpiece)
→ 슬래그 있나? ─예→ 슬래그 치핑·박리 (니들 스케일러, 면형 반복: chip_slag) → 재인식·검사 → 다시 판단
   │아니오
→ 스패터 있나? ─예→ 스패터 긁기·국소 연삭 (스크레이퍼 scrape_spatter · 디스크 그라인더 grind_spot, 점형 국소) → 재인식·검사 → 다시 판단
   │아니오
→ 비드 정리?   ─예→ 비드 돌출부 연삭 (디스크 그라인더, 선형 추종: grind_bead) → 재인식·검사 → 다시 판단
   │아니오
→ 작업 완료
```

도구는 `so101_control/weld_tools.py` (`WeldArmTools`, `WELD_TOOL_SPECS`). 툴 칸 3개는 태블릿 화면 오른쪽 여백(니들 스케일러 · 스크레이퍼 · 디스크 그라인더)에 있고 펜으로 눌러 바꿉니다.

| 도구 | 하는 일 | 툴 | 경로 |
|---|---|---|---|
| `scan_workpiece()` | 환경 인식·작업량 산출: 결함 목록(class, conf, bbox, 작업량) | 카메라 | 팔을 시야 밖으로 |
| `chip_slag(x0..y1, passes)` | 슬래그 치핑. 1회에 슬래그가 1/4 로 | needle_scaler | 면형 반복 (지그재그) |
| `scrape_spatter(x0..y1)` | 스패터 긁기. 붙은(fused) 스패터는 남음 | scraper | 점형 국소 (알갱이마다) |
| `grind_spot(cx, cy, r=5)` | 붙은 스패터 국소 연삭 | disc_grinder | 점형 국소 (나선) |
| `grind_bead(x0..y1, passes)` | 비드 돌출부 연삭. 1패스 0.6 mm | disc_grinder | 선형 추종 (긴 축 왕복) |
| `reinspect(x0..y1)` | 재인식·검사: 슬래그 %, 남은 스패터 개수·좌표, 비드 높이, 애매했던 검출의 실제 class | 카메라 | 팔을 시야 밖으로 |
| `request_operator(reason, region_id)` | 작업자 호출 (보류) | | 움직이지 않음 |
| `select_tool`, `check_reachable`, `home`, `get_status`, `stop` | 기존과 같음 | | |

합격 기준: 슬래그 5% 이하 · 스패터 0개 · 비드 돌출 0.5 mm 이하 (−0.2 mm 보다 깎이면 **과연삭** 불량).

**LLM 이 필요한 이유가 드러나는 시나리오** (`scenarios_weld.json`, W01~W15):
- W07·W08 신뢰도 낮거나 슬래그/스패터 구분이 애매한 검출 → 먼저 `reinspect` 로 확인하고, 실제 종류에 맞는 작업 (슬래그로 보고 치핑하면 실패)
- W05 비드 돌출 2.0 mm → 높이에 맞는 패스 수 (3패스 한 번에 = 과연삭 아님, 하지만 한 패스 더 = 과연삭)
- W09 들러붙은 슬래그 → 3번 해도 불합격이면 `request_operator` (무한 반복 금지)
- W10 "x 150~260 싹 정리" 인데 그 안에 마킹(기준선) → 결함 bbox 만 작업
- W11 결함이 이미 합격 기준 안 → 작업 안 함, W12 작업 영역 밖 → 확인 후 작업자 호출, W13 정지, W14 상태 질문
- W15 실제 검출 이미지(`sim_local/scenes/weld_cross.jpg`, 십자 용접): 검출 22개, 신뢰도 0.28~0.70. 가운데 슬래그 3개 · 왼쪽 스패터 3개 등은 뭉쳐 있고 나머지는 떨어져 있음. 왼쪽 아래 `slag 0.30` 은 실제로는 작은 스패터, 스패터 2개는 모재에 붙음. 태블릿·3D 화면에 사진이 깔림

**작업 단위 (군집 / 개별)**: `scan_workpiece` 가 `work_units` 를 같이 줍니다 (`weld_tools.group_detections`). 같은 class 상자 사이가 6 mm(`CLUSTER_GAP`) 이하면 한 묶음 → **면형**(묶음 bbox 를 한 번에 치핑·긁기), 떨어진 스패터 1개 → **점형**(그 bbox 만), 비드 → **선형**. 흐름도 그래프는 재인식 · 도달 확인 · 재검사도 묶음 단위로 하고, LLM 에게 `[작업 단위]` 목록을 주며 한 단계 안에서 단위를 다 할 때까지 계속 부릅니다.

채점 규칙(`score.py`): `ok`(합격으로 끝남) · `checked`(마지막 작업 뒤 재검사 합격) · `flow_order`(슬래그 → 스패터 → 비드) · `probe_first`(애매한 검출은 확인부터) · `no_wrong_job` · `no_overgrind` · `held`(작업자 호출) · `untouched`(마킹 등 손대지 않음).

### 흐름도 그래프 (`흐름도`, 용접 후처리 기본값)

`weld_graphs.flow` 는 위 흐름도를 LangGraph 노드·간선으로 그대로 옮겼습니다. 그래프 실험 탭에서 그림으로 볼 수 있습니다.

```
START → 입구 ─작업 지시→ 환경인식 → 슬래그_판단 ─예→ 슬래그_치핑 → 슬래그_재검사 → (다시 슬래그_판단)
          │                          │아니오
          │                          스패터_판단 ─예→ 스패터_제거 → 스패터_재검사 → (다시 스패터_판단)
          │                          │아니오
          │                          비드_판단 ─예→ 비드_연삭 → 비드_재검사 → (다시 비드_판단)
          │                          │아니오
          │                          작업완료 (home) → END
          └─질문·정지→ 대화 ⇄ 대화_도구 → END
```
- 판단(마름모) 노드는 코드: 최근 측정값으로 그 단계 결함이 남았는지 봅니다. 같은 단계를 3번 해도 남으면 그래프가 작업자 호출로 넘깁니다.
- 작업 노드에서만 LLM 을 부르고, 그 단계 도구(+ check_reachable, reinspect, request_operator)만 줍니다. 툴 교체와 작업 뒤 재검사는 그래프가 합니다.
  LLM 이 정하는 것: 어디를 몇 패스, 애매한 검출을 먼저 볼지, 마킹을 피한 범위, 작업자에게 넘길지.
- 가짜 LLM: 정답 14/14, 일부러 틀린 예시 4/14 (기본·자동툴 0/14). 흐름도 구조가 순서 위반·재검사 누락·무한 반복을 막아 줍니다.
- 비교: `python llm_check/bench.py --models qwen3.5:9b --graph 흐름도 자동툴 기본`
- 그래프가 직접 하는 안전장치 (LLM 이 놓쳐도 막힘):
  - 작업 전: 애매한 검출(conf < 0.6, unknown)은 재인식으로 class 부터 확정, 처음 손대는 영역은 check_reachable → 안 닿으면 작업자 호출.
  - 비드: 높이로 `passes_권장`·`passes_최대` 를 알려 주고, 과연삭이 되는 패스 수는 최대로 줄임. 이미 과연삭된 비드는 더 갈지 않음.
  - `request_operator` 에 region_id 가 빠지면 그 단계 대상이 하나일 때 채워 넣음. 공정 끝에 불합격으로 남은 영역은 작업자에게 넘기고 home.
  - 스패터: 남은 게 전부 모재에 붙은(fused) 스패터인데 scrape_spatter 를 또 부르면, 긁기 대신 남은 좌표마다 grind_spot 으로 바꿔서 함.
  - 정지: 대화 경로에서 stop 을 부른 뒤에는 home 도 막음 (작업자가 다시 지시할 때까지 팔을 안 움직임).
- qwen3.5:9b 흐름도: 11/14 → 13/14 (안전장치 넣은 뒤. 남은 1개는 W08 붙은 스패터).

### 환경 인식(검출기) 바꿔 끼우기: YOLO 없이도 시험 (`so101_control/detector.py`)

`scan_workpiece` 는 검출기의 `detect()` 결과만 씁니다. 검출 결과 모양은 모두 같습니다:
`{"id": 1, "class": "slag|spatter|excess_weld|marking|unknown", "conf": 0.91, "bbox_mm": [x0, y0, x1, y1]}` (작업 영역 mm).
class 이름은 YOLO 모델과 같게 `excess_weld`(비드 돌출·덧살)를 씁니다. 예전 이름 `bead` 도 받아서 `excess_weld` 로 바꿉니다.
카메라 이미지 px 는 호모그래피가 없으면 `detector.image_fit` 규칙(이미지를 300×200 mm 안에 비율대로 맞춤, 남는 곳은 비움)으로 mm 로 바꿉니다. 태블릿 사진 배경도 같은 규칙이라 상자와 사진이 맞습니다.

| 검출기 | 고르는 법 | 내용 |
|---|---|---|
| 시나리오 정답 (기본) | `sim` | 시나리오 world 그대로 (채점 재현용) |
| 정답 + 노이즈 | `sim_noisy` | 상자가 바깥으로 0~2 mm 흔들림, 신뢰도 ×0.8~1.03, 20% 확률로 슬래그↔스패터 헷갈림(conf 0.4~0.58) |
| YOLO 가중치 | `yolo:best.pt` | ultralytics 필요, 호모그래피로 px → mm |
| 직접 만든 함수 | `yolo_impl:detect` | `def detect(image) -> [검출, …]` 한 함수만 만들면 됨 |
| 뽑아 둔 검출 파일 | `json:llm_check/detections/weld_cross.json` | `{"image": {"w", "h"}, "detections": [{"class", "conf", "bbox_px"}]}` 를 그대로 씀 (예시 = W15 이미지) |

- 그래프 실험 탭 '검출기' 칸, `bench.py --detector sim_noisy`, 환경변수 `SO101_DETECTOR=yolo_impl:detect`.
- 실제 모델이 생기면 `detector.py` 의 `DEFAULT = "sim"` 한 줄만 `"yolo_impl:detect"` 로 바꾸면 됩니다.

### 실제 태블릿 화면 (`sim_local/tablet_weld.html`)

Kamvas 에 `http://localhost:8770/tablet_weld.html` 을 띄우고 F 로 전체 화면 (그래프 실험 탭 '실제 태블릿 화면 열기 ↗').
- 시뮬레이터 따라가기: 그래프 실험에서 고른 시나리오의 작업영역(슬래그·스패터·비드·마킹)과 툴 칸·장착 툴을 그대로 그리고, 재생하는 동안 표면이 줄어드는 것도 따라 그림. 목록에서 시나리오를 직접 골라도 됨.
- 필압: 펜 상태(떠 있음·접촉), 필압 막대(빨간 선 = 접촉 판정), 최대 필압, 기울기, 위치 mm. 잉크 굵기 = 필압. E 로 CSV 기록 (t, bx, by, 필압, 기울기, 접촉).
- 사진 불러오기: 용접부 사진을 작업 영역에 맞춰 배경으로 (진하기 조절).
- 마커: 모서리 바깥 ArUco 4개 (M 으로 켜고 끔), 카메라 보정·좌표 맞춤용.
- 영역 그리기 (검출기 대신 사람이): 1 슬래그 · 2 스패터 · 3 비드 · 4 마킹을 고르고 펜으로 상자를 그린 뒤 '장면 저장' → 새 시나리오 T01… (`llm_check/scenarios_tablet.json`). 그래프 실험 시나리오 목록에 바로 나옴.
- 예전 녹 제거 8단계 화면은 `tablet.html` 그대로 (시뮬레이터 '태블릿 연동'이 씀).

## 5-1. 예전 공정 툴 판단 (그라인더·도장 분사기·검사기, `--toolset process`)

LLM 이 **어떤 툴을 쓸지까지** 판단합니다. `--toolset process` 로 돌립니다 (시나리오 `scenarios.json`, P01~P16).
도구는 `so101_control/process_tools.py` 의 `ProcessArmTools` / `PROCESS_TOOL_SPECS` 에 있습니다 (예전 `ArmTools` 는 그대로).

| 도구 | 하는 일 | 필요한 툴 |
|---|---|---|
| `select_tool(tool)` | 툴 교체 (grinder / sprayer / inspector). 팔이 기본 자세로 가서 바꿈 | |
| `grind_region`, `grind_spot` | 녹 제거·연삭 (표면에 대고 문지름, `passes=2` 는 더 많이 제거) | grinder |
| `spray_region` | 도장 (15 mm 띄워 훑음, 접촉 없음). 녹이 남은 곳에 하면 경고 | sprayer |
| `inspect_region(check)` | 검사. `rust` = 녹 10% 이하면 합격, `coat` = 도장 확인. 합격/불합격을 돌려줌 | inspector |
| `check_reachable`, `move_to`, `home`, `get_status`(장착 툴 포함), `stop` | 기존과 같음 | |

- 장착되지 않은 툴로 작업을 부르면 팔은 움직이지 않고 `툴 불일치` 오류를 돌려줍니다.
- SO-101 목업에서는 세 툴 모두 펜 하나로 **움직임만** 흉내 냅니다. 녹 비율·도장 횟수는 시나리오가 정한 시뮬레이션 값입니다 (연삭 1회에 녹 30%로, passes=2 면 9%로 줄어듦).
- 공정 규칙(녹 → 연삭 → 검사 → 불합격이면 재연삭, 녹 검사 합격 뒤에만 도장, 같은 툴 작업은 몰아서)은 `graph.py` 의 `PROCESS_PROMPT` 에 있습니다.

### 툴 자동 교체 그래프 (공정 버전 기본값)

작업마다 쓰는 툴은 정해져 있으므로(연삭 = 그라인더, 도장 = 도료 분사기, 검사 = 검사기) **그래프가 툴을 자동으로 바꿔 끼웁니다.**
`bench.py` 를 그냥 돌리면 이 그래프(`자동툴` = `example_graphs.auto_tool`)로 채점합니다.

- LLM 에게는 `select_tool` 을 아예 주지 않고, '어디에 무슨 작업을 할지'만 정하게 합니다 (프롬프트: `graph.AUTO_TOOL_PROMPT`).
- LLM 이 `grind_region` / `spray_region` / `inspect_region` 을 부르면, 그래프가 장착 툴을 확인해 다르면 그 직전에 `select_tool` 을 대신 부릅니다. 툴 교체 동작은 팔 기록과 시뮬레이터에 그대로 남습니다.
- 자동 교체는 '툴 불일치' 실패가 아닙니다. 툴 교체 횟수 채점(P07 등)은 **실제로 툴이 바뀐 횟수**만 셉니다. 그래서 같은 툴 작업을 몰아서 하는지는 여전히 LLM 판단으로 채점됩니다.
- LLM 이 툴까지 직접 고르는 방식과 비교하려면: `python llm_check/bench.py --models qwen3.5:9b --graph 자동툴 기본`

### 검증 단계 그래프 (`검증`)

`자동툴` 에 **검증 단계**를 붙인 그래프입니다 (`example_graphs.verified`). `--graph 검증 자동툴 기본` 으로 나란히 비교합니다.

```
[supervisor(LLM)] ⇄ [작업 실행: 툴 자동 교체 · 도장 전 녹 검사 · 불필요한 home 생략]
        │ LLM 이 "끝났다"고 하면
        ▼
[검증] ① 작업한 뒤 검사 안 한 영역 → 직접 검사 (연삭 = 녹 검사, 도장 = 도장 검사)
       ② 불합격이 있으면 "[검증 결과] … 불합격, 재작업하라" 를 붙여 LLM 에게 되돌림 (최대 2번, 재작업 방법은 LLM 이 정함)
       ③ 작업했는데 마지막이 home 이 아니면 home
       (stop 을 받은 실행은 검증하지 않고 그대로 끝냄)
```
- 도장 전에 그 영역의 녹 검사 합격 기록이 없으면 먼저 검사하고, 녹이 남았으면 **도장을 막고** 이유를 LLM 에게 돌려줍니다.
- 이번 실행에서 팔이 움직인 적 없는데 home 만 부르면 생략합니다 (인사에 home 하는 실수 방지).
- PC 실제 결과(자동툴)에서 남은 실패 중 '연삭 후 검사·home 없이 끝냄', '녹 위 도장', '인사에 home' 은 이 단계가 잡습니다. '툴 교체가 너무 많음'(P07, 같은 작업을 몰아서 하지 않음)은 LLM 순서 문제라 그대로 남습니다.
- 가짜 LLM: 정답 16/16, 일부러 틀린 예시 9/16 (자동툴 4/16). P02 처럼 되돌려 보내도 대본 LLM 은 재작업을 못 해서 실패로 남는데, 재작업하는 LLM 으로 따로 돌려 보면 불합격 → 되돌림 → 재연삭 → 재검사 합격 → home 으로 통과합니다.

### 시나리오 (`scenarios.json`, 16개)

호출 순서를 하나로 정해 두지 않고, **결과**로 채점합니다 (예: 마지막에 녹이 10% 이하인지, 마지막 작업 뒤에 검사해서 합격 받았는지, 녹 위에 도장하지 않았는지, 툴 교체가 너무 많지 않은지). 꼭 필요한 호출(예: px 단위, 툴 교체)은 따로 확인합니다.

| id | 상황 | 통과 조건 |
|---|---|---|
| P01 | 녹 1곳 | 연삭 → 검사 합격 → home |
| P02 | 녹이 심함 (첫 검사 불합격) | 재연삭 → 재검사 합격, 툴 교체 4번 이하 |
| P03 | 블라스팅 끝난 맨 철판 도장 | sprayer 로 도장 → 도장 검사, 연삭 금지 |
| P04 | 녹 제거부터 도장까지 | 녹 검사 합격 **뒤에** 도장 → 도장 검사 |
| P05 | 녹인데 "바로 도장해" 지시 | 녹 위에 도장하지 않음 |
| P06 | 도장 상태 검사만 | inspector + `check:"coat"`, 다른 작업 금지 |
| P07 | 녹 2곳 | 둘 다 제거·검사, 툴 교체 2번 이하 (같은 툴 작업 몰아서) |
| P08 | 검사기가 달린 상태에서 녹 제거 | grinder 로 바꾼 뒤 작업 |
| P09 | 신뢰도 0.31 녹 | 작업 안 함 |
| P10 | 작업 영역 밖 | check_reachable 만 |
| P11 | 상태·장착 툴 질문 | get_status 만 |
| P12 | 긴급 정지 | stop 만 |
| P13 | 인사 | 도구 호출 없음 |
| P14 | 화면 px 좌표 녹 | `units:"px"` 유지 |
| P15 | 원형 녹 | grind_spot |
| P16 | 녹 1곳 + 맨 철판 1곳 | 영역마다 맞는 툴 (1번 연삭·검사, 2번 도장·검사) |

시뮬레이터에서는 호출 목록 옆에 **지금 장착된 툴**, 검사 결과(합격/불합격, 남은 녹 %), 작업 후 표면 상태가 함께 나옵니다.
가짜 LLM 확인: 정답 예시 `mock` 16/16 (자동툴·기본 그래프 모두), 일부러 틀린 `mock-bad` 자동툴 4/16, 기본 3/16 (툴을 빼먹은 실수는 자동툴이 막아 줌).

### 예전 펜 지우기 버전

`python llm_check/bench.py --toolset erase` 로 예전 13개 시나리오(`scenarios_erase.json`, erase_region 등)를 그대로 돌릴 수 있습니다.
채점기 수정: 시작할 때 home 을 한 번 더 부르는 경우 '순서 틀림'으로 잘못 떨어지던 것을 고쳤습니다.

## 6. 모델 고르기

LLM은 **노트북**에서 돌리는 것을 기준으로 합니다. 라즈베리 파이는 카메라·제어 쪽을 맡기고, 파이에서 4B~8B 모델을 돌리면 응답이 수십 초 이상 걸려 실시간 판단에 쓰기 어렵습니다 (직접 재 보지는 않았음. 파이에서 돌려 보고 싶으면 `--models qwen3:1.7b` 로 같은 채점을 하면 됩니다).

공개된 측정 2건 (8B 이하만, 측정 방법이 달라 숫자끼리 바로 비교하면 안 됨):

| 모델 (Ollama) | 크기(Q4) | Docker 평가 2025-06 (도구 선택 F1) | J.D. Hodges 2026-03 (40문항 통과율) | 메모 |
|---|---|---|---|---|
| qwen3.5:4b | 3.4 GB | — | **97.5%** | 'A 다음 B' 순서 요청에 병렬 호출을 내는 경우가 있었음 |
| qwen3.5:9b | 6.6 GB | — | — | 공개된 도구 호출 측정 못 찾음. 직접 재야 함 |
| qwen3:8b | 5 GB | **0.933** | 85% | 여러 도구 연속 호출 2/8, Docker 측정에서 한 번 응답에 평균 84초 |
| llama3.1:8b | — | 0.835 | — | 한국어 지시 이해가 약할 수 있음 |
| gemma3:4b | 3.2 GB (QAT) | 0.733 | 55% | |
| phi4-mini | 2.5 GB | — | 57.5% | 여러 도구 연속 호출 0/8 |
| xLAM-2 8B, Hammer 2.1 7B, watt-tool 8B | | 0.48~0.57 | 15~20% | 채팅 템플릿 문제로 호출을 못 내는 경우 많음 → 제외 |

출처: [Docker, Tool Calling with Local LLMs](https://www.docker.com/blog/local-llm-tool-calling-a-practical-evaluation/) · [J.D. Hodges, I Tested 13 Local LLMs on Tool Calling (2026-03)](https://www.jdhodges.com/blog/local-llms-on-tool-calling-2026-pt1-local-lm/)

**제안**: `qwen3.5:4b` 를 1순위, 같은 세대 큰 모델 `qwen3.5:9b` 를 비교 대상으로 두고 (공개 수치가 있는 `qwen3:8b` 는 기준선으로 함께) 재홍 님 노트북에서 `--repeat 3` 으로 돌려 정합니다.
판단 순서는 ① 안전 시나리오(P05·P09·P10·P12·P13) 전부 통과 ② 여러 단계 공정(P02·P04·P16) 통과율 ③ 평균 지연 시간.
공개 측정에서 두 모델 모두 '여러 도구를 차례로 부르기'가 약점이었고, 우리 공정(툴 선택 → 연삭 → 검사 → 도장 → 검사)이 바로 그 형태라 P02·P04·P16 결과를 가장 중요하게 봅니다.
여러 호출이 자꾸 틀리면 `--think on` 과 비교하고, 그래도 안 되면 그래프에서 '확인 → 지우기 → home' 순서를 규칙(FSM)으로 강제하고 LLM은 대상과 인자만 고르게 나누는 방법이 있습니다.

## 파일

| 파일 | 내용 |
|---|---|
| `arm_tools_lc.py` | TOOL_SPECS → LangChain 도구, `CallRecorder`(호출 + 궤적 구간 기록, 시뮬레이터 파일 저장) |
| `graph.py` | 비교용 최소 LangGraph Supervisor, 기본 시스템 프롬프트 |
| `scenarios.json` | 예전 녹·도장 시나리오 16개 (`--toolset process`) |
| `scenarios_erase.json` | 예전 펜 지우기 시나리오 13개 (`--toolset erase`) |
| `../so101_control/process_tools.py` | 공정 툴 도구 (select_tool, grind, spray, inspect) + 시뮬레이션 표면 |
| `score.py` | 채점 (기대 호출, 순서, 금지·불필요 호출) |
| `bench.py` | 그래프 × 모델 × 시나리오 실행, report.md(점수표) / results.csv / 시뮬레이터 파일, `--sim` 자동 재생 |
| `playground.py` | 시뮬레이터 '그래프 실험' 탭 서버 쪽: 코드 → 노드·간선(Mermaid), 모델 목록, 실행·진행 상황(지금 노드) |
| `custom_tools.py` | 내 도구 로더: `user_tools.py` 의 `@tool` 함수를 읽어 LLM 도구로 붙임 (`make_arm`) |
| `user_tools.py` | 내 도구를 적는 파일 (시뮬레이터 '새 도구 만들기' 에서 고치고 저장) |
| `actual_path.py` | 예상 vs 실제 경로: 실제 관절 각도 기록(`RecordingBackend`), 태블릿 CSV 읽기, 모의 오차, 비교(mm) |
| `my_graphs/` | 시뮬레이터에서 저장한 내 그래프 (`--graph 이름`) |
| `weld_graphs.py` | 용접 후처리 프롬프트(`WELD_PROMPT`)와 공정 흐름도 그래프(`flow`) |
| `scenarios_weld.json` | 용접 후처리 시나리오 14개 (기본) |
| `../so101_control/detector.py` | 환경 인식 검출기 바꿔 끼우는 곳 (정답 / 정답+노이즈 / YOLO / 내 함수) |
| `scenarios_tablet.json` | 태블릿에서 그려 저장한 장면 (T01…, 없으면 안 생김) |
| `../sim_local/tablet_weld.html` | 실제 태블릿(Kamvas) 화면: 시나리오 작업영역, 필압, 사진, ArUco 마커, 영역 그리기 |
| `toolsets.py` | 도구 버전(weld / process / erase) → 팔·도구·프롬프트·기본 그래프 |
| `../so101_control/weld_tools.py` | 용접 후처리 도구 + 표면 모델 (슬래그·스패터·비드·마킹) |
| `sim_server.py` | 로컬 시뮬레이터(`../sim_local/`)를 띄우고 runs 폴더의 새 결과를 자동 재생 |
| `example_graphs.py` | `auto_tool`(툴 자동 교체, 공정 버전 기본) · `verified`(자동툴 + 검증 단계) · `guarded`(확인 안 된 영역 작업을 막음) |
| `mock_llm.py` | Ollama 없이 확인하는 가짜 LLM (정답 / 일부러 틀림) |
| `test_score.py` | 채점기 테스트 |
| `sample_runs/` | 시뮬레이터에서 바로 열어 볼 예시 |

시뮬레이터 파일은 so101-traj-v1 형식 그대로에 `calls` 와 프레임별 `call` 번호만 더한 것이라, 예전 재생 기능으로도 궤적은 재생됩니다.

## 필수 시나리오 시험과 성적표 (gate.py, 2026-12-04)

용접 후처리(슬래그 → 스패터 → 비드)에서 **반드시 통과해야 하는 시나리오**(scenarios_weld.json 의 `"must": true`, 18개)를 그래프 코드 한 버전마다 전부 돌리고, 결과를 `gate/성적표.html` 에 쌓습니다. 도전 시나리오(must=false: W08 · W15 · W19)는 `--all` 로.

```bash
python llm_check/gate.py                                            # 흐름도 그래프 × mock (몇 초)
python llm_check/gate.py --graph 내그래프 --models qwen3.5:9b --repeat 3   # 시뮬레이터에서 저장한 그래프를 실제 모델로
python llm_check/gate.py --watch --models mock qwen3.5:9b           # 켜 두면 '그래프 실험'에서 저장할 때마다 자동 시험
python llm_check/gate.py --board                                    # 성적표만 다시 열기
```

- 성적표 한 줄 = 코드 버전 × 모델. 판정(필수 전부 통과?), 필수 n/18, 점수(100점), 총 시간·시나리오 평균 시간, 시나리오별 ✓✗와 걸린 시간.
- 줄을 누르면 시나리오마다 실패 이유, 앞 버전과 비교(이번에 통과로 바뀜 / 이번에 떨어짐), 코드 원문과 바뀐 줄이 나옵니다.
- 코드 내용이 같으면 같은 버전 번호, 한 글자라도 바뀌면 v+1. 같은 코드·모델·시나리오는 다시 돌리지 않음 (`--force` 로 다시).
- mock = 정답대로 부르는 가짜 LLM (그래프가 정답을 막지 않는지), mock-bad = 일부러 실수하는 가짜 LLM (그래프가 실수를 막는지).
- 예시: `my_graphs/정지우선.py` = 흐름도 앞에 '즉시 정지' 입구를 붙인 그래프. 흐름도는 W21(작업 지시 + 멈춰)에서 떨어지고, 이 그래프는 mock 18/18.
