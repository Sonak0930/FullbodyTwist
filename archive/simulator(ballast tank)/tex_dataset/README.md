# 매핑용 텍스처 데이터셋 (초벌 라벨)

`../source_tex/` 의 제미나이 생성 이미지 20장(종류별 5장)을 `../label_tex.py` 로 처리한 결과.

- `images/` 워터마크(오른쪽 아래 별)를 지운 이미지, 2752×1536, 약 0.36 mm/px
- `labels/` YOLO 세그멘테이션 형식 라벨 (박스도 4점 폴리곤으로 저장)
- `preview/` 라벨을 겹친 확인용 이미지 (절반 크기)
- `data.yaml` 클래스 5종

| id | 클래스 | 순서도 단계 | 만든 방법 |
|---|---|---|---|
| 0 | excess_weld | B3 | 학습된 YOLO (`study model(weld defect only)/weights/roboflow_v3.pt`) |
| 1 | slag | B1 | 학습된 YOLO |
| 2 | spatter | B2 | 학습된 YOLO + 작은 원형 어두운 점 검출(블랙햇) |
| 3 | damaged_primer | B5 | 색 분할: 주변 프라이머보다 어둡거나 갈색인 띠 |
| 4 | rust | B5 | 색 분할: 채도 높은 주황·갈색 |

B4(날카로운 모서리)는 형상 정보라 이미지 라벨이 없다.

## 주의 (사람 검수 필요)

- 초벌 라벨이다. 학습에 쓰기 전에 Roboflow 등에서 검수한다.
- excess_weld 는 비드 위 슬래그 덩어리를 비드 돌출로 잡는 경우가 있다.
- damaged_primer 띠는 비드와 보강재 자리를 포함한 "용접 영향 영역 전체"로 잡힌다. 바닥(deck) 이미지에서는 위쪽 벽면 띠도 포함된다.
- spatter 는 이미지당 100~600개로 많다. 생성 이미지 자체에 방울이 많다.

다시 만들기: `python label_tex.py` (`archive/simulator(ballast tank)` 폴더에서 실행, `--conf`, `--imgsz` 조정 가능)
