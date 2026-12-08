"""Rust-only 4-fold cross-validation (by image) on the 20 texture images: which rust label definition is learnable?
defs: cur_box (tex_reg2 boxes), cur_seg (seg_t1 polygons), new_box / new_seg (cluster of orange dots, see rust_clusters).
Usage: python exp_rust.py [def ...]"""
import sys, json, shutil, cv2, numpy as np
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from core.common import DATA, RUNS, imread, read_shapes, write_shapes, write_boxes, read_boxes

OUT = RUNS / 'rust_cv'; OUT.mkdir(exist_ok=True)
SRC = DATA / 'tex_raw' / 'images'


def rust_clusters(img, min_dots=20, max_dot=240, gap=56, pad=12):
    """Orange-dot clusters -> polygons (normalised). Dots = small saturated orange blobs (half-res); clusters = dots
    within `gap` px (full-res); a cluster needs >= min_dots dots. Big orange blobs (slag edge tint) are not dots."""
    H, W = img.shape[:2]
    s = cv2.resize(img, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(s, cv2.COLOR_BGR2HSV)
    h, sat, v = [hsv[..., i] for i in range(3)]
    m = ((h >= 5) & (h <= 22) & (sat > 90) & (v > 60)).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(m)
    dots = np.zeros_like(m)
    for i in range(1, n):
        if 2 <= st[i, 4] <= max_dot // 4 * 1:   # half-res area
            dots[lab == i] = 1
    n2, lab2, st2, cen2 = cv2.connectedComponentsWithStats(dots)
    pts = [tuple(cen2[i]) for i in range(1, n2)]
    ds = np.zeros_like(m)
    for x, y in pts:
        cv2.circle(ds, (int(x), int(y)), 2, 1, -1)
    R = gap // 4
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * R + 1, 2 * R + 1))
    nc, lc = cv2.connectedComponents(cv2.dilate(ds, k))
    cnt = np.zeros(nc, int)
    for x, y in pts:
        cnt[lc[int(y), int(x)]] += 1
    out = []
    for i in range(1, nc):
        if cnt[i] < min_dots:
            continue
        comp = ((lc == i) * 255).astype(np.uint8)
        comp = cv2.erode(comp, k)  # undo the dilation
        comp = cv2.dilate(comp, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (pad + 1, pad + 1)))
        cs, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in cs:
            if cv2.contourArea(c) < 200:
                continue
            c = cv2.approxPolyDP(c, 3.0, True).reshape(-1, 2)
            if len(c) >= 3:
                out.append((c / [W // 2, H // 2]).tolist())
    return out


def build(name):
    d = OUT / name; (d / 'images').mkdir(parents=True, exist_ok=True); (d / 'labels').mkdir(exist_ok=True)
    seg = name.endswith('_seg')
    for f in sorted(SRC.glob('*.png')):
        shutil.copy2(f, d / 'images' / f.name) if not (d / 'images' / f.name).exists() else None
        lab = d / 'labels' / (f.stem + '.txt')
        if name.startswith('cur'):
            ver = 'seg_t1' if seg else 'tex_reg2'
            shapes = [(0, p) for c, p in read_shapes(DATA / ver / 'labels' / (f.stem + '.txt')) if c == 4]
        else:
            shapes = [(0, p) for p in rust_clusters(imread(f))]
        if seg:
            write_shapes(lab, shapes)
        else:
            boxes = []
            for _, p in shapes:
                a = np.asarray(p); x0, y0 = a.min(0); x1, y1 = a.max(0)
                boxes.append((0, (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0))
            write_boxes(lab, boxes)
    return d


def cv(name, epochs=50, imgsz=640):
    from ultralytics import YOLO
    d = build(name); seg = name.endswith('_seg')
    stems = sorted(p.stem for p in (d / 'images').glob('*.png'))
    groups = {}
    for s in stems:
        groups.setdefault(s.rsplit('_', 1)[0], []).append(s)
    folds = [[g[k] for g in groups.values() if k < len(g)] for k in range(5)]   # each fold: 1 image per group (4 imgs)
    res = []
    for k, val in enumerate(folds):
        tr = [s for s in stems if s not in val]
        (d / f'train{k}.txt').write_text('\n'.join((d / 'images' / f'{s}.png').as_posix() for s in tr))
        (d / f'val{k}.txt').write_text('\n'.join((d / 'images' / f'{s}.png').as_posix() for s in val))
        y = d / f'data{k}.yaml'
        y.write_text(f"path: {d.as_posix()}\ntrain: train{k}.txt\nval: val{k}.txt\nnc: 1\nnames: ['rust']\n")
        m = YOLO('yolo11n-seg.pt' if seg else 'yolo11n.pt')
        m.train(data=str(y), epochs=epochs, imgsz=imgsz, batch=4, device=0, workers=0, project=str(d / 'runs'), name=f'f{k}',
                exist_ok=True, plots=False, verbose=False)
        v = YOLO(str(d / 'runs' / f'f{k}' / 'weights' / 'best.pt')).val(data=str(y), imgsz=imgsz, batch=1, device=0, workers=0,
                                                                          plots=False, verbose=False, conf=0.001)
        nl = sum(len(read_boxes(d / 'labels' / f'{s}.txt')) for s in val)
        r = {'fold': k, 'val': val, 'n_gt': nl, 'box_AP50': float(v.box.map50), 'box_P': float(v.box.mp), 'box_R': float(v.box.mr)}
        if seg:
            r['mask_AP50'] = float(v.seg.map50)
        res.append(r); print(name, r, flush=True)
    ap = [r['box_AP50'] for r in res if r['n_gt']]
    summ = {'def': name, 'mean_box_AP50': float(np.mean(ap)), 'n_gt_total': sum(r['n_gt'] for r in res)}
    if seg:
        summ['mean_mask_AP50'] = float(np.mean([r['mask_AP50'] for r in res if r['n_gt']]))
    json.dump({'summary': summ, 'folds': res}, open(OUT / f'{name}.json', 'w'), indent=1)
    print('SUMMARY', summ, flush=True)


if __name__ == '__main__':
    if sys.argv[1:2] == ['build']:
        for n in sys.argv[2:]:
            d = build(n); print(n, sum(len(read_boxes(p)) for p in (d / 'labels').glob('*.txt')), 'rust boxes')
    else:
        for n in sys.argv[1:]:
            cv(n)
