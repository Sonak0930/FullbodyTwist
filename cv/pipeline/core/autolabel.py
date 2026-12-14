"""Draft box labels for a dataset version.
Model boxes (default: study-model weights, or the latest trained run) + rule-based extras for the
5-class paint set (spatter blobs, damaged_primer / rust colour segmentation, reduced to boxes).
Adapted from archive/simulator(ballast tank)/label_tex.py.
"""
import cv2
import numpy as np
from pathlib import Path
from .common import DEFAULT_WEIGHTS, CLASSES, imread, write_boxes, read_boxes, write_shapes
from . import dataset, segment

_models = {}


def get_model(weights):
    from ultralytics import YOLO
    key = str(weights)
    if key not in _models:
        _models[key] = YOLO(key)
    return _models[key]


def spatter_blobs(img, taken):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    bh = cv2.morphologyEx(g, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    n, lab, st, cen = cv2.connectedComponentsWithStats((bh > 38).astype(np.uint8))
    out = []
    for i in range(1, n):
        x, y, w, h, area = st[i]
        if not (20 <= area <= 450 and 0.5 <= w / max(h, 1) <= 2.0 and area / (w * h) >= 0.5):
            continue
        cx, cy = cen[i]
        if any(a - 4 <= cx <= c + 4 and b - 4 <= cy <= d + 4 for a, b, c, d in taken):
            continue
        pad = max(3, int(0.35 * max(w, h)))
        out.append((x - pad, y - pad, x + w + pad, y + h + pad))
    return out


def _colour_masks(img):
    s = cv2.resize(img, (img.shape[1] // 2, img.shape[0] // 2), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(s, cv2.COLOR_BGR2HSV)
    h, sat, v = [hsv[..., i].astype(np.int16) for i in range(3)]
    ref = int(np.median(v))
    band = ((((h >= 4) & (h <= 24) & (sat > 40)) | (v < ref - 30)) * 255).astype(np.uint8)
    band = cv2.medianBlur(band, 5)
    band = cv2.morphologyEx(band, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    band = cv2.morphologyEx(band, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    rust = ((h >= 5) & (h <= 22) & (sat > 90) & (v > 60)).astype(np.uint8) * 255
    rust = cv2.morphologyEx(rust, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    return band, rust, s.shape[1], s.shape[0]


def colour_boxes(img):
    """damaged_primer (3) and rust (4) as boxes (xyxy normalised)."""
    band, rust, sx, sy = _colour_masks(img); out = []
    for c, m, amin in ((3, band, 1500), (4, rust, 40)):
        cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for k in cs:
            if cv2.contourArea(k) >= amin:
                x, y, w, hh = cv2.boundingRect(k)
                out.append((c, x / sx, y / sy, (x + w) / sx, (y + hh) / sy))
    return out


def colour_polys(img):
    """damaged_primer (3) and rust (4) outlines as normalised polygons."""
    band, rust, sx, sy = _colour_masks(img); out = []
    for c, m, amin, eps in ((3, band, 1500, 2.5), (4, rust, 40, 1.5)):
        cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for k in cs:
            if cv2.contourArea(k) >= amin:
                p = cv2.approxPolyDP(k, eps, True).reshape(-1, 2)
                if len(p) >= 3:
                    out.append((c, (p / [sx, sy]).tolist()))
    return out


def label_image(img, model, conf=0.2, imgsz=1280, rules=True, n_classes=5):
    H, W = img.shape[:2]
    r = model.predict(img, imgsz=imgsz, conf=conf, verbose=False)[0]
    boxes = []   # (c, cx, cy, w, h, conf)
    for (x1, y1, x2, y2), c, s in zip(r.boxes.xyxyn.tolist(), r.boxes.cls.tolist(), r.boxes.conf.tolist()):
        boxes.append((int(c), (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1, s))
    if rules and n_classes >= 5:
        taken = [((b[1] - b[3] / 2) * W, (b[2] - b[4] / 2) * H, (b[1] + b[3] / 2) * W, (b[2] + b[4] / 2) * H) for b in boxes]
        have = {b[0] for b in boxes}
        if 2 not in have or True:   # model never saw spatter blobs it missed; always add the rule-based ones
            for x1, y1, x2, y2 in spatter_blobs(img, taken):
                boxes.append((2, (x1 + x2) / 2 / W, (y1 + y2) / 2 / H, (x2 - x1) / W, (y2 - y1) / H, 0.0))
        if not any(b[0] in (3, 4) for b in boxes):   # a trained 5-class model already covers these
            for c, x1, y1, x2, y2 in colour_boxes(img):
                boxes.append((c, (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1, 0.0))
    return boxes


def _rect(cx, cy, w, h):
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]


def label_image_seg(img, model, conf=0.2, imgsz=1280):
    """Polygon labels. A segmentation model gives masks directly. A box model (study-model weights) gives
    boxes for classes 0-2 -> rectangles; spatter droplets / rust spots / primer band come from the rules, and
    spatter + rust are merged into region masks."""
    H, W = img.shape[:2]
    if getattr(model, 'task', 'detect') == 'segment':
        r = model.predict(img, imgsz=imgsz, conf=conf, verbose=False)[0]
        if r.masks is None:
            return []
        return [(int(c), [[float(x), float(y)] for x, y in poly]) for c, poly in zip(r.boxes.cls.tolist(), r.masks.xyn) if len(poly) >= 3]
    boxes = label_image(img, model, conf, imgsz, rules=False)
    taken = [((b[1] - b[3] / 2) * W, (b[2] - b[4] / 2) * H, (b[1] + b[3] / 2) * W, (b[2] + b[4] / 2) * H) for b in boxes]
    shapes = [(b[0], _rect(*b[1:5])) for b in boxes]
    for x1, y1, x2, y2 in spatter_blobs(img, taken):
        shapes.append((2, _rect((x1 + x2) / 2 / W, (y1 + y2) / 2 / H, (x2 - x1) / W, (y2 - y1) / H)))
    shapes += colour_polys(img)
    shapes = segment.regionize(shapes, 2, W, H, min_n=5, drop_inside=4)
    return segment.regionize(shapes, 4, W, H, min_n=3)


def run(version, weights=None, conf=0.2, imgsz=1280, only_unreviewed=True, rules=True):
    """Label images in a version. Skips images already reviewed/approved unless only_unreviewed=False."""
    meta = dataset.load_meta(version); d = dataset.vdir(version)
    weights = Path(weights or DEFAULT_WEIGHTS)
    model = get_model(weights)
    names = [model.names[i] for i in sorted(model.names)]
    n_cls = len(meta['classes']); seg_task = meta.get('task', 'detect') == 'segment'
    # class-id remap is only safe when the model names are a prefix of the version classes
    assert names == meta['classes'][:len(names)], f'class mismatch model={names} version={meta["classes"]}'
    done = 0; conf_map = {}
    for stem, st in meta['status'].items():
        if only_unreviewed and (st.get('approved') or st.get('reviewed')):
            continue
        img = imread(d / 'images' / st['image'])
        if seg_task:
            shapes = label_image_seg(img, model, conf, imgsz)
            write_shapes(d / 'labels' / f'{stem}.txt', shapes)
            st['n_boxes'] = len(shapes); st['min_conf'] = None
        else:
            boxes = label_image(img, model, conf, imgsz, rules, n_cls)
            write_boxes(d / 'labels' / f'{stem}.txt', [b[:5] for b in boxes])
            st['n_boxes'] = len(boxes)
            confs = [b[5] for b in boxes if b[5] > 0]
            st['min_conf'] = round(min(confs), 3) if confs else None
        st['source'] = f'auto:{weights.name}'
        done += 1
    dataset.save_meta(version, meta)
    return done
