"""4단계: 팔 제어기. 경로를 '먼저 전부 계획(IK)하고, 문제 없을 때만 실행'합니다.
그래서 중간에 도달 못 하는 점이 있으면 팔이 움직이기 전에 실패를 돌려줍니다.
"""
from __future__ import annotations
from dataclasses import dataclass, field
import numpy as np
from .frames import Tablet, ScreenMapper
from .kinematics import Arm, HOME, LOWER, UPPER
from .backends import Backend, SimBackend
from . import paths as P


@dataclass
class ControlConfig:
    rate_hz: float = 50.0          # 관절 명령 보내는 주기
    joint_speed_dps: float = 60.0  # 공중 이동 최대 관절 속도 (°/s)
    draw_speed: float = 20.0       # 펜 누른 채 이동 (mm/s). 시뮬레이터 8단계 속도 10~40
    approach_speed: float = 10.0   # 펜 내리기/들기 (mm/s)
    descend_speed: float = 40.0    # 이동 높이 → 내리기 직전 높이까지 (mm/s)
    lift_mm: float = 20.0          # 스트로크 사이 이동 높이 (필름 위)
    hover_mm: float = 5.0          # 내리기 직전 멈추는 높이
    press_mm: float = 1.5          # 필름 아래로 얼마나 더 내릴지. v4.1 펜은 슬리브 안에서 최대 5 mm 밀려 올라감
    step_mm: float = 1.0           # 직선 경로 IK 간격
    max_joint_jump_deg: float = 8.0  # 이웃한 경로 점 사이 관절 변화 한계 (넘으면 자세가 뒤집힌 것)
    min_clearance_mm: float = 40.0   # 팔꿈치·손목 관절이 필름 면에서 떨어져야 하는 거리
    erase_spacing: float = 4.0     # 지우기 줄 간격 (mm)
    work_w: float = 300.0
    work_h: float = 200.0


class PlanError(Exception):
    pass


@dataclass
class Plan:
    """시간이 붙은 관절 궤적. segments = [(라벨, 펜 내림 여부, [(t, q), ...]), ...]"""
    segments: list = field(default_factory=list)
    t_end: float = 0.0
    draw_mm: float = 0.0

    def add(self, label, pen, samples):
        self.segments.append((label, pen, samples))
        if samples:
            self.t_end = samples[-1][0]


