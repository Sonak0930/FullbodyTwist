"""Evaluate a run on its val split: per-class P/R/AP, error images (FP/FN), saved to runs/<run>/metrics.json."""
from pathlib import Path
import numpy as np
from .common import RUNS, read_json, write_json, read_boxes, read_shapes, imread, poly_mask
from . import dataset


def iou(a, b):
    ax1, ay1, ax2, ay2 = a[0] - a[2] / 2, a[1] - a[3] / 2, a[0] + a[2] / 2, a[1] + a[3] / 2
    bx1, by1, bx2, by2 = b[0] - b[2] / 2, b[1] - b[3] / 2, b[0] + b[2] / 2, b[1] + b[3] / 2
    iw = max(0, min(ax2, bx2) - max(ax1, bx1)); ih = max(0, min(ay2, by2) - max(ay1, by1))
    inter = iw * ih
    u = a[2] * a[3] + b[2] * b[3] - inter
    return inter / u if u > 0 else 0


def mask_iou(a, b):
    i = (a & b).sum(); u = (a | b).sum()
    return float(i) / float(u) if u else 0.0


def evaluate_seg(run, conf=0.25, imgsz=None, iou_thr=0.5):
    """Mask metrics (ultralytics) + per-image instance matching by mask IoU at 1/4 resolution."""
    from ultralytics import YOLO
    rd = RUNS / run; cfg = read_json(rd / 'config.json')
    data = Path(cfg['data']); ds = data.parent
    names = dataset.load_meta(cfg['version'])['classes']
    imgsz = imgsz or cfg['imgsz']
    model = YOLO(str(rd / 'best.pt'))
    v = model.val(data=str(data), imgsz=imgsz, batch=1, device=cfg['device'], verbose=False, plots=False,
                  project=str(rd), name='val', exist_ok=True, workers=0)
    per = {}
    for i, ci in enumerate(v.seg.ap_class_index):
        per[names[int(ci)]] = {'P': float(v.seg.p[i]), 'R': float(v.seg.r[i]),
                               'AP50': float(v.seg.ap50[i]), 'AP50-95': float(v.seg.ap[i])}
    tp = np.zeros(len(names), int); fp = np.zeros(len(names), int); fn = np.zeros(len(names), int)
    inter = np.zeros(len(names)); pred_px = np.zeros(len(names)); gt_px = np.zeros(len(names))
    images = []
    for img in sorted((ds / 'val' / 'images').iterdir()):
        H, W = imread(img).shape[:2]; h, w = H // 4, W // 4
        gt = [(c, poly_mask(p, w, h)) for c, p in read_shapes(ds / 'val' / 'labels' / f'{img.stem}.txt')]
        r = model.predict(str(img), imgsz=imgsz, conf=conf, verbose=False, device=cfg['device'])[0]
        pr = [(int(c), poly_mask(poly, w, h)) for c, poly in zip(r.boxes.cls.tolist(), r.masks.xyn) if len(poly) >= 3] if r.masks is not None else []
        used = set(); itp = ifp = 0
        for c, pm in pr:
            best, bj = 0, -1
            for j, (gc, gm) in enumerate(gt):
                if j in used or gc != c:
                    continue
                o = mask_iou(pm, gm)
                if o > best:
                    best, bj = o, j
            if best >= iou_thr:
                used.add(bj); tp[c] += 1; itp += 1
            else:
                fp[c] += 1; ifp += 1
        ifn = 0
        for j, (gc, gm) in enumerate(gt):
            if j not in used:
                fn[gc] += 1; ifn += 1
        for c in range(len(names)):
            pu = np.zeros((h, w), bool); gu = np.zeros((h, w), bool)
            for pc, pm in pr:
                if pc == c: pu |= pm
            for gc, gm in gt:
                if gc == c: gu |= gm
            inter[c] += (pu & gu).sum(); pred_px[c] += pu.sum(); gt_px[c] += gu.sum()
        images.append({'image': img.name, 'stem': img.stem, 'tp': itp, 'fp': ifp, 'fn': ifn, 'gt': len(gt), 'pred': len(pr)})
    images.sort(key=lambda x: -(x['fp'] + x['fn']))
    out = {'run': run, 'task': 'segment', 'imgsz': imgsz, 'conf': conf,
           'overall': {'P': float(v.seg.mp), 'R': float(v.seg.mr), 'mAP50': float(v.seg.map50), 'mAP50-95': float(v.seg.map),
                       'box_mAP50': float(v.box.map50)},
           'per_class': per,
           'counts': {n: {'tp': int(tp[i]), 'fp': int(fp[i]), 'fn': int(fn[i])} for i, n in enumerate(names)},
           'pixels': {n: {'IoU': float(inter[i] / (pred_px[i] + gt_px[i] - inter[i])) if pred_px[i] + gt_px[i] - inter[i] else None,
                          'precision': float(inter[i] / pred_px[i]) if pred_px[i] else None,
                          'recall': float(inter[i] / gt_px[i]) if gt_px[i] else None} for i, n in enumerate(names)},
           'images': images}
    write_json(rd / 'metrics.json', out)
    return out


