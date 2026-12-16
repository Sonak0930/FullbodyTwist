"""Segmentation test: build YOLO-seg region labels (spatter / rust as merged masks, primer polygons as-is, slag / excess_weld as rectangles)
from archive/simulator(ballast tank)/tex_dataset, train yolo11n-seg, and compare with the region-box model (tex_reg2_r01) by pixel overlap.
Run from repo root with .venv_yolo."""
import json, shutil, sys
from pathlib import Path
import cv2, numpy as np

REPO = next(p for p in Path(__file__).resolve().parents if (p / 'frontend').is_dir())
SRC = REPO / 'archive' / 'simulator(ballast tank)' / 'tex_dataset'
OUT = REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training' / 'runs' / 'seg_exp'
NAMES = ['excess_weld', 'slag', 'spatter', 'damaged_primer', 'rust']
S = 4                       # work at 1/4 resolution
R, ER = 8, 5                # dilate / erode radius (px at 1/4 res): merge gap ~ 2*R*S = 64 px full-res
MIN_N = {2: 5, 4: 3}        # min originals per merged region


def imread(p):
    return cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_COLOR)


def parse(stem):
    rows = []
    for l in (SRC / 'labels' / f'{stem}.txt').read_text(encoding='utf-8').splitlines():
        v = l.split()
        if len(v) >= 7:
            rows.append((int(v[0]), np.array(v[1:], float).reshape(-1, 2)))
    return rows


def merged_regions(items, w, h, min_n):
    """items: list of polygons (normalised). Rasterise, dilate, keep components holding >= min_n originals, shrink back."""
    m = np.zeros((h, w), np.uint8)
    cen = []
    for p in items:
        pts = (p * [w, h]).astype(np.int32)
        cv2.fillPoly(m, [pts], 255)
        if m[pts[:, 1].clip(0, h - 1).mean().astype(int), pts[:, 0].clip(0, w - 1).mean().astype(int)] == 0:
            cv2.circle(m, tuple(pts.mean(0).astype(int)), 1, 255, -1)
        cen.append(pts.mean(0))
    k = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    d = cv2.dilate(m, k(R))
    n, lab = cv2.connectedComponents(d)
    cnt = np.zeros(n, int)
    for cx, cy in cen:
        cnt[lab[int(np.clip(cy, 0, h - 1)), int(np.clip(cx, 0, w - 1))]] += 1
    polys = []
    for i in range(1, n):
        if cnt[i] < min_n:
            continue
        comp = cv2.erode(((lab == i) * 255).astype(np.uint8), k(ER))
        cs, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in cs:
            if cv2.contourArea(c) < 100:
                continue
            c = cv2.approxPolyDP(c, 2.0, True).reshape(-1, 2)
            if len(c) >= 3:
                polys.append(c / [w, h])
    return polys


def build(stem, w, h):
    rows = parse(stem)
    rust_src = [p for c, p in rows if c == 4]
    rust_mask = np.zeros((h, w), np.uint8)
    for p in rust_src:
        cv2.fillPoly(rust_mask, [(p * [w, h]).astype(np.int32)], 255)
    sp = []
    for c, p in rows:
        if c == 2:
            cx, cy = p.mean(0) * [w, h]
            if rust_mask[int(np.clip(cy, 0, h - 1)), int(np.clip(cx, 0, w - 1))] == 0:   # drop 'droplets' sitting on rust spots
                sp.append(p)
    out = [(0, p) for c, p in rows if c == 0] + [(1, p) for c, p in rows if c == 1] + [(3, p) for c, p in rows if c == 3]
    out += [(2, p) for p in merged_regions(sp, w, h, MIN_N[2])] + [(4, p) for p in merged_regions(rust_src, w, h, MIN_N[4])]
    return out


def write_dataset():
    split = json.load(open(REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training' / 'runs' / 'tex_reg2_r01' / 'dataset' / 'split.json'))
    ds = OUT / 'dataset'
    if ds.exists():
        shutil.rmtree(ds)
    cnt = np.zeros(5, int)
    for sp, stems in split.items():
        (ds / sp / 'images').mkdir(parents=True); (ds / sp / 'labels').mkdir(parents=True)
        for s in stems:
            shutil.copy2(SRC / 'images' / f'{s}.png', ds / sp / 'images' / f'{s}.png')
            H, W = imread(SRC / 'images' / f'{s}.png').shape[:2]
            lines = []
            for c, p in build(s, W // S, H // S):
                cnt[c] += 1
                lines.append(f'{c} ' + ' '.join(f'{x:.5f} {y:.5f}' for x, y in p.clip(0, 1)))
            (ds / sp / 'labels' / f'{s}.txt').write_text('\n'.join(lines), encoding='utf-8')
    (OUT / 'data.yaml').write_text(f"path: {ds.as_posix()}\ntrain: train/images\nval: val/images\nnc: 5\nnames: {NAMES}\n", encoding='utf-8')
    print('seg label counts', dict(zip(NAMES, cnt.tolist())), flush=True)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    write_dataset()
    if '--build-only' in sys.argv:
        sys.exit()
    from ultralytics import YOLO
    for imgsz in (640,):
        YOLO('yolo11n-seg.pt').train(data=str(OUT / 'data.yaml'), epochs=50, imgsz=imgsz, batch=4, device=0, workers=0,
                                     project=str(OUT), name=f'seg_{imgsz}', exist_ok=True, plots=False, verbose=False)
        r = YOLO(str(OUT / f'seg_{imgsz}' / 'weights' / 'best.pt')).val(data=str(OUT / 'data.yaml'), imgsz=imgsz, batch=1, device=0,
                                                                          workers=0, plots=False, verbose=False, project=str(OUT), name='val_tmp', exist_ok=True)
        res = {'box': {'mAP50': r.box.map50, 'mAP50-95': r.box.map, **{f'AP50_{NAMES[int(c)]}': float(r.box.ap50[i]) for i, c in enumerate(r.box.ap_class_index)}},
               'mask': {'mAP50': r.seg.map50, 'mAP50-95': r.seg.map, **{f'AP50_{NAMES[int(c)]}': float(r.seg.ap50[i]) for i, c in enumerate(r.seg.ap_class_index)}}}
        json.dump(res, open(OUT / f'seg_{imgsz}_metrics.json', 'w'), indent=1, default=float)
        print(json.dumps(res, indent=1, default=float))
    print('ALLDONE', flush=True)
