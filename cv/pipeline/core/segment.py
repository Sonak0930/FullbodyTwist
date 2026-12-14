"""Region masks from many small shapes (spatter droplets, rust spots): rasterise at 1/4 resolution, dilate so near
neighbours fuse, keep fused groups that hold at least `min_n` originals, shrink back, trace the outline as a polygon."""
import cv2
import numpy as np
from .common import read_shapes, write_shapes, imread, poly_mask
from . import dataset

S = 4


def merged_regions(polys, w, h, min_n=5, gap_px=64, shrink=0.6):
    """polys: list of (n, 2) normalised polygons; (w, h) = full-resolution image size. Returns a list of polygons."""
    if not polys:
        return []
    sw, sh = max(1, w // S), max(1, h // S)
    R = max(1, round(gap_px / 2 / S)); ER = max(0, round(R * shrink))
    m = np.zeros((sh, sw), np.uint8); cen = []
    for p in polys:
        pts = np.round(np.asarray(p, float) * [sw, sh]).astype(np.int32)
        cv2.fillPoly(m, [pts], 255)
        c = pts.mean(0); cen.append(c)
        cv2.circle(m, (int(np.clip(c[0], 0, sw - 1)), int(np.clip(c[1], 0, sh - 1))), 1, 255, -1)   # tiny shapes survive
    k = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    n, lab = cv2.connectedComponents(cv2.dilate(m, k(R)))
    cnt = np.zeros(n, int)
    for cx, cy in cen:
        cnt[lab[int(np.clip(cy, 0, sh - 1)), int(np.clip(cx, 0, sw - 1))]] += 1
    out = []
    for i in range(1, n):
        if cnt[i] < min_n:
            continue
        comp = ((lab == i) * 255).astype(np.uint8)
        if ER:
            comp = cv2.erode(comp, k(ER))
        cs, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in cs:
            if cv2.contourArea(c) < 100:
                continue
            c = cv2.approxPolyDP(c, 2.0, True).reshape(-1, 2)
            if len(c) >= 3:
                out.append((c / [sw, sh]).tolist())
    return out


def regionize(shapes, cls, w, h, min_n=5, gap_px=64, drop_inside=None):
    """Replace all shapes of class `cls` by merged regions. drop_inside: class whose area swallows `cls` shapes
    whose centre lies in it (e.g. rust spots read as spatter droplets)."""
    sel = [p for c, p in shapes if c == cls]
    rest = [(c, p) for c, p in shapes if c != cls]
    if drop_inside is not None:
        sw, sh = max(1, w // S), max(1, h // S)
        m = np.zeros((sh, sw), bool)
        for c, p in shapes:
            if c == drop_inside:
                m |= poly_mask(p, sw, sh)
        keep = []
        for p in sel:
            cx, cy = np.asarray(p).mean(0) * [sw, sh]
            if not m[int(np.clip(cy, 0, sh - 1)), int(np.clip(cx, 0, sw - 1))]:
                keep.append(p)
        sel = keep
    return rest + [(cls, p) for p in merged_regions(sel, w, h, min_n, gap_px)]


def apply_version(version, cls, min_n=5, gap_px=64, drop_inside=None):
    """Rewrite the labels of a segment version in place. Returns (shapes before, shapes after) for `cls`."""
    meta = dataset.load_meta(version); d = dataset.vdir(version); b0 = b1 = 0
    for stem, st in meta['status'].items():
        h, w = imread(d / 'images' / st['image']).shape[:2]
        shapes = read_shapes(d / 'labels' / f'{stem}.txt')
        new = regionize(shapes, cls, w, h, min_n, gap_px, drop_inside)
        b0 += sum(c == cls for c, _ in shapes); b1 += sum(c == cls for c, _ in new)
        write_shapes(d / 'labels' / f'{stem}.txt', new)
    return b0, b1
