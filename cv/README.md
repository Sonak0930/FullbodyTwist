# cv (컴퓨터 비전)

선체 결함 탐지 모델(YOLO)을 우리 데이터로 다시 학습(파인튜닝)하는 곳. 이미 학습된 YOLO나 직전 `best.pt`에서 출발해 결함 5종(excess_weld, slag, spatter, damaged_primer, rust)에 맞춘다. 학습한 모델로 실제 탐지하는 일은 `backend/supervisor/`가 한다.

| 폴더 | 내용 |
|---|---|
| `pipeline/` | 라벨링 → 학습 → 평가 → 재학습 웹앱과 CLI. 자동 초벌 라벨, 사람 검수, YOLO 학습, 클래스별 평가. 실행법은 `pipeline/README.md` |
| `weights/` | 지금 쓰는 가중치. `roboflow_v3.pt`는 슈퍼바이저 탐지(`backend/supervisor/nodes/detection.py`)와 pipeline 자동 라벨의 기본값 |
| `../dashboard_mingyu/public/assets/rendered_tiles/` | (다른 폴더) 대시보드 칸 사진 + 정답 라벨. `pipeline/cli.py tiles`로 학습 데이터 버전을 만든다 (결함 7종) |
| `assets/cutouts/` | 결함별 컷아웃과 참고 사진 (데이터셋 만들 때 재료) |

슈퍼바이저는 `pipeline/core/autolabel.py`의 `label_image()`를 가져다 쓴다. 이 파일이나 `core/common.py`의 경로를 바꾸면 슈퍼바이저도 같이 확인한다.

2026-12-14: 최상위 `pipeline/`, `cutouts/`를 이 폴더로 옮기고, 가중치를 `pipeline/weights/`에서 `weights/`로 뺐다.