class ArmController:
    def __init__(self, backend: Backend | None = None, tablet: Tablet | None = None,
                 arm: Arm | None = None, config: ControlConfig | None = None):
        self.backend = backend or SimBackend()
        self.tablet = tablet or Tablet()
        self.arm = arm or Arm()
        self.cfg = config or ControlConfig()
        self.q = self.backend.read_joints()
        self.t = 0.0
        self.stopped = False

    # ---------------- 확인 ----------------
    def _clearance_ok(self, q):
        for T in self.arm.frames(q)[2:]:
            if self.tablet.robot_to_work(T[:3, 3] * 1000)[2] < self.cfg.min_clearance_mm:
                return False
        return True

    def _in_work(self, bx, by):
        return -1e-6 <= bx <= self.cfg.work_w + 1e-6 and -1e-6 <= by <= self.cfg.work_h + 1e-6

    def solve(self, bx, by, dz, q_start, outside=False):
        if not outside and not self._in_work(bx, by):
            raise PlanError(f"작업 영역 밖: ({bx:.1f}, {by:.1f}) mm, 범위 0~{self.cfg.work_w:.0f} × 0~{self.cfg.work_h:.0f}")
        r = self.arm.ik(self.tablet.work_to_robot(bx, by, dz), -self.tablet.normal, q_start)
        if not r.ok:
            raise PlanError(f"도달 불가: ({bx:.1f}, {by:.1f}, 높이 {dz:.1f}) mm, 오차 {r.pos_err_mm:.1f} mm / {r.ang_err_deg:.1f}°")
        if not self._clearance_ok(r.q):
            raise PlanError(f"팔이 태블릿에 너무 가까움: ({bx:.1f}, {by:.1f}) mm")
        return r.q

    # ---------------- 계획 ----------------
    def _joint_move(self, q0, q1, t0):
        """관절 공간 이동. 최소 저크(부드러운 S자) 시간 배분."""
        d = np.degrees(np.abs(q1 - q0)).max()
        dur = max(0.3, 1.875 * d / self.cfg.joint_speed_dps)   # 최소저크 최대속도 = 1.875 × 평균
        n = max(2, int(dur * self.cfg.rate_hz))
        out = []
        for k in range(1, n + 1):
            s = k / n
            s = 10 * s**3 - 15 * s**4 + 6 * s**5
            out.append((t0 + dur * k / n, q0 + (q1 - q0) * s))
        return out

    def _line(self, pts3, speed, q_start, t0, outside=False):
        """작업 영역 3D 점 목록 [(bx, by, dz)] 을 일정 속도로 따라가는 궤적."""
        pts3 = np.asarray(pts3, float)
        dense = [pts3[0]]
        for a, b in zip(pts3[:-1], pts3[1:]):
            n = max(1, int(np.ceil(np.linalg.norm(b - a) / self.cfg.step_mm)))
            dense += [a + (b - a) * k / n for k in range(1, n + 1)]
        q, t, out, prev = q_start, t0, [], dense[0]
        for p in dense[1:]:
            q2 = self.solve(*p, q, outside=outside)
            if np.degrees(np.abs(q2 - q)).max() > self.cfg.max_joint_jump_deg:
                raise PlanError(f"경로 중 자세가 갑자기 바뀜 (특이점/관절 한계 근처): ({p[0]:.1f}, {p[1]:.1f}) mm")
            t += np.linalg.norm(p - prev) / speed
            out.append((t, q2)); q, prev = q2, p
        return out

    def plan_strokes(self, strokes, speed=None, q_start=None, t0=0.0, label="draw"):
        c = self.cfg
        speed = speed or c.draw_speed
        q = self.q if q_start is None else q_start
        plan, t = Plan(), t0
        for i, s in enumerate(strokes):
            s = [tuple(p) for p in s]
            if not s:
                continue
            (x0, y0), (xe, ye) = s[0], s[-1]
            q_up = self.solve(x0, y0, c.lift_mm, q)
            seg = self._joint_move(q, q_up, t); plan.add(f"{label}{i}:travel", False, seg); t, q = seg[-1][0], seg[-1][1]
            seg = self._line([(x0, y0, c.lift_mm), (x0, y0, c.hover_mm)], c.descend_speed, q, t)
            if seg: plan.add(f"{label}{i}:descend", False, seg); t, q = seg[-1]
            seg = self._line([(x0, y0, c.hover_mm), (x0, y0, -c.press_mm)], c.approach_speed, q, t)
            plan.add(f"{label}{i}:touch", True, seg); t, q = seg[-1]
            if len(s) > 1:
                seg = self._line([(x, y, -c.press_mm) for x, y in s], speed, q, t)
                plan.add(f"{label}{i}:stroke", True, seg); t, q = seg[-1]
                plan.draw_mm += P.length([s])
            seg = self._line([(xe, ye, -c.press_mm), (xe, ye, c.lift_mm)], c.approach_speed * 2, q, t)
            plan.add(f"{label}{i}:lift", False, seg); t, q = seg[-1]
        return plan

    # ---------------- 실행 ----------------
    def execute(self, plan: Plan):
        b = self.backend
        b.start_clock(self.t)
        for label, pen, samples in plan.segments:
            if isinstance(b, SimBackend):
                b.pen_down, b.label = pen, label
            for t, q in samples:
                if self.stopped:
                    return False
                b.send_joints(q, t)
                self.q, self.t = np.asarray(q), t
        return True

    def _run(self, make_plan, what):
        self.stopped = False
        try:
            plan = make_plan()
        except PlanError as e:
            return {"ok": False, "action": what, "error": str(e), "moved": False}
        t_start = self.t
        done = self.execute(plan)
        return {"ok": done, "action": what, "moved": True, "duration_s": round(self.t - t_start, 2),
                "draw_mm": round(plan.draw_mm, 1), "error": None if done else "정지 요청으로 중단"}

    # ---------------- Supervisor 가 부르는 동작 ----------------
    def home(self):
        def mk():
            p = Plan(); p.add("home", False, self._joint_move(self.q, HOME, self.t)); return p
        return self._run(mk, "home")

    def move_to(self, bx, by, height_mm=None):
        """펜촉을 작업 영역 (bx, by) 위 height_mm 로 (펜은 든 채). 기본 높이 = lift_mm."""
        h = self.cfg.lift_mm if height_mm is None else height_mm
        if h < self.cfg.hover_mm - 1e-6:
            return {"ok": False, "action": "move_to", "moved": False, "error": f"높이 {h} mm 는 너무 낮음 (펜 내리기는 draw/erase 사용)"}
        def mk():
            q1 = self.solve(bx, by, h, self.q)
            p = Plan(); p.add("move_to", False, self._joint_move(self.q, q1, self.t)); return p
        return self._run(mk, "move_to")

    def draw(self, strokes, speed=None):
        strokes = P.clip_to_work(strokes, self.cfg.work_w, self.cfg.work_h)
        return self._run(lambda: self.plan_strokes(strokes, speed, t0=self.t), "draw")

    def erase_region(self, x0, y0, x1, y1, units="mm", spacing=None, speed=None, passes=1):
        """사각 영역을 지그재그로 문지름. units='px' 면 태블릿 화면 픽셀 (1920×1080) 좌표."""
        if units == "px":
            x0, y0, x1, y1 = self.tablet.screen.bbox_px_to_work(x0, y0, x1, y1)
        sp = spacing or self.cfg.erase_spacing
        raw = (x0, y0, x1, y1)
        x0, x1 = sorted((min(max(x0, 0), self.cfg.work_w), min(max(x1, 0), self.cfg.work_w)))
        y0, y1 = sorted((min(max(y0, 0), self.cfg.work_h), min(max(y1, 0), self.cfg.work_h)))
        if x1 - x0 < 1 or y1 - y0 < 1:
            return {"ok": False, "action": "erase_region", "moved": False, "error": f"영역이 작업 영역(0~{self.cfg.work_w:.0f} × 0~{self.cfg.work_h:.0f} mm) 밖: {raw}"}
        strokes = []
        for k in range(passes):     # 두 번째 패스는 방향을 바꿔 줄 사이를 메움
            strokes += P.zigzag(x0, y0, x1, y1, sp, along="x" if k % 2 == 0 else "y")
        strokes = P.clip_to_work(strokes, self.cfg.work_w, self.cfg.work_h)
        r = self._run(lambda: self.plan_strokes(strokes, speed, t0=self.t, label="erase"), "erase_region")
        r["region_mm"] = [round(v, 1) for v in (x0, y0, x1, y1)]
        r["clipped"] = tuple(round(v, 1) for v in raw) != tuple(r["region_mm"])
        return r

    def erase_spot(self, cx, cy, r, units="mm", spacing=None, speed=None):
        """원형 얼룩을 나선으로 문지름."""
        if units == "px":
            (cx, cy), r = self.tablet.screen.px_to_work(cx, cy), r * self.tablet.screen.mm_per_px
        strokes = P.clip_to_work(P.spiral_fill(cx, cy, r, spacing or self.cfg.erase_spacing), self.cfg.work_w, self.cfg.work_h)
        return self._run(lambda: self.plan_strokes(strokes, speed, t0=self.t, label="spot"), "erase_spot")

    def check_reachable(self, x0, y0, x1, y1, grid_mm=10.0):
        """영역 안 격자점이 전부 펜을 수직으로 댈 수 있는지 (움직이지 않음)."""
        bad, q = [], self.q
        for by in np.arange(y0, y1 + 1e-6, grid_mm):
            for bx in np.arange(x0, x1 + 1e-6, grid_mm):
                try:
                    q = self.solve(bx, by, -self.cfg.press_mm, q)
                except PlanError:
                    bad.append((round(float(bx), 1), round(float(by), 1)))
        return {"ok": not bad, "unreachable": bad[:20], "n_bad": len(bad)}

    def stop(self):
        self.stopped = True
        return {"ok": True, "action": "stop"}

    def status(self):
        p, d = self.arm.fk_mm(self.q)
        bx, by, h = self.tablet.robot_to_work(p)
        return {"joints_deg": dict(zip(["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"],
                                       [round(float(v), 1) for v in np.degrees(self.q)])),
                "pen_work_mm": [round(bx, 1), round(by, 1)], "pen_height_mm": round(h, 1),
                "pen_robot_mm": [round(float(v), 1) for v in p], "t": round(self.t, 2)}
