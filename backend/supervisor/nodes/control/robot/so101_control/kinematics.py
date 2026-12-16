"""2단계: 관절 각도 계산 (FK / IK).

관절 위치·축·한계는 so101_new_calib.urdf (TheRobotStudio/SO-ARM100) 그대로이고,
시뮬레이터 index.html 의 J 배열과 같은 값입니다. 각 관절은 자기 좌표의 z축으로 돕니다.
툴은 v4.1 펜 45° 장착: 손목 롤 링크 좌표에서 혼 면 아래 46 mm, x축으로 -45° 기운 브래킷(gC),
그 안에서 펜 축이 (37, 0) mm, 펜촉 z = -44.5 mm (handoff_tool_v4.1.md 3절, 시뮬레이터 PEN).
내부 단위는 m·rad, 바깥(API)은 mm·deg 입니다.
"""
from __future__ import annotations
from dataclasses import dataclass
import os
import numpy as np

PI = np.pi
JOINT_NAMES = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"]
# name, origin xyz (m), origin rpy, lower, upper (rad)
URDF_JOINTS = [
    ("shoulder_pan",  (0.0388353, 0, 0.0624),           (PI, 0, -PI),              -1.91986, 1.91986),
    ("shoulder_lift", (-0.0303992, -0.0182778, -0.0542), (-1.5708, -1.5708, 0),     -1.74533, 1.74533),
    ("elbow_flex",    (-0.11257, -0.028, 0),             (0, 0, 1.5708),            -1.69,    1.69),
    ("wrist_flex",    (-0.1349, 0.0052, 0),              (0, 0, -1.5708),           -1.65806, 1.65806),
    ("wrist_roll",    (0, -0.0611, 0.0181),              (1.5708, 0.0486795, PI),   -2.74385, 2.84121),
]
LOWER = np.array([j[3] for j in URDF_JOINTS])
UPPER = np.array([j[4] for j in URDF_JOINTS])
HOME = np.array([0, -1.7, 1.6, 0.9, 0])          # 시뮬레이터 '자세 초기화' 자세 (rad)
# 시뮬레이터 SEEDS.D (펜 v4) — IK 가 처음 시작점에서 못 풀면 차례로 시도
SEEDS = [[0, -1, 1, 0, r] for r in (-2.4, -0.8, 0.8, 2.4)] + [[0, -0.5, 0.8, 0.9, r] for r in (-2.4, -0.8, 0.8, 2.4)] \
      + [[0, -1.6, 0.2, 1.2, 0], [0, -1.0, -0.2, 1.2, 0], [0, -0.4, 0.5, 0, 0]]


def _rot_rpy(r, p, y):
    cr, sr, cp, sp, cy, sy = np.cos(r), np.sin(r), np.cos(p), np.sin(p), np.cos(y), np.sin(y)
    Rz = np.array([[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]])
    Ry = np.array([[cp, 0, sp], [0, 1, 0], [-sp, 0, cp]])
    Rx = np.array([[1, 0, 0], [0, cr, -sr], [0, sr, cr]])
    return Rz @ Ry @ Rx


def _tf(xyz=(0, 0, 0), R=None):
    T = np.eye(4)
    T[:3, 3] = xyz
    if R is not None:
        T[:3, :3] = R
    return T


def _rz(q):
    c, s = np.cos(q), np.sin(q)
    return _tf(R=np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]))


_FIXED = [_tf(j[1], _rot_rpy(*j[2])) for j in URDF_JOINTS]


@dataclass(frozen=True)
class Tool:
    """손목 롤 링크 좌표 기준 툴 끝(펜촉) 위치와 펜이 향하는 방향."""
    name: str
    T_flange: np.ndarray      # 롤 링크 → 툴 좌표
    tip: np.ndarray           # 툴 좌표에서 펜촉 (m)
    axis: np.ndarray          # 툴 좌표에서 펜촉이 가리키는 방향 (단위벡터)


_c, _s = np.cos(-PI / 4), np.sin(-PI / 4)
# 펜촉이 홀더 아래로 나온 길이 (mm). 펜을 다시 끼워 길이가 바뀌면 여기만 고침 (환경변수 PEN_TIP_MM 으로도 덮어씀).
# 설계값 44.5. 2026-12-11 새 홀더는 펜촉 가까이를 잡아 약 18 (자로 잰 값, 손 접촉 4곳 맞춤과 일치: 높이 오차 0.3 mm)
PEN_TIP_MM = float(os.environ.get("PEN_TIP_MM", "18.0"))
PEN_TOOL_V41 = Tool(
    name="v4.1 pen 45deg",
    T_flange=_tf((0, 0, -0.046), np.array([[1, 0, 0], [0, _c, -_s], [0, _s, _c]])),
    tip=np.array([0.037, 0.0, -PEN_TIP_MM / 1000]),
    axis=np.array([0, 0, -1.0]),
)


@dataclass
class IKResult:
    q: np.ndarray            # rad
    pos_err_mm: float
    ang_err_deg: float
    ok: bool


import os
DIR_STOP = float(os.environ.get('IK_DIR_STOP', '2e-3'))  # 방향 종료 기준(가중 오차). 2e-3 ≈ 2.87°, 7e-5 ≈ 0.1°
POS_STOP = float(os.environ.get('IK_POS_STOP_M', '3e-4'))  # IK 위치 종료 기준(m). 기본 0.3 mm

