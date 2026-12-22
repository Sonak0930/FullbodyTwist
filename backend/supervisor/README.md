# Supervisor · 작업 판단·제어

시스템 구성도의 SUPERVISOR 박스를 코드로 옮긴 것이다.
판단 기준은 「보호도장 작업 흐름도」의 ① 표면처리 → ② 청소 → ③ 도장 → ④ 검사 전체를 따른다 (근거: IMO MSC.215(82) PSPC, ABS 2017).
① B1~B5는 탐지 결과로 판단하고, 블라스팅 검사(Q1)와 ②·③·④는 실측 장비가 없어 작업 검사 노드의 **모의 계측값**(`nodes/inspection/node.py`의 `Gauge`)으로 판단한다.

현재 구현 범위: **객체 탐지 → 작업 판단 → 환경 조건 → 작업 경로 설정**.
로봇암 제어는 `backend/supervisor/nodes/control/robot/so101_control`(SO-101 IK·궤적·실행, 원래 팀원의 Sim-to-Real 코드)에 연결했다(`--arm sim`). 작업 검사는 같은 탐지 모델로 재인식한다.

## 실행

저장소 루트에서:

```powershell
python -m backend.supervisor.run backend\supervisor\nodes\detection\training\data\ref_human\images\deck_02.png
```

| 옵션 | 뜻 | 기본값 |
|---|---|---|
| `--tile` | 작업 칸(구역) ID. 예: `S-c40-r03` | 자동으로 찾음 (아래) |
| `--tiles` | 칸 목록 JSON | `Sim-to-Real/sim_local/hull/kcs_tiles.json` |
| `--no-tiles` | 칸 목록 확인 끄기 (ID만 사용) | 끔 |
| `--depth` | 깊이 지도 파일 (16비트 PNG, mm). 실제 카메라 깊이를 쓸 때 | 없음 → 시뮬레이션 깊이 |
| `--no-sim-depth` | 시뮬레이션 깊이 끄기 (깊이 없이 실행) | 켬 |
| `--conf` | 모델 박스 최소 신뢰도 | 0.25 |
| `--no-rules` | 규칙 기반 박스(spatter 블랍·색 분할) 끄기 | 켬 |
| `--temp`, `--humidity` | 온습도를 이 값으로 고정 (°C, %RH). 하나만 주면 나머지는 22 / 55 | 없음 → 장치 센서 값 |
| `--env-at` | 장치 센서의 기준 시각 고정 (예 `2026-12-14T13`). 가짜 센서는 기상청 거제(294) 2025년 데이터에서 같은 월·일·시 값을 냄 (08~17시만 있어 그 밖은 가까운 끝 시각) | 지금 시각 |
| `--arm` | `stub` 기록만 / `sim` 가상 SO-101 / `real` 실물 SO-101 | stub |
| `--port` | 실물 SO-101 포트 (`--arm real`일 때, 예 `COM5`) | 없음 |
| `--arm-speed` | 공구를 누른 채 긋는 속도 (mm/s) | 20 |
| `--fail` | 로봇이 실패한 것으로 흉내낼 작업 id (쉼표 구분) | 없음 |
| `--max-attempts` | 한 단계 최대 작업 횟수. 넘으면 일시 중단 후 관리자 확인 요청 | 5 |
| `--pass-pct` | 남은 결함 비율(%)이 이 값 이하면 done | 10 |
| `--render` | 작업 후 영상을 대시보드 공구 렌더러로 그림 (아래 '작업 후 영상 렌더'). `frontend` 개발 서버 필요 | 끔 (주변 색 메우기) |
| `--render-url` | 렌더 페이지 주소 | `http://localhost:5174/render.html` |
| `--render-show` | 헤드리스로 띄우지 않고, 출력된 주소를 직접 브라우저로 열어 렌더 과정을 봄 | 끔 |

### 탐지 방식 (`--detect`)

객체 탐지 노드(`nodes/detection/node.py` `DetectionNode`)는 탐지 방식 세 가지를 한곳에 갖고 있다. 대시보드 **탐지** 선택도 같은 모드를 부른다 (아래 '대시보드에서 칸 탐지').

| `--detect` | 대시보드 | 내용 |
|---|---|---|
| `labels` | 탐지: 정답 | 칸 정답 라벨(`<칸>_labels.json`)을 그대로 탐지 결과로. 사진은 안 본다. 작업한 대상은 다음 재인식에서 빠진다. 칸 ID가 필요 |
| `base` | 탐지: YOLO (기본) | 다운받은 YOLO-World(`backend/supervisor/nodes/detection/weights/yolov8s-worldv2.pt`)에 결함 7종 이름만 글자로 알려 주고 탐지 |
| `finetune` (기본값) | 탐지: YOLO (파인튜닝) | 같은 YOLO-World를 셀 라벨로 학습한 가중치 중 최신 (`backend/supervisor/nodes/detection/training/runs/tiles_*/best.pt` 중 시작 가중치가 world인 것) |

```powershell
.venv_yolo\Scripts\python.exe -m backend.supervisor.run frontend\public\assets\rendered_tiles\P\P-c25-r03_tab.jpg --tile P-c25-r03 --detect labels
```

다른 가중치는 `--weights`로 경로를 직접 준다 (주면 `--detect` 무시). 예: 예전 검토 모델 `backend/supervisor/nodes/detection/weights/roboflow_v3.pt`(생성 이미지 117장, 5종 순서).
실행 기록 첫 줄 `detector`에 어떤 방식·가중치로 탐지했는지 남는다.

**클래스 순서 주의:** 탐지 노드는 모델의 클래스 번호를 `excess_weld, slag, spatter, damaged_primer, rust` 순서로 읽는다(이름 확인 없음). Roboflow YOLO export는 보통 알파벳순이라 그대로 쓰면 에러 없이 클래스가 뒤바뀐다. 쓰기 전에 순서를 확인한다:

```powershell
python -c "from ultralytics import YOLO; print(YOLO(r'D:\경로\best.pt').names)"
```

테스트 이미지 `backend/supervisor/nodes/detection/training/data/ref_human/images/`는 git에 없다. 팀원이 공유한 `ref_human.zip`의 `images/`를 그 자리에 푼다.

### 작업 칸(구역) ID

외판은 작업 칸으로 나뉘어 있고, 슈퍼바이저의 모든 반복 작업은 **칸마다 독립적으로** 돈다.
칸 ID는 「작업 환경 시뮬레이터」 아티팩트의 번호를 그대로 쓴다: `<현>-c<열>-r<행>`.

| 부분 | 뜻 | 예 (`S-c40-r03`) |
|---|---|---|
| 현 | `S` 우현 / `P` 좌현 | 우현 |
| `c` 열 | 선미→선수 방향 칸 번호 (칸 폭 2.97 m) | 40번째 열 |
| `r` 행 | 갑판 끝에서 아래로 칸 번호 (칸 높이 2.10 m) | 갑판 끝에서 3번째 행 |

