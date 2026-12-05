"""Draft labels for the generated mapping textures (source_tex/<kind>/*.png).

1. Removes the Gemini sparkle watermark (fixed spot near the bottom-right corner) by inpainting.
2. excess_weld / slag / spatter: the Roboflow-trained YOLO weights of the study model, plus a
   black-hat blob detector for small round spatter droplets YOLO missed.
3. damaged_primer / rust: colour segmentation (primer is light low-saturation gray; the heat band is
   darker or brownish; rust is saturated orange-brown).
Everything is written in YOLO segmentation format (boxes become 4-point polygons), so the five classes
live in one dataset that Roboflow can import. These are DRAFT labels: review them before training.

Usage: python label_tex.py [--conf 0.2] [--imgsz 1280]
Output: tex_dataset/{images,labels,preview}/, tex_dataset/data.yaml
"""
import argparse
from pathlib import Path
import cv2
import numpy as np
from ultralytics import YOLO

HERE = Path(__file__).resolve().parent
SRC = HERE / 'source_tex'
OUT = HERE / 'tex_dataset'
WEIGHTS = HERE.parent / 'study model(weld defect only)' / 'weights' / 'roboflow_v3.pt'
NAMES = ['excess_weld', 'slag', 'spatter', 'damaged_primer', 'rust']
COLORS = [(0, 165, 255), (255, 80, 80), (0, 255, 0), (255, 0, 255), (0, 60, 255)]   # BGR
KINDS = ['wall', 'web', 'erection', 'deck']

ap = argparse.ArgumentParser()
ap.add_argument('--conf', type=float, default=0.2)
ap.add_argument('--imgsz', type=int, default=1280)
a = ap.parse_args()


def imread(p):
    return cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_COLOR)


def imwrite(p, img, ext):
    cv2.imencode(ext, img)[1].tofile(str(p))


def remove_watermark(img):
    """The sparkle sits at ~ (W-112, H-112), ~96 px wide, with a faint glow. Cover it with a clean patch
    of the same steel taken 260 px to the left, blended through a feathered mask."""
    H, W = img.shape[:2]
    x0, y0, x1, y1 = W - 200, H - 200, W - 24, H - 24
    g = cv2.cvtColor(img[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
    bg = cv2.medianBlur(g, 61).astype(np.int16)
    m = ((g.astype(np.int16) - bg) > 4).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m)
    keep = np.zeros_like(m)
    if n > 1:
        keep[lab == 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))] = 1   # the star is the largest bright blob
    keep = cv2.dilate(keep, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31))).astype(np.float32)
    a = cv2.GaussianBlur(keep, (0, 0), 6)[..., None]
    src = img[y0:y1, x0 - 260:x1 - 260].astype(np.float32)
    src += img[y0:y1, x0:x1].astype(np.float32).mean((0, 1)) - src.mean((0, 1))   # match brightness
    out = img.copy()
    out[y0:y1, x0:x1] = np.clip(img[y0:y1, x0:x1] * (1 - a) + src * a, 0, 255).astype(np.uint8)
    return out, int(keep.sum())


