# Supervisor · 작업 판단·제어

시스템 구성도의 SUPERVISOR 박스를 코드로 옮긴 것이다.
판단 기준은 「보호도장 작업 흐름도」의 ① 표면처리 단계를 따른다 (근거: IMO MSC.215(82) PSPC, ABS 2017).
흐름도의 ② 청소, ③ 도장, ④ 검사 단계는 범위에서 뺐다.

현재 구현 범위: **객체 탐지 → 작업 판단 → 환경 조건 → 작업 경로 설정**.
로봇암 제어는 팀원의 `Sim-to-Real/so101_control`(SO-101 IK·궤적·실행)에 연결했다(`--arm sim`). 작업 검사는 같은 탐지 모델로 재인식한다.

## 실행

저장소 루트에서:

```powershell
python -m supervisor.run pipeline\data\ref_human\images\deck_02.png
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
| `--temp`, `--humidity` | 가짜 온습도 센서 값 (°C, %RH) | 22, 55 |
| `--arm` | `stub` 기록만 / `sim` 가상 SO-101 / `real` 실물 SO-101 | stub |
| `--port` | 실물 SO-101 포트 (`--arm real`일 때, 예 `COM5`) | 없음 |
| `--arm-speed` | 공구를 누른 채 긋는 속도 (mm/s) | 20 |
| `--fail` | 로봇이 실패한 것으로 흉내낼 작업 id (쉼표 구분) | 없음 |
| `--max-attempts` | 한 단계 최대 작업 횟수. 넘으면 일시 중단 후 관리자 확인 요청 | 5 |
| `--pass-pct` | 남은 결함 비율(%)이 이 값 이하면 done | 10 |

### 가중치 지정

새 가중치(Roboflow 라벨링 → 학습한 `best.pt` 등)는 `--weights`로 경로를 직접 준다. 파일 위치는 자유.

```powershell
python -m supervisor.run pipeline\data\ref_human\images\deck_02.png --weights "D:\경로\best.pt"
```

지정하지 않으면 `pipeline/core/common.py`의 `DEFAULT_WEIGHTS`(`study model(weld defect only)/weights/roboflow_v3.pt`)를 쓴다. 이 파일은 pipeline 자동 라벨도 쓰므로 덮어쓰지 않는다.

**클래스 순서 주의:** 탐지 노드는 모델의 클래스 번호를 `excess_weld, slag, spatter, damaged_primer, rust` 순서로 읽는다(이름 확인 없음). Roboflow YOLO export는 보통 알파벳순이라 그대로 쓰면 에러 없이 클래스가 뒤바뀐다. 쓰기 전에 순서를 확인한다:

```powershell
python -c "from ultralytics import YOLO; print(YOLO(r'D:\경로\best.pt').names)"
```

테스트 이미지 `pipeline/data/ref_human/images/`는 git에 없다. 팀원이 공유한 `ref_human.zip`의 `images/`를 그 자리에 푼다.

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
{"stage": "3_bead", "flow_id": "B3", "rounds": 5, "initial": 2, "remaining_count": 2, "remaining_pct": 100.0,
 "pass_pct": 10.0, "last_round_dir": "3_bead_round5",
 "reason": "5회 작업 후에도 남은 비율 100.0% > 기준 10.0%",
 "options": ["retry", "accept", "abort"], "status": "pending"}
```

- `last_round_dir` 폴더의 `after.jpg`, `inspect.json`으로 남은 결함을 확인한다.
- `options`: retry(재작업) / accept(통과 처리 후 다음 단계) / abort(작업 종료).
- 알림 연동은 `Supervisor(on_review=함수)` 자리에 붙인다(대시보드·API). 지금은 파일과 로그만 남긴다.
- `tile_id`로 어느 칸에서 멈췄는지 알 수 있다.
- 관리자 응답을 받아 이어서 진행(재개)하는 기능은 아직 없다.

경로점은 `(x, y, tool_on)` (이미지 정규화 좌표). `paths.json`과 이벤트 로그의 각 항목에는 `stage`, `flow_id`(흐름도 번호), `round`(회차)가 들어 있다.

## 파일 구성

다이어그램의 박스 하나를 파일 하나로 나눴다. 담당자가 자기 노드 파일만 바꾸면 되도록 하기 위해서다.

**뼈대**