칸 ID는 다음 순서로 찾는다.
1. `--tile S-c40-r03`으로 직접 지정
2. 이미지 옆에 같은 이름의 태블릿 장면 JSON이 있으면(`hull_S-c40-r03.png` + `hull_S-c40-r03.json`, 형식 `hull-tile-v1`) 그 안의 `tile` 정보(블록, 위치, 접근 분류 등)를 통째로 가져온다
3. 파일 이름에 `S-c40-r03` 꼴이 있으면 그것을 쓴다

셋 다 없으면 `output/_no_tile/`에 저장한다.

**칸 목록:** 외판 구획은 이미 나뉘어 있다고 보고, 나뉜 칸 목록 JSON만 입력으로 쓴다(구획을 나누는 코드는 이 프로젝트 범위 밖). 기본은 KCS 선박의 `Sim-to-Real/sim_local/hull/kcs_tiles.json`(좌우 2,316칸)이다.
- 목록에 없는 칸 ID면 에러를 낸다.
- 칸 ID만 있어도 목록에서 `block`(블록-층, 예 `C03-U`), `x_m`(선미수선에서 길이 위치), `girth_m`(갑판 끝에서 둘레 위치), `z_m`(중심 높이), `reach`(접근 분류: side / flare-up / bilge / bottom), `flat_dev_m`(곡면 편차), `butt`·`seam`(지나는 블록 이음)을 가져와 `result.json`의 `tile`에 넣는다.
- 다른 선박은 같은 형식의 칸 목록을 `--tiles`로 준다. 목록 파일이 없으면 확인 없이 ID만 쓴다.

## 결과 (`output/<칸ID>/<시각>/`)

같은 칸을 여러 번 돌리면 같은 칸 폴더 아래에 시각 폴더가 쌓인다. 같은 이름이 있으면 `_2`, `_3`을 붙여 덮어쓰지 않는다.

```
output/
├── S-c40-r03/                 칸 하나 = 폴더 하나
│   ├── runs.jsonl             이 칸의 실행 이력 (한 줄 = 한 번 실행: 시각, 상태 done/paused/blocked, 단계별 결과)
│   ├── 20261210_153000/       한 번 실행한 결과 (아래 구조)
│   └── 20261210_160512/
└── _no_tile/                  칸 ID를 모르는 이미지 (폴더 이름 <시각>_<이미지이름>)
```

한 번 실행한 결과 폴더:

```
20261210_153000/
├── result.json        칸 정보(tile), 첫 탐지 결과, 단계별 요약, 작업 목록, 환경 값, 시간순 이벤트 로그
├── paths.json         모든 회차의 경로점
├── before.jpg         작업 전 영상
├── after.jpg          마지막 작업 후(흉내) 영상
├── annotated.jpg      작업 대상 박스 (굵은 선 = 실패)
├── path.jpg           단계별 색 경로 (블라스팅 제외). 회색 가는 선은 공구를 띄운 이동
├── depth.png          깊이 지도 (16비트, 픽셀값 = mm). 아래 '시뮬레이션 깊이'
├── depth_view.jpg     깊이 지도 보기용 (가까움 = 밝음, 범위 mm 표시)
├── 1_slag_round1/         <단계>_round<회차>: 회차마다 하나
│   ├── before.jpg     이 회차 작업 전
│   ├── path.jpg       이 회차 경로
│   ├── paths.json     이 회차 경로점
│   ├── after.jpg      이 회차 작업 후
│   └── inspect.json   합격 여부, 남은 결함 박스 목록
├── 1_slag_round2/         재작업 회차
└── ...
```

`result.json`의 `stages`에는 단계마다 `result`(skip / done / paused / blocked), `rounds`(돈 회차 수), `initial`(처음 결함 수), `remaining`(마지막 검사에서 남은 수), `remaining_pct`(남은 비율 %)가 들어 있다.

| result | 뜻 |
|---|---|
| skip | 처음부터 대상 결함이 없어 작업하지 않음 |
| done | 재검사에서 남은 비율(남은 수/처음 수)이 `--pass-pct`(기본 10%) 이하 → 다음 단계. 남은 게 있으면 `done (2/197 남음, 1.0%)`처럼 표시 |
| paused (남음/처음, %) | `--max-attempts`(기본 5)회 작업해도 비율이 기준 초과 → **일시 중단**, 관리자 확인 요청. 이후 단계는 진행하지 않음. 예: `paused (2/2 남음, 100.0%)` |

판정은 **남은 비율만** 본다. 모든 단계에 같은 기준(`pass_pct`)을 쓴다. 처음 결함 수가 적은 단계(예: 비드 2개)는 1개만 남아도 50%라 paused가 되기 쉽다.
| blocked | 환경 조건 미달로 대기, 이후 단계 진행 안 함 |

판정 흐름: 작업 → 재검사 → 남은 비율 ≤ `pass_pct`면 done → 다음 단계. 아니면 남은 결함만 다시 작업, `max_attempts`회까지. 그래도 안 되면 paused.

### 관리자 확인 요청 (`review_request.json`)

일시 중단되면 결과 폴더에 `review_request.json`을 남긴다.

```json
{"stage": "B3_bead", "flow_id": "B3", "rounds": 5, "initial": 2, "remaining_count": 2, "remaining_pct": 100.0,
 "pass_pct": 10.0, "last_round_dir": "3_bead_round5",
 "reason": "5회 작업 후에도 남은 비율 100.0% > 기준 10.0%",
 "options": ["retry", "accept", "abort"], "status": "pending"}
```

- `last_round_dir` 폴더의 `after.jpg`, `inspect.json`으로 남은 결함을 확인한다.
- `options`: retry(재작업) / accept(통과 처리 후 다음 단계) / abort(작업 종료).
- 알림 연동은 `Supervisor(on_review=함수)` 자리에 붙인다(대시보드·API). 지금은 파일과 로그만 남긴다.
- `tile_id`로 어느 칸에서 멈췄는지 알 수 있다.
- 관리자 응답을 받아 이어서 진행(재개)하는 기능은 아직 없다.

경로점은 `(x, y, tool_on)` (이미지 정규화 좌표). `paths.json`과 이벤트 로그의 각 항목에는 `stage`, `flow_id`(흐름도 번호), `round`(회차)가 들어 있다. `paths.json`에는 `action`(작업)과 `targets`(대상 결함 id)도 있다.
맨 위 `paths.json`의 `round`는 마지막 회차 값으로 덮일 수 있어서, 회차별로 볼 때는 회차 폴더의 `paths.json`을 쓴다 (웹 재생도 회차 폴더를 읽음).

## 파일 구성

다이어그램의 박스 하나를 파일 하나로 나눴다. 담당자가 자기 노드 파일만 바꾸면 되도록 하기 위해서다.

**뼈대**

