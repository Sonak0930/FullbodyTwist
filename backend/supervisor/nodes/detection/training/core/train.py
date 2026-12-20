"""Train YOLO on an approved dataset version. Runs ultralytics in a subprocess, logs to runs/<run>/train.log."""
import subprocess, sys, time, json
from pathlib import Path
from .common import RUNS, DEFAULT_WEIGHTS, read_json, write_json
from . import dataset

WORKER = '''
import sys, json
from ultralytics import YOLO
cfg = json.loads(sys.argv[1])
m = YOLO(cfg["weights"])
m.train(data=cfg["data"], epochs=cfg["epochs"], imgsz=cfg["imgsz"], batch=cfg["batch"], device=cfg["device"],
        project=cfg["project"], name="ult", exist_ok=True, workers=0, plots=True, verbose=True,
        patience=cfg["epochs"], amp=cfg["amp"])
'''


def latest_best(task='detect'):
    """Best weights of the most recent finished run of this task, else None."""
    runs = sorted((p for p in RUNS.glob('*') if (p / 'best.pt').exists()
                   and read_json(p / 'config.json', {}).get('task', 'detect') == task), key=lambda p: p.stat().st_mtime)
    return runs[-1] / 'best.pt' if runs else None


def next_run_name(version):
    n = len(list(RUNS.glob(f'{version}_r*'))) + 1
    return f'{version}_r{n:02d}'


def start(version, epochs=50, imgsz=640, batch=4, weights=None, device=None, val_ratio=0.2, seed=0):
    """Launch training in the background. Returns run name. Poll status(run)."""
    import torch
    RUNS.mkdir(exist_ok=True)
    run = next_run_name(version); rd = RUNS / run; rd.mkdir()
    yaml = dataset.build_yolo(version, rd / 'dataset', val_ratio, seed)
    task = dataset.get_task(version)
    # detect 기본 시작점은 대시보드 '탐지: YOLO (기본)'과 같은 YOLO-World (전후 비교가 같은 모델이 되도록). seg는 대응 모델이 없어 yolo11n-seg.
    world = Path(__file__).resolve().parents[2] / 'weights' / 'yolov8s-worldv2.pt'
    default = 'yolo11n-seg.pt' if task == 'segment' else (str(world) if world.exists() else 'yolov8s-worldv2.pt')
    weights = str(weights or latest_best(task) or default)
    device = device if device is not None else (0 if torch.cuda.is_available() else 'cpu')
    cfg = dict(weights=weights, data=str(yaml), epochs=epochs, imgsz=imgsz, batch=batch, device=device,
               project=str(rd), amp=bool(torch.cuda.is_available()))
    write_json(rd / 'config.json', {**cfg, 'version': version, 'task': task, 'started': time.strftime('%Y-%m-%d %H:%M:%S'),
                                     'stats': dataset.stats(version)})
    log = open(rd / 'train.log', 'w', encoding='utf-8')
    p = subprocess.Popen([sys.executable, '-c', WORKER, json.dumps(cfg)], stdout=log, stderr=subprocess.STDOUT,
                         cwd=str(rd))
    write_json(rd / 'state.json', {'pid': p.pid, 'status': 'running'})
    # watcher thread copies weights when done
    import threading
    def wait():
        code = p.wait(); log.close()
        best = rd / 'ult' / 'weights' / 'best.pt'
        if code == 0 and best.exists():
            import shutil; shutil.copy2(best, rd / 'best.pt')
            write_json(rd / 'state.json', {'status': 'done'})
        else:
            write_json(rd / 'state.json', {'status': 'failed', 'code': code})
    threading.Thread(target=wait, daemon=True).start()
    return run


def status(run):
    rd = RUNS / run
    st = read_json(rd / 'state.json', {'status': 'unknown'})
    st['run'] = run
    res = rd / 'ult' / 'results.csv'
    if res.exists():
        rows = res.read_text(encoding='utf-8').strip().splitlines()
        if len(rows) > 1:
            head = [h.strip() for h in rows[0].split(',')]
            last = dict(zip(head, [v.strip() for v in rows[-1].split(',')]))
            st['epoch'] = int(float(last.get('epoch', 0)))
            st['last'] = {k: last[k] for k in last if 'loss' in k or 'mAP' in k}
    cfg = read_json(rd / 'config.json', {})
    st['epochs'] = cfg.get('epochs')
    log = rd / 'train.log'
    st['tail'] = log.read_text(encoding='utf-8', errors='replace')[-1500:] if log.exists() else ''
    return st


def list_runs():
    out = []
    for p in sorted(RUNS.glob('*')):
        if p.is_dir():
            cfg = read_json(p / 'config.json', {})
            out.append({'run': p.name, 'version': cfg.get('version'), 'task': cfg.get('task', 'detect'), 'status': read_json(p / 'state.json', {}).get('status'),
                        'metrics': read_json(p / 'metrics.json')})
    return out
