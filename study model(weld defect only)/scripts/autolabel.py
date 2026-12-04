"""생성 이미지에서 용접 결함 3종(excess_weld, slag, spatter)을 탐지해
박스를 그린 이미지와 YOLO 라벨(txt)을 저장한다.

사용 예:
  python scripts/autolabel.py data/raw/표면처리_0001_before.png
  python scripts/autolabel.py data/raw
  python scripts/autolabel.py <이미지 또는 폴더> --weights <가중치.pt> --conf 0.25

결과 (실행할 때마다 새 폴더, 덮어쓰지 않음):
  outputs/autolabel/<날짜시간>/boxed/   박스 그린 이미지
  outputs/autolabel/<날짜시간>/labels/  YOLO 라벨 txt (class x_center y_center w h, 0~1)
"""
import argparse, time
from pathlib import Path
import cv2
from ultralytics import YOLO

BASE = Path(__file__).resolve().parent.parent
DEFAULT_WEIGHTS = BASE / 'weights' / 'roboflow_v3.pt'
CLASSES = ['excess_weld', 'slag', 'spatter']
COLORS = {0: (0, 165, 255), 1: (255, 80, 80), 2: (0, 255, 0)}  # BGR: 주황, 파랑, 초록
EXTS = {'.png', '.jpg', '.jpeg', '.bmp'}

p = argparse.ArgumentParser()
p.add_argument('source', help='이미지 파일 또는 폴더')
p.add_argument('--weights', default=str(DEFAULT_WEIGHTS))
p.add_argument('--conf', type=float, default=0.25)
p.add_argument('--imgsz', type=int, default=640)
p.add_argument('--out', default=str(BASE / 'outputs' / 'autolabel'))
a = p.parse_args()

src = Path(a.source)
images = [src] if src.is_file() else sorted(f for f in src.iterdir() if f.suffix.lower() in EXTS)
out = Path(a.out) / time.strftime('%Y%m%d_%H%M%S')
(out / 'boxed').mkdir(parents=True); (out / 'labels').mkdir()

model = YOLO(a.weights)
assert [model.names[i] for i in sorted(model.names)] == CLASSES, f'클래스 순서 불일치: {model.names}'

for img_path in images:
    r = model.predict(str(img_path), imgsz=a.imgsz, conf=a.conf, verbose=False)[0]
    img = r.orig_img.copy()
    lines, count = [], [0, 0, 0]
    for (x1, y1, x2, y2), c, s, xywhn in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist(),
                                            r.boxes.conf.tolist(), r.boxes.xywhn.tolist()):
        c = int(c); count[c] += 1
        lines.append(f'{c} ' + ' '.join(f'{v:.6f}' for v in xywhn))
        cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), COLORS[c], 2)
        cv2.putText(img, f'{CLASSES[c]} {s:.2f}', (int(x1), max(12, int(y1) - 4)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, COLORS[c], 1, cv2.LINE_AA)
    cv2.imencode('.jpg', img)[1].tofile(str(out / 'boxed' / f'{img_path.stem}.jpg'))  # 한글 경로 대응
    (out / 'labels' / f'{img_path.stem}.txt').write_text('\n'.join(lines), encoding='utf-8')
    print(f'{img_path.name}: ' + ', '.join(f'{n} {k}' for n, k in zip(CLASSES, count)))

print('저장 위치:', out)
