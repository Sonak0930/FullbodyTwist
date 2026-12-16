"""CLI for each pipeline stage (the web app calls the same core functions).
  python cli.py import   <version> <folder>            # folder with images/ + labels/ (box or seg)
  python cli.py roboflow <version> <export_folder>     # Roboflow YOLOv8 export
  python cli.py tiles    <version> [--root R] [--sides P,S]  # 대시보드 셀 라벨(정답) → 승인된 버전 (core/tiles.py)
  python cli.py label    <version> [--weights W] [--conf 0.2] [--imgsz 1280] [--all]
  python cli.py approve  <version> [--all]              # mark every image approved (headless / testing)
  python cli.py train    <version> [--epochs 50] [--imgsz 640] [--batch 4] [--wait]
  python cli.py eval     <run>
  python cli.py stats    <version>
"""
import argparse, json, time, sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
from core import dataset, autolabel, train, evaluate, tiles

ap = argparse.ArgumentParser(); sp = ap.add_subparsers(dest='cmd', required=True)
for n in ('import', 'roboflow'):
    s = sp.add_parser(n); s.add_argument('version'); s.add_argument('folder')
s = sp.add_parser('tiles'); s.add_argument('version'); s.add_argument('--root', default=str(tiles.DEFAULT_ROOT))
s.add_argument('--sides', default='P,S')
s = sp.add_parser('label'); s.add_argument('version'); s.add_argument('--weights'); s.add_argument('--conf', type=float, default=0.2)
s.add_argument('--imgsz', type=int, default=1280); s.add_argument('--all', action='store_true')
s = sp.add_parser('approve'); s.add_argument('version')
s = sp.add_parser('train'); s.add_argument('version'); s.add_argument('--epochs', type=int, default=50)
s.add_argument('--imgsz', type=int, default=640); s.add_argument('--batch', type=int, default=4); s.add_argument('--wait', action='store_true')
s.add_argument('--weights')
s = sp.add_parser('eval'); s.add_argument('run')
s = sp.add_parser('stats'); s.add_argument('version')
a = ap.parse_args()

if a.cmd == 'import': print(dataset.import_folder(a.version, a.folder), 'images')
elif a.cmd == 'roboflow': print(dataset.import_roboflow(a.version, a.folder), 'images')
elif a.cmd == 'tiles': print(tiles.import_tiles(a.version, a.root, a.sides.split(',')), 'tiles')
elif a.cmd == 'label': print(autolabel.run(a.version, a.weights, a.conf, a.imgsz, only_unreviewed=not a.all), 'labelled')
elif a.cmd == 'approve':
    m = dataset.load_meta(a.version)
    for st in m['status'].values(): st['approved'] = st['reviewed'] = True
    dataset.save_meta(a.version, m); print('approved', len(m['status']))
elif a.cmd == 'train':
    run = train.start(a.version, a.epochs, a.imgsz, a.batch, a.weights); print('run', run)
    while a.wait:
        st = train.status(run); print(st['status'], st.get('epoch'), st.get('last', {}).get('metrics/mAP50(B)'), flush=True)
        if st['status'] != 'running': break
        time.sleep(15)
elif a.cmd == 'eval': print(json.dumps(evaluate.evaluate(a.run), ensure_ascii=False, indent=1)[:3000])
elif a.cmd == 'stats': print(json.dumps(dataset.stats(a.version), ensure_ascii=False))
