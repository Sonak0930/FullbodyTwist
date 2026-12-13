"""재검사를 카메라로: OAK-D(또는 다른 카메라)로 태블릿을 찍어서 남은 결함을 잽니다.

흐름 (reinspect 한 번)
  1) 찍기: 카메라 프레임 한 장 (OAK-D Lite 컬러 IMX214, 또는 cv2 웹캠, 파일, 가짜 카메라)
  2) 맞추기: tablet_weld.html 모서리의 ArUco 4개(DICT_4X4_50, id 0~3, 30 mm)로 카메라 px → 작업 영역 mm 호모그래피
  3) 펴기: 작업 영역 300 × 200 mm 를 위에서 본 그림으로 (1 mm = ppm px, 기본 4)
  4) 재기: 영역 상자 안에서
       슬래그  어두운 딱지 픽셀 비율 → 덮인 비율 (딱지가 겹치는 것까지 고려: f = 1 − exp(−k·cover))
       스패터  작은 검은 점 개수, 주황 테가 있으면 '모재에 붙은 것'
       비드    띠의 진하기 → 돌출 높이 추정, 빨간 기운 = 과연삭
  5) 남기기: 원본 프레임 · 편 그림 · 잰 값 · 판정을 out_dir 에 저장 (카메라로 보고 다시 판단한 데이터)

같은 기준(scan 때 찍은 첫 그림)과 비교해서 재기 때문에 카메라 밝기·노출이 달라도 덜 흔들립니다.

한계 (솔직히)
  - 태블릿 시연용 측정입니다. 태블릿 화면의 그림을 재는 것이라 실제 강판의 슬래그·스패터·비드와는 다릅니다.
    실제 강판은 YOLO(차재민 님) 검출 + OAK-D 깊이(비드 높이)로 바꿔야 합니다. measure_region 만 바꾸면 됩니다.
  - 결함 '종류' 확인(애매한 검출 → 진짜 class)은 아직 시나리오 값입니다. 카메라는 '얼마나 남았나'만 잽니다.
  - 비드 높이는 2D 진하기로 추정한 값입니다 (태블릿이 높이를 진하기로 그리기 때문에 가능한 것).
  - 실물 카메라로는 아직 한 번도 돌려 보지 않았습니다 (가짜 카메라로만 확인).
"""
from __future__ import annotations
import json, math, os, time

import numpy as np

ARUCO_POS = {0: (-82, -47), 1: (352, -47), 2: (-82, 167), 3: (352, 167)}   # 마커 왼쪽 위 모서리 (작업 영역 mm), tablet_weld.html 과 같음
ARUCO_MM = 30
WORK_W, WORK_H = 300.0, 200.0
SLAG_K = 2.17          # 태블릿 슬래그 딱지: 개수 = 면적·cover/7, 딱지 하나 평균 15.2 mm² → 덮인 픽셀 비율 f = 1 − exp(−2.17·cover)
BEAD_ZERO = 0.83       # 비드 진하기 ∝ (0.83 + 높이 mm)  (태블릿 그리기: 채움 알파 0.25 + 0.3·h)


# ================================================================ 카메라
class Camera:
    name = "camera"

    def grab(self):
        raise NotImplementedError

    def close(self):
        pass


