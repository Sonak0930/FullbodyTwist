"""Merge many small boxes of one class into region boxes (e.g. spatter points -> spatter area).
Two boxes join the same group when the gap between them is <= eps (px at the image's full width).
A group becomes a region box if it has >= min_n boxes; smaller groups are dropped (isolated points)."""
from .common import read_boxes, write_boxes
from . import dataset


def _split(idx, r, max_w, max_h, min_n):
    """Recursively halve a group (median cut on the longer side) until its box fits max_w x max_h."""
    x0 = min(r[i][0] for i in idx); x1 = max(r[i][2] for i in idx)
    y0 = min(r[i][1] for i in idx); y1 = max(r[i][3] for i in idx)
    if (x1 - x0 <= max_w and y1 - y0 <= max_h) or len(idx) < 2 * min_n:
        return [idx]
    k = 0 if (x1 - x0) / max_w >= (y1 - y0) / max_h else 1
    idx = sorted(idx, key=lambda i: r[i][k] + r[i][k + 2])
    m = len(idx) // 2
    return _split(idx[:m], r, max_w, max_h, min_n) + _split(idx[m:], r, max_w, max_h, min_n)


def merge_regions(boxes, cls, W, H, eps=60, min_n=5, pad=10, max_frac=(0.3, 0.45), drop_inside=None):
    """drop_inside: class id whose boxes swallow `cls` boxes whose centre lies inside (e.g. rust dots read as spatter)."""
    sel = [b for b in boxes if b[0] == cls]
    if drop_inside is not None:
        big = [b for b in boxes if b[0] == drop_inside]
        sel = [b for b in sel if not any(abs(b[1] - g[1]) <= g[3] / 2 and abs(b[2] - g[2]) <= g[4] / 2 for g in big)]
    rest = [b for b in boxes if b[0] != cls]
    r = [((b[1] - b[3] / 2) * W, (b[2] - b[4] / 2) * H, (b[1] + b[3] / 2) * W, (b[2] + b[4] / 2) * H) for b in sel]
    par = list(range(len(r)))

    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i

    for i in range(len(r)):
        for j in range(i + 1, len(r)):
            gx = max(r[i][0] - r[j][2], r[j][0] - r[i][2], 0)
            gy = max(r[i][1] - r[j][3], r[j][1] - r[i][3], 0)
            if (gx * gx + gy * gy) ** 0.5 <= eps:
                par[find(i)] = find(j)
    groups = {}
    for i in range(len(r)):
        groups.setdefault(find(i), []).append(i)
    out = []
    parts = []
    for g in groups.values():
        if len(g) >= min_n:
            parts += _split(g, r, max_frac[0] * W, max_frac[1] * H, min_n)
    for g in parts:
        x0 = max(0, min(r[i][0] for i in g) - pad); y0 = max(0, min(r[i][1] for i in g) - pad)
        x1 = min(W, max(r[i][2] for i in g) + pad); y1 = min(H, max(r[i][3] for i in g) + pad)
        out.append((cls, (x0 + x1) / 2 / W, (y0 + y1) / 2 / H, (x1 - x0) / W, (y1 - y0) / H))
    return rest + out


def apply_version(version, cls, eps=60, min_n=5, pad=10, max_frac=(0.3, 0.45), drop_inside=None):
    """Rewrite all labels of a version in place. Returns (before, after) counts of class `cls`."""
    import cv2, numpy as np
    from .common import imread
    meta = dataset.load_meta(version); d = dataset.vdir(version); b0 = b1 = 0
    for stem, st in meta['status'].items():
        h, w = imread(d / 'images' / st['image']).shape[:2]
        boxes = read_boxes(d / 'labels' / f'{stem}.txt')
        new = merge_regions(boxes, cls, w, h, eps, min_n, pad, max_frac, drop_inside)
        b0 += sum(b[0] == cls for b in boxes); b1 += sum(b[0] == cls for b in new)
        write_boxes(d / 'labels' / f'{stem}.txt', new)
    return b0, b1