| 파일 | 역할 |
|---|---|
| `schema.py` | 노드끼리 주고받는 데이터 형식 (`Detection`, `Task`, `PlannedTask`, `RunLog` 등) |
| `contract.json`, `contract.py` | 웹(`frontend`)과 같이 쓰는 계약: 공구·단계·작업·결함 종류 이름 대응표. `python -m backend.supervisor.contract`로 코드와 맞는지 점검 (아래 '웹과의 계약') |
| `supervisor.py` | 흐름도 10단계(① 6단계 + ② 2 + ③ 1 + ④ 1)를 순서대로 돌리는 메인 루프, 결과 저장 |
| `run.py` | 실행 진입점 (명령줄 옵션) |
| `render_bridge.py` | 작업 후 영상 렌더 연동 (`--render`): 공구 경로를 대시보드 `render.html`에 넘기고 그린 영상을 받음 |
| `depth.py` | 시뮬레이션 깊이 지도: 칸 목록의 3D 곡면·카메라로 픽셀별 깊이(mm) 계산, `depth.png` 저장 |
| `__init__.py`, `nodes/__init__.py` | 빈 파일. 폴더를 파이썬 패키지로 인식시키는 표시 |

**노드 (`nodes/`, 다이어그램 박스와 1:1)**

| 파일 | 다이어그램 박스 | 역할 | 상태 |
|---|---|---|---|
| `detection.py` (`DetectionNode`) | 객체 탐지 | 탐지 방식 3가지(`labels` 정답 / `base` YOLO-World 그대로 / `finetune` 셀 라벨로 학습)를 한곳에. YOLO는 `backend/supervisor/nodes/detection/training/core/autolabel.label_image()`로 돌려 `Detection` 목록으로 표준화 | 동작 |
| `decision.py` (`DecisionNode`) | 작업 판단 노드 | 흐름도 판단 노드 규칙. 결함·측정값 → 공구·경로 종류 결정 | 동작 |
| `gate.py` (`GateNode`) | 환경 조건 노드 (Gate) | 습도·이슬점으로 블라스팅·도장 허가/대기 | 동작 (센서 값은 `device/env_sensor` 가짜 센서: 기상청 거제 작년 같은 날·시각 날씨) |
| `planning.py` (`PlanningNode`) | 작업 경로 설정 | 작업별 경로 생성(웹 시연과 같은 규칙), 작업 순서 결정 | 동작 |
| `joints.py` | (작업 경로 설정의 일부) | 판 사진에서 이음부 띠·땜질 사각형 찾기 (블라스팅·분진·스프레이 범위). 웹 `JointBands.ts`를 옮김 | 동작 (렌더 그림 색 기준) |
| `control.py` (`ControlNode`) | 로봇암 제어 (Control) | planning.py 경로를 SO-101 동작으로 바꿔 실행 | 가상 팔로 확인, 실물 미확인 |
| `inspection.py` (`InspectionNode`, `Gauge`) | 작업 검사 | ① B1~B5: 작업 후 재인식해 같은 단계 대상이 남았는지 판정. Q1·②·③·④: `Gauge`가 청정도·조도·분진·염분·유분·도막 두께·도장 결함을 상태로 들고 작업 효과를 반영해 판정 | 재인식 동작 (작업 후 영상은 흉내), 계측은 모의 |

`output/`은 실행 결과가 쌓이는 폴더다.

## 처리 흐름

```
탐지(첫 인식)
  └─ ① B1_slag → B2_spatter → B3_bead → B4_edge → B5_primer_rust → B6_blast(+Q1)
     ② C1_dust → C2_oil_salt   ③ D1_coat   ④ E4_judge
       각 노드:  대상 있음? ─ 없음 → 다음 노드
                    │ 있음
                    ▼
                 환경 게이트 (needs_env 작업만) ─ 미달 → 대기(blocked), 멈춤
                    ▼
                 경로 설정 → 로봇 → 재인식·검사 ─ 남음 → 같은 노드 재작업 (max_attempts까지)
                                               └ 없음 → 다음 노드
```

6_blast부터는 "대상 있음?"과 "재인식·검사"가 모의 측정값으로 바뀐다 (작업하면 측정값이 바뀌고, 기준을 맞출 때까지 같은 노드 반복).
`D1_coat`는 한 회차가 한 층이고, 층 사이에 `cure` 이벤트(경화 대기, 기록만)를 남긴다.

## 작업 판단 규칙 (`decision.py`)

단계 id는 `순서_대상` 형식이다. 흐름도 노드 번호(B1~B6)는 `flow_id`로만 기록해 보고서의 흐름도와 대응시킨다.

| 단계 id | 흐름도 | 대상 클래스 | 작업 | 공구 | 경로 |
|---|---|---|---|---|---|
| `B1_slag` | B1 | slag | 슬래그 치핑·박리 | 치핑 해머 | 면 (덩어리마다 1건) |
| `B2_spatter` | B2 | spatter | 스패터 긁기·국소 연삭 | 스크레이퍼·그라인더 | 점 (모든 점을 1건으로 묶어 순회) |
| `B3_bead` | B3 | excess_weld | 비드 돌출부 연삭 | 디스크 그라인더 | 면 (비드마다 1건, 솟은 부분 전체) |
| `B4_edge` | B4 | — | 모서리 라운딩 | — | 인식 클래스가 없어 건너뜀 |
| `B5_primer_rust` | B5 | damaged_primer, rust | 국부 전처리 | 파워 브러시 / 디스크 샌더 | 선 / 면 |
| `B6_blast` | BE→B6→Q1 | 전체 면 | 블라스팅·조도 형성, 청정도·조도 미달이면 재블라스팅 | 블라스팅 노즐 | 면, 작업 영역 전체 (환경 게이트) |
| `C1_dust` | C1 | 측정: 분진 | 연마재·분진 제거 | 진공 노즐 (에어 블로) | 면, 작업 영역 전체 위→아래 |
| `C2_oil_salt` | C2 | 측정: 유분·염분 | 유분: 용제 와이핑 / 염분: 담수 세척 | 와이퍼 / 담수 분사 | 면, 유분은 오염 영역만, 염분은 전체 |
| `D1_coat` | D0→D1 | 측정: 남은 층 | 한 층 = 스트라이프 코팅 → 스프레이 도장 | 붓 / 에어리스 스프레이 | 선(용접부: 처음 인식한 비드·슬래그를 겹치는 것끼리 묶어 1줄) / 면 전체 (환경 게이트) |
| `E4_judge` | E1~E4→E5 | 측정: 표면·도막 두께·결함 | 미달 영역 국소 연마 → 터치업 | 터치업 붓 | 두께 미달 칸: 면, 핀홀: 점 |

`B5_primer_rust` 공구 선택: 손상 프라이머이거나, 비드·슬래그 박스 근처(`HAZ_MARGIN`)이거나, 띠 모양(가로세로 비 ≥ `BAND_ASPECT`=3)이면 열영향부·번스루로 보고 **파워 브러시**. 그 밖의 평판부 녹은 **디스크 샌더**.

## 모의 계측 (`inspection.py`의 `Gauge`)

흐름도의 실측 판정은 이 연구에서 재지 않으므로(흐름도 설명 (5)절), 측정값을 상태로 들고 있다가 작업하면 그 효과만큼 바꾼다.
실제 계측 장비를 붙일 때는 `check()`가 읽는 값만 센서 값으로 바꾸면 된다.

