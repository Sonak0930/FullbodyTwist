"""객체 탐지 노드: finetuning/pipeline/core/autolabel.label_image()를 감싼다.

YOLO(Roboflow 가중치) + spatter 블랍·색 분할 규칙. 결과를 Detection 목록으로 표준화한다.
"""
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'finetuning' / 'pipeline'))

from core.autolabel import label_image, get_model  # noqa: E402
from core.common import DEFAULT_WEIGHTS  # noqa: E402

from ..schema import Detection, CLASSES


class DetectionNode:
    def __init__(self, weights=None, conf=0.25, imgsz=1280, rules=True):
        self.weights = Path(weights or DEFAULT_WEIGHTS)
        self.model = get_model(self.weights)
        self.conf, self.imgsz, self.rules = conf, imgsz, rules

    def __call__(self, img, depth=None, roi=None):
        """img: BGR ndarray. depth: (H, W) mm 배열(선택). roi: (cx, cy, w, h)면 그 영역만 본다."""
        H, W = img.shape[:2]
        ox = oy = 0
        if roi is not None:
            cx, cy, w, h = roi
            x0, y0 = max(0, int((cx - w / 2) * W)), max(0, int((cy - h / 2) * H))
            x1, y1 = min(W, int((cx + w / 2) * W)), min(H, int((cy + h / 2) * H))
            img, ox, oy = img[y0:y1, x0:x1], x0, y0
        h_, w_ = img.shape[:2]
        raw = label_image(img, self.model, conf=self.conf, imgsz=self.imgsz, rules=self.rules)
        out = []
        for i, (c, cx, cy, bw, bh, s) in enumerate(raw):
            # crop 좌표 → 원본 정규화 좌표
            box = ((cx * w_ + ox) / W, (cy * h_ + oy) / H, bw * w_ / W, bh * h_ / H)
            out.append(Detection(id=i, cls=CLASSES[c], conf=round(float(s), 3), box=tuple(round(v, 5) for v in box),
                                 source='model' if s > 0 else 'rule', xyz=self._xyz(box, depth)))
        return out

    @staticmethod
    def _xyz(box, depth):
        if depth is None:
            return None
        # TODO: OAK-D 내부 파라미터로 역투영. 지금은 중심 깊이(m)만 넣는다.
        H, W = depth.shape[:2]
        z = float(depth[min(H - 1, int(box[1] * H)), min(W - 1, int(box[0] * W))]) / 1000
        return (None, None, round(z, 3))
