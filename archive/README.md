# archive

지금은 쓰지 않지만 기록으로 남겨 두는 폴더와 파일. 옮길 때는 `git mv`를 써서 파일 기록이 이어지게 한다.

| 항목 | 내용 | 옮긴 날 | 이유 |
|---|---|---|---|
| `workflow-diagram/` | 선박 보호도장 작업 흐름도(Mermaid)와 근거 자료 (논문 2.2.2절) | 2026-12-14 | 흐름도를 Claude 아티팩트에서 관리하게 되어 이 폴더는 더 이상 고치지 않음 |
| `simulator(ballast tank)/` | 밸러스트 탱크 도장 시뮬레이터 (기존 `simulator/`와 다른 버전) | 2026-12-14 | 더 이상 쓰지 않음. `label_tex.py`의 가중치 경로를 `pipeline/weights/roboflow_v3.pt`로 고침 |
| `study model(weld defect only)/` | 용접 결함 3종 Roboflow 검토 모델 (데이터·스크립트·가중치) | 2026-12-14 | 학습·라벨은 `pipeline/`으로 넘어감. 아직 쓰는 가중치 `roboflow_v3.pt`는 `pipeline/weights/`로 복사했고, `pipeline/core/common.py`·`pipeline/exp_fixed_valid.py`·`supervisor/README.md` 경로를 고침 |
| `coating-env-check/` | 도장 환경 판정 시뮬레이터 (흐름도 D0, PSPC 습도·이슬점 기준) | 2026-12-14 | 기획서 핵심 목표가 아닌 보완 기능이라 더 이상 고치지 않음 |
| `brushset_test/` | 표면처리 시뮬레이터 최신판 (PBR 높이장, 공구·탈지·자동 데모, `시뮬레이터.bat`으로 실행) | 2026-12-14 | `dashboard_mingyu`의 표면 작업 시뮬레이션으로 대체 |
| `surface-prep-sim/` | 위 시뮬레이터의 옛 버전 (텍스처 jpg가 없어 그대로는 실행 안 됨) | 2026-12-14 | `brushset_test`로 대체됨 |
| `erection_weld_images/` | 선체 참고 사진 9장(일부 비상업 라이선스, README에 출처) + ambientCG PBR 금속·녹 텍스처 | 2026-12-14 | 이 텍스처를 쓰던 `brushset_test`·`surface-prep-sim`을 함께 보관 |
| `dashboard_web/` | React + Three.js 3D 관제 대시보드 (첫 버전) | 2026-12-14 | `dashboard_mingyu`로 대체. 슈퍼바이저 `--render`도 `dashboard_mingyu/render.html`(개발 서버 5174)로 옮김 |
| `simulator/` | SO-101 2차 표면처리 시뮬레이터 첫 버전 (3D 팔·태블릿 작업면, 로컬 LLM 채점) | 2026-12-14 | `Sim-to-Real/`이 같은 구성(so101_control, sim_local, llm_check 등)의 최신판이라 대체됨 |
| `hello.txt` | 저장소 연결 확인용 빈 파일 | 2026-12-14 | 쓰지 않음 |
| `llm_graph/` | LangGraph(로컬 LLM) 그래프 실험: 채점(`bench`)·필수 시험(`gate`)·그래프 실험 탭(`playground`)·LLM 실물 실행(`real_run`)·튜토리얼 | 2026-12-16 | 수퍼바이저가 규칙 기반 판단을 써서 쓰지 않음. 태블릿 장면 상태는 `Sim-to-Real/llm_check/tablet_scene.py`로 떼어 남김 (자세한 건 `llm_graph/README.md`) |

옮길 때 이 경로를 가리키던 링크도 함께 고쳤다: `docs/presentation.html` (당시 `Report/`), `archive/coating-env-check/README.md`, `archive/study model(weld defect only)/README.md`.