def evaluate(run, conf=0.25, imgsz=None, iou_thr=0.5):
    from ultralytics import YOLO
    rd = RUNS / run; cfg = read_json(rd / 'config.json')
    if cfg.get('task', 'detect') == 'segment':
        return evaluate_seg(run, conf, imgsz, iou_thr)
    data = Path(cfg['data']); ds = data.parent
    names = dataset.load_meta(cfg['version'])['classes']
    imgsz = imgsz or cfg['imgsz']
    model = YOLO(str(rd / 'best.pt'))
    # official ultralytics val metrics
    v = model.val(data=str(data), imgsz=imgsz, batch=1, device=cfg['device'], verbose=False, plots=False,
                  project=str(rd), name='val', exist_ok=True, workers=0)
    per = {}
    for i, ci in enumerate(v.box.ap_class_index):
        per[names[int(ci)]] = {'P': float(v.box.p[i]), 'R': float(v.box.r[i]),
                               'AP50': float(v.box.ap50[i]), 'AP50-95': float(v.box.ap[i])}
    # per-image errors at fixed conf, greedy IoU matching
    tp = np.zeros(len(names), int); fp = np.zeros(len(names), int); fn = np.zeros(len(names), int)
    images = []
    for img in sorted((ds / 'val' / 'images').iterdir()):
        gt = read_boxes(ds / 'val' / 'labels' / f'{img.stem}.txt')
        r = model.predict(str(img), imgsz=imgsz, conf=conf, verbose=False, device=cfg['device'])[0]
        pr = [(int(c), *xywhn) for c, xywhn in zip(r.boxes.cls.tolist(), r.boxes.xywhn.tolist())]
        used = set(); itp = ifp = 0
        for p in sorted(pr, key=lambda x: 0):
            best, bj = 0, -1
            for j, g in enumerate(gt):
                if j in used or g[0] != p[0]:
                    continue
                o = iou(p[1:], g[1:])
                if o > best:
                    best, bj = o, j
            if best >= iou_thr:
                used.add(bj); tp[p[0]] += 1; itp += 1
            else:
                fp[p[0]] += 1; ifp += 1
        ifn = 0
        for j, g in enumerate(gt):
            if j not in used:
                fn[g[0]] += 1; ifn += 1
        images.append({'image': img.name, 'stem': img.stem, 'tp': itp, 'fp': ifp, 'fn': ifn, 'gt': len(gt), 'pred': len(pr)})
    images.sort(key=lambda x: -(x['fp'] + x['fn']))
    out = {'run': run, 'imgsz': imgsz, 'conf': conf,
           'overall': {'P': float(v.box.mp), 'R': float(v.box.mr), 'mAP50': float(v.box.map50), 'mAP50-95': float(v.box.map)},
           'per_class': per,
           'counts': {n: {'tp': int(tp[i]), 'fp': int(fp[i]), 'fn': int(fn[i])} for i, n in enumerate(names)},
           'images': images}
    write_json(rd / 'metrics.json', out)
    return out
