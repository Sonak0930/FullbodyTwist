"""객체 탐지 노드: 판 사진 → Detection 목록. 탐지 방식(mode) 세 가지를 여기 한곳에 둔다 (2026-12-14 결정).

  labels    정답             칸 정답 라벨(frontend/public/assets/rendered_tiles/<면>/<칸>_labels.json)을 그대로 탐지 결과로.
                             사진은 보지 않는다. 작업한 대상은 다음 재인식에서 빠진다 (worked)
  base      YOLO (기본)      다운받은 YOLO-World(nodes/detection/weights/yolov8s-worldv2.pt)에 결함 7종 이름(TILE_CLASSES)만 글자로 알려 주고 탐지
  finetune  YOLO (파인튜닝)  같은 YOLO-World 를 셀 라벨 7종으로 학습한 가중치 중 최신 (nodes/detection/training/runs/tiles_*/best.pt, 시작 가중치가 world)

weights 를 직접 주면(mode='custom') 그 가중치를 쓴다 (예: 예전 검토 모델 nodes/detection/weights/roboflow_v3.pt).
YOLO 는 nodes/detection/training/core/autolabel.label_image() 로 돌리고, 결함 이름은 가중치에 적힌 이름을 쓴다.
규칙 보정(스패터 블랍·녹 색 분할)은 예전 검토 모델(클래스가 CLASSES 앞부분)일 때만 붙인다 (클래스 번호가 그 기준).

대시보드 '탐지' 선택도 이 노드를 부른다 (backend/supervisor/tile_detect.py → 개발 서버 /detection-node).
"""
import json
import sys
from pathlib import Path

from ...schema import Detection, CLASSES, TILE_CLASSES

REPO = Path(__file__).resolve().parents[4]
TILES_DIR = REPO / 'frontend' / 'public' / 'assets' / 'rendered_tiles'
RUNS = REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training' / 'runs'
BASE_WEIGHTS = REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'weights' / 'yolov8s-worldv2.pt'

MODES = ('labels', 'base', 'finetune')
MODE_KO = {'labels': '정답', 'base': 'YOLO (기본)', 'finetune': 'YOLO (파인튜닝)', 'custom': '가중치 지정'}
SKIP_LABELS = {'no_work'}   # 정답 라벨 중 결함이 아닌 것 (작업 금지 영역)


def finetune_weights():
    """YOLO (파인튜닝) 가중치: YOLO-World 에서 출발해 셀 라벨로 학습한 것 중 최신. 없으면 None."""
    def from_world(p):
        try:
            return 'world' in json.loads((p.parent / 'config.json').read_text(encoding='utf-8')).get('weights', '')
        except (OSError, ValueError):
            return False
    runs = sorted((p for p in RUNS.glob('tiles_*/best.pt') if from_world(p)), key=lambda p: p.stat().st_mtime)
    return runs[-1] if runs else None


def mode_weights(mode):
    """모드 → 가중치 경로 (정답은 None). 없으면 None."""
    if mode == 'base':
        return BASE_WEIGHTS if BASE_WEIGHTS.exists() else None
    if mode == 'finetune':
        return finetune_weights()
    return None


def weights_tag(w):
    """가중치 이름표: runs/<실행>/best.pt → <실행>, 그 밖에는 파일 이름."""
    w = Path(w)
    return w.parent.name if w.name == 'best.pt' else w.stem


def tile_labels_path(tile_id):
    return TILES_DIR / tile_id.split('-')[0] / f'{tile_id}_labels.json'


