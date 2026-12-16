"""Shared paths, class list and small helpers."""
import json
from pathlib import Path
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent          # pipeline/
REPO = next(p for p in ROOT.parents if (p / 'frontend').is_dir())   # 저장소 루트 (frontend 폴더가 있는 곳)
DATA = ROOT / 'data'
RUNS = ROOT / 'runs'
DEFAULT_WEIGHTS = REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'weights' / 'roboflow_v3.pt'
CLASSES = ['excess_weld', 'slag', 'spatter', 'damaged_primer', 'rust']
EXTS = {'.png', '.jpg', '.jpeg', '.bmp'}


def imread(p):
    return cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_COLOR)


def imwrite(p, img):
    ext = Path(p).suffix or '.png'
    cv2.imencode(ext, img)[1].tofile(str(p))


def read_json(p, default=None):
    p = Path(p)
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else default


def write_json(p, obj):
    Path(p).write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding='utf-8')


def parse_label_line(line):
    """'c cx cy w h' (box) or 'c x1 y1 x2 y2 ...' (polygon) -> (cls, cx, cy, w, h) normalised."""
    v = line.split()
    if len(v) < 5:
        return None
    c = int(float(v[0])); f = [float(x) for x in v[1:]]
    if len(f) == 4:
        return (c, *f)
    xs, ys = f[0::2], f[1::2]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    return (c, (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0)


def read_boxes(p):
    p = Path(p)
    if not p.exists():
        return []
    return [b for b in (parse_label_line(l) for l in p.read_text(encoding='utf-8').splitlines()) if b]


def write_boxes(p, boxes):
    Path(p).write_text('\n'.join(f'{int(c)} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}' for c, cx, cy, w, h in boxes),
                       encoding='utf-8')


# ---- polygon ("shape") labels: (cls, [[x, y], ...]) normalised; a box is a 4-point polygon -------------------
def parse_shape_line(line):
    v = line.split()
    if len(v) < 7 and len(v) != 5:
        return None
    c = int(float(v[0])); f = [float(x) for x in v[1:]]
    if len(f) == 4:                      # box line -> rectangle polygon
        cx, cy, w, h = f
        return c, [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]
    if len(f) % 2 or len(f) < 6:
        return None
    return c, [[f[i], f[i + 1]] for i in range(0, len(f), 2)]


def read_shapes(p):
    p = Path(p)
    if not p.exists():
        return []
    return [s for s in (parse_shape_line(l) for l in p.read_text(encoding='utf-8').splitlines()) if s]


def write_shapes(p, shapes):
    Path(p).write_text('\n'.join(f'{int(c)} ' + ' '.join(f'{min(1, max(0, x)):.5f} {min(1, max(0, y)):.5f}' for x, y in pts)
                                for c, pts in shapes if len(pts) >= 3), encoding='utf-8')


def poly_mask(pts, w, h):
    """Boolean mask (h, w) of a normalised polygon."""
    m = np.zeros((h, w), np.uint8)
    cv2.fillPoly(m, [np.round(np.asarray(pts, float) * [w, h]).astype(np.int32)], 1)
    return m.astype(bool)
