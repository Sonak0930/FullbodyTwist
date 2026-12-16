# llm_graph: LangGraph(로컬 LLM) 그래프 실험 (2026-12-16 보관)

로컬 LLM(qwen3 등)이 LangGraph 그래프를 거쳐 팔 도구(그라인더 고르기, 선 긋기 …)를 제대로 부르는지
시나리오별로 **채점**하고 시뮬레이터에서 **재생**하던 실험. 지금 수퍼바이저(`backend/supervisor`)는 규칙 기반 판단을 써서 쓰지 않는다.
"왜 규칙 기반으로 갔는지"의 근거 기록이라 지우지 않고 보관한다.

| 폴더 | 내용 |
|---|---|
| `llm_check/` | `bench.py`(그래프×모델 채점) · `gate.py`/`gate_api.py`/`gate_board.html`(필수 시나리오 시험·성적표) · `playground.py`(시뮬레이터 '그래프 실험' 탭) · `graph.py`/`example_graphs.py`/`weld_graphs.py`/`my_graphs/`(그래프) · `toolsets.py`/`arm_tools_lc.py`/`custom_tools.py`/`user_tools.py`(LLM 도구) · `score.py`/`test_score.py`(채점) · `mock_llm.py` · `real_run.py`(LLM 그래프로 실물 실행) · `scenarios.json`/`scenarios_erase.json` · 원래 `README.md` · `requirements.txt`(langgraph …) |
| `tutorial_robot/` | LLM 도구로 실물 팔을 돌리는 튜토리얼 |
| `gate/` | 필수 시험 결과(성적표, 그래프 버전별 코드) |

원래 위치는 `Sim-to-Real/llm_check/`, `Sim-to-Real/tutorial_robot/`, `Sim-to-Real/gate/`.
보관하면서 그대로는 실행되지 않는다 (import 경로가 옛 위치 기준). 다시 쓰려면 원래 자리로 옮기면 된다.

함께 바뀐 것
- 태블릿·외판 칸 장면 상태(`/api/tablet_state` · `/api/tablet_scene` · `/api/hull_*`)는 `playground.py` 에서 떼어 `Sim-to-Real/llm_check/tablet_scene.py` 로 옮김.
  LLM 도구(`custom_tools.make_arm`) 대신 같은 팔(`so101_control.weld_tools.WeldArmTools`)을 직접 만들고, 옮기기 전후 결과가 같은지 시나리오 22개로 확인.
- 개발 시뮬레이터(`sim_server.py`)에서 그래프·필수 시험 API를 뺌 (부르면 410 과 안내 문구). 시뮬레이터 화면의 '그래프 실험'·'필수 시험' 탭은 동작하지 않는다.
- `Sim-to-Real/llm_check/scenarios_weld.json`(태블릿 장면 재료)과 `scenarios_tablet.json`(태블릿에서 그린 장면)은 Sim-to-Real 에 그대로 둠.
