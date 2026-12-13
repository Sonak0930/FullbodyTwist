"""가짜 태블릿 + 가짜 카메라 (팔·카메라 없이 '카메라 재검사' 흐름을 끝까지 시험).

tablet_weld.html 의 '실제 접촉 반영' 모드와 같은 규칙으로 그립니다.
  - 처음 표면(시나리오)을 그리고, 펜이 실제로 닿은 곳만 지움 (시나리오 계산값은 안 씀)
  - 펜 발자국 반지름 TOOL_R mm. 한 칸을 지난 뒤 펜이 발자국 지름보다 멀리 갔다가 다시 오면 1패스 더
    (펜을 들었다 다시 내려도 1패스 더). 그래서 펜을 누른 채 왕복해도 패스가 셈 됨
  - 슬래그 딱지: 니들 스케일러 패스가 딱지마다 정해진 횟수(1~3, 대부분 1) 이상이면 떨어짐
  - 스패터: 스크레이퍼·그라인더 1패스면 떨어짐, 주황 테(모재에 붙은 것)는 그라인더만
  - 비드: 그라인더가 중심선을 지난 패스 수 × 0.6 mm 만큼 낮아짐 (−0.2 mm 아래 = 과연삭, 빨갛게)
그다음 ArUco 4개와 함께 비스듬한 카메라 그림으로 바꾸고 흐림·잡음·노출 차이를 넣음.

가짜 팔(robot_link.FakeArm)의 '진짜' 펜 끝 위치(pen_reading)가 접촉 기록으로 들어오므로,
캘리브레이션이 틀려 펜이 빗나가면 실제처럼 결함이 덜 지워집니다.
"""
from __future__ import annotations
import math

import numpy as np

TOOL_R = 2.5           # 펜 발자국 반지름 mm (tablet_weld.html WEAR_R 와 같음)
CELL = 0.5             # 접촉 격자 mm
BEAD_CUT = 0.6
TOOLS = ("needle_scaler", "scraper", "disc_grinder")


def rnd(seed):
    """tablet_weld.html 의 rnd() 와 같은 난수 (같은 seed → 같은 딱지 배치)"""
    s = [(int(seed) & 0xFFFFFFFF) or 1]

    def f():
        s[0] = (s[0] * 1664525 + 1013904223) & 0xFFFFFFFF
        return s[0] / 4294967296
    return f


def slag_need(rid, i):
    """딱지 i 가 떨어지는 데 필요한 니들 패스 수 (tablet_weld.html slagNeed 와 같음)"""
    u = rnd(977 * (int(rid) + 3) + 31 * i)()
    return 1 if u < 0.7 else 2 if u < 0.95 else 3


class Wear:
    """펜이 실제로 닿은 곳 (툴별 패스 수 격자)"""

    def __init__(self):
        nx, ny = int(300 / CELL) + 1, int(200 / CELL) + 1
        self.cnt = {t: np.zeros((ny, nx), np.int16) for t in TOOLS}
        self.last = {t: np.full((ny, nx), -1e9, np.float64) for t in TOOLS}     # 그 칸을 마지막으로 밟았을 때의 누적 이동 거리
        self.dist = 0.0
        self.stroke, self.down, self.prev = 0, False, None
        self.n_contacts = 0

    def add(self, bx, by, down, tool):
        if not down or tool not in TOOLS or not (0 <= bx <= 300 and 0 <= by <= 200):
            if self.down:
                self.stroke += 1
                self.dist += 1000.0                       # 펜을 들면 다음 접촉은 새 패스
            self.down, self.prev = False, None
            return
        if not self.down:
            self.down, self.prev = True, None
        pts = [(bx, by)]
        if self.prev is not None:
            d = math.hypot(bx - self.prev[0], by - self.prev[1])
            k = int(d / CELL)
            pts = [(self.prev[0] + (bx - self.prev[0]) * j / (k + 1), self.prev[1] + (by - self.prev[1]) * j / (k + 1)) for j in range(1, k + 2)]
        px, py = self.prev if self.prev is not None else (bx, by)
        for x, y in pts:
            self.dist += math.hypot(x - px, y - py); px, py = x, y
            self._stamp(x, y, tool)
        self.prev = (bx, by)
        self.n_contacts += 1

    def _stamp(self, x, y, tool):
        r = int(math.ceil(TOOL_R / CELL))
        cx, cy = int(round(x / CELL)), int(round(y / CELL))
        c, l = self.cnt[tool], self.last[tool]
        for j in range(max(0, cy - r), min(c.shape[0], cy + r + 1)):
            for i in range(max(0, cx - r), min(c.shape[1], cx + r + 1)):
                if (i - cx) ** 2 + (j - cy) ** 2 <= r * r:
                    if self.dist - l[j, i] > 2 * TOOL_R + 1.0:     # 떠났다가 다시 옴 → 새 패스
                        c[j, i] += 1
                    l[j, i] = self.dist

    def passes(self, x, y, tools):
        i, j = int(round(min(max(x, 0), 300) / CELL)), int(round(min(max(y, 0), 200) / CELL))
        return sum(int(self.cnt[t][j, i]) for t in tools)