| 흐름도 | 측정값 | 기준 (`LIMITS`) | 작업 효과 (기본값 `DEFAULTS`) |
|---|---|---|---|
| Q1 | 청정도, 조도 | Sa 2.5 이상, 30–75 μm | 블라스팅 → Sa 2.5, 55 μm (`blast_fail`회까지는 Sa 2.0) |
| C1 | 분진량 등급 | ≤ 1 | 블라스팅 직후 3, 진공·에어 블로 1회에 −2 |
| C2 | 염분, 유분 | NaCl ≤ 50 mg/m², 유분 없음 | 처음 염분 80, 담수 세척 1회에 × 0.4. 유분 영역 `oil`개(기본 0), 와이핑하면 사라짐 |
| D1 | 도장 층 수 | 스트라이프·스프레이 각 2회 | 회차마다 1층 |
| E1 | 미도장부·유분·분진 | 없음 | 두께가 NDFT의 절반 미만인 측정점 = 미도장부 |
| E2 | 도막 두께 (격자 6 × 4 = 24점) | 90/10 규칙: 90% 이상 ≥ NDFT 320 μm, 전부 ≥ 288 μm | 스프레이 1층에 점마다 N(170, 30) μm, 터치업 +170 μm |
| E3 | 도장 결함 | 핀홀 없음 | 마지막 층 뒤 핀홀 2개, 터치업하면 사라짐 |

값은 기본값 ← 칸 정보의 `measure` 항목(있으면) ← `--measure k=v` 순으로 덮어쓴다. 난수는 `seed`(기본 0)로 고정된다.
예: `--measure blast_fail=1,oil=1,salt=300,spray_dft=130,pinholes=3` 이면 재블라스팅 1회, 유분 와이핑 + 세척 2회, 터치업 2회차까지 돈다.
`result.json`의 단계 요약과 회차 `inspect.json`에 `measure`(측정값과 미달 이유)가 남는다.

## 환경 조건 (`gate.py`)

PSPC 기준: 상대습도 ≤ 85%, 강판 표면온도 ≥ 이슬점 + 3°C (기온 5~40°C도 확인).
KY-015에는 표면온도가 없어 기온으로 대신한다. 지금은 `DeviceSensor`가 `device/env_sensor`(가짜 KY-015: 기상청 거제 294 관측소 2025년 같은 월·일·시 값)를 읽는다. `--temp`/`--humidity`를 주면 `StubSensor` 고정값. MQTT 연동 시 `read()`만 구현한 센서 클래스로 바꾼다.

## 로봇암 제어 (`control.py`)

경로는 `planning.py`가 짜고, `control.py`는 그 경로를 로봇 동작으로 바꾸기만 한다(경로를 새로 짜지 않음).

1. 좌표 변환: 이미지 정규화 좌표 `x × 300`, `y × 200` → 태블릿 작업 영역 mm. 헤드 카메라 화면(외판 3.0 × 2.0 m)을 1:10으로 깐 영역이다.
2. 획 나누기: `tool_on=True`로 이어진 점들 = 획 하나(공구를 누르고 긋기), `tool_on=False` = 공구를 든 이동.
3. 공구 교체: 단계가 바뀌면 SO-101 목업 툴 칸을 펜으로 눌러 바꾼다(`select_tool`).
4. 실행: `so101_control.ArmController.draw(획들)` → 전체 IK 계획 → 문제없을 때만 움직임 → 백엔드(가상 / LeRobot).

| 우리 공구 | SO-101 목업 툴 칸 | 비고 |
|---|---|---|
| chipping_hammer | needle_scaler | 목업은 니들 스케일러 |
| scraper_grinder | scraper | |
| disc_grinder | disc_grinder | |
| power_brush, disc_sander | disc_grinder | 목업에 칸이 없어 디스크 그라인더로 대신 |
| blast_nozzle | 없음 | 실행 생략(`skipped`), 블라스팅은 목업 범위 밖 |

- 도달 불가·작업 영역 밖이면 팔을 움직이지 않고 `ok=False`로 돌려준다(팀원 코드 동작).
- `result.json`의 `robot`: 팔 종류, 백엔드, 총 작업 시간(초), 작업별 기록(획 수, 그은 길이 mm, 시간, 오류).
- `--arm sim`의 시간은 가상 팔이 실제로 걸릴 시간이다(계산만 하고 기다리지 않음). 예: deck_02 한 칸 약 1,250초, 그중 스패터 197개가 약 816초.
- `--arm real`은 `Sim-to-Real/joint_map.json`, `tablet_pose.json`(calibrate.py 결과)을 읽는다. 실물로는 아직 돌려 보지 않았다. 팀원 `real_run.py`에 있는 시작 전 확인·키 정지는 아직 붙이지 않았다.

## 작업 경로 (`planning.py`)

경로점은 `(x, y, tool_on)`, 좌표는 이미지 기준 0~1. `tool_on=True`로 이어진 점들 = 획 하나(공구를 누른 채 긋기), `False` = 공구를 든 이동.
모양과 간격은 태블릿 작업 영역 mm(300 × 200, 외판 1:10) 기준으로 계산한다. 점 하나는 (든 채 이동 → 누름 → 듦), 선은 (첫 점까지 든 채 → 누른 채 끝까지 → 듦).

**경로 규칙은 웹 시연(`frontend`)과 같다** (2026-12-14 결정: 웹에서 돌려 보고 다듬은 규칙을 기준으로).
`tests/test_web_paths.py`가 같은 판에서 두 쪽 경로점이 같은지 확인한다.

| 작업 | 흐름도 | 경로 | 주요 값 |
|---|---|---|---|
| `solvent_wipe` | B0·C2 | 기름 상자를 긴 축 방향 줄로 밀어 닦기 (12 mm 간격, 양 끝 8 mm 더) | |
| `chip_slag` | B1 | 슬래그 상자를 니들 반지름 r로 빠짐없이 덮는 지그재그 (긴 축 방향, 줄 간격 1.5r). 상자가 공구 안에 들면 점 | `TOOL_R_MM` 치핑 해머 2.0 |
| `remove_spatter` | B2 | 스패터 가운데를 5 mm 안끼리 묶어 묶음마다 점 한 번, 가까운 순 (그라인더가 닿는 반지름 6 mm 안이어야 묶음이 다 떨어짐) | `spatter_cluster` |
| `grind_bead` | B3 | 상자 긴 축 가운데 선을 한 번 왕복 (양 끝 2 mm 안쪽). 긴 변 7.5 mm 이하면 점 | `bead_point` |
| `brush_prep`·`sand_rust` | B5 | 녹 상자(+2 mm)를 가로줄 6 mm 간격 지그재그 | `rust_pitch` |
| `blast` | B6 | 이음부 사각형을 6 mm 간격 래스터 (긴 축 방향, 첫 줄·끝 줄이 가장자리) | `blast_pitch` |
| `vacuum_blow`·`water_wash` | C1·C2 | 이음부 사각형을 12 mm 간격 래스터 | `vacuum_pitch` |
| `stripe_coat` | D1 | 용접부 상자 긴 축 가운데 선을 갔다가 반대로 | |
| `spray_coat` | D1 | 이음부 사각형에서 테두리 2 mm를 뺀 안쪽을 10 mm 간격 래스터 2층 (둘째 층은 반 칸 엇갈림, 줄 최소 24 mm) | `spray_pitch` |
| `touch_up` | E4 | 상자를 터치업 붓 반지름으로 덮기, 핀홀은 점 | `TOOL_R_MM` 1.5 |