class OakdCamera(Camera):
    """OAK-D Lite 컬러 카메라 (depthai). v3 · v2 API 둘 다 시도. 실물 미확인."""
    name = "oakd"

    def __init__(self, size=(1920, 1080)):
        import depthai as dai
        self.dai, self.size = dai, size
        self.dev = self.pipe = self.q = None
        if hasattr(dai.node, "Camera") and hasattr(dai.Pipeline(), "start"):          # depthai 3.x
            self.pipe = dai.Pipeline()
            cam = self.pipe.create(dai.node.Camera).build(dai.CameraBoardSocket.CAM_A)
            self.q = cam.requestOutput(size).createOutputQueue(maxSize=2, blocking=False)
            self.pipe.start()
        else:                                                                         # depthai 2.x
            p = dai.Pipeline()
            cam = p.create(dai.node.ColorCamera)
            cam.setResolution(dai.ColorCameraProperties.SensorResolution.THE_1080_P)
            cam.setInterleaved(False)
            xo = p.create(dai.node.XLinkOut)
            xo.setStreamName("rgb")
            cam.video.link(xo.input)
            self.dev = dai.Device(p)
            self.q = self.dev.getOutputQueue("rgb", maxSize=2, blocking=False)
        self._warm()

    def _warm(self, n=15):          # 자동 노출·초점이 자리 잡을 때까지 몇 장 버림
        for _ in range(n):
            self._get()

    def _get(self, timeout=3.0):
        t_end = time.monotonic() + timeout
        while time.monotonic() < t_end:
            m = self.q.tryGet()
            if m is not None:
                return m.getCvFrame()
            time.sleep(0.01)
        raise RuntimeError("OAK-D 에서 프레임이 안 와요 (USB3 케이블·전원 확인)")

    def grab(self):
        f = None
        for _ in range(3):                  # 쌓여 있던 옛 프레임 버리고 가장 최근 것
            f = self._get()
        return f

    def close(self):
        try:
            if self.pipe is not None:
                self.pipe.stop()
            if self.dev is not None:
                self.dev.close()
        except Exception:
            pass


class Cv2Camera(Camera):
    def __init__(self, index=0, size=(1920, 1080)):
        import cv2
        self.cap = cv2.VideoCapture(index)
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, size[0]); self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, size[1])
        self.name = f"cv2:{index}"
        for _ in range(10):
            self.cap.read()

    def grab(self):
        ok, f = self.cap.read()
        if not ok:
            raise RuntimeError(f"{self.name} 에서 프레임을 못 읽었어요")
        return f

    def close(self):
        self.cap.release()


class FileCamera(Camera):
    def __init__(self, path):
        self.path, self.name = path, f"file:{path}"

    def grab(self):
        import cv2
        f = cv2.imread(self.path)
        if f is None:
            raise RuntimeError(f"그림을 못 읽었어요: {self.path}")
        return f


def make_camera(spec):
    """'oakd' | 'cv2:0' | 'file:사진.jpg' | 카메라 객체"""
    if not isinstance(spec, str):
        return spec
    if spec == "oakd":
        return OakdCamera()
    if spec.startswith("cv2:"):
        return Cv2Camera(int(spec[4:]))
    if spec.startswith("file:"):
        return FileCamera(spec[5:])
    raise ValueError(f"모르는 카메라: {spec} (oakd, cv2:0, file:사진.jpg)")


# ================================================================ 호모그래피 · 펴기
def find_H(frame):
    """카메라 px → 작업 영역 mm. 마커 2개 이상 필요 (4개 권장). 돌려줌: H, 찾은 마커 id 목록"""
    import cv2
    gray = frame if frame.ndim == 2 else cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    det = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))
    corners, ids, _ = det.detectMarkers(gray)
    src, dst, found = [], [], []
    for c, i in zip(corners, [] if ids is None else ids.ravel()):
        if int(i) in ARUCO_POS:
            mx, my = ARUCO_POS[int(i)]
            src += c.reshape(4, 2).tolist()
            dst += [(mx, my), (mx + ARUCO_MM, my), (mx + ARUCO_MM, my + ARUCO_MM), (mx, my + ARUCO_MM)]
            found.append(int(i))
    if len(found) < 2:
        raise RuntimeError(f"ArUco 마커가 {len(found)}개만 보여요 (2개 이상 필요). 태블릿의 M 마커가 켜져 있는지, 카메라에 네 모서리가 다 들어오는지 확인하세요")
    H, _ = cv2.findHomography(np.float32(src), np.float32(dst))
    return H, sorted(found)


def top_view(frame, H, ppm=4.0):
    """작업 영역(0~300, 0~200 mm)을 위에서 본 그림 (ppm px/mm)"""
    import cv2
    S = np.array([[ppm, 0, 0], [0, ppm, 0], [0, 0, 1]], float)
    return cv2.warpPerspective(frame, S @ H, (int(WORK_W * ppm), int(WORK_H * ppm)), flags=cv2.INTER_AREA)


