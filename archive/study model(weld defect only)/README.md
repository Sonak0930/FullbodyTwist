# study model (weld defect only)

용접 결함 3종(excess_weld · slag · spatter)을 YOLO로 인식하는 가능성 검토 모델.
학습은 **Roboflow**에서 하고, 이 폴더에는 추론 · 작업 계획 코드와 데이터, 가중치만 둔다.

## 폴더 구성

```text
study model(weld defect only)/
├── surface_prep_flowchart.md / .png 작업 계획기가 따르는 순서도
├── requirements.txt         필요한 파이썬 패키지
├── scripts/
│   ├── autolabel.py             이미지에서 결함 탐지 → 박스 그림 + YOLO 라벨 저장
│   └── surface_task_planner.py  탐지 결과로 표면처리 작업 계획(슬래그 → 스패터 → 비드) 생성
├── data/
│   ├── raw/                     생성한 선체 강판 이미지(before) 117장 + 생성 프롬프트
│   └── roboflow_v2_yolov8/      Roboflow 라벨링 데이터셋 (train / valid / test)
├── weights/
│   └── roboflow_v3.pt           Roboflow에서 학습한 가중치 (YOLO26s, 클래스 3종)
└── outputs/                     스크립트 실행 결과 (실행할 때마다 새 폴더로 쌓임)
```

## 설치

이 폴더에서 가상환경을 만들고 패키지를 설치한다 (Python 3.12).
GPU를 쓰려면 `requirements.txt` 맨 위 주석의 torch 설치를 먼저 한다.

```powershell
python -m venv .venv_yolo
.venv_yolo\Scripts\python.exe -m pip install -r requirements.txt
```

## 실행

이 폴더에서 가상환경의 파이썬으로 실행한다.

```powershell
.venv_yolo\Scripts\python.exe scripts\autolabel.py data\raw\표면처리_0001_before.png
.venv_yolo\Scripts\python.exe scripts\surface_task_planner.py data\raw\표면처리_0023_before.png
```

## 표면처리 순서도

`surface_task_planner.py`가 따르는 흐름. 용접 결함 3종을 슬래그 → 스패터 → 비드 순으로 판단하고, 처리 후 재인식해 다시 판단한다.
코드는 [surface_prep_flowchart.md](./surface_prep_flowchart.md).

![표면처리 순서도](./surface_prep_flowchart.png)

> 보호도장 4단계 전체 흐름도는 `../workflow-diagram/`에 있으며, 이 순서도는 그중 ① 표면처리의 용접 결함 부분(B1–B3)에 해당한다.

## 로컬 학습 대비 성능 비교 (기록용)

Roboflow로 통일하기 전에 로컬에서 파인튜닝한 모델과 같은 검증셋(`roboflow_v2_yolov8/valid`)으로 비교한 결과.
로컬 학습 코드와 결과물은 2026-12-04에 삭제했다.

| 모델 | 해상도 | P | R | mAP50 | mAP50-95 | 스패터 AP50 |
|---|---|---|---|---|---|---|
| 로컬 파인튜닝 (YOLO11n, 1280, 100 epoch) | 640 | 0.637 | 0.638 | 0.613 | 0.261 | 0.243 |
| 로컬 파인튜닝 (YOLO11n, 1280, 100 epoch) | 1280 | 0.639 | 0.674 | 0.659 | 0.313 | 0.285 |
| Roboflow (YOLO26s, `weights/roboflow_v3`) | 640 | 0.673 | 0.686 | 0.664 | 0.255 | 0.269 |
| Roboflow (YOLO26s, `weights/roboflow_v3`) | 1280 | 0.618 | 0.647 | 0.599 | 0.253 | 0.214 |

- 전체 성능은 동등 수준 → 학습 위치보다 데이터가 성능을 좌우한다.
- 두 모델 모두 스패터가 약하다(AP50 0.2대) → 스패터 데이터 보강이 우선.