def spatter_blobs(img, taken):
    """Small, round, dark droplets (2-8 mm = ~6-22 px) that YOLO missed. taken: list of xyxy boxes (px)."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    bh = cv2.morphologyEx(g, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    m = (bh > 38).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(m)
    out = []
    for i in range(1, n):
        x, y, w, h, area = st[i]
        if not (20 <= area <= 450 and 0.5 <= w / max(h, 1) <= 2.0 and area / (w * h) >= 0.5):
            continue
        cx, cy = cen[i]
        if any(bx0 - 4 <= cx <= bx1 + 4 and by0 - 4 <= cy <= by1 + 4 for bx0, by0, bx1, by1 in taken):
            continue
        pad = max(3, int(0.35 * max(w, h)))
        out.append((x - pad, y - pad, x + w + pad, y + h + pad))
    return out


def polys(mask, min_area, eps):
    cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return [cv2.approxPolyDP(c, eps, True).reshape(-1, 2) for c in cs if cv2.contourArea(c) >= min_area]


def colour_labels(img):
    """Masks at half resolution (1376 px wide, ~0.73 mm/px)."""
    s = cv2.resize(img, (img.shape[1] // 2, img.shape[0] // 2), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(s, cv2.COLOR_BGR2HSV)
    h, sat, v = [hsv[..., i].astype(np.int16) for i in range(3)]
    ref = int(np.median(v))                                   # intact primer dominates the frame
    brown = (h >= 4) & (h <= 24) & (sat > 40)
    dark = v < ref - 30
    band = ((dark | brown) * 255).astype(np.uint8)
    band = cv2.medianBlur(band, 5)
    band = cv2.morphologyEx(band, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    band = cv2.morphologyEx(band, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    rust = ((h >= 5) & (h <= 22) & (sat > 90) & (v > 60)).astype(np.uint8) * 255
    rust = cv2.morphologyEx(rust, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    sx, sy = s.shape[1], s.shape[0]
    out = []
    for c, m, amin, eps in ((3, band, 1500, 2.5), (4, rust, 40, 1.5)):
        for p in polys(m, amin, eps):
            if len(p) >= 3:
                out.append((c, p / [sx, sy]))
    return out, band, rust


for d in ('images', 'labels', 'preview'):
    (OUT / d).mkdir(parents=True, exist_ok=True)
model = YOLO(str(WEIGHTS))
assert [model.names[i] for i in sorted(model.names)] == NAMES[:3], model.names

total = np.zeros(5, int)
for kind in KINDS:
    for p in sorted((SRC / kind).glob('*.png')):
        img, wm = remove_watermark(imread(p))
        imwrite(OUT / 'images' / p.name, img, '.png')
        H, W = img.shape[:2]
        rows, cnt = [], np.zeros(5, int)
        r = model.predict(img, imgsz=a.imgsz, conf=a.conf, verbose=False)[0]
        prev = cv2.resize(img, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
        over = prev.copy()
        cl, band, rust = colour_labels(img)
        for c, poly in cl:
            rows.append(f'{c} ' + ' '.join(f'{x:.5f} {y:.5f}' for x, y in poly)); cnt[c] += 1
            pts = (poly * [W // 2, H // 2]).astype(np.int32)
            cv2.fillPoly(over, [pts], COLORS[c]); cv2.polylines(prev, [pts], True, COLORS[c], 2)
        prev = cv2.addWeighted(over, 0.25, prev, 0.75, 0)
        dets = [(tuple(b), int(c)) for b, c in zip(r.boxes.xyxyn.tolist(), r.boxes.cls.tolist())]
        taken = [(x1 * W, y1 * H, x2 * W, y2 * H) for (x1, y1, x2, y2), _ in dets]
        dets += [((x1 / W, y1 / H, x2 / W, y2 / H), 2) for x1, y1, x2, y2 in spatter_blobs(img, taken)]
        for (x1, y1, x2, y2), c in dets:
            cnt[c] += 1
            rows.append(f'{c} {x1:.5f} {y1:.5f} {x2:.5f} {y1:.5f} {x2:.5f} {y2:.5f} {x1:.5f} {y2:.5f}')
            cv2.rectangle(prev, (int(x1 * W / 2), int(y1 * H / 2)), (int(x2 * W / 2), int(y2 * H / 2)), COLORS[c], 2)
        y = 22
        for i, n in enumerate(NAMES):
            cv2.putText(prev, f'{n} {cnt[i]}', (10, y), cv2.FONT_HERSHEY_SIMPLEX, 0.6, COLORS[i], 2, cv2.LINE_AA); y += 22
        imwrite(OUT / 'preview' / (p.stem + '.jpg'), prev, '.jpg')
        (OUT / 'labels' / (p.stem + '.txt')).write_text('\n'.join(rows), encoding='utf-8')
        total += cnt
        print(p.stem, 'wm px', wm, dict(zip(NAMES, cnt.tolist())))

(OUT / 'data.yaml').write_text('path: .\ntrain: images\nval: images\n\nnc: 5\nnames: ' + str(NAMES) + '\n', encoding='utf-8')
print('total', dict(zip(NAMES, total.tolist())))
