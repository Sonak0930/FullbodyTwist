# 라벨링 → 학습 → 결과 확인 → 재학습 파이프라인

새 이미지 데이터셋을 넣고, 자동 초벌 라벨 → 사람 검수 → YOLO 학습 → 결과 확인 → 수정 후 재학습을 한 곳에서 반복한다.
클래스 5종(excess_weld, slag, spatter, damaged_primer, rust), 박스 detection.

## 실행

저장소 루트에서 (`.venv_yolo`는 CUDA torch + ultralytics + flask 설치된 환경):

```powershell
.venv_yolo\Scripts\python.exe backend\supervisor\nodes\detection\training\app.py
```

http://127.0.0.1:5055 를 연다.

1. **데이터**: 새 버전 만들기 → 이미지/ZIP 업로드 또는 서버 폴더 가져오기(폴더 `images/`+`labels/`, Roboflow YOLOv8 export) → 자동 라벨
2. **검수**: 박스 추가(드래그)·이동·크기·클래스(1~5)·삭제(Del), `A`=승인+다음. 승인한 이미지만 학습에 쓴다
3. **학습**: 버전·epoch·imgsz 선택. 시작 가중치를 비우면 직전 학습의 best.pt(없으면 yolo11n)
4. **결과**: 평가 실행 → 클래스별 P/R/AP, FP/FN 많은 이미지, 정답·예측 겹쳐보기 → "검수에서 열기"로 고친 뒤 3으로 돌아가 재학습

각 단계는 `backend\supervisor\nodes\detection\training\cli.py`로도 실행된다 (`import`, `roboflow`, `label`, `approve`, `train`, `eval`, `stats`).

## 대시보드 셀 라벨로 학습 (`tiles`)

대시보드(`frontend/public/assets/rendered_tiles/<P|S>/`)의 칸마다 판 사진(`<칸>_tab.jpg`)과 결함 라벨(`<칸>_labels.json`)이 있다.
라벨은 결함을 그려 넣으면서 같이 적은 정답이라 검수 없이 승인으로 넣는다 (`core/tiles.py`).

```powershell
.venv_yolo\Scripts\python.exe backend\supervisor\nodes\detection\training\cli.py tiles tiles_v1
.venv_yolo\Scripts\python.exe backend\supervisor\nodes\detection\training\cli.py train tiles_v1 --imgsz 1280 --batch 2 --epochs 100 --weights cv\weights\yolov8s-worldv2.pt --wait
```

- 클래스 7종 (`TILE_CLASSES`): `excess_weld`, `slag`, `spatter`(기존 모델과 번호 같음), `white_rust`(백청), `lug_mark`(러그 자국), `oil`(기름), `marking`(마킹). `no_work`(작업 금지 영역)는 뺀다. 기존 모델의 `damaged_primer`·`rust`는 셀 라벨에 없다.
- 좌표: `box_mm / tile_mm`(칸 2970 × 2100 mm)이 그대로 YOLO 정규화 좌표. 칸 밖으로 나간 부분은 자른다.
- 결함 없는 칸도 배경 예시로 넣는다.
- 판 사진이 1196 × 846이고 스패터는 한 변이 4 px 안팎이라 `--imgsz 1280`(줄이지 않음)으로 학습한다. 640이면 스패터가 2 px로 줄어 거의 못 찾는다.
- 시작 가중치는 **YOLO-World**(`backend/supervisor/nodes/detection/weights/yolov8s-worldv2.pt`, 처음 쓰면 자동으로 받음)로 직접 준다. 대시보드 '탐지: YOLO (기본)'이 이 모델 그대로이고, 이걸 셀 라벨로 학습한 결과가 'YOLO (파인튜닝)'이다 (같은 모델의 전후 비교). 안 주면 '가장 최근 학습' 가중치에서 시작하니 꼭 준다.
- 라벨 파일 종류는 8가지(결함 7 + `no_work` 작업 금지 영역)이고 학습 종류는 결함 7종이다.
- 2026-12-14 `tiles_v1`: 713칸(P 540, S 173), 상자 35,443개 (스패터 23,044 · 슬래그 6,008 · 백청 2,584 · 러그 1,376 · 덧살 1,178 · 기름 654 · 마킹 599).

## 구조

- `core/tiles.py` 대시보드 셀 라벨(정답) → 승인된 버전
- `core/dataset.py` 버전 관리, 폴리곤→박스 변환, train/val 분할, Roboflow import
- `core/autolabel.py` 학습된 모델 + spatter 블랍·색 분할 규칙으로 초벌 라벨 (`label_tex.py` 로직)
- `core/train.py` ultralytics 서브프로세스 학습, 진행률
- `core/evaluate.py` val 지표 + 이미지별 FP/FN
- 데이터·학습 결과는 `backend/supervisor/nodes/detection/training/data/`, `backend/supervisor/nodes/detection/training/runs/` (git 제외)

## 알려진 한계

- AI 검수(Claude 비전)는 자리만 있다(`/api/versions/<v>/ai_review` → 501).
- 검수 화면 spatter 최소 크기는 1600px로 줄인 화면 기준 픽셀이다.
- 시작 가중치 기본값은 "가장 최근 학습"이라, 클래스 구성이 다른 데이터셋을 이어서 학습할 때는 시작 가중치를 직접 지정하는 편이 안전하다.

## 세그멘테이션(영역) 버전
- 버전 만들 때/가져올 때 방식을 "영역(세그멘테이션)"으로 선택하면 라벨이 다각형으로 저장되고, 학습은 `yolo11n-seg.pt`, 평가는 마스크 mAP50 + 픽셀 IoU로 이뤄집니다.
- 검수 화면: V 선택, P 다각형(클릭으로 점, 더블클릭/Enter 완료), R 사각형, 점 드래그=이동, 변 더블클릭=점 추가, 점 우클릭=점 삭제.
- "영역 묶기": 작은 spatter/rust 모양들을 합쳐 영역 마스크로 만듭니다(개별 모양에만 사용).
- 실험 스크립트: `exp_seg.py`, `exp_seg_compare.py` (박스 vs 영역 비교).