| 파일 | 역할 |
|---|---|
| `schema.py` | 노드끼리 주고받는 데이터 형식 (`Detection`, `Task`, `PlannedTask`, `RunLog` 등) |
| `supervisor.py` | 표면처리 6단계를 순서대로 돌리는 메인 루프, 결과 저장 |
| `run.py` | 실행 진입점 (명령줄 옵션) |
| `depth.py` | 시뮬레이션 깊이 지도: 칸 목록의 3D 곡면·카메라로 픽셀별 깊이(mm) 계산, `depth.png` 저장 |
| `__init__.py`, `nodes/__init__.py` | 빈 파일. 폴더를 파이썬 패키지로 인식시키는 표시 |

**노드 (`nodes/`, 다이어그램 박스와 1:1)**

| 파일 | 다이어그램 박스 | 역할 | 상태 |
|---|---|---|---|
| `detection.py` | 객체 탐지 | `pipeline/core/autolabel.label_image()`(YOLO + 규칙 보정)를 감싸 `Detection` 목록으로 표준화 | 동작 |
| `decision.py` | 작업 판단 | 표면처리 6단계 규칙. 결함 → 공구·경로 종류 결정 | 동작 |
| `environment.py` | 환경 조건 | 습도·이슬점으로 블라스팅 허가/대기 | 동작 (센서는 스텁) |
| `planning.py` | 작업 경로 설정 | 경로 4종 생성, 작업 순서 결정 | 동작 |
| `robot.py` | 로봇암 제어 | planning.py 경로를 SO-101 동작으로 바꿔 실행 | 가상 팔로 확인, 실물 미확인 |
| `inspection.py` | 작업 검사 | 작업 후 재인식해 같은 단계 대상이 남았는지 판정 | 동작 (작업 후 영상은 흉내) |

`output/`은 실행 결과가 쌓이는 폴더다.

## 처리 흐름

```
탐지(첫 인식)
  └─ 1_slag → 2_spatter → 3_bead → 4_edge → 5_primer_rust → 6_blast
       각 노드:  대상 있음? ─ 없음 → 다음 노드
                    │ 있음
                    ▼
                 환경 게이트 (needs_env 작업만) ─ 미달 → 대기(blocked), 멈춤
                    ▼
                 경로 설정 → 로봇 → 재인식·검사 ─ 남음 → 같은 노드 재작업 (max_attempts까지)
                                               └ 없음 → 다음 노드
```

## 작업 판단 규칙 (`decision.py`)

단계 id는 `순서_대상` 형식이다. 흐름도 노드 번호(B1~B6)는 `flow_id`로만 기록해 보고서의 흐름도와 대응시킨다.

| 단계 id | 흐름도 | 대상 클래스 | 작업 | 공구 | 경로 |
|---|---|---|---|---|---|
| `1_slag` | B1 | slag | 슬래그 치핑·박리 | 치핑 해머 | 면형 반복 (덩어리마다 1건) |
| `2_spatter` | B2 | spatter | 스패터 긁기·국소 연삭 | 스크레이퍼·그라인더 | 점형 국소 (모든 점을 1건으로 묶어 순회) |
| `3_bead` | B3 | excess_weld | 비드 돌출부 연삭 | 디스크 그라인더 | 선형 추종 (박스 긴 축) |
| `4_edge` | B4 | — | 모서리 라운딩 | — | 인식 클래스가 없어 건너뜀 |
| `5_primer_rust` | B5 | damaged_primer, rust | 국부 전처리 | 파워 브러시 / 디스크 샌더 | 선형 추종 / 면형 반복 |
| `6_blast` | BE→B6 | 전체 면 | 블라스팅·조도 형성 | 블라스팅 노즐 | 면형 래스터 (환경 게이트) |

`5_primer_rust` 공구 선택: 손상 프라이머이거나, 비드·슬래그 박스 근처(`HAZ_MARGIN`)이거나, 띠 모양(가로세로 비 ≥ `BAND_ASPECT`=3)이면 열영향부·번스루로 보고 **파워 브러시**. 그 밖의 평판부 녹은 **디스크 샌더**.

## 환경 조건 (`environment.py`)

PSPC 기준: 상대습도 ≤ 85%, 강판 표면온도 ≥ 이슬점 + 3°C (기온 5~40°C도 확인).
KY-015에는 표면온도가 없어 기온으로 대신한다. 지금은 `StubSensor`, MQTT 연동 시 `read()`만 구현한 센서 클래스로 바꾼다.

## 로봇암 제어 (`robot.py`)

경로는 `planning.py`가 짜고, `robot.py`는 그 경로를 로봇 동작으로 바꾸기만 한다(경로를 새로 짜지 않음).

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

