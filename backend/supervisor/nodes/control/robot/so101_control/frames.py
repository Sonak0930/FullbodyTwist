"""1단계: 좌표 변환.

세 좌표계를 씁니다 (모두 mm).
  - 화면 픽셀 (px, py): Kamvas 22 화면 1920×1080, 0.24825 mm/px. tablet.html 이 그리는 그림 기준.
  - 작업 영역 (bx, by): 화면 안의 300×200 mm 영역. bx = 옆으로(로봇 기준 좌우), by = 로봇에서 멀어지는 쪽.
    시뮬레이터 tablet.html 의 W2S/S2W 와 같은 정의: 화면 mm = (bx + OX, by + OY).
  - 로봇 (x, y, z): URDF base 좌표, z 위. 시뮬레이터의 scRoot() 와 같은 식.
숫자 출처: 시뮬레이터 index.html 의 KV, SC, tbPoseApply(), scRoot() (2026-12-01 버전).
"""
from __future__ import annotations
from dataclasses import dataclass, field
import json, os
import numpy as np

# 태블릿 툴 칸 7개 (작업 영역 mm). 원본은 sim_local/tool_buttons.json — 태블릿·시뮬레이터 화면도 같은 파일을 읽음
from robot_paths import TOOL_BUTTONS_JSON   # noqa: E402  (so101_control 은 control/robot 이 import 길에 있을 때만 쓰임)
TOOL_SLOTS = json.load(open(TOOL_BUTTONS_JSON, encoding="utf-8"))["slots"]

PAN_X = 38.8                 # 어깨 회전축 x (mm)
SCREEN_W, SCREEN_H = 476.64, 268.11
SCREEN_PX = (1920, 1080)
MM_PER_PX = SCREEN_W / SCREEN_PX[0]          # 0.24825
BODY_D, BODY_H, NEAR = 323.0, 19.0, 41.6      # 태블릿 깊이, 두께, 회전축→본체 모서리
BEZEL = (BODY_D - SCREEN_H) / 2
WORK_OX = (SCREEN_W - 300.0) / 2             # 88.32
WORK_OY = (SCREEN_H - 200.0) / 2             # 34.06: 작업 영역을 화면 세로 가운데에 (12-15, 대시보드 태블릿 화면과 같게).
                                             # 예전 120 - (NEAR + BEZEL) = 50.95 (작업 영역 시작 = 어깨 회전축에서 120 mm)
WORK_NEAR = NEAR + BEZEL + WORK_OY            # 어깨 회전축 → 작업 영역 로봇 쪽 끝 (mm), 103.1
FILM_Z = BODY_H + 0.2                         # 보호필름 윗면 높이


@dataclass
class ScreenMapper:
    """화면 픽셀 ↔ 작업 영역 mm. 카메라 검출 결과는 호모그래피(ArUco)로 먼저 화면 픽셀로 바꿔서 넣으면 됩니다."""
    ox: float = WORK_OX
    oy: float = WORK_OY
    mm_per_px: float = MM_PER_PX

    def px_to_work(self, px, py):
        return px * self.mm_per_px - self.ox, py * self.mm_per_px - self.oy

    def work_to_px(self, bx, by):
        return (bx + self.ox) / self.mm_per_px, (by + self.oy) / self.mm_per_px

    def bbox_px_to_work(self, x0, y0, x1, y1):
        a, b = self.px_to_work(x0, y0)
        c, d = self.px_to_work(x1, y1)
        return min(a, c), min(b, d), max(a, c), max(b, d)


# 높이를 잰 범위 = 9점 (height_check.py 기본). 넓게(--wide, 18곳) 재면 (20, 280), (30, 165) 로 바꿔야 하지만,
# 2026-12-11 에 재 보니 넓은 범위는 이 2차 곡면으로 안 맞음 (최대 2.65 mm, 가운데는 낮고 양옆 먼 쪽이 높은 울퉁불퉁한 모양) → 격자 보간이 필요. 값: runs_real/height_wide_1211.json
SURF_X, SURF_Y = (70.0, 230.0), (55.0, 150.0)


def surface(bx, by):
    """높이 보정 곡면의 항. 잰 범위 밖은 가장자리 값 (곡면이 튀지 않게)"""
    x, y = min(max(bx, SURF_X[0]), SURF_X[1]) - 150.0, min(max(by, SURF_Y[0]), SURF_Y[1]) - 100.0
    return [1.0, x, y, x * x, y * y]


def height_offset(z, bx, by):
    """높이 보정 (mm). z 가 숫자 5개면 2차 곡면, {"x": [...], "y": [...], "h": [[y줄][x칸]]} 이면 잰 점 사이 직선 보간(격자).
    격자 밖은 가장자리 값. 넓은 영역은 2차 곡면으로 안 맞아서(12-11, 최대 2.65 mm) 격자를 씀 (height_check.py --grid)"""
    if isinstance(z, dict):
        xs, ys, h = np.asarray(z["x"], float), np.asarray(z["y"], float), np.asarray(z["h"], float)
        row = [np.interp(bx, xs, r) for r in h]                   # 각 y 줄에서 x 로 보간 → y 로 보간
        return float(np.interp(by, ys, row))
    return float(np.dot(z, surface(bx, by)))


@dataclass
class Tablet:
    """태블릿 놓인 위치. 시뮬레이터 '태블릿 놓기' 슬라이더와 같은 의미.
    tilt: 로봇 쪽 모서리 기준 경사(°), dist: 받침에서 띄운 거리(mm, 기본 1), side: 좌우(mm)."""
    tilt: float = 0.0
    dist: float = 1.0
    side: float = 0.0
    z: tuple = (0, 0, 0, 0, 0)    # 펜 높이 보정: 곡면 [1, dx, dy, dx², dy²] 또는 격자 dict (height_offset, backend/supervisor/nodes/control/calibration/height_check.py)
    pen: tuple = ()               # 실제 펜 방향 (툴 좌표 단위벡터). 비면 설계값 (backend/supervisor/nodes/control/calibration/tilt_check.py 로 잼)
    screen: ScreenMapper = field(default_factory=ScreenMapper)

    def _M(self) -> np.ndarray:
        px = PAN_X + NEAR
        th = np.radians(self.tilt)
        c, s = np.cos(-th), np.sin(-th)
        Ry = np.array([[c, 0, s, 0], [0, 1, 0, 0], [-s, 0, c, 0], [0, 0, 0, 1.0]])
        T = lambda x, y, z: np.array([[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1.0]])
        return T(self.dist - 1, self.side, 0) @ T(px, 0, 0) @ Ry @ T(-px, 0, 0)

    @property
    def normal(self) -> np.ndarray:
        """필름 면의 바깥 법선 (로봇 좌표). 펜은 -normal 방향으로 누릅니다."""
        return self._M()[:3, :3] @ np.array([0, 0, 1.0])

    def work_to_robot(self, bx, by, dz=0.0) -> np.ndarray:
        """작업 영역 (bx, by) mm, 필름 위 높이 dz(법선 방향, mm) → 로봇 좌표 mm."""
        dz = dz + height_offset(self.z, bx, by)
        p = np.array([PAN_X + WORK_NEAR + by, bx - 150.0, FILM_Z + dz, 1.0])
        return (self._M() @ p)[:3]

    def robot_to_work(self, p):
        q = np.linalg.solve(self._M(), np.append(np.asarray(p, float), 1.0))
        return q[1] + 150.0, q[0] - (PAN_X + WORK_NEAR), q[2] - FILM_Z

    def px_to_robot(self, px, py, dz=0.0):
        return self.work_to_robot(*self.screen.px_to_work(px, py), dz)