class DetectionNode:
    def __init__(self, mode='finetune', weights=None, conf=0.25, imgsz=1280, rules=True):
        if weights:
            mode = 'custom'
        if mode not in MODES + ('custom',):
            raise ValueError(f'탐지 모드는 {MODES} 중 하나: {mode}')
        self.mode, self.conf, self.imgsz, self.rules = mode, conf, imgsz, rules
        self.tile, self.removed = None, set()
        self.region = None          # (x0, y0, x1, y1) 정규화: 작업 구역. 중심이 이 밖인 대상은 버린다 (run.py --quadrant)
        self.model, self.weights, self.names = None, None, list(TILE_CLASSES)
        if mode == 'labels':
            return
        w = Path(weights) if weights else mode_weights(mode)
        if w is None:
            hint = ('nodes/detection/training 에서 YOLO-World 로 학습 (README "대시보드 셀 라벨로 학습")' if mode == 'finetune'
                    else 'ultralytics 로 yolov8s-worldv2.pt 를 받아 nodes/detection/weights/ 에 둠')
            raise FileNotFoundError(f'{MODE_KO[mode]} 가중치 없음: {hint}')
        sys.path.insert(0, str(REPO / 'backend' / 'supervisor' / 'nodes' / 'detection' / 'training'))
        from core.autolabel import get_model   # YOLO 모드에서만 불러온다 (정답 모드는 가볍게)
        self.weights = w
        self.model = get_model(w)
        self.names = [self.model.names[i] for i in sorted(self.model.names)]
        if hasattr(self.model, 'set_classes') and self.names != TILE_CLASSES:   # 다운받은 YOLO-World: 이름으로 탐지
            self.model.set_classes([c.replace('_', ' ') for c in TILE_CLASSES])
            self.names = list(TILE_CLASSES)

    @property
    def label(self):
        """사람이 읽는 이름: 정답 / YOLO (기본) · yolov8s-worldv2 / ..."""
        return MODE_KO[self.mode] + (f' · {weights_tag(self.weights)}' if self.weights else '')

    def set_tile(self, tile_id):
        """작업 칸이 정해지면 부른다. 정답 모드는 이 칸의 라벨을 읽는다. 작업한 대상 기록도 새로 시작."""
        self.tile, self.removed = tile_id, set()

    def worked(self, targets):
        """작업한 대상(Detection). 정답 모드는 다음 재인식에서 뺀다 (YOLO 는 작업 후 사진을 다시 본다)."""
        if self.mode == 'labels':
            self.removed |= {d.id for d in targets}

    def __call__(self, img, depth=None, roi=None):
        """img: BGR ndarray. depth: (H, W) mm 배열(선택). roi: (cx, cy, w, h)면 그 영역만 본다.
        작업 구역(region)이 있으면 그 안의 대상만 돌려준다 (판단·검사가 모두 이 결과를 쓴다)"""
        out = self._detect(img, depth, roi)
        if self.region is None:
            return out
        x0, y0, x1, y1 = self.region
        return [d for d in out if x0 <= d.box[0] <= x1 and y0 <= d.box[1] <= y1]

    def _detect(self, img, depth=None, roi=None):
        if self.mode == 'labels':
            return self._labels(depth, roi)
        from core.autolabel import label_image
        H, W = img.shape[:2]
        ox = oy = 0
        if roi is not None:
            cx, cy, w, h = roi
            x0, y0 = max(0, int((cx - w / 2) * W)), max(0, int((cy - h / 2) * H))
            x1, y1 = min(W, int((cx + w / 2) * W)), min(H, int((cy + h / 2) * H))
            img, ox, oy = img[y0:y1, x0:x1], x0, y0
        h_, w_ = img.shape[:2]
        rules = self.rules and self.names == CLASSES[:len(self.names)]   # 예전 검토 모델(3~5종, CLASSES 앞부분)일 때만
        raw = label_image(img, self.model, conf=self.conf, imgsz=self.imgsz, rules=rules)
        names = CLASSES if rules else self.names   # 규칙 보정은 CLASSES 번호(녹 3·4)로 상자를 붙인다
        out = []
        for i, (c, cx, cy, bw, bh, s) in enumerate(raw):
            # crop 좌표 → 원본 정규화 좌표
            box = ((cx * w_ + ox) / W, (cy * h_ + oy) / H, bw * w_ / W, bh * h_ / H)
            out.append(Detection(id=i, cls=names[c], conf=round(float(s), 3), box=tuple(round(v, 5) for v in box),
                                 source='model' if s > 0 else 'rule', xyz=self._xyz(box, depth)))
        return out

    def _labels(self, depth, roi):
        """정답 모드: 칸 라벨 → Detection (id = 라벨 순번, 신뢰도 1.0, source='label')."""
        if not self.tile:
            raise ValueError('정답 모드는 작업 칸이 필요함 (칸 ID를 알 수 없는 사진)')
        p = tile_labels_path(self.tile)
        if not p.exists():
            raise FileNotFoundError(f'정답 라벨 없음: {p}')
        meta = json.loads(p.read_text(encoding='utf-8'))
        tw, th = meta['tile_mm']
        out = []
        for i, l in enumerate(meta['labels']):
            if l['cls'] in SKIP_LABELS or i in self.removed:
                continue
            x0, y0, x1, y1 = l['box_mm']
            x0, x1 = max(0.0, min(x0, x1)), min(tw, max(x0, x1))
            y0, y1 = max(0.0, min(y0, y1)), min(th, max(y0, y1))
            if x1 <= x0 or y1 <= y0:
                continue
            box = ((x0 + x1) / 2 / tw, (y0 + y1) / 2 / th, (x1 - x0) / tw, (y1 - y0) / th)
            if roi is not None and not (abs(box[0] - roi[0]) * 2 <= roi[2] and abs(box[1] - roi[1]) * 2 <= roi[3]):
                continue
            out.append(Detection(id=i, cls=l['cls'], conf=1.0, box=tuple(round(v, 5) for v in box),
                                 source='label', xyz=self._xyz(box, depth)))
        return out

    @staticmethod
    def _xyz(box, depth):
        if depth is None:
            return None
        # TODO: OAK-D 내부 파라미터로 역투영. 지금은 중심 깊이(m)만 넣는다.
        H, W = depth.shape[:2]
        z = float(depth[min(H - 1, int(box[1] * H)), min(W - 1, int(box[0] * W))]) / 1000
        return (None, None, round(z, 3))
