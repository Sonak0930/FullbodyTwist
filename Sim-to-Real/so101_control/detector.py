"""환경 인식(검출기) 바꿔 끼우는 곳 — 흐름도의 '환경 인식·작업량 산출 (YOLO·OpenCV)' 칸.

실제 YOLO 모델이 아직 없어도 전체 흐름을 시험할 수 있게, 같은 모양의 검출 목록을 내는 대체 검출기를 둡니다.
scan_workpiece 는 어떤 검출기든 detect() 결과만 씁니다.

검출 결과 한 개의 모양 (모든 검출기 공통):
    {"id": 1, "class": "slag" | "spatter" | "excess_weld" | "marking" | "unknown", "conf": 0.0~1.0, "bbox_mm": [x0, y0, x1, y1]}
    bbox_mm 은 작업 영역 mm (300 × 200, 위 = 로봇 쪽). 카메라 픽셀이면 호모그래피로 mm 로 바꿔서 넘겨 주세요.
    YOLO 모델의 class 이름(slag / spatter / excess_weld)을 그대로 씀. 예전 이름 bead 도 excess_weld 로 받아 줌.
    신뢰도는 실제로 0.3~0.7 처럼 낮게 나오는 게 보통이라, 0.6 미만은 그래프가 reinspect 로 먼저 확인함.
    가까이 뭉친 검출은 weld_tools.group_detections 가 한 작업 단위로 묶음 (scan_workpiece 결과의 work_units).

고르는 법 (위에서부터 쉬운 순서):
    1) 환경변수   SO101_DETECTOR=sim          시나리오 정답 그대로 (기본, 채점용)
                  SO101_DETECTOR=sim_noisy    정답 + 노이즈 (상자 흔들림, 신뢰도 흔들림, 가끔 슬래그↔스패터 헷갈림)
                  SO101_DETECTOR=yolo:best.pt ultralytics YOLO 가중치 파일
                  SO101_DETECTOR=json:검출.json 이미 뽑아 둔 검출 결과(이미지 px) 파일을 그대로 씀 (아래 JsonDetector)
                  SO101_DETECTOR=내모듈:함수   직접 만든 함수 (아래 '한 줄로 바꿔 끼우기')
    2) 그래프 실험 탭의 '검출기' 칸, bench.py --detector
    3) 코드에서   WeldArmTools(..., detector=make_detector("sim_noisy"))

한 줄로 바꿔 끼우기 (YOLO 담당자용):
    # yolo_impl.py
    def detect(image):                         # image = 카메라 프레임 (numpy BGR), 없으면 None
        ...                                    # YOLO + OpenCV
        return [{"id": 1, "class": "slag", "conf": 0.91, "bbox_mm": [40, 40, 110, 80]}, ...]
    그다음  SO101_DETECTOR=yolo_impl:detect   (또는 DEFAULT 를 "yolo_impl:detect" 로 한 줄 수정)
"""
from __future__ import annotations
import importlib, os, sys

DEFAULT = "sim"            # ← 실제 모델이 생기면 여기를 "yolo_impl:detect" 처럼 바꾸면 됨
CLASSES = ("slag", "spatter", "excess_weld", "marking", "unknown")
ALIAS = {"bead": "excess_weld", "weld_bead": "excess_weld", "excess": "excess_weld", "overlap": "excess_weld"}
WORK_W, WORK_H = 300.0, 200.0


def image_fit(w, h, work_w=WORK_W, work_h=WORK_H):
    """카메라 이미지(w×h px)를 작업 영역(300×200 mm)에 비율 그대로 맞춰 넣을 때의 (mm/px, x 여백 mm, y 여백 mm).
    태블릿 사진 배경과 시나리오 좌표가 이 한 가지 규칙을 같이 씀 (호모그래피가 없을 때)"""
    k = min(work_w / w, work_h / h)
    return k, (work_w - w * k) / 2, (work_h - h * k) / 2


def px_to_mm(bb, w, h):
    k, ox, oy = image_fit(w, h)
    return [round(ox + bb[0] * k, 1), round(oy + bb[1] * k, 1), round(ox + bb[2] * k, 1), round(oy + bb[3] * k, 1)]


def norm_class(c):
    c = ALIAS.get(c, c)
    return c if c in CLASSES else "unknown"
CONFUSE = {"slag": "spatter", "spatter": "slag"}      # 사진에서 잘 헷갈리는 짝


class SimDetector:
    """시나리오 정답(world)에서 검출 목록을 만듦. noisy=True 면 진짜 검출기처럼 흔들림을 섞음.

    - 상자: 바깥쪽으로 0~box_mm 만큼 넓어짐 (결함을 덜 덮는 쪽으로는 안 흔듦: 작업이 결함을 놓치지 않게)
    - 신뢰도: × 0.8~1.03
    - 헷갈림: confuse 확률로 슬래그↔스패터를 바꿔 말하고 신뢰도 0.4~0.58 (재인식으로 확인해야 함)
    난수는 seed 와 scan 횟수로 정해져서 같은 시나리오·같은 seed 면 같은 결과
    """
    name = "sim"

    def __init__(self, noisy=False, box_mm=2.0, confuse=0.2, seed=0):
        self.noisy, self.box_mm, self.confuse, self.seed, self.n = noisy, box_mm, confuse, seed, 0
        self.name = "sim_noisy" if noisy else "sim"

    def detect(self, world=None, image=None):
        import numpy as np
        rng = np.random.default_rng(1000 + self.seed * 7919 + self.n)
        self.n += 1
        out = []
        for rid, w in (world or {}).items():
            cls, conf, bb = w["shown"], float(w["conf"]), list(map(float, w["bbox"]))
            if self.noisy:
                pad = rng.uniform(0, self.box_mm, 4)
                bb = [bb[0] - pad[0], bb[1] - pad[1], bb[2] + pad[2], bb[3] + pad[3]]
                conf = min(0.99, conf * rng.uniform(0.8, 1.03))
                if cls in CONFUSE and rng.random() < self.confuse:
                    cls, conf = CONFUSE[cls], rng.uniform(0.4, 0.58)
            out.append({"id": rid, "class": cls, "conf": round(float(conf), 2), "bbox_mm": [round(float(v), 1) for v in bb]})
        return out