# ================================================================ 재기
def _crop(top, box, ppm, inset):
    x0, y0, x1, y1 = box
    ins = min(inset, (x1 - x0) / 6, (y1 - y0) / 6)
    a, b = int(round((x0 + ins) * ppm)), int(round((y0 + ins) * ppm))
    c, d = int(round((x1 - ins) * ppm)), int(round((y1 - ins) * ppm))
    a, b = max(a, 0), max(b, 0)
    return top[b:d, a:c], (x0 + ins, y0 + ins)


def white_level(top):
    """종이(화면) 흰색 밝기: 밝은 쪽 95% 값. 노출이 바뀌어도 비율로 재려고"""
    g = top.mean(axis=2) if top.ndim == 3 else top
    return max(60.0, float(np.percentile(g, 95)))


def features(top, box, kind, ppm=4.0):
    """상자 안 원시 값 (기준·현재 둘 다 이걸로)"""
    import cv2
    crop, org = _crop(top, box, ppm, inset=1.2)
    if crop.size == 0:
        return {}
    wl = white_level(top)
    g = crop.mean(axis=2) / wl
    if kind == "slag":
        return {"dark_frac": round(float((g < 0.68).mean()), 4)}
    if kind == "excess_weld":
        b, gch, r = [crop[..., i].astype(float) / wl for i in range(3)]
        return {"dark": round(float(1 - g.mean()), 4), "red": round(float((r - gch).mean()), 4)}
    if kind == "spatter":
        b_, g_, r_ = crop[..., 0].astype(float) / wl, crop[..., 1].astype(float) / wl, crop[..., 2].astype(float) / wl
        orange = (r_ - b_ > 0.3) & (r_ > 0.5)                 # 주황 테 (모재에 붙은 스패터 표시)
        dark = ((g < 0.5) & ~orange).astype(np.uint8)
        n, lab, st, cen = cv2.connectedComponentsWithStats(dark, 8)
        yy, xx = np.mgrid[0:crop.shape[0], 0:crop.shape[1]]
        pts = []
        for i in range(1, n):
            area_mm2 = st[i, cv2.CC_STAT_AREA] / ppm ** 2
            if not 1.0 <= area_mm2 <= 25.0:
                continue
            cx, cy = cen[i]
            rr = np.hypot(xx - cx, yy - cy) / ppm
            ring = (rr >= 1.8) & (rr <= 2.6)
            fused = bool(ring.any() and orange[ring].mean() > 0.3)
            k = 1 if area_mm2 <= 9.0 else int(round(area_mm2 / 5.5))      # 붙어 보이는 두 알 (한 덩어리로 잡힘)
            for j in range(k):
                pts.append({"xy": [round(org[0] + cx / ppm, 1), round(org[1] + cy / ppm, 1)], "fused": fused and j == 0, **({"merged": k} if k > 1 else {})})
        return {"pts": pts}
    return {}


def estimate(kind, now, base=None, base_val=None):
    """원시 값 → 결함 양. base(첫 그림 값)와 base_val(그때 양)이 있으면 비율로, 없으면 태블릿 그리기 식으로"""
    if kind == "slag":
        f = min(now.get("dark_frac", 0.0), 0.999)
        if base and base_val and base.get("dark_frac", 0) > 0.02:
            f0 = min(base["dark_frac"], 0.999)
            return {"cover": round(max(0.0, base_val * math.log(1 - f) / math.log(1 - f0)), 3)}
        return {"cover": round(-math.log(1 - f) / SLAG_K, 3)}
    if kind == "spatter":
        pts = now.get("pts", [])
        return {"count": len(pts), "fused": sum(p["fused"] for p in pts), "pts": pts}
    if kind == "excess_weld":
        if now.get("red", 0) > 0.06 and (not base or now["red"] > base.get("red", 0) + 0.05):
            return {"height": -0.3, "overground_seen": True}
        if base and base_val is not None and base.get("dark", 0) > 0.02:
            h = now["dark"] / base["dark"] * (BEAD_ZERO + max(base_val, 0)) - BEAD_ZERO
        else:
            h = now.get("dark", 0) / 0.136 * BEAD_ZERO - BEAD_ZERO
        return {"height": round(max(0.0, h), 2)}
    return {}


