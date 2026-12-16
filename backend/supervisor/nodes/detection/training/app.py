"""Local web dashboard: python app.py  ->  http://127.0.0.1:5055
Run with the repo's .venv_yolo interpreter."""
import sys, threading, tempfile, zipfile, io
from pathlib import Path
import cv2
from flask import Flask, jsonify, request, send_file, send_from_directory, abort

sys.path.insert(0, str(Path(__file__).parent))
from core import dataset, autolabel, train, evaluate, segment
from core.common import RUNS, DATA, EXTS, imread, read_boxes, write_boxes, read_shapes, write_shapes, read_json

app = Flask(__name__, static_folder='web', static_url_path='/static')
_lock = threading.Lock()
_jobs = {}   # name -> {'status','msg'}
_cache = {}


def ver(v):
    if not (DATA / v / 'meta.json').exists():
        abort(404, f'no version {v}')
    return v


def jpeg(path, w):
    key = (str(path), w, Path(path).stat().st_mtime)
    if key not in _cache:
        img = imread(path)
        if w and img.shape[1] > w:
            img = cv2.resize(img, (w, int(img.shape[0] * w / img.shape[1])), interpolation=cv2.INTER_AREA)
        _cache[key] = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()
    return send_file(io.BytesIO(_cache[key]), mimetype='image/jpeg')


@app.get('/')
def index():
    return send_from_directory('web', 'index.html')


# ---- versions / images -------------------------------------------------------------------------
@app.get('/api/versions')
def versions():
    return jsonify([{'name': v, 'classes': dataset.load_meta(v)['classes'], **dataset.stats(v)} for v in dataset.list_versions()])


@app.post('/api/versions')
def new_version():
    j = request.get_json(force=True); name = j['name'].strip()
    if not name or '/' in name or '\\' in name or name.startswith('.'):
        abort(400, 'bad name')
    dataset.create_version(name, j.get('classes'), j.get('task', 'detect'))
    return jsonify(ok=True)


@app.post('/api/versions/<v>/upload')
def upload(v):
    ver(v); tmp = Path(tempfile.mkdtemp()); files = []
    for f in request.files.getlist('files'):
        n = Path(f.filename).name
        if n.lower().endswith('.zip'):
            with zipfile.ZipFile(f) as z:
                for m in z.namelist():
                    if Path(m).suffix.lower() in EXTS:
                        (tmp / Path(m).name).write_bytes(z.read(m)); files.append(tmp / Path(m).name)
        elif Path(n).suffix.lower() in EXTS:
            f.save(tmp / n); files.append(tmp / n)
    return jsonify(added=dataset.add_images(v, files))


@app.post('/api/versions/<v>/import')
def import_dir(v):
    """Server-side folder import. kind: 'roboflow' (YOLOv8 export) or 'folder' (images/ + labels/)."""
    j = request.get_json(force=True)
    name = j['name']
    task = j.get('task', 'detect')
    n = dataset.import_roboflow(name, j['path'], task=task) if j.get('kind') == 'roboflow' else dataset.import_folder(name, j['path'], task=task)
    return jsonify(added=n)


@app.get('/api/versions/<v>/images')
def images(v):
    ver(v); meta = dataset.load_meta(v); d = dataset.vdir(v); out = []
    for stem, st in sorted(meta['status'].items()):
        out.append({'stem': stem, 'image': st['image'], 'approved': st['approved'], 'reviewed': st.get('reviewed', False),
                    'source': st.get('source'), 'min_conf': st.get('min_conf'),
                    'n': len(read_shapes(d / 'labels' / f'{stem}.txt'))})
    return jsonify(images=out, classes=meta['classes'], task=meta.get('task', 'detect'))


@app.get('/img/<v>/<name>')
def img(v, name):
    ver(v)
    p = dataset.vdir(v) / 'images' / Path(name).name
    if not p.exists():
        abort(404)
    return jpeg(p, int(request.args.get('w', 1600)))


@app.get('/api/versions/<v>/labels/<stem>')
def get_labels(v, stem):
    ver(v); p = dataset.vdir(v) / 'labels' / f'{stem}.txt'
    if dataset.get_task(v) == 'segment':
        return jsonify(task='segment', shapes=[{'c': c, 'pts': pts} for c, pts in read_shapes(p)])
    return jsonify(task='detect', boxes=read_boxes(p))


@app.put('/api/versions/<v>/labels/<stem>')
def put_labels(v, stem):
    ver(v); j = request.get_json(force=True)
    with _lock:
        meta = dataset.load_meta(v)
        if stem not in meta['status']:
            abort(404)
        lp = dataset.vdir(v) / 'labels' / f'{stem}.txt'
        if meta.get('task', 'detect') == 'segment':
            write_shapes(lp, [(s['c'], s['pts']) for s in j['shapes']])
        else:
            write_boxes(lp, [tuple(b) for b in j['boxes']])
        st = meta['status'][stem]
        st['reviewed'] = True
        if 'approved' in j:
            st['approved'] = bool(j['approved'])
        dataset.save_meta(v, meta)
    return jsonify(ok=True)


@app.post('/api/versions/<v>/approve')
def approve(v):
    ver(v); j = request.get_json(force=True)
    with _lock:
        meta = dataset.load_meta(v)
        for stem in (j.get('stems') or list(meta['status'])):
            meta['status'][stem]['approved'] = bool(j.get('value', True))
            meta['status'][stem]['reviewed'] = True
        dataset.save_meta(v, meta)
    return jsonify(ok=True)


