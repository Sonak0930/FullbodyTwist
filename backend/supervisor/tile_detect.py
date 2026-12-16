"""대시보드 칸 사진을 객체 탐지 노드(DetectionNode)로 탐지해 칸 라벨과 같은 형식(JSON)으로 낸다.

대시보드 '탐지' 선택(정답 / YOLO (기본) / YOLO (파인튜닝))은 모두 이 파일을 거쳐 DetectionNode 의 같은 모드를 부른다.
모드와 가중치 고르는 규칙은 nodes/detection.py 한곳에 있다 (수퍼바이저 실행 `run.py --detect` 와 같음).

    python -m backend.supervisor.tile_detect P-c25-r03 [S-c05-r13 ...] [--detect labels|base|finetune] [--weights W] [--force]
    python -m backend.supervisor.tile_detect --all --detect finetune
    python -m backend.supervisor.tile_detect --modes          # 모드별 가중치 이름 (대시보드용)

결과: nodes/detection/training/runs/_tile_detect/<모드 이름표>/<칸>.json  (git 제외 폴더)
  모드 이름표: labels / 가중치 이름(yolov8s-worldv2, tiles_v1_r02 …). 가중치·정답 라벨이 결과보다 새로우면 다시 탐지
형식: {tile, tile_mm, mode, detector, weights, labels: [{cls, box_mm: [x0, y0, x1, y1], conf, source}]}  — box_mm 은 칸 mm
"""
import argparse
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TILES = REPO / 'frontend' / 'public' / 'assets' / 'rendered_tiles'
OUT = REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training' / 'runs' / '_tile_detect'
CONF = 0.2   # 수퍼바이저 실행(run.py)과 같은 탐지 문턱 → 같은 순서·같은 결과. 작업 대상은 판단 노드가 0.25 이상만 고른다


def tile_paths(tile):
    side = tile.split('-')[0]
    return TILES / side / f'{tile}_tab.jpg', TILES / side / f'{tile}_labels.json'


def _fresh(out, *deps):
    """결과 파일이 있고, 그것을 만든 재료(가중치·정답 라벨)보다 새로우면 True."""
    if not out.exists():
        return False
    t = out.stat().st_mtime
    return all(d is None or not Path(d).exists() or Path(d).stat().st_mtime <= t for d in deps)


def detect(tiles, mode='finetune', weights=None, force=False, log=print):
    from .nodes.detection import DetectionNode, mode_weights, weights_tag, SKIP_LABELS

    w = Path(weights) if weights else mode_weights(mode)
    if mode != 'labels' and w is None:
        raise FileNotFoundError(f'{mode} 가중치 없음')
    tag = 'labels' if (mode == 'labels' and not weights) else weights_tag(w)
    out_dir = OUT / tag
    out_dir.mkdir(parents=True, exist_ok=True)
    node, done = None, []
    for tile in tiles:
        out = out_dir / f'{tile}.json'
        img_p, lab_p = tile_paths(tile)
        if not force and _fresh(out, w, lab_p):
            done.append(out)
            continue
        uses_img = bool(weights) or mode != 'labels'
        if uses_img and not img_p.exists():
            log(f'{tile}: 칸 사진 없음 ({img_p})')
            continue
        meta = json.loads(lab_p.read_text(encoding='utf-8')) if lab_p.exists() else {}
        tile_mm = meta.get('tile_mm', [2970, 2100])
        if node is None:
            node = DetectionNode(mode, weights=weights, conf=CONF)
        node.set_tile(tile)
        img = None
        if uses_img:
            import cv2
            import numpy as np
            img = cv2.imdecode(np.fromfile(str(img_p), np.uint8), cv2.IMREAD_COLOR)
        dets = node(img)
        tw, th = tile_mm
        labels = [dict(cls=d.cls, conf=d.conf, source=f'detection:{d.source}',
                       box_mm=[round((d.box[0] - d.box[2] / 2) * tw, 1), round((d.box[1] - d.box[3] / 2) * th, 1),
                               round((d.box[0] + d.box[2] / 2) * tw, 1), round((d.box[1] + d.box[3] / 2) * th, 1)])
                  for d in dets]
        gt = meta.get('labels', [])
        if node.mode == 'labels':   # 정답 모드: 라벨의 출처·'남은 자국(remnant)' 표시를 그대로 넘긴다 (id = 라벨 순번)
            for lab, d in zip(labels, dets):
                lab.pop('source')
                lab.update({k: gt[d.id][k] for k in ('source', 'remnant') if gt[d.id].get(k)})
        # 작업 금지 영역(no_work)은 탐지 대상이 아니라 칸에 주어진 정보 → 어느 모드든 그대로 붙인다 (대시보드가 경로에서 뺌).
        # 결과 순번 = 수퍼바이저 Detection.id 가 되도록 둔다 (수퍼바이저 경로의 targets 와 대시보드 결함 순번이 맞게):
        #   정답 모드는 라벨 파일 순서 그대로, YOLO 는 탐지 순서 뒤에 작업 금지 영역
        zones = [(i, dict(l)) for i, l in enumerate(gt) if l.get('cls') in SKIP_LABELS]
        if node.mode == 'labels':
            labels = [l for _, l in sorted([(d.id, lab) for d, lab in zip(dets, labels)] + zones, key=lambda x: x[0])]
        else:
            labels += [l for _, l in zones]
        out.write_text(json.dumps(dict(tile=tile, tile_mm=tile_mm, mode=node.mode, detector=node.label,
                                       weights=str(node.weights) if node.weights else None, labels=labels),
                                  ensure_ascii=False), encoding='utf-8')
        log(f'{tile}: {node.label} {len(labels)}개 → {out}')
        done.append(out)
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('tiles', nargs='*')
    ap.add_argument('--detect', choices=['labels', 'base', 'finetune'], default='finetune',
                    help='탐지 방식: labels 정답 / base YOLO (기본) / finetune YOLO (파인튜닝)')
    ap.add_argument('--weights', help='가중치 직접 지정 (주면 --detect 무시)')
    ap.add_argument('--all', action='store_true', help='대시보드의 모든 칸')
    ap.add_argument('--force', action='store_true', help='결과가 있어도 다시 탐지')
    ap.add_argument('--print', action='store_true', help='결과 JSON(첫 칸)을 표준 출력으로')
    ap.add_argument('--modes', action='store_true', help='모드별 가중치 이름을 JSON 으로 출력 (대시보드용)')
    a = ap.parse_args()
    if a.modes:
        from .nodes.detection import mode_weights, weights_tag
        w = {m: mode_weights(m) for m in ('base', 'finetune')}
        print(json.dumps(dict(labels='labels', **{m: weights_tag(p) if p else None for m, p in w.items()})))
        return
    tiles = a.tiles or ([p.name[:-len('_tab.jpg')] for p in sorted(TILES.glob('*/*_tab.jpg'))] if a.all else [])
    if not tiles:
        ap.error('칸 이름 또는 --all')
    out = detect(tiles, a.detect, a.weights, a.force, log=(lambda m: print(m, file=sys.stderr)) if a.print else print)
    if a.print and out:
        sys.stdout.write(out[0].read_text(encoding='utf-8'))


if __name__ == '__main__':
    main()
