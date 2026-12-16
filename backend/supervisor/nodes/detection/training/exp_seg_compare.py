"""Pixel-overlap comparison on the val images, against the segmentation (mask) labels:
region-box model (tex_reg2_r01) vs segmentation model (seg_exp/seg_640). Per class: IoU, precision (pred pixels inside GT), recall."""
import json, sys
from pathlib import Path
import cv2, numpy as np
sys.path.insert(0, str(Path(__file__).parent))
from exp_seg import OUT, NAMES, REPO, imread
from ultralytics import YOLO

ds = OUT / 'dataset' / 'val'
S = 4; CONF = 0.25
box_model = YOLO(str(REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training' / 'runs' / 'tex_reg2_r01' / 'best.pt'))
seg_model = YOLO(str(OUT / 'seg_640' / 'weights' / 'best.pt'))
acc = {m: {c: np.zeros(3) for c in range(5)} for m in ('box', 'seg')}   # inter, pred, gt
for img in sorted((ds / 'images').iterdir()):
    H, W = imread(img).shape[:2]; h, w = H // S, W // S
    gt = [np.zeros((h, w), np.uint8) for _ in range(5)]
    for l in (ds / 'labels' / f'{img.stem}.txt').read_text(encoding='utf-8').splitlines():
        v = l.split(); gt[int(v[0])] = cv2.fillPoly(gt[int(v[0])], [(np.array(v[1:], float).reshape(-1, 2) * [w, h]).astype(np.int32)], 1)
    for name, model in (('box', box_model), ('seg', seg_model)):
        r = model.predict(str(img), imgsz=640, conf=CONF, verbose=False, device=0)[0]
        pr = [np.zeros((h, w), np.uint8) for _ in range(5)]
        if name == 'box':
            for c, (x1, y1, x2, y2) in zip(r.boxes.cls.tolist(), r.boxes.xyxyn.tolist()):
                cv2.rectangle(pr[int(c)], (int(x1 * w), int(y1 * h)), (int(x2 * w), int(y2 * h)), 1, -1)
        elif r.masks is not None:
            for c, poly in zip(r.boxes.cls.tolist(), r.masks.xyn):
                if len(poly) >= 3:
                    cv2.fillPoly(pr[int(c)], [(poly * [w, h]).astype(np.int32)], 1)
        for c in range(5):
            acc[name][c] += [(pr[c] & gt[c]).sum(), pr[c].sum(), gt[c].sum()]
res = {}
for name in acc:
    res[name] = {}
    for c in range(5):
        i, p, g = acc[name][c]
        res[name][NAMES[c]] = {'IoU': i / (p + g - i) if p + g - i else None, 'precision': i / p if p else None, 'recall': i / g if g else None}
json.dump(res, open(OUT / 'pixel_compare.json', 'w'), indent=1)
f = lambda v: '  -  ' if v is None else f'{v:.2f}'
print('class'.ljust(15), 'model  IoU   prec  recall')
for c in NAMES:
    for name in ('box', 'seg'):
        v = res[name][c]; print(c.ljust(15), name.ljust(5), f(v['IoU']), ' ', f(v['precision']), ' ', f(v['recall']))