작업의 `path_type`은 실제 만든 모양으로 바뀐다 (예: 작은 슬래그 → `point`, 블라스팅 래스터 → `line`).
공구 폭 `TOOL_W_MM`(실제 ÷ 10 추정값)은 지금은 계약 점검(`contract.py`)에만 쓴다.

**이음부 사각형 (`joints.py`)**: 대상 결함이 없는 작업(블라스팅·분진·세척·스프레이)은 판 전체가 아니라 이음부(도장이 벗겨진 용접 띠)만 한다.
판 사진을 2 mm 칸으로 나눠 색으로 도막(빨강·남색) / 흰 경계 / 맨 강판을 가리고, 60% 넘게 이음부인 줄·열이 8 mm 이상 이어지면 띠로 본다
(띠 안에 맨 강판 12% 이상, 가로 띠 40 mm·세로 띠 30 mm 이상, 판 끝 4 mm 안이면 판 끝까지, 가로·세로 띠는 이어 붙임). 띠 밖 맨 강판 덩어리는 작은 땜질 사각형.
수퍼바이저가 처음 사진으로 한 번 찾아 `PlanningNode.joints`에 넣는다. 못 찾으면 작업 영역 전체.
색 기준은 렌더한 판 그림에 맞춘 값이라 **실제 카메라 사진에서는 맞지 않을 수 있다** → 나중에 CV(또는 칸 목록의 butt·seam 위치)로 바꿀 예정.

**최소 직선 길이 규칙(예전 `min_seg` 10 mm)은 뺐다**: 웹 규칙대로 해 보고, 실물 펜에서 짧은 선이 안 그어지면 `control.py` 쪽에 넣는다.

②·③·④ 공구는 SO-101 목업에 툴 칸이 없어 `--arm sim/real`에서는 실행을 건너뛰고 기록만 한다.
전체 요약 `path.jpg`에는 작업 영역 전체를 덮는 작업(블라스팅·분진 제거·세척·스프레이)을 그리지 않는다 (회차 폴더의 `path.jpg`에는 있다).
`path.jpg`에서 공구를 내리는 자리는 점으로 표시한다 (점 경로는 점만 보인다). 회색 가는 선은 공구를 든 이동이며, 같은 단계 안에서 앞 작업의 끝점과 다음 작업의 시작점도 회색 선으로 잇는다.

같은 단계 안의 작업 순서는 현재 위치에서 가장 가까운 작업부터 (웹도 같음).

## 탐지와 검사는 같은 모델

`supervisor.py`에서 `InspectionNode(self.detect, self.decide)`로 **같은 `DetectionNode` 인스턴스**를 넘긴다. 같은 탐지 방식(`--detect`)·가중치를 쓰고, 모델은 메모리에 한 번만 올라간다. 정답 모드는 작업이 성공한 대상(`worked`)을 빼고 남은 라벨을 돌려준다.

| | 탐지 | 검사 |
|---|---|---|
| 시점 | 작업 시작 전 첫 인식 | 각 단계 작업 후 재인식 |
| 결과 처리 | 모든 결함을 판단 노드에 넘김 | 현재 단계 클래스만 남았는지 확인 |

검사용 모델을 따로 쓰려면 `InspectionNode`에 다른 `DetectionNode`를 넘긴다.

## 시뮬레이션 깊이 (`depth.py`)

실제 카메라(OAK-D)가 없으므로, 깊이를 주지 않으면 칸 목록 `kcs_tiles.json`의 3D 정보로 깊이 지도를 만든다. 작업 환경 시뮬레이터의 태블릿 사진과 같은 카메라를 쓴다.

- 카메라: 칸의 `cam`(면에서 2.2 m 앞)에서 칸 중심 `c`를 본다. 위쪽 = `cam_up`, 세로 화각 = 외판 2.0 m가 꽉 차는 각, 가로:세로 = 300:200
- 곡면: 칸의 `grid`(3×3 점)를 쌍선형으로 이어 화면에 투영하고, 픽셀마다 카메라 축 방향 거리를 보간한다. 화면 가장자리의 칸 바깥은 곡면을 늘려 채운다
- 단위: mm, 실제 외판 크기 (태블릿은 1:10)
- 평평한 칸은 거의 2,200 mm로 일정하다 (예: `S-c40-r03`). 빌지·선수처럼 굽은 칸에서 값이 달라진다 (예: `P-c07-r14` 2,200–2,596 mm)
- 결함(슬래그·비드 등)은 시뮬레이터에서 표면에 그린 그림이라 높이가 없다. 깊이에는 외판 곡면만 담긴다
- 쓰이는 곳: 검출 결과의 `xyz` (지금은 상자 중심의 깊이 z만), 이벤트 로그 `depth` (출처 `kcs_tiles` 또는 `arg`, 최소·최대 mm)

## 작업 후 영상 렌더 (`render_bridge.py`, `--render`)

카메라가 없을 때 '작업 후 영상'을 기본으로는 결함 박스를 주변 색으로 메워 흉내낸다(`simulate_work`). 이 방식은 공구와 상관없이 박스 사각형을 통째로 번지게 하고, 블라스팅·도장 단계는 영상을 바꾸지 않는다.
`--render`를 켜면 대시보드(`frontend`)와 같은 공구 효과 코드(팀원의 `src/features/surface/infrastructure/SurfaceWorkRenderer.ts`)로 경로를 따라 그린다. 깎는 공구는 공구 폭만큼 금속면을 드러내고, 블라스팅은 분진층을 깔고, 진공은 분진을 걷고, 붓·스프레이는 도막을 쌓는다.

```
cd frontend
npm run dev
```
```
python -m backend.supervisor.run <이미지> --render
```

- 구조: 슈퍼바이저가 로컬 HTTP 서버를 열고, 렌더 페이지 `frontend/render.html?bridge=<주소>`(Edge/Chrome 헤드리스 자동 실행)가 작업을 가져가 그린 뒤 결과를 돌려준다. 추가 파이썬 패키지는 없다.
- 좌표: 경로점(0~1) × 300 × 200 mm = 대시보드 판 좌표, 작업 레이어 4 px/mm. 결과는 원본 해상도로 합성(판 이미지 + 작업 레이어 + 분진 레이어).
- 한 번 실행 동안 작업·분진 레이어가 이어진다. 블라스팅 분진은 다음 진공 단계에서 걷힌다.
- 공구 대응 (대시보드에 없는 공구는 가장 가까운 것으로):

