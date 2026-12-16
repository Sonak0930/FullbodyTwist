"""대시보드 셀(칸) 라벨 → 학습 데이터 버전.

대시보드(frontend)는 선체를 칸으로 나눠 판 사진(`<칸>_tab.jpg`)과 결함 라벨(`<칸>_labels.json`)을 같이 만든다.
라벨은 결함을 그려 넣으면서 같이 적은 정답이라 사람 검수가 필요 없다 → 바로 승인(approved)으로 넣는다.

라벨 좌표 `box_mm`은 칸 크기 `tile_mm`(2970 × 2100 mm) 기준이고, 판 사진이 칸 전체를 그대로 담고 있어
box_mm / tile_mm 이 곧 YOLO 정규화 좌표다.

클래스 (TILE_CLASSES): 기존 모델 5종의 앞 3종(덧살·슬래그·스패터)과 번호를 맞추고, 셀 라벨에만 있는 4종을 뒤에 붙인다.
'작업 금지(no_work)'는 결함이 아니라 작업 금지 영역이라 뺀다. 기존 모델의 손상 프라이머·녹은 셀 라벨에 없다.

    python cli.py tiles <버전> [--root 셀 폴더] [--sides P,S]
"""
import json
from pathlib import Path

from .common import write_boxes
from . import dataset

TILE_CLASSES = ['excess_weld', 'slag', 'spatter', 'white_rust', 'lug_mark', 'oil', 'marking']
SKIP = {'no_work'}
DEFAULT_ROOT = next(p for p in Path(__file__).resolve().parents if (p / 'frontend').is_dir()) / 'frontend' / 'public' / 'assets' / 'rendered_tiles'


def tile_boxes(meta):
    """라벨 json → [(cls, cx, cy, w, h)] 정규화. 칸 밖으로 나간 부분은 자르고, 다 잘리면 버린다."""
    tw, th = meta['tile_mm']
    out = []
    for l in meta['labels']:
        if l['cls'] in SKIP:
            continue
        x0, y0, x1, y1 = l['box_mm']
        x0, x1 = max(0.0, min(x0, x1)), min(tw, max(x0, x1))
        y0, y1 = max(0.0, min(y0, y1)), min(th, max(y0, y1))
        if x1 - x0 <= 0 or y1 - y0 <= 0:
            continue
        out.append((TILE_CLASSES.index(l['cls']), (x0 + x1) / 2 / tw, (y0 + y1) / 2 / th, (x1 - x0) / tw, (y1 - y0) / th))
    return out


def import_tiles(name, root=DEFAULT_ROOT, sides=('P', 'S')):
    """셀 폴더(root/<면>/<칸>_tab.jpg + _labels.json) → 새 버전. 결함 없는 칸도 배경 예시로 넣는다. 반환: 넣은 칸 수."""
    root = Path(root)
    dataset.create_version(name, TILE_CLASSES, 'detect')
    meta = dataset.load_meta(name)
    d = dataset.vdir(name)
    unknown = {}
    n = 0
    for side in sides:
        for lab in sorted((root / side).glob('*_labels.json')):
            stem = lab.name[: -len('_labels.json')]
            img = lab.with_name(f'{stem}_tab.jpg')
            if not img.exists():
                continue
            m = json.loads(lab.read_text(encoding='utf-8'))
            for l in m['labels']:
                if l['cls'] not in TILE_CLASSES and l['cls'] not in SKIP:
                    unknown[l['cls']] = unknown.get(l['cls'], 0) + 1
            (d / 'images' / img.name).write_bytes(img.read_bytes())
            write_boxes(d / 'labels' / f'{img.stem}.txt', tile_boxes(m))
            meta['status'][img.stem] = {'image': img.name, 'approved': True, 'reviewed': True,
                                        'source': f'dashboard tiles/{side}'}
            n += 1
    if unknown:
        raise ValueError(f'TILE_CLASSES에 없는 결함 종류: {unknown}')
    meta['tiles'] = {'root': str(root), 'sides': list(sides), 'skip': sorted(SKIP)}
    dataset.save_meta(name, meta)
    return n
