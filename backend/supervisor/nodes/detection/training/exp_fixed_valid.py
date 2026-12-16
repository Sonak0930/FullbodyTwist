"""Compare on the ORIGINAL Roboflow valid split (study model): reference roboflow_v3.pt vs YOLO11n trained locally on the original train split."""
import json, sys
from pathlib import Path
from ultralytics import YOLO

REPO = next(p for p in Path(__file__).resolve().parents if (p / 'frontend').is_dir())
D = REPO / 'archive' / 'study model(weld defect only)' / 'data' / 'roboflow_v2_yolov8'
OUT = Path(__file__).resolve().parent / 'runs' / 'fixed_valid'
OUT.mkdir(parents=True, exist_ok=True)
names = ['excess_weld', 'slag', 'spatter']
yaml = OUT / 'data.yaml'
yaml.write_text(f"path: {D.as_posix()}\ntrain: train/images\nval: valid/images\ntest: test/images\nnc: 3\nnames: {names}\n", encoding='utf-8')


def val(weights, imgsz, split):
    r = YOLO(str(weights)).val(data=str(yaml), imgsz=imgsz, split=split, batch=1, device=0, workers=0, plots=False,
                               verbose=False, project=str(OUT), name='val_tmp', exist_ok=True)
    b = r.box
    return {'P': b.mp, 'R': b.mr, 'mAP50': b.map50, 'mAP50-95': b.map,
            **{f'AP50_{names[int(c)]}': float(b.ap50[i]) for i, c in enumerate(b.ap_class_index)}}


res = {}
for s in (640, 1280):
    for sp in ('val', 'test'):
        res[f'roboflow_v3 | {s} | {sp}'] = val(REPO / 'archive' / 'study model(weld defect only)' / 'weights' / 'roboflow_v3.pt', s, sp)
json.dump(res, open(OUT / 'results.json', 'w', encoding='utf-8'), indent=1, default=float)
print('REFERENCE DONE', flush=True)
for s in (640, 1280):
    YOLO('yolo11n.pt').train(data=str(yaml), epochs=50, imgsz=s, batch=4, device=0, workers=0, project=str(OUT),
                             name=f'yolo11n_{s}', exist_ok=True, plots=False, verbose=False)
    best = OUT / f'yolo11n_{s}' / 'weights' / 'best.pt'
    for sp in ('val', 'test'):
        res[f'yolo11n local | {s} | {sp}'] = val(best, s, sp)
    json.dump(res, open(OUT / 'results.json', 'w', encoding='utf-8'), indent=1, default=float)
print('ALLDONE', flush=True)
