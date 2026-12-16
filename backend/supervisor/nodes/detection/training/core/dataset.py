"""Dataset versions: nodes/detection/training/data/<name>/{images,labels,meta.json}.
meta.json: {classes:[...], status:{stem:{approved:bool, source:str, reviewed:bool}}}
meta['task'] = 'detect' (labels stored as YOLO boxes; polygons from imports become their bounding box)
               or 'segment' (labels stored as YOLO polygons; boxes become rectangle polygons).
"""
import random
import shutil
from pathlib import Path
from .common import (DATA, CLASSES, EXTS, read_json, write_json, read_boxes, write_boxes, read_shapes, write_shapes)


def vdir(name):
    return DATA / name


def list_versions():
    return sorted(p.name for p in DATA.glob('*') if (p / 'meta.json').exists()) if DATA.exists() else []


def load_meta(name):
    return read_json(vdir(name) / 'meta.json')


def save_meta(name, meta):
    write_json(vdir(name) / 'meta.json', meta)


def get_task(name):
    return load_meta(name).get('task', 'detect')


def create_version(name, classes=None, task='detect'):
    d = vdir(name)
    if d.exists():
        raise FileExistsError(f'version exists: {name}')
    (d / 'images').mkdir(parents=True); (d / 'labels').mkdir()
    assert task in ('detect', 'segment'), task
    save_meta(name, {'classes': list(classes or CLASSES), 'status': {}, 'task': task})
    return d


def add_images(name, files, labels_dir=None, approved=False, source='upload'):
    """Copy image files in (and matching label txts from labels_dir if given)."""
    meta = load_meta(name); d = vdir(name); n = 0
    for f in files:
        f = Path(f)
        if f.suffix.lower() not in EXTS:
            continue
        stem = f.stem
        shutil.copy2(f, d / 'images' / f.name)
        lab = Path(labels_dir) / f'{stem}.txt' if labels_dir else None
        if lab and lab.exists():
            if meta.get('task', 'detect') == 'segment':
                write_shapes(d / 'labels' / f'{stem}.txt', read_shapes(lab))
            else:
                write_boxes(d / 'labels' / f'{stem}.txt', read_boxes(lab))
            src = source
        else:
            src = 'none'
        meta['status'][stem] = {'image': f.name, 'approved': approved, 'reviewed': approved, 'source': src}
        n += 1
    save_meta(name, meta)
    return n


def import_folder(name, folder, classes=None, task='detect'):
    """Folder with images/ + labels/ (YOLO box or seg) -> new version, labels marked unreviewed."""
    folder = Path(folder)
    imgs = folder / 'images' if (folder / 'images').is_dir() else folder
    labs = folder / 'labels' if (folder / 'labels').is_dir() else None
    create_version(name, classes, task)
    return add_images(name, sorted(imgs.iterdir()), labs, approved=False, source='import')


def import_roboflow(name, folder, approved=True, task='detect'):
    """Roboflow/YOLOv8 export (train|valid|test/{images,labels} + data.yaml). Labels are trusted -> approved."""
    from ultralytics.utils import YAML   # venv has no PyYAML; ultralytics ships its own loader
    folder = Path(folder)
    cfg = YAML.load(str(folder / 'data.yaml'))
    names = cfg['names']; names = [names[i] for i in sorted(names)] if isinstance(names, dict) else list(names)
    create_version(name, names, task); n = 0
    for sp in ('train', 'valid', 'val', 'test'):
        if (folder / sp / 'images').is_dir():
            n += add_images(name, sorted((folder / sp / 'images').iterdir()), folder / sp / 'labels',
                            approved=approved, source=f'roboflow/{sp}')
    return n


def stats(name):
    meta = load_meta(name); d = vdir(name)
    per = [0] * len(meta['classes']); appr = 0
    for stem, st in meta['status'].items():
        appr += bool(st['approved'])
        for c, _ in read_shapes(d / 'labels' / f'{stem}.txt'):
            if c < len(per):
                per[c] += 1
    return {'images': len(meta['status']), 'approved': appr, 'boxes': dict(zip(meta['classes'], per)),
            'task': meta.get('task', 'detect')}


def build_yolo(name, out, val_ratio=0.2, seed=0, only_approved=True):
    """Make a YOLO train/val dataset under `out`. Returns path to data.yaml."""
    meta = load_meta(name); d = vdir(name); out = Path(out)
    stems = sorted(s for s, st in meta['status'].items() if st['approved'] or not only_approved)
    if len(stems) < 2:
        raise ValueError(f'need >=2 approved images, have {len(stems)}')
    rnd = random.Random(seed); rnd.shuffle(stems)
    nval = max(1, round(len(stems) * val_ratio))
    split = {'val': stems[:nval], 'train': stems[nval:]}
    if out.exists():
        shutil.rmtree(out)
    for sp, ss in split.items():
        (out / sp / 'images').mkdir(parents=True); (out / sp / 'labels').mkdir(parents=True)
        for s in ss:
            img = d / 'images' / meta['status'][s]['image']
            shutil.copy2(img, out / sp / 'images' / img.name)
            lab = d / 'labels' / f'{s}.txt'
            (out / sp / 'labels' / f'{s}.txt').write_text(lab.read_text(encoding='utf-8') if lab.exists() else '', encoding='utf-8')
    names = meta['classes']
    y = out / 'data.yaml'
    y.write_text(f"path: {out.resolve().as_posix()}\ntrain: train/images\nval: val/images\nnc: {len(names)}\nnames: {names}\n",
                 encoding='utf-8')
    write_json(out / 'split.json', split)
    return y


def clone_version(src, dst):
    shutil.copytree(vdir(src), vdir(dst))