| 슈퍼바이저 | 대시보드 |
|---|---|
| `chipping_hammer` | `01_needle_scaler` |
| `scraper_grinder`, `disc_grinder`, `disc_sander` | `02_disc_grinder` |
| `power_brush` | `03_power_wire_brush` |
| `blast_nozzle` | `04_blasting_nozzle` |
| `vacuum_nozzle` | `05_vacuum_air_nozzle` |
| `stripe_brush`, `touch_up_brush` | `06_pressure_fed_stripe_brush` (흰 에폭시 도막) |
| `airless_spray` | `07_airless_spray_gun` (회색 프라이머) |
| `solvent_wiper`, `water_jet` | 없음 → 영상 변화 없음 |

## 웹과의 계약 (`contract.json`)

웹 대시보드(`frontend`)는 이 수퍼바이저보다 나중에 만들어지면서 판단·경로를 자기 안에 따로 구현했다(`src/features/surface/application/DefectPipeline.ts`).
두 쪽을 하나의 구조로 맞추는 첫 단계로, **형식은 이 수퍼바이저의 `schema.py`(`Task`, `PlannedTask`)를 기준**으로 삼고 이름이 다른 것을 `contract.json` 한 파일에 모았다.

| 표 | 내용 |
|---|---|
| `coords` | 작업 영역 300 × 200 mm, 경로점 `(x, y, tool_on)`은 0~1 정규화 |
| `tools` | 수퍼바이저 공구 → 웹 공구 id. `render_bridge.py`가 이 표로 공구 효과를 그림 |
| `stages` | 수퍼바이저 단계 id(`B1_slag` …) → 흐름도 노드·웹 단계 key(`b1_slag` …). `"supervisor": false`는 웹에만 있는 단계(B0 사전 탈지) |
| `actions` | 작업(`chip_slag` …) → 공구·경로 모양·웹 단계 key. `round_edge`(B4)는 웹에만 있음 |
| `classes` | 결함 종류. 수퍼바이저 모델 5종 + 웹에만 있는 러그 자국·마킹·백청·작업 금지, 기름은 모의 측정 |

웹은 같은 파일을 읽어 자기 전공정 경로를 `PlannedTask` 모양(JSON)으로 내보낸다 (`frontend/src/features/supervisor/`).
이 표를 고치면 `python -m backend.supervisor.contract`로 수퍼바이저 코드(`STAGES`, `TOOL_W_MM`, `CLASSES`)와 어긋나지 않는지 확인한다.
웹 쪽 판단·경로 코드는 이 수퍼바이저 노드와 같은 이름으로 나뉘어 있다 (`frontend/src/features/surface/application/pipeline/`):

| 웹 파일 | 수퍼바이저 | 내용 |
|---|---|---|
| `types.ts` | `schema.py` | 결함·경로 묶음·단계 형식 (판 mm) |
| `detection.ts` | `nodes/detection/node.py` | 판 라벨 → 작업 대상 결함 (공구·신뢰도·바탕색) |
| `decision.ts` | `nodes/decision/node.py` | 결함 → 공구, 공구가 닿으면 떨어지는지(제거 표), 보호·마스킹 영역 |
| `planning.ts` | `nodes/planning/node.py` | 점·선·면 경로 만들기 |
| `execution.ts` | `nodes/control/node.py` + 작업 후 영상 | 공구가 지나간 띠 안의 결함을 떼어 냄 |
| `stages.ts` | `supervisor.py` 단계 루프 | 흐름도 B0~E5 단계 조립 |

검사(`nodes/inspection/node.py`)에 해당하는 웹 코드는 아직 3D 장면(`So101Scene.ts`) 안에 있다.
두 쪽 경로 규칙은 하나로 정했다 (2026-12-14): **작업 단위·순서는 수퍼바이저**(대상마다 작업, 공중 이동이 짧은 순), **경로 모양·작업 범위는 웹**(위 '작업 경로').
웹 단계는 대상별 작업 구간(`PipelineStage.tasks`)을 갖고, 내보낼 때 작업마다 `PlannedTask` 하나가 된다.
기준 시험: `python -m backend.supervisor.tests.test_web_paths` — 웹이 P-c25-r03 판으로 만든 경로(`tests/fixtures/web_paths_P-c25-r03.json`)와 수퍼바이저 경로가 같은지 본다.
아직 규칙이 다른 작업: `brush_prep`(웹은 붙은 녹끼리 합쳐 훑음), `stripe_coat`(웹은 사진에서 찾은 용접선 + 이음부 테두리), `round_edge`(B4, 수퍼바이저에 없음).
**수퍼바이저 경로를 웹에서 재생** (2026-12-14): 웹 개발 서버가 `output/<칸>/<실행>/`의 회차 폴더 `paths.json`을 단계·회차 순서로 읽어 준다
(`GET /supervisor-runs/<칸>` 실행 목록, `GET /supervisor-runs/<칸>/<실행>` 경로, `frontend/vite.config.ts`).
대시보드 '시연' 메뉴 → **수퍼바이저 경로 재생**을 누르면 지금 칸의 가장 최근 실행 경로를 전공정으로 재생한다.
경로점을 판 mm 획으로 되돌려 웹 단계에 넣고(`frontend/src/features/supervisor/application/fromPlannedTasks.ts`), 단계 이름·칠 범위는 웹 단계 것을 쓴다.
수퍼바이저에 없는 웹 단계(B4 모서리 라운딩, 환경·검사 단계)는 웹 경로 그대로, 수퍼바이저가 건너뛴 단계는 빈 경로로 지나간다.
되돌린 경로를 다시 경로점으로 바꾸면 `paths.json`과 똑같다 (P-c25-r03 실행 27개 작업으로 확인).

## 셀 라벨 모델 (결함 7종)

`--detect base|finetune`은 결함 7종(`schema.TILE_CLASSES`)으로 탐지한다.

- 더 찾는 종류의 처리: 러그 자국·마킹 → `B3_bead`(디스크 그라인더, 웹 B3와 같음), 백청 → `B5_primer_rust`(파워 브러시), 기름 → `C2_oil_salt` 탈지 대상(모의 측정 기름 대신 찾은 위치).
- 규칙 보정(스패터 블랍·녹 색 분할)은 예전 5종 모델(`--weights roboflow_v3.pt`)일 때만 붙는다 (클래스 번호가 그 모델 기준).
- 파인튜닝 가중치는 아직 정확도를 신경 쓰지 않은 연결용이다 (3 epoch). 렌더 그림으로만 학습해 실제 사진에서는 성능이 낮을 수 있다.

## 대시보드에서 칸 탐지 (`tile_detect.py`)

대시보드 위쪽 **탐지** 선택 (2026-12-14 결정, 결함 7종):

| 선택 | 내용 |
|---|---|
| 탐지: 정답 | 칸을 렌더할 때 적은 라벨(`<칸>_labels.json`) 그대로 |
| 탐지: YOLO (기본) | 다운받은 YOLO-World(`backend/supervisor/nodes/detection/weights/yolov8s-worldv2.pt`)에 결함 7종 이름만 글자로 알려 주고 탐지. "받은 모델로 우리 결함을 찾을 수 있나?" 확인용 (지금은 거의 못 찾음) |
| 탐지: YOLO (파인튜닝) | 같은 YOLO-World를 셀 라벨로 학습한 가중치 중 최신 (`backend/supervisor/nodes/detection/training/runs/tiles_*/best.pt` 중 시작 가중치가 world인 것) |