class FunctionDetector:
    """detect(image) -> 검출 목록 함수를 감쌈. camera() 가 있으면 프레임을 받아 넘김"""

    def __init__(self, fn, name="function", camera=None):
        self.fn, self.name, self.camera = fn, name, camera

    def detect(self, world=None, image=None):
        if image is None and self.camera:
            image = self.camera()
        dets = self.fn(image) or []
        out = []
        for i, d in enumerate(dets, 1):
            out.append({"id": d.get("id", i), "class": norm_class(d.get("class", "unknown")), "conf": round(float(d.get("conf", 0.5)), 2),
                        "bbox_mm": [round(float(v), 1) for v in d["bbox_mm"]]})
        return out


class YoloDetector(FunctionDetector):
    """ultralytics YOLO 가중치 + 호모그래피(카메라 px → 작업 영역 mm). 모델 클래스 이름이 slag/spatter/bead/marking 이라고 가정.

        YoloDetector("best.pt", H=np.load("H_cam2work.npy"), camera=lambda: cv2.VideoCapture(0).read()[1])
    """

    def __init__(self, weights, H=None, camera=None, min_conf=0.25):
        self.weights, self.H, self.min_conf, self._model = weights, H, min_conf, None
        super().__init__(self._run, name=f"yolo:{weights}", camera=camera)

    def _run(self, image):
        if image is None:
            raise RuntimeError("카메라 프레임이 없어요 (YoloDetector 에 camera 를 넘기거나 image 를 주세요)")
        if self._model is None:
            from ultralytics import YOLO          # 필요할 때만 불러옴
            self._model = YOLO(self.weights)
        import numpy as np
        res = self._model(image, verbose=False)[0]
        out = []
        for i, b in enumerate(res.boxes, 1):
            conf = float(b.conf[0])
            if conf < self.min_conf:
                continue
            x0, y0, x1, y1 = map(float, b.xyxy[0])
            if self.H is not None:
                import cv2
                pts = cv2.perspectiveTransform(np.array([[[x0, y0]], [[x1, y1]], [[x0, y1]], [[x1, y0]]], np.float32), np.asarray(self.H, np.float32))[:, 0]
                x0, y0, x1, y1 = pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max()
            else:                                  # 호모그래피가 없으면 이미지를 작업 영역에 비율대로 맞춤 (image_fit)
                x0, y0, x1, y1 = px_to_mm([x0, y0, x1, y1], image.shape[1], image.shape[0])
            out.append({"id": i, "class": res.names[int(b.cls[0])], "conf": conf, "bbox_mm": [x0, y0, x1, y1]})   # class 이름은 FunctionDetector 가 표준 이름으로 맞춤
        return out


class JsonDetector(FunctionDetector):
    """이미 뽑아 둔 검출 결과 파일 (실제 YOLO 출력 모양):
        {"image": {"w": 1672, "h": 941}, "detections": [{"class": "spatter", "conf": 0.51, "bbox_px": [1020, 72, 1044, 116]}, ...]}
    bbox_px 는 image_fit 규칙으로 mm 로 바꿈. bbox_mm 이 있으면 그대로."""

    def __init__(self, path):
        import json
        with open(path, encoding="utf-8") as f:
            o = json.load(f)
        W, H = o.get("image", {}).get("w"), o.get("image", {}).get("h")
        dets = [{**d, "bbox_mm": d.get("bbox_mm") or px_to_mm(d["bbox_px"], W, H)} for d in o["detections"]]
        super().__init__(lambda image: dets, name=f"json:{path}")


def make_detector(spec: str | None = None):
    """'sim' | 'sim_noisy' | 'yolo:가중치.pt' | 'json:검출.json' | '모듈:함수' → 검출기"""
    spec = (spec or os.environ.get("SO101_DETECTOR") or DEFAULT).strip()
    if spec in ("sim", "정답"):
        return SimDetector()
    if spec in ("sim_noisy", "noisy", "노이즈"):
        return SimDetector(noisy=True)
    if spec.startswith("yolo:"):
        return YoloDetector(spec[5:])
    if spec.startswith("json:"):
        return JsonDetector(spec[5:])
    if ":" in spec:
        mod, fn = spec.rsplit(":", 1)
        if os.getcwd() not in sys.path:
            sys.path.insert(0, os.getcwd())
        return FunctionDetector(getattr(importlib.import_module(mod), fn), name=spec)
    raise ValueError(f"모르는 검출기: {spec} (sim, sim_noisy, yolo:파일.pt, json:파일.json, 모듈:함수)")


CHOICES = {"sim": "시나리오 정답 (기본)", "sim_noisy": "정답 + 노이즈 (흔들림·헷갈림)"}