def worn_surface(surface, wear: Wear | None):
    """처음 표면 + 접촉 → 지금 보이는 표면 (그리기용, 딱지별 남음 여부 포함)"""
    out = {}
    for rid, d in surface.items():
        d = dict(d)
        x0, y0, x1, y1 = d["bbox"]
        if d["kind"] == "slag":
            R = rnd(31 * (int(rid) + 7))
            w, h = x1 - x0, y1 - y0
            n = round(w * h * (d.get("cover") or 0) / 7)
            parts = []
            for i in range(n):
                r = 1.2 + R() * 2.2
                col = R() < 0.5
                px, py = x0 + R() * w, y0 + R() * h
                ry, rot = r * (0.6 + R() * 0.5), R() * 3
                gone = wear is not None and wear.passes(px, py, ("needle_scaler",)) >= slag_need(rid, i)
                parts.append((px, py, r, ry, rot, col, gone))
            d["parts"] = parts
        elif d["kind"] == "spatter":
            keep = []
            for p in d.get("pts") or []:
                x, y, fused = p[0], p[1], bool(p[2]) if len(p) > 2 else False
                tools = ("disc_grinder",) if fused else ("scraper", "disc_grinder")
                if wear is None or wear.passes(x, y, tools) < 1:
                    keep.append([x, y, 1 if fused else 0])
            d["pts"] = keep
        elif d["kind"] == "excess_weld":
            along = (x1 - x0) >= (y1 - y0)
            if wear is not None:
                L0, L1 = (x0, x1) if along else (y0, y1)
                c = (y0 + y1) / 2 if along else (x0 + x1) / 2
                ss = np.arange(L0 + 3, L1 - 3 + 1e-6, 1.0)
                ps = [wear.passes(s, c, ("disc_grinder",)) if along else wear.passes(c, s, ("disc_grinder",)) for s in ss] or [0]
                d["height"] = round(float(d.get("height", 0)) - BEAD_CUT * float(np.median(ps)), 2)
        out[rid] = d
    return out


def _hex(c):
    c = c.lstrip("#")
    return (int(c[4:6], 16), int(c[2:4], 16), int(c[0:2], 16))       # BGR