class Arm:
    def __init__(self, tool: Tool = PEN_TOOL_V41, pos_tol_mm=1.0, ang_tol_deg=3.0, pos_stop_mm=None, dir_stop_deg=None):
        self.tool = tool
        self.pos_tol_mm, self.ang_tol_deg = pos_tol_mm, ang_tol_deg
        # 반복 종료 기준. 느슨하면 다음 목표가 기준 안일 때 갱신 0회로 같은 각도를 돌려줘 직선이 계단이 됨 (runs_real/ik_tol)
        self.pos_stop = POS_STOP if pos_stop_mm is None else pos_stop_mm / 1000
        self.dir_stop = DIR_STOP if dir_stop_deg is None else np.radians(dir_stop_deg) * 0.04

    # ---------- FK ----------
    def frames(self, q):
        """각 관절 좌표(돌고 난 뒤)의 4×4 변환 목록. 충돌 확인·그림용."""
        T, out = np.eye(4), []
        for i in range(5):
            T = T @ _FIXED[i] @ _rz(q[i])
            out.append(T)
        return out

    def fk(self, q):
        """q (rad, 5개) → 펜촉 위치 (m), 펜 방향 (단위벡터)."""
        T = self.frames(q)[-1] @ self.tool.T_flange
        return T[:3, :3] @ self.tool.tip + T[:3, 3], T[:3, :3] @ self.tool.axis

    def fk_mm(self, q):
        p, d = self.fk(q)
        return p * 1000, d

    # ---------- IK ----------
    def _ik_from(self, q0, tp, td, w_dir=0.04, iters=200):
        v = np.clip(np.asarray(q0, float), LOWER, UPPER)
        for _ in range(iters):
            p, d = self.fk(v)
            e = np.concatenate([tp - p, (td - d) * w_dir])
            if np.linalg.norm(e[:3]) < self.pos_stop and np.linalg.norm(e[3:]) < self.dir_stop * w_dir / 0.04:
                break
            J = np.empty((6, 5))
            for k in range(5):
                w = v.copy(); w[k] += 1e-5
                p2, d2 = self.fk(w)
                J[:, k] = np.concatenate([p2 - p, (d2 - d) * w_dir]) / 1e-5
            # 특이점 근처에서 감쇠를 키움 (시뮬레이터 ikDamp 와 같은 생각)
            smin = np.linalg.svd(J, compute_uv=False)[-1]
            lam2 = 1e-4 + (1e-2 if smin < 0.02 else 0.0)
            dq = np.linalg.solve(J.T @ J + lam2 * np.eye(5), J.T @ e)
            n = np.linalg.norm(dq)
            if n > 0.15:
                dq *= 0.15 / n
            v = np.clip(v + dq, LOWER, UPPER)
        p, d = self.fk(v)
        pe = np.linalg.norm(tp - p) * 1000
        ae = np.degrees(np.arccos(np.clip(d @ td, -1, 1)))
        return IKResult(v, pe, ae, pe <= self.pos_tol_mm and ae <= self.ang_tol_deg)

    def _pos_first(self, r, tp, td):
        """펜을 수직으로 못 세우는 곳(작업 영역 먼 쪽)에서는 위치·각도가 오차를 나눠 가짐 (12-12 by 170 에서 최대 4 mm).
        위치가 0.05 mm 넘게 어긋나면 방향 가중을 1/10 로 낮춰 다시 풀어 위치를 맞추고 각도를 양보함 (각도 한계 ang_tol 은 그대로)"""
        if r.pos_err_mm <= 0.05 or __import__('os').environ.get('IK_POSFIRST') == '0':     # IK_POSFIRST=0: 예전 풀이 (실물 A/B 용)
            return r
        r2 = self._ik_from(r.q, tp, td, w_dir=0.004)
        return r2 if r2.pos_err_mm < r.pos_err_mm and r2.ang_err_deg <= max(self.ang_tol_deg, r.ang_err_deg) else r

    def ik(self, target_mm, direction=(0, 0, -1), q_start=None) -> IKResult:
        """펜촉을 target_mm (로봇 좌표, mm) 에 두고 펜이 direction 쪽을 가리키게 하는 관절 각도.
        q_start 가까운 해를 먼저 찾고, 안 되면 SEEDS 로 다시 시도."""
        tp = np.asarray(target_mm, float) / 1000
        td = np.asarray(direction, float); td = td / np.linalg.norm(td)
        q_start = HOME if q_start is None else np.asarray(q_start, float)
        best = self._pos_first(self._ik_from(q_start, tp, td), tp, td)
        if best.ok:
            return best
        pan = np.clip(np.arctan2(tp[1], tp[0] - 0.0388), LOWER[0], UPPER[0])
        for sd in SEEDS:
            r = self._pos_first(self._ik_from([pan] + sd[1:], tp, td), tp, td)
            if r.ok and (not best.ok or np.abs(r.q - q_start).sum() < np.abs(best.q - q_start).sum()):
                best = r
            elif not best.ok and r.pos_err_mm + r.ang_err_deg * 0.3 < best.pos_err_mm + best.ang_err_deg * 0.3:
                best = r
        return best

    @staticmethod
    def within_limits(q, margin=0.0):
        q = np.asarray(q)
        return bool(np.all(q >= LOWER + margin) and np.all(q <= UPPER - margin))