# ---- background jobs (autolabel, eval) ----------------------------------------------------------
def job(key, fn):
    if _jobs.get(key, {}).get('status') == 'running':
        return jsonify(status='running')
    _jobs[key] = {'status': 'running'}
    def run():
        try:
            _jobs[key] = {'status': 'done', 'result': fn()}
        except Exception as e:
            _jobs[key] = {'status': 'failed', 'msg': f'{type(e).__name__}: {e}'}
    threading.Thread(target=run, daemon=True).start()
    return jsonify(status='running')


@app.get('/api/jobs/<path:key>')
def job_status(key):
    return jsonify(_jobs.get(key, {'status': 'none'}))


@app.post('/api/versions/<v>/autolabel')
def do_autolabel(v):
    ver(v); j = request.get_json(silent=True) or {}
    task = dataset.get_task(v); lb = train.latest_best(task)
    w = j.get('weights') or (str(lb) if lb else None)
    allimgs = bool(j.get('all'))
    def fn():
        n = autolabel.run(v, w, j.get('conf', 0.2), j.get('imgsz', 1280), only_unreviewed=not allimgs)
        return {'labelled': n, 'weights': w or 'default'}
    return job(f'autolabel/{v}', fn)


@app.post('/api/versions/<v>/regionize')
def do_regionize(v):
    """Merge many small shapes of one class into region masks (segment versions only). Overwrites the labels of
    the selected images (default: all not yet approved)."""
    ver(v); j = request.get_json(force=True)
    if dataset.get_task(v) != 'segment':
        abort(400, 'segment versions only')
    cls = int(j['cls']); drop = j.get('drop_inside')
    stems = j.get('stems')
    meta = dataset.load_meta(v); d = dataset.vdir(v); b0 = b1 = 0
    with _lock:
        for stem, st in meta['status'].items():
            if (stems is not None and stem not in stems) or (stems is None and st.get('approved')):
                continue
            h, w = imread(d / 'images' / st['image']).shape[:2]
            shapes = read_shapes(d / 'labels' / f'{stem}.txt')
            new = segment.regionize(shapes, cls, w, h, int(j.get('min_n', 5)), float(j.get('gap_px', 64)),
                                    None if drop in (None, '', -1) else int(drop))
            b0 += sum(c == cls for c, _ in shapes); b1 += sum(c == cls for c, _ in new)
            write_shapes(d / 'labels' / f'{stem}.txt', new)
    return jsonify(before=b0, after=b1)


@app.post('/api/versions/<v>/ai_review')
def ai_review(v):
    # Hook for the later Claude-vision pass; intentionally not implemented in the first version.
    return jsonify(error='AI review not configured yet'), 501


# ---- training / results -------------------------------------------------------------------------
@app.post('/api/versions/<v>/train')
def do_train(v):
    ver(v); j = request.get_json(force=True)
    try:
        run = train.start(v, int(j.get('epochs', 50)), int(j.get('imgsz', 640)), int(j.get('batch', 4)),
                          j.get('weights') or None, val_ratio=float(j.get('val_ratio', 0.2)))
    except ValueError as e:
        abort(400, str(e))
    return jsonify(run=run)


@app.get('/api/runs')
def runs():
    return jsonify(train.list_runs())


@app.get('/api/runs/<run>')
def run_status(run):
    return jsonify(train.status(run))


@app.post('/api/runs/<run>/eval')
def run_eval(run):
    j = request.get_json(silent=True) or {}
    return job(f'eval/{run}', lambda: evaluate.evaluate(run, conf=float(j.get('conf', 0.25))) and True)


@app.get('/api/runs/<run>/metrics')
def run_metrics(run):
    m = read_json(RUNS / run / 'metrics.json')
    return jsonify(m)   # null until the run has been evaluated


@app.get('/api/runs/<run>/predict/<stem>')
def run_predict(run, stem):
    """Ground truth + model predictions for one val image of a run."""
    from ultralytics import YOLO
    rd = RUNS / run; cfg = read_json(rd / 'config.json')
    ds = Path(cfg['data']).parent
    imgp = next((p for p in (ds / 'val' / 'images').iterdir() if p.stem == stem), None)
    if imgp is None:
        abort(404)
    conf = float(request.args.get('conf', 0.25))
    r = autolabel.get_model(rd / 'best.pt').predict(str(imgp), imgsz=cfg['imgsz'], conf=conf, verbose=False, device=cfg['device'])[0]
    classes = dataset.load_meta(cfg['version'])['classes']
    if cfg.get('task', 'detect') == 'segment':
        pred = [{'c': int(c), 'pts': [[float(x), float(y)] for x, y in poly]} for c, poly in zip(r.boxes.cls.tolist(), r.masks.xyn)
                if len(poly) >= 3] if r.masks is not None else []
        gt = [{'c': c, 'pts': pts} for c, pts in read_shapes(ds / 'val' / 'labels' / f'{stem}.txt')]
        return jsonify(task='segment', gt=gt, pred=pred, image=imgp.name, classes=classes, version=cfg['version'])
    pred = [[int(c), *xywhn, s] for c, xywhn, s in zip(r.boxes.cls.tolist(), r.boxes.xywhn.tolist(), r.boxes.conf.tolist())]
    return jsonify(task='detect', gt=read_boxes(ds / 'val' / 'labels' / f'{stem}.txt'), pred=pred, image=imgp.name,
                   classes=classes, version=cfg['version'])


@app.get('/runimg/<run>/<name>')
def run_img(run, name):
    ds = Path(read_json(RUNS / run / 'config.json')['data']).parent
    p = ds / 'val' / 'images' / Path(name).name
    if not p.exists():
        abort(404)
    return jpeg(p, int(request.args.get('w', 1600)))


if __name__ == '__main__':
    DATA.mkdir(exist_ok=True); RUNS.mkdir(exist_ok=True)
    app.run('127.0.0.1', 5055, threaded=True)