def render_top(surface, wear=None, ppm=4.0, x_rng=(-95, 395), y_rng=(-60, 212)):
    """태블릿 화면 (위에서 본 그림, BGR). 원점 = x_rng[0], y_rng[0] mm"""
    import cv2
    W, H = int((x_rng[1] - x_rng[0]) * ppm), int((y_rng[1] - y_rng[0]) * ppm)
    img = np.full((H, W, 3), 255, np.uint8)
    S = 16                                                  # cv2 소수점 그리기 (shift 4)
    P = lambda x, y: (int(round((x - x_rng[0]) * ppm * S)), int(round((y - y_rng[0]) * ppm * S)))
    L = lambda v: max(1, int(round(v * ppm)))

    def blend(x0, y0, x1, y1, col, a):
        p0, p1 = P(x0, y0), P(x1, y1)
        a0, b0, a1, b1 = p0[0] // S, p0[1] // S, p1[0] // S, p1[1] // S
        roi = img[b0:b1, a0:a1].astype(float)
        img[b0:b1, a0:a1] = (roi * (1 - a) + np.array(col, float) * a).astype(np.uint8)

    cv2.rectangle(img, P(0, 0), P(300, 200), _hex("#57534e"), L(0.5), cv2.LINE_AA, 4)
    for rid, d in worn_surface(surface, wear).items():
        x0, y0, x1, y1 = d["bbox"]
        k = d["kind"]
        clip = img.copy()
        if k == "slag":
            blend(x0, y0, x1, y1, (92, 104, 120), 0.12)
            for px, py, r, ry, rot, col, gone in d["parts"]:
                if not gone:
                    cv2.ellipse(img, P(px, py), (int(r * ppm * S), int(ry * ppm * S)), math.degrees(rot), 0, 360,
                                _hex("#4a3f38") if col else _hex("#6f6155"), -1, cv2.LINE_AA, 4)
        elif k == "spatter":
            for x, y, fused in d["pts"]:
                cv2.circle(img, P(x, y), int((1.5 if fused else 1.1) * ppm * S), _hex("#1f1f1f" if fused else "#3f3f46"), -1, cv2.LINE_AA, 4)
                if fused:
                    cv2.circle(img, P(x, y), int(2.2 * ppm * S), _hex("#e8590c"), L(0.4), cv2.LINE_AA, 4)
        elif k == "excess_weld":
            hh = max(0.0, min(2.0, d.get("height", 0)))
            blend(x0, y0, x1, y1, (124, 116, 110), 0.25 + 0.3 * hh)
            along, w, h = (x1 - x0) >= (y1 - y0), x1 - x0, y1 - y0
            Lg, T = (w, h) if along else (h, w)
            lay = img.copy()
            s = 1.5
            while s < Lg:
                c = P(x0 + s, y0 + h / 2) if along else P(x0 + w / 2, y0 + s)
                ax = (int(T / 2 * ppm * S), int(T / 2 * ppm * S))
                if along:
                    cv2.ellipse(lay, c, ax, 0, -63, 63, (70, 64, 60), L(0.35), cv2.LINE_AA, 4)
                else:
                    cv2.ellipse(lay, c, ax, 0, 27, 153, (70, 64, 60), L(0.35), cv2.LINE_AA, 4)
                s += 2.5
            a = 0.3 + 0.3 * hh
            img[:] = (img * (1 - a) + lay * a).astype(np.uint8)
            if d.get("height", 0) < -0.2:
                blend(x0, y0, x1, y1, (28, 28, 185), 0.25)
        elif k == "marking":
            cv2.rectangle(img, P(x0, y0), P(x1, y1), _hex("#1c7ed6"), L(0.6), cv2.LINE_AA, 4)
        # 상자 밖으로 나간 그림은 되돌림 (태블릿은 clip)
        m = np.ones(img.shape[:2], bool)
        p0, p1 = P(x0, y0), P(x1, y1)
        m[p0[1] // S:p1[1] // S, p0[0] // S:p1[0] // S] = False
        img[m] = clip[m]
        if k != "marking":                                  # 실제 접촉 모드: 판정 색 없이 회색 테두리
            cv2.rectangle(img, P(x0, y0), P(x1, y1), _hex("#a8a29e"), L(0.4), cv2.LINE_AA, 4)
    # ArUco (흰 테두리 한 칸 포함)
    d4 = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    from so101_control.camera_inspect import ARUCO_POS, ARUCO_MM
    for i, (mx, my) in ARUCO_POS.items():
        n = int(round(ARUCO_MM * ppm))
        mk = cv2.aruco.generateImageMarker(d4, i, n, borderBits=1)
        a, b = P(mx, my)
        a, b = a // S, b // S
        img[b:b + n, a:a + n] = mk[..., None]
    return img, (x_rng, y_rng, ppm)


class FakeTabletCamera:
    """real_run --backend fake 의 '카메라'. 처음 표면과 가짜 팔 펜 접촉(Wear)으로 태블릿을 그리고 비스듬히 찍은 것처럼 바꿈"""
    name = "fake_camera"

    def __init__(self, surface, wear: Wear, size=(1920, 1080), seed=0):
        self.surface, self.wear, self.size = surface, wear, size
        self.rng = np.random.default_rng(seed)

    def grab(self):
        import cv2
        top, (xr, yr, ppm) = render_top(self.surface, self.wear)
        h, w = top.shape[:2]
        W, H = self.size
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        j = self.rng.normal(0, 6, (4, 2))                    # 매번 조금씩 흔들림 (거치대 진동·태블릿 위치)
        dst = np.float32([[230, 120], [W - 200, 150], [W - 120, H - 60], [150, H - 90]]) + j
        M = cv2.getPerspectiveTransform(src, np.float32(dst))
        frame = cv2.warpPerspective(top, M, (W, H), borderValue=(40, 42, 45))
        frame = cv2.GaussianBlur(frame, (0, 0), 1.1)
        gain = self.rng.uniform(0.82, 1.0)                   # 노출 차이
        noise = self.rng.normal(0, 3.0, frame.shape)
        return np.clip(frame * gain + noise, 0, 255).astype(np.uint8)

    def close(self):
        pass