대시보드 **탐지** 버튼(라벨 버튼 왼쪽, 작업 시작 전에만)을 켜면 고른 탐지 방식이 찾은 라벨이 공구와 상관없이 전부 보이고, YOLO는 이름표에 신뢰도(%)가 붙는다. 켜 둔 채 선택을 바꾸며 세 가지를 비교한다.
대시보드 **작업 시작**은 고른 탐지 방식으로 수퍼바이저 전체(`run.py --detect`)를 그 칸 사진에 돌리고, 판단(`decision.py`)·경로(`planning.py`) 결과를 재생한다. 칸 사진이 아닌 시연 판만 웹 규칙으로 짠다.
세 가지 모두 이 객체 탐지 노드(`DetectionNode`)의 같은 이름 모드로 돈다. 개발 서버(`/detection-node/<칸>?mode=labels|base|finetune`)가 `python -m backend.supervisor.tile_detect <칸> --detect <모드>`를 불러 결과를 받는다 (YOLO는 처음 칸이 몇 초). 정답 모드 결과는 라벨 파일과 같다(출처·남은 자국 표시 포함). 작업 금지 영역(`no_work`)은 탐지 대상이 아니라 칸에 주어진 정보라 어느 모드든 그대로 붙인다.
결과는 `backend/supervisor/nodes/detection/training/runs/_tile_detect/<labels|가중치 이름>/<칸>.json`에 남아 다음부터는 바로 읽는다 (가중치·정답 라벨이 더 새로우면 다시 탐지). 형식은 칸 정답 라벨과 같다(`box_mm` 칸 mm). 학습 환경 `.venv_yolo`(CUDA)가 있으면 그것으로 돌린다.
라벨 파일 종류는 8가지지만 `no_work`(작업 금지 영역)는 결함이 아니라 학습·탐지 종류는 7종이다.

## 알려진 한계 / 다음 할 일