경로점은 `(x, y, tool_on)`, 좌표는 이미지 기준 0~1. `tool_on=False`는 공구를 띄운 이동.

| 종류 | 만드는 법 | 주요 값 (`DEFAULTS`) |
|---|---|---|
| area_repeat (면형 반복) | 박스를 가로 지그재그 → 세로 지그재그로 반복 | `repeat_step`, `repeat_passes`=2 |
| point_local (점형 국소) | 점마다 작은 원, 점 순서는 최근접 순회 | `spot_radius`, `spot_pts` |
| line_follow (선형 추종) | 박스 긴 축을 따라 왕복 | `line_passes`=2 |
| area_raster (면형 래스터) | 작업 영역 전체를 일정 간격으로 덮음 | `raster_step`=0.05, `workspace` |

같은 단계 안의 작업 순서는 현재 위치에서 가장 가까운 작업부터.

## 탐지와 검사는 같은 모델

`supervisor.py`에서 `InspectionNode(self.detect, self.decide)`로 **같은 `DetectionNode` 인스턴스**를 넘긴다. 같은 가중치(`study model(weld defect only)/weights/roboflow_v3.pt`)와 같은 규칙 보정을 쓰고, 모델은 메모리에 한 번만 올라간다.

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

## 알려진 한계 / 다음 할 일

- 카메라 없이 "작업 후 영상"을 결함 영역을 주변 색으로 메워 흉내낸다. 재탐지에서 일부가 다시 잡혀 `3_bead`·`5_primer_rust`에서 paused가 날 수 있다 (탐지 정확도 문제, 판단 규칙과 무관).
- 경로는 이미지 좌표다. 로봇 좌표로 바꾸려면 깊이와 카메라-로봇 보정이 필요하다. 깊이는 지금 시뮬레이션 깊이(`depth.py`)이고, 실제 카메라 깊이는 `--depth`로 넣는다.
- `4_edge` 모서리는 인식 클래스가 없다.
- 블라스팅 검사(Sa 2.5, 조도)는 실측하지 않고 수행 여부로 합격 처리한다.
- 범위는 ① 표면처리까지다. ② 청소, ③ 도장, ④ 검사 단계는 넣지 않는다.

## 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-11 | 시뮬레이션 깊이 추가(`depth.py`): 깊이를 주지 않으면 `kcs_tiles.json`의 칸 곡면·카메라로 깊이 지도를 만들어 검출 `xyz`에 쓰고 `depth.png`·`depth_view.jpg`로 저장, `--depth`·`--no-sim-depth` 옵션 |
| 2026-12-10 | 로봇암 제어 연결: `robot.py`의 `SO101Arm`이 planning.py 경로를 획(mm)으로 바꿔 팀원 `so101_control`로 실행, `--arm stub/sim/real`, `result.json`의 `robot` |
| 2026-12-10 | 칸 목록 JSON 연결(`--tiles`, 기본 `kcs_tiles.json`): 칸 ID 확인, 칸 정보를 `result.json`의 `tile`에 채움. 구획 생성 코드는 범위 밖 |
| 2026-12-10 | 작업 칸(구역) ID 반영: `--tile`·태블릿 장면 JSON·파일 이름에서 칸을 찾고, 결과를 `output/<칸ID>/<시각>/`에 저장, 칸별 실행 이력 `runs.jsonl`, `result.json`의 `tile`, 확인 요청의 `tile_id` |
| 2026-12-10 | 단계 id를 `1_slag`~`6_blast`로 변경(흐름도 번호는 `flow_id`), 결과 폴더를 `<시각>_<이미지이름>`으로, 회차별 폴더 추가, 범위를 표면처리로 확정 |
| 2026-12-10 | 최대 횟수 2→5회, 기준 미달 시 다음 단계로 넘기지 않고 일시 중단(paused) + 관리자 확인 요청(`review_request.json`, `on_review`) |
| 2026-12-10 | done 판정을 남은 비율 기준으로 변경(`--pass-pct`, 기본 10%, 모든 단계 동일) |
| 2026-12-10 | 단계 요약에 처음 결함 수·남은 비율(`initial`, `remaining`, `remaining_pct`) 추가, failed 표기를 `남음/처음, %`로 |
| 2026-12-10 | 회차 폴더 이름 `_r1` → `_round1` |
| 2026-12-10 | 가중치 지정 방법(`--weights`)과 클래스 순서 주의 추가 |
| 2026-12-10 | 첫 작성: 6개 노드 뼈대, 흐름도 B1~B6 기준 작업 판단·환경 게이트·경로 4종 |
