"""Compare label sets against a human reference version (per class precision / recall at IoU>=0.5).
  python backend/supervisor/nodes/detection/training/compare_labels.py <human_ref_version> <candidate1> [<candidate2> ...] [--iou 0.5]
Only images present in the reference are compared. Candidate versions need the same image stems."""
import argparse, json, sys
from pathlib import Path
import cv2
sys.path.insert(0, str(Path(__file__).parent))
from core import dataset
from core.common import read_boxes, imread, imwrite, CLASSES
from core.evaluate import iou

ap = argparse.ArgumentParser(); ap.add_argument('ref'); ap.add_argument('cands', nargs='+'); ap.add_argument('--iou', type=float, default=0.5)
a = ap.parse_args()
stems = list(dataset.load_meta(a.ref)['status'])
out = {}
for cand in a.cands:
    tp = [0] * 5; fp = [0] * 5; fn = [0] * 5
    for s in stems:
        gt = read_boxes(dataset.vdir(a.ref) / 'labels' / f'{s}.txt')
        pr = read_boxes(dataset.vdir(cand) / 'labels' / f'{s}.txt')
        used = set()
        for p in pr:
            best, bj = 0, -1
            for j, g in enumerate(gt):
                if j in used or g[0] != p[0]:
                    continue
                o = iou(p[1:], g[1:])
                if o > best:
                    best, bj = o, j
            if best >= a.iou:
                used.add(bj); tp[p[0]] += 1
            else:
                fp[p[0]] += 1
        for j, g in enumerate(gt):
            if j not in used:
                fn[g[0]] += 1
    res = {}
    for c in range(5):
        P = tp[c] / (tp[c] + fp[c]) if tp[c] + fp[c] else None
        R = tp[c] / (tp[c] + fn[c]) if tp[c] + fn[c] else None
        res[CLASSES[c]] = {'tp': tp[c], 'fp': fp[c], 'fn': fn[c], 'P': P, 'R': R}
    out[cand] = res
fmt = lambda v: '  - ' if v is None else f'{v:.2f}'
print(f'IoU>={a.iou}, {len(stems)} reference images')
for cand, res in out.items():
    print(f'\n[{cand}]'); print('class'.ljust(16), 'P     R     tp  fp  fn')
    for k, v in res.items():
        print(k.ljust(16), fmt(v['P']), ' ', fmt(v['R']), ' ', str(v['tp']).rjust(3), str(v['fp']).rjust(3), str(v['fn']).rjust(3))
json.dump(out, open(Path(__file__).parent / 'runs' / 'label_compare.json', 'w'), indent=1)