- 카메라 없이 "작업 후 영상"을 기본으로는 결함 영역을 주변 색으로 메워 흉내낸다(`--render`면 대시보드 공구 렌더러). 터치업은 대시보드에 터치업 붓이 없어 흰 스트라이프 도막으로 그려진다. 재탐지에서 일부가 다시 잡혀 `B3_bead`·`B5_primer_rust`에서 paused가 날 수 있다 (탐지 정확도 문제, 판단 규칙과 무관).
- 경로는 이미지 좌표다. 로봇 좌표로 바꾸려면 깊이와 카메라-로봇 보정이 필요하다. 깊이는 지금 시뮬레이션 깊이(`depth.py`)이고, 실제 카메라 깊이는 `--depth`로 넣는다.
- `B4_edge` 모서리는 인식 클래스가 없다.
- Q1·②·③·④ 판정값은 모의 측정이다. 기준값은 PSPC 그대로지만 작업 효과(세척 1회에 염분 × 0.4, 층 두께 등)는 가정이다.
- 이음부 찾기(`joints.py`)는 렌더한 판 그림의 색 기준이다. 실제 사진용으로 CV 또는 칸 목록 이음 위치로 바꿔야 한다.
- 탐지 모델에 용접부 클래스가 따로 없어 스트라이프 코팅 위치는 처음 인식한 비드·슬래그 박스로 정한다. 모서리·스캘럽·슬롯은 빠진다.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-14 | 스패터 묶음 거리 11.5 → 5 mm (웹도 같이): 11.5 mm 묶음은 그라인더(띠 6 mm)가 가장자리 스패터에 안 닿아 정답 라벨로도 13개가 남았음. 이음부 찾기는 웹처럼 칸 사진을 판 크기(1200×800)로 늘려서 봄 (오늘 다시 렌더한 1196×846 사진에서 띠가 8 mm 어긋났음). 기준 시험 22개 같음 |
| 2026-12-14 | 대시보드 **작업 시작**이 수퍼바이저를 돌림: 개발 서버 `/supervisor-runs/<칸>?detect=<모드>`가 `run.py --tile <칸> --detect <모드>`를 대시보드 칸 사진으로 실행하고, 웹은 그 경로를 재생(판단·경로 = `decision.py`·`planning.py`). 칸 31개 × 3모드 점검에서 예외·멈춤 없음. 스프레이 짧은 줄을 24 mm로 늘릴 때 판 밖(302 mm)으로 나가던 것 고침(웹 `JointBands.rectRaster`도 같이). `tile_detect` 탐지 문턱을 실행과 같은 0.2로, 결과 순번 = `Detection.id` |
| 2026-12-14 | 탐지 방식 3가지(정답 `labels` / YOLO (기본) `base` / YOLO (파인튜닝) `finetune`)를 `DetectionNode` 한곳으로 모음. `run.py --detect`(기본 finetune), `tile_detect.py --detect`·`--modes`, 대시보드 탐지 선택이 모두 이 모드를 부름. 정답 모드는 작업한 대상을 재인식에서 뺌(`worked`) |
| 2026-12-14 | 대시보드 탐지를 정답 / YOLO (기본, 다운받은 YOLO-World) / YOLO (파인튜닝, 같은 YOLO-World를 셀 라벨로 학습) 세 가지로. `DetectionNode`가 YOLO-World면 결함 7종 이름으로 탐지 |
| 2026-12-14 | `tile_detect.py` 추가: 대시보드 칸 사진을 객체 탐지 노드로 탐지(대시보드 '탐지' 선택). 탐지 결함 이름을 가중치에서 읽을 때 기본 모델(3종)의 규칙 보정이 꺼지던 것 고침 |
| 2026-12-14 | 셀 라벨 모델(7종) 받기: 탐지 결함 이름을 가중치에서 읽음, `schema.TILE_CLASSES` 추가, 판단 단계에 러그 자국·마킹(B3)·백청(B5) 추가, 찾은 기름을 C2 탈지 대상으로. 계약에 `"supervisor": "tile_model"` |
| 2026-12-14 | `paths.json` 항목에 `action`·`targets`(대상 결함 id) 추가. 웹 대시보드가 실행 결과 경로를 읽어 재생 ('웹과의 계약' 참고) |
| 2026-12-14 | 경로 규칙을 웹 시연과 같게 바꿈 (`planning.py` 다시 씀): 작업별 경로(슬래그 니들 지그재그, 스패터 11.5 mm 묶음 점, 비드 왕복, 녹 6 mm 지그재그, 블라스팅 6 mm·진공 12 mm·스프레이 10 mm 2층 래스터, 탈지 밀어 닦기). 최소 직선 10 mm 규칙·`taps`·`line_passes`·`overlap`·`margin` 뺌. 이음부 찾기 `nodes/joints.py` 추가(웹 `JointBands.ts` 이식), 블라스팅·분진·세척·스프레이는 작업 영역 전체 대신 이음부만. 기준 시험 `tests/test_web_paths.py`(22개 작업 웹과 같음) |
| 2026-12-14 | README '웹과의 계약'에 웹 파이프라인 파일과 수퍼바이저 노드 대응표 추가 (웹 `DefectPipeline.ts`를 노드 이름대로 나눔, 수퍼바이저 코드는 그대로) |
| 2026-12-14 | 웹과의 계약 `contract.json`·`contract.py` 추가 (공구·단계·작업·결함 이름 대응표, 형식은 `schema.py` 기준). `render_bridge.py`의 공구 대응표를 계약에서 읽도록 바꿈 (대응은 그대로, 와이퍼는 계속 그리지 않음) |
| 2026-12-14 | 폴더를 `supervisor/` → `backend/supervisor/`로 옮김 (아키텍처 그림대로 백엔드 아래). 실행은 저장소 루트에서 `python -m backend.supervisor.run`. 백엔드 API 서버와는 여전히 따로 실행 |
| 2026-12-14 | `pipeline/` → `backend/supervisor/nodes/detection/training/`, 기본 가중치 → `backend/supervisor/nodes/detection/weights/roboflow_v3.pt` (detection.py import 경로 변경) |
| 2026-12-14 | `--render` 렌더 페이지를 `dashboard_mingyu`(개발 서버 5174)로 옮김. `dashboard_web`은 `archive/`로 이동 |
| 2026-12-15 | 작업 순서 최적화(`planning.py` `_best_order`, 웹 `planning.ts` `orderTargets`): 최근접 순서에서 시작해 2-opt·or-opt로 개선. 정답 라벨 799칸에서 공중 이동 평균 1387 → 1230 mm (11.3% 감소, 62칸은 늘어남. 거리를 대상 가운데로 재고 단계마다 따로 최적화하기 때문). 웹 `buildRustBrushSegments`의 녹 덩어리 순서는 아직 최근접 |
| 2026-12-15 | 대시보드에서 시작한 실물 작업이 백엔드로 기록을 보냄(`--backend`, 가상 작업은 안 보냄). 정지·비상 정지·오류로 끝난 작업은 `중단`, 실물 팔이 아니면 출처 `fake` |
| 2026-12-15 | `dashboard_mingyu/`를 버리고 `frontend/`(개발 서버 기본 5174, 개인 포트는 `.env.local`)로 통일. `--render` 기본 주소·칸 사진 경로·계약 문서의 경로를 모두 `frontend`로 바꿈 |
| 2026-12-14 | 기본 가중치 위치 변경: `study model(weld defect only)/weights/` → `pipeline/weights/roboflow_v3.pt` (study model 폴더를 `archive/`로 옮김) |
| 2026-12-13 | 작업 후 영상을 대시보드 공구 렌더러로 그리는 `--render` 추가(`render_bridge.py`, `dashboard_web/render.html`): 공구별로 팀원의 `SurfaceWorkRenderer`가 경로를 따라 깎기·분진·도막을 그림. `--render-url`·`--render-show` |
| 2026-12-11 | 노드 이름을 아키텍처 그림 박스에 맞춤: `environment.py`→`gate.py`(`GateNode`), `robot.py`→`control.py`(`ControlNode`), `measurement.py`를 `inspection.py`에 합침(`Gauge`). `Supervisor` 인자도 `gate`·`control`·`gauge`로 |
| 2026-12-11 | 팀원이 고친 흐름도 전체 반영: 블라스팅 검사 Q1, ② 청소(`C1_dust` C1, `C2_oil_salt` C2), ③ 도장(`D1_coat` D0·D1, 한 층 = 스트라이프 → 스프레이, 층간 `cure`), ④ 검사(`E4_judge` E1~E4, 미달이면 E5 터치업). 판정은 모의 측정 노드 `measurement.py`, `--measure` 옵션, 단계 요약에 `phase`·`measure` |
| 2026-12-11 | 최소 직선 길이 10 mm(`min_seg`): ㄹ자 각 변·선이 10 mm보다 짧아지는 작은 대상은 면 → 선 → 점으로 바꾸고 `path_type`도 바꿈. 면의 줄을 상자 긴 축 방향으로. 경로점 좌표 소수 5자리 |
| 2026-12-11 | 비드 덧살(B3) 경로를 선 → 면으로: 솟은 부분이 폭이 있어 가운데 한 줄로는 다 갈리지 않음 |
| 2026-12-11 | 경로 3종으로 정리(`point`·`line`·`area`, 문서의 점·선·면과 같은 이름): 점은 콕콕 2번, 선은 같은 방향 2번 긋기, 면은 ㄹ자 지그재그 한 번(블라스팅 래스터를 면에 합침). 경로를 태블릿 mm 기준으로 계산하고 면 줄 간격을 공구 폭으로. 1점 획(콕)을 로봇에 넘김, `path.jpg`에 공구 내리는 자리 점 표시, 같은 단계의 작업 사이 이동(회색)도 그림 |
| 2026-12-11 | 시뮬레이션 깊이 추가(`depth.py`): 깊이를 주지 않으면 `kcs_tiles.json`의 칸 곡면·카메라로 깊이 지도를 만들어 검출 `xyz`에 쓰고 `depth.png`·`depth_view.jpg`로 저장, `--depth`·`--no-sim-depth` 옵션 |
| 2026-12-10 | 로봇암 제어 연결: `robot.py`의 `SO101Arm`이 planning.py 경로를 획(mm)으로 바꿔 팀원 `so101_control`로 실행, `--arm stub/sim/real`, `result.json`의 `robot` |
| 2026-12-10 | 칸 목록 JSON 연결(`--tiles`, 기본 `kcs_tiles.json`): 칸 ID 확인, 칸 정보를 `result.json`의 `tile`에 채움. 구획 생성 코드는 범위 밖 |
| 2026-12-10 | 작업 칸(구역) ID 반영: `--tile`·태블릿 장면 JSON·파일 이름에서 칸을 찾고, 결과를 `output/<칸ID>/<시각>/`에 저장, 칸별 실행 이력 `runs.jsonl`, `result.json`의 `tile`, 확인 요청의 `tile_id` |
| 2026-12-10 | 단계 id를 `B1_slag`~`B6_blast`로 변경(흐름도 번호는 `flow_id`), 결과 폴더를 `<시각>_<이미지이름>`으로, 회차별 폴더 추가, 범위를 표면처리로 확정 |
| 2026-12-10 | 최대 횟수 2→5회, 기준 미달 시 다음 단계로 넘기지 않고 일시 중단(paused) + 관리자 확인 요청(`review_request.json`, `on_review`) |
| 2026-12-10 | done 판정을 남은 비율 기준으로 변경(`--pass-pct`, 기본 10%, 모든 단계 동일) |
| 2026-12-10 | 단계 요약에 처음 결함 수·남은 비율(`initial`, `remaining`, `remaining_pct`) 추가, failed 표기를 `남음/처음, %`로 |
| 2026-12-10 | 회차 폴더 이름 `_r1` → `_round1` |
| 2026-12-10 | 가중치 지정 방법(`--weights`)과 클래스 순서 주의 추가 |
| 2026-12-10 | 첫 작성: 6개 노드 뼈대, 흐름도 B1~B6 기준 작업 판단·환경 게이트·경로 4종 |