# ================================================================ reinspect 가 쓰는 것
class CameraInspector:
    """WeldArmTools.inspector 에 끼우면 scan_workpiece 때 기준 그림을, reinspect 때 현재 그림을 찍어 결함 양을 갱신.

        from so101_control.camera_inspect import CameraInspector
        arm.inspector = CameraInspector("oakd", out_dir="runs_real/0207_W01_inspect")
    """

    def __init__(self, camera="oakd", out_dir=None, ppm=4.0, settle_s=0.4):
        self.cam = make_camera(camera)
        self.out_dir, self.ppm, self.settle_s = out_dir, ppm, settle_s
        self.base = {}          # 영역 id → (원시 값, 그때 양)
        self.n = 0
        self.records = []
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)

    @property
    def name(self):
        return getattr(self.cam, "name", "camera")

    def snap(self, tag):
        """찍기 → (편 그림, 정보). 실패하면 RuntimeError"""
        import cv2
        time.sleep(self.settle_s)                     # 팔이 멈추고 흔들림이 가라앉을 때까지
        frame = self.cam.grab()
        H, found = find_H(frame)
        top = top_view(frame, H, self.ppm)
        self.n += 1
        info = {"n": self.n, "tag": tag, "t": time.time(), "camera": self.name, "markers": found,
                "white": round(white_level(top), 1)}
        if self.out_dir:
            stem = os.path.join(self.out_dir, f"{self.n:02d}_{tag}")
            cv2.imwrite(stem + "_frame.jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
            cv2.imwrite(stem + "_top.png", top)
            info["frame"], info["top"] = os.path.basename(stem) + "_frame.jpg", os.path.basename(stem) + "_top.png"
        return top, info

    @staticmethod
    def _amount(w):
        return {"slag": w.get("cover"), "excess_weld": w.get("height")}.get(w["kind"])

    def baseline(self, world):
        top, info = self.snap("scan")
        rec = {**info, "regions": {}}
        for rid, w in world.items():
            if w["kind"] in ("slag", "spatter", "excess_weld"):
                f = features(top, w["bbox"], w["kind"], self.ppm)
                self.base[rid] = (f, self._amount(w))
                rec["regions"][str(rid)] = {"kind": w["kind"], "raw": {k: v for k, v in f.items() if k != "pts"},
                                            "seen_count": len(f["pts"]) if "pts" in f else None, "scenario_value": self._amount(w)}
        self._save(rec)
        return rec

    def measure(self, world, rids, box=None):
        """지금 그림에서 rids 영역들을 재서 {rid: 갱신할 값} 을 돌려줌"""
        top, info = self.snap("reinspect")
        out, rec = {}, {**info, "box": box, "regions": {}}
        for rid in rids:
            w = world[rid]
            if w["kind"] not in ("slag", "spatter", "excess_weld"):
                continue
            f = features(top, w["bbox"], w["kind"], self.ppm)
            b, bv = self.base.get(rid, (None, None))
            est = estimate(w["kind"], f, b, bv)
            out[rid] = est
            rec["regions"][str(rid)] = {"kind": w["kind"], "raw": {k: v for k, v in f.items() if k != "pts"},
                                        "measured": {k: v for k, v in est.items() if k != "pts"},
                                        "model_predicted": self._amount(w) if w["kind"] != "spatter" else w.get("count")}
        self._last = rec
        return out, rec

    def verdicts(self, verdicts):
        """reinspect 판정을 기록에 붙여 저장"""
        rec = getattr(self, "_last", None)
        if rec is not None:
            rec["verdicts"] = verdicts
            self._save(rec)
            self._last = None

    def _save(self, rec):
        self.records.append(rec)
        if self.out_dir:
            with open(os.path.join(self.out_dir, "inspect.jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def close(self):
        self.cam.close()
