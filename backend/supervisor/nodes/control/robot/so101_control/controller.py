"""4단계: 팔 제어기. 경로를 '먼저 전부 계획(IK)하고, 문제 없을 때만 실행'합니다.
그래서 중간에 도달 못 하는 점이 있으면 팔이 움직이기 전에 실패를 돌려줍니다.
"""
from __future__ import annotations
from dataclasses import dataclass, field
import json, time, urllib.request
import numpy as np
from .frames import Tablet, ScreenMapper, PAN_X
from dataclasses import replace
from .kinematics import Arm, HOME, LOWER, UPPER, PEN_TOOL_V41
from .backends import Backend, SimBackend
from . import paths as P


def ease(length, speed, rate_hz, ramp_s):
    """길이 length 를 최고 speed 로 갈 때의 (시각, 거리) 표본. 속도가 코사인 S자로 0 → 최고 → 0"""
    dur = max(length / speed + ramp_s, 2 * ramp_s)
    n = max(2, int(np.ceil(dur * rate_hz)))
    t = np.linspace(0, dur, n * 4 + 1)
    r = np.clip(np.minimum(t, dur - t) / ramp_s, 0, 1)
    v = 0.5 - 0.5 * np.cos(np.pi * r)
    s = np.r_[0.0, np.cumsum((v[1:] + v[:-1]) / 2)]
    s *= length / s[-1]
    return t[4::4], s[4::4]


def min_jerk(length, peak_speed, rate_hz, min_s):
    """길이 length 를 최소 저크로 갈 때의 (시각, 거리) 표본 (t=0 제외). s = 10u³-15u⁴+6u⁵ 라서
    시작·끝 속도·가속도 0, 최고 속도 = 1.875 L/T. T 는 최고 속도가 peak_speed 가 되게 잡음 (최소 min_s)."""
    dur = max(1.875 * length / peak_speed, min_s)
    n = max(2, int(np.ceil(dur * rate_hz)))
    u = np.arange(1, n + 1) / n
    return dur * u, length * (10 * u**3 - 15 * u**4 + 6 * u**5)


LEAD_OUT_MM = 15.0     # 내려앉는 자리(lead_mm)가 작업 영역 밖으로 나가도 되는 거리
TILT_STEPS = range(5, 50, 5)   # 수직으로 안 풀릴 때만 펜을 이만큼씩 기울여 봄 (°, 최대 45)
TAP_HOLD_S = 0.3       # 공구 칸을 누르고 있는 시간
TAP_FLOOR_MM = -8.0    # 닿기를 찾아 내려가는 한계 (높이 지도 기준). 여기까지 안 닿으면 실패
TAP_EXTRA_MM = 2.5     # 닿은 뒤 더 누르는 깊이 (12-15 실물 16칸 시험값)
TAP_CENTER_TOL_MM = 1.5   # 떠 있는 펜이 칸 가운데에서 이 안이면 그대로 누름
TAP_CENTER_TRIES = 3      # 가운데 맞추기 반복
TAP_CENTER_MAX_MM = 15.0  # 한 번에 읽은 차이가 이보다 크면 잘못 읽은 것으로 보고 안 옮김

DAB_PROBE_FROM_MM = 2.0  # 점 작업(dab): 뜬 높이 5 mm 에서 1 mm 씩 찾지 않고 이 높이까지 한 번에 내려와서 찾기 시작 (12-21 실물 1차: 점 하나 약 11 s)
TAUGHT_PRESS_S = 0.6       # 버튼 지도 누르기: 칸 위 → 누름 자세 시간 (s)
TAUGHT_LIFT_S = 0.4        # 누름 → 칸 위
TAP_CLEARANCE_MM = 30.0   # 누를 때만 손목 여유를 40 → 30 (패널 쪽 실제 면이 지도보다 낮음)


def _pen(url):
    """시뮬레이터 서버의 최신 펜 값. 서버·펜 리더 신호가 없으면 None"""
    try:
        with urllib.request.urlopen(url.rstrip('/') + '/api/robot/state', timeout=0.5) as r:
            p = json.load(r).get('pen')
    except OSError:
        return None
    return p if p and time.time() - p.get('ts', 0) <= 1.5 else None


def pen_position(url):
    """떠 있는(감지 범위 안) 펜의 (bx, by) 작업 mm. 안 보이면 None"""
    def read():
        p = _pen(url)
        return (p['bx'], p['by']) if p and p.get('state') in ('hover', 'down') and 'bx' in p else None
    return read


def pen_contact(url):
    """시뮬레이터 서버의 펜 값으로 닿음 확인: True/False, 펜 리더 신호가 없으면 None"""
    def read():
        p = _pen(url)
        return None if p is None else p.get('state') == 'down' and p.get('p', 0) > 0
    return read


@dataclass
class ControlConfig:
    rate_hz: float = 50.0          # 관절 명령 보내는 주기
    joint_speed_dps: float = 60.0  # 공중 이동 최대 관절 속도 (°/s)
    draw_speed: float = 20.0       # 펜 누른 채 이동 최고 속도 (mm/s). 시뮬레이터 8단계 속도 10~40
    ease_s: float = 0.3            # 직선 동작(최소 저크) 최소 시간의 절반 (s). 아주 짧은 선도 0.6 s 이상
    ik_pos_stop_mm: float = 0.01   # 경로 IK 수렴 기준. 0.3 이면 목표가 0.2 mm 씩 갈 때 절반이 '갱신 0회'로 멈춰 계단이 됨
    ik_dir_stop_deg: float = 0.05
    pop_mm: float = 1.0            # 펜 떼기: 누른 깊이 + 이만큼을 pop_s 안에 빠르게 올림. 천천히 떼면 눌려 휘었던 팔이 되돌아오며 5 mm 꼬리를 끎 (12-10 실측)
    pop_s: float = 0.1
    spring_mm: float = 0.0         # >0 이면 떼는 동안 이만큼 바깥(어깨→펜 방향)으로 마주 움직임. 12-10 실물에서 6 mm 는 오히려 바깥으로 5 mm 끌려서 끔
                                   # (12-10 실물, 누름 2 mm: 떼며 로봇 쪽으로 4.9~7.4 mm 끌림). 누름을 바꾸면 다시 잴 것, 0 = 끔
    approach_speed: float = 10.0   # 펜 내리기/들기 (mm/s)
    descend_speed: float = float(__import__('os').environ.get('DESCEND_SPEED', '40'))     # 이동 높이 → 내리기 직전 높이까지 (mm/s)
    lift_mm: float = 20.0          # 스트로크 사이 이동 높이 (필름 위)
    hover_mm: float = 5.0          # 내리기 직전 멈추는 높이
    press_mm: float = 1.5          # 필름 아래로 얼마나 더 내릴지. v4.1 펜은 슬리브 안에서 최대 5 mm 밀려 올라감
    land_h: float = 0.0            # >0 이면 비스듬히 오다가 이 높이(mm)에서 수평으로 달려 와 시작점 land_run 앞에서야 내려찍음 (닿는 꼬리 방지)
    land_run: float = 2.0
    cruise: bool = __import__('os').environ.get('CRUISE') == '1'          # True: 획을 등속(draw_speed) + 양 끝 S자 가감속, corner_deg 넘는 꺾임에서 멈춤. False: 획 전체에 최소 저크 하나 (평균 = 0.53 × draw_speed, 꼭짓점 감속 없음)
    corner_deg: float = 30.0
    lead_mm: float = 0.0           # >0 이면 시작점 이만큼 앞에서 비스듬히 내려앉음 (시작점 꼬리 방지)
    step_mm: float = 1.0           # 직선 경로 IK 간격
    max_joint_jump_deg: float = 8.0  # 이웃한 경로 점 사이 관절 변화 한계 (넘으면 자세가 뒤집힌 것)
    min_clearance_mm: float = 40.0   # 팔꿈치·손목 관절이 필름 면에서 떨어져야 하는 거리
    erase_spacing: float = 4.0     # 지우기 줄 간격 (mm)
    hop_mm: float = 0.0            # >0 이면 한 작업 안 획 사이는 lift_mm 대신 이 높이로 떠서 직선으로 옮김 (첫 획 앞은 그대로 lift_mm). 0 = 예전대로
    ik_every_mm: float = 0.0       # >0 이면 직선 경로 IK 를 이 간격(mm)마다만 풀고 사이 표본은 관절을 직선 보간 (계획 CPU 줄임). 0 = 표본마다 풂
    probe_min_s: float = 0.6       # 실물 누르기 찾기(1 mm 씩 내려가기)·가운데 맞추기 한 번의 최소 시간 (s). 예전 = 2 × ease_s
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
        self.cfg = config or ControlConfig()
        stop = dict(pos_stop_mm=self.cfg.ik_pos_stop_mm, dir_stop_deg=self.cfg.ik_dir_stop_deg)
        self.arm = arm or Arm(replace(PEN_TOOL_V41, axis=np.array(self.tablet.pen)) if self.tablet.pen else PEN_TOOL_V41, **stop)
        self.q = self.backend.read_joints()
        self.t = 0.0
        self.stopped = False
        self.max_tilt = 0      # 이번 동작에서 쓴 가장 큰 펜 기울기 (°). 0 = 전부 수직
        self.timing = {"plan_s": 0.0, "run_s": 0.0}   # 누적 실제 시간 (_run 마다 더함). 수퍼바이저가 작업마다 읽고 0 으로
        # 움직이는 중에 끊기: interrupt() 가 이유(문자열)를 돌려주면 다음 관절 명령(20 ms 안)에서 멈추고 그 자리에 섬.
        # 멈춘 뒤에는 halted 가 남아서 resume() 전까지 움직이는 명령을 받지 않음 (작업자 확인 전 재출발 금지).
        self.interrupt = None
        self.halted = None
        # 획 보정 (실물): correct(stroke, speed) → 팔에 보낼 꺾은선. real_run 이 3점 맞추기(reg)+잔차 모델로 채움 (residual.correct_stroke).
        # 시험 스크립트(residual·ab_shapes 등)는 command_path 를 직접 쓰므로 None 그대로
        self.correct = None
        self.aim = None          # 점 하나 (bx, by) → 보낼 자리 (실물 도구 칸 누르기, real_run 이 reg 로 채움)
        self.contact = None      # 실물: pen_contact(url). 있으면 tap 이 닿을 때까지 내려감, 없으면 정해진 깊이
        self.hover_pos = None    # 실물: pen_position(url). 있으면 tap 이 누르기 전에 펜을 칸 가운데로 맞춤
        self.button_map = {}     # 실물: button_map.load(). 칸 key → 저장된 누름 자세. 있으면 tap_button 이 바로 누름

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
        p, n = self.tablet.work_to_robot(bx, by, dz), self.tablet.normal
        r = self.arm.ik(p, -n, q_start)          # 수직이 먼저 (잔차 모델을 배운 자세)
        if r.ok:                                 # 수직으로 풀리는데 면에 너무 가까우면 기울이지 않음 (누르는 중 자세가 튐)
            if self._clearance_ok(r.q):
                return r.q
            raise PlanError(f"팔이 태블릿에 너무 가까움: ({bx:.1f}, {by:.1f}) mm")
        out = self._outward(bx, by)              # 어깨 → 펜 방향. 그쪽(먼저)·반대쪽으로 기울여 봄
        e = self.tablet.work_to_robot(bx + out[0], by + out[1], dz) - p
        e /= np.linalg.norm(e)
        for deg in TILT_STEPS:
            t = np.radians(deg)
            for side in (1, -1):
                r2 = self.arm.ik(p, -np.cos(t) * n + side * np.sin(t) * e, q_start)
                if r2.ok and self._clearance_ok(r2.q):
                    self.max_tilt = max(self.max_tilt, deg)
                    return r2.q
        raise PlanError(f"도달 불가: ({bx:.1f}, {by:.1f}, 높이 {dz:.1f}) mm, 오차 {r.pos_err_mm:.1f} mm / {r.ang_err_deg:.1f}°")

    def _lead_ok(self, bx, by, h0, q):
        """내려앉는 자리(획 점 아님)는 작업 영역 밖 LEAD_OUT_MM 까지 허용. 화면에서 뜬 채라 옆 패널에 안 닿음"""
        m = LEAD_OUT_MM + 1e-6
        if not (-m <= bx <= self.cfg.work_w + m and -m <= by <= self.cfg.work_h + m):
            return False
        try:
            for h in (self.cfg.lift_mm, self.cfg.hover_mm):
                self.solve(bx, by, h + h0, q, outside=True)
        except PlanError:
            return False
        return True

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

    def _outward(self, bx, by):
        """작업 영역 (bx, by) 에서 어깨 회전축 → 펜 방향 (작업 영역 단위벡터). 누르면 팔이 이쪽으로 휨"""
        p = self.tablet.work_to_robot(bx, by)
        r = np.array([p[0] - PAN_X, p[1], 0.0]); r /= np.linalg.norm(r)
        d = np.subtract(self.tablet.robot_to_work(p + r)[:2], self.tablet.robot_to_work(p)[:2])
        return d / np.linalg.norm(d)

    def _cruise(self, pts3, cum, speed):
        """획용 속도: 꺾은선을 corner_deg 넘게 꺾이는 곳에서 나누고 조각마다 S자 가감속(ease_s) + 등속 speed.
        꺾이는 곳은 멈췄다 감 (ㄹ자 꼭짓점을 최고 속도로 지나며 둥글게 되던 것). 작은 꺾임(잔차 보정 3 mm 점)은 그대로 지나감"""
        d = np.diff(pts3[:, :2], axis=0)
        u = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
        cut = [0] + [i + 1 for i in range(len(u) - 1) if u[i] @ u[i + 1] < np.cos(np.radians(self.cfg.corner_deg))] + [len(cum) - 1]
        T, S, t_off = [], [], 0.0
        for a, b in zip(cut[:-1], cut[1:]):
            ts, ss = ease(cum[b] - cum[a], speed, self.cfg.rate_hz, self.cfg.ease_s)
            T.append(t_off + ts); S.append(cum[a] + ss); t_off += ts[-1]
        return np.concatenate(T), np.concatenate(S)

    def _line(self, pts3, speed, q_start, t0, outside=False, min_s=None, cruise=False):
        """작업 영역 3D 점 목록 [(bx, by, dz)] 을 따라가는 Cartesian 궤적 (MoveL). 경로 길이를 최소 저크로 시간 배분하고
        표본마다 직전 해에서 IK 를 끝까지 수렴시킴. 꺾이는 점은 멈추지 않고 지나감 (꼭짓점이 많은 스트로크도 한 번에)."""
        pts3 = np.asarray(pts3, float)
        cum = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(pts3, axis=0), axis=1))]
        if cum[-1] <= 1e-9:
            return [(t0 + 1.0 / self.cfg.rate_hz, self.solve(*pts3[-1], q_start, outside=outside))]
        ts, ss = self._cruise(pts3, cum, speed) if cruise else min_jerk(cum[-1], speed, self.cfg.rate_hz, 2 * self.cfg.ease_s if min_s is None else min_s)
        marks = np.union1d(ss, cum[1:-1])                     # 꺾이는 점은 꼭 지나감
        ts, ss = np.interp(marks, ss, ts), marks
        every = self.cfg.ik_every_mm
        if every > 0:                                         # IK 는 every mm 마다·꺾이는 점·끝점에서만, 사이는 관절 보간
            keep = np.zeros(len(ss), bool); keep[-1] = True; last = -np.inf
            corner = set(np.round(cum[1:-1], 9))
            for i, s in enumerate(ss):
                if s - last >= every or round(float(s), 9) in corner:
                    keep[i] = True; last = s
            idx = np.flatnonzero(keep)
        else:
            idx = np.arange(len(ss))
        q, out, qs = q_start, [], {}
        for i in idx:
            s = ss[i]
            p = np.array([np.interp(s, cum, pts3[:, k]) for k in range(3)])
            q2 = self.solve(*p, q, outside=outside)
            if np.degrees(np.abs(q2 - q)).max() > self.cfg.max_joint_jump_deg:
                raise PlanError(f"경로 중 자세가 갑자기 바뀜 (특이점/관절 한계 근처): ({p[0]:.1f}, {p[1]:.1f}) mm")
            qs[i] = q2; q = q2
        prev_i, prev_q = None, q_start
        for i in idx:
            if prev_i is not None and i - prev_i > 1:         # 건너뛴 표본: 앞뒤 해 사이를 경로 길이 비율로 보간
                for j in range(prev_i + 1, i):
                    w = (ss[j] - ss[prev_i]) / max(ss[i] - ss[prev_i], 1e-12)
                    out.append((t0 + ts[j], prev_q + (qs[i] - prev_q) * w))
            out.append((t0 + ts[i], qs[i])); prev_i, prev_q = i, qs[i]
        return out

    def plan_strokes(self, strokes, speed=None, q_start=None, t0=0.0, label="draw"):
        c = self.cfg
        speed = speed or c.draw_speed
        wide = [False] * len(strokes)
        if self.correct:
            # 보정은 '보낼 자리' 를 몇 mm 옮김 (펜은 원래 점에 닿음) → 원래 획이 안이면 보낼 자리는 LEAD_OUT_MM 밖까지 허용
            m = LEAD_OUT_MM
            inside = [all(self._in_work(p[0], p[1]) for p in s) for s in strokes]
            strokes = [self.correct(s, speed) for s in strokes]
            wide = [ok and all(-m <= p[0] <= c.work_w + m and -m <= p[1] <= c.work_h + m for p in s) for ok, s in zip(inside, strokes)]
        q = self.q if q_start is None else q_start
        plan, t = Plan(), t0
        for i, s in enumerate(strokes):
            # 점 = (x, y) 또는 (x, y, h). h = 그 자리에서 잰 실제 면 높이 (모델 면 기준 mm, line_check 의 touch-off). 높이는 모두 h 위로 잼
            hz = [p[2] if len(p) > 2 else 0.0 for p in s]
            s = [tuple(p[:2]) for p in s]
            if not s:
                continue
            (x0, y0), (xe, ye), h0, he = s[0], s[-1], hz[0], hz[-1]
            lx, ly = x0, y0                      # 내려앉기 시작하는 자리
            led, out = False, False              # led: 앞에서 내려앉음 · out: 그 자리가 작업 영역 밖
            if c.lead_mm and len(s) > 1:
                d = np.subtract(s[1], s[0])
                lx, ly = np.subtract(s[0], d / np.linalg.norm(d) * c.lead_mm)
                led, out = True, (wide[i] or self._in_work(x0, y0)) and not self._in_work(lx, ly)
                if out and not self._lead_ok(lx, ly, h0, q):     # 너무 밖이거나 팔이 못 닿으면 시작점에 바로 내림
                    lx, ly, led, out = x0, y0, False, False
            out = out or wide[i]
            hop = i > 0 and c.hop_mm > 0                     # 같은 작업의 다음 획: 낮게 떠서 직선으로 (태블릿은 떠 있는 펜을 칠하지 않음)
            top = (max(c.hop_mm, c.pop_mm) if hop else c.lift_mm) + h0
            if hop:
                seg = self._line([(xp, yp, max(c.hop_mm, c.pop_mm) + hp), (lx, ly, top)], c.descend_speed, q, t, outside=True)
            else:
                q_up = self.solve(lx, ly, top, q, outside=out)
                seg = self._joint_move(q, q_up, t)
            plan.add(f"{label}{i}:travel", False, seg); t, q = seg[-1][0], seg[-1][1]
            seg = self._line([(lx, ly, top), (lx, ly, c.hover_mm + h0)], c.descend_speed, q, t, outside=out)
            if seg: plan.add(f"{label}{i}:descend", False, seg); t, q = seg[-1]
            pts = [(lx, ly, c.hover_mm + h0), (x0, y0, h0 - c.press_mm)]
            if c.land_h and led:
                u = np.subtract(s[0], (lx, ly)); u = u / np.linalg.norm(u)
                pts = [(lx, ly, c.hover_mm + h0), (x0 - u[0] * c.land_run, y0 - u[1] * c.land_run, c.land_h + h0), (x0, y0, h0 - c.press_mm)]
            seg = self._line(pts, c.approach_speed, q, t, outside=out)
            plan.add(f"{label}{i}:touch", True, seg); t, q = seg[-1]
            if len(s) > 1:
                seg = self._line([(x, y, h - c.press_mm) for (x, y), h in zip(s, hz)], speed, q, t, outside=wide[i], cruise=c.cruise)
                plan.add(f"{label}{i}:stroke", True, seg); t, q = seg[-1]
                plan.draw_mm += P.length([s])
            up = he + c.pop_mm
            ox, oy = self._outward(xe, ye) * c.spring_mm
            seg = self._line([(xe, ye, he - c.press_mm), (xe + ox, ye + oy, up)], 1.875 * (c.press_mm + c.pop_mm) / c.pop_s, q, t, outside=True, min_s=c.pop_s)
            plan.add(f"{label}{i}:pop", False, seg); t, q = seg[-1]
            last = i == len(strokes) - 1 or c.hop_mm <= 0
            seg = self._line([(xe + ox, ye + oy, up), (xe + ox, ye + oy, (c.lift_mm if last else max(c.hop_mm, c.pop_mm)) + he)], c.approach_speed * 2, q, t, outside=True)   # 바깥으로 밀린 만큼 작업 영역 가장자리를 넘을 수 있음
            plan.add(f"{label}{i}:lift", False, seg); t, q = seg[-1]
            xp, yp, hp = xe + ox, ye + oy, he
        return plan

    # ---------------- 공구 칸 누르기 ----------------
    def tap(self, bx, by, name='tool', target=None, home=True, probe_from=None):
        """공구 칸·점 (bx, by) 를 펜으로 눌렀다 뗌 (home=True 면 끝에 HOME). 결과의 contact_mm = 처음 닿은 높이 (실물)"""
        c, total = self.cfg, [0.0]
        old_clear = c.min_clearance_mm

        def go(label, pen, make):
            def mk():
                p = Plan(); p.add(f'{label}:{name}', pen, make()); return p
            r = self._run(mk, label)
            total[0] += float(r.get('duration_s') or 0)
            return r

        def line(label, pen, a, b, speed):
            return go(label, pen, lambda: self._line([(bx, by, a), (bx, by, b)], speed, self.q, self.t, outside=True))

        def hold():
            return go('tool_tap', True, lambda: [(self.t + (k + 1) / c.rate_hz, self.q.copy()) for k in range(max(1, int(TAP_HOLD_S * c.rate_hz)))])

        h, touched, error, q_lift, q_press = c.hover_mm, None, None, None, None
        try:
            c.min_clearance_mm = min(old_clear, TAP_CLEARANCE_MM)
            r = go('tool_change', False, lambda: self._joint_move(self.q, self.solve(bx, by, c.lift_mm, self.q, outside=True), self.t))
            if r['ok']:
                r = line('tool_tap', False, c.lift_mm, c.hover_mm, c.descend_speed)
            if r['ok'] and self.contact is None:          # 가상 팔: 정해진 깊이
                h = -c.press_mm
                r = line('tool_tap', True, c.hover_mm, h, c.approach_speed * 2)
                if r['ok']:
                    q_press = self.q.copy()
                    r = hold()
            elif r['ok']:                                 # 실물: 펜이 닿을 때까지 1 mm 씩
                if probe_from is not None and probe_from < h and not self.contact():
                    r = line('tool_tap', False, h, probe_from, c.approach_speed * 2)   # 닿기 전 높이까지는 한 번에
                    h = probe_from
                for _ in range(TAP_CENTER_TRIES if target and self.hover_pos else 0):
                    time.sleep(0.35)                      # 팔이 멎고 새 펜 값이 올 때까지
                    seen_at = self.hover_pos()
                    if seen_at is None:                   # 뜬 펜이 안 읽히면 그대로 누름
                        break
                    dx, dy = target[0] - seen_at[0], target[1] - seen_at[1]
                    if not TAP_CENTER_TOL_MM < float(np.hypot(dx, dy)) <= TAP_CENTER_MAX_MM:
                        break
                    was, bx, by = (bx, by), bx + dx, by + dy
                    r = go('tool_tap', False, lambda: self._line([(*was, h), (bx, by, h)], 10.0, self.q, self.t, outside=True, min_s=c.probe_min_s))
                    if not r['ok']:
                        break
                while r['ok']:
                    time.sleep(0.12)
                    seen = self.contact()
                    if seen is None:
                        error = '펜 리더 신호 없음 (pen_hid.py 켜기) → 누르지 않음'
                        break
                    if seen:
                        touched = h
                        r = line('tool_tap', True, h, h - TAP_EXTRA_MM, 5.0)
                        h -= TAP_EXTRA_MM
                        if r['ok']:
                            q_press = self.q.copy()       # 버튼 지도용: 닿은 높이 + TAP_EXTRA_MM 자세
                            r = hold()
                        break
                    if h <= TAP_FLOOR_MM:
                        error = f'공구 칸에 닿지 않음 ({TAP_FLOOR_MM:+.0f} mm 까지)'
                        break
                    r = go('tool_tap', True, lambda: self._line([(bx, by, h), (bx, by, h - 1.0)], 8.0, self.q, self.t, outside=True, min_s=c.probe_min_s))
                    h -= 1.0
            error = error or r.get('error')
            if not self.halted:                           # 정지면 그 자리에 둠
                r = line('tool', False, h, c.lift_mm, c.descend_speed)
                if r['ok'] and q_press is not None:
                    q_lift = self.q.copy()                # 버튼 지도용: 누른 자리 바로 위 이동 높이 자세
                if r['ok'] and home:
                    r = go('tool', False, lambda: self._joint_move(self.q, HOME, self.t))
                error = error or r.get('error')
        finally:
            c.min_clearance_mm = old_clear
        return {'ok': error is None, 'action': f'tap {name}', 'moved': total[0] > 0, 'duration_s': round(total[0], 2),
                'draw_mm': 0.0, 'contact_mm': touched, 'error': error,
                **({'q_lift': [float(v) for v in q_lift], 'q_press': [float(v) for v in q_press]} if q_lift is not None else {})}

    def tap_button(self, key, bx, by, name='tool', target=None):
        """공구 칸 key 누르기. 버튼 지도에 있으면 저장된 자세로 바로, 없거나 그 자세로 안 닿으면 tap (느린 찾기)"""
        e = self.button_map.get(key)
        if not e:
            return self.tap(bx, by, name, target=target)
        r = self.tap_taught(e, name)
        if r['ok'] or not r.get('retry'):
            return r
        slow = self.tap(bx, by, name, target=target)
        return {**slow, 'duration_s': round(slow['duration_s'] + r['duration_s'], 2), 'taught_error': r['error']}

    def tap_taught(self, entry, name='tool', home=False):
        """버튼 지도(button_map.json)에 저장된 관절 자세로 칸을 누름: 칸 위(q_lift) → 누름(q_press) → 버팀 → 칸 위.
        닿기 찾기·가운데 맞추기·IK 를 건너뜀 (저장할 때 실물로 눌러 본 자세라 IK 손목 여유 검사도 거치지 않음).
        실물에서 누른 동안 펜이 안 읽히면 ok=False, retry=True → 부르는 쪽이 tap() (느린 찾기)으로 다시 누름."""
        c, total = self.cfg, [0.0]
        q_lift, q_press = np.array(entry['q_lift'], float), np.array(entry['q_press'], float)

        def go(label, pen, make):
            def mk():
                p = Plan(); p.add(f'{label}:{name}', pen, make()); return p
            r = self._run(mk, label)
            total[0] += float(r.get('duration_s') or 0)
            return r

        def press_move(q0, q1, s):          # 짧은 관절 이동을 s 초 최소 저크로 (닿는 순간이 느리게)
            n = max(2, int(s * c.rate_hz))
            return [(self.t + s * k / n, q0 + (q1 - q0) * (10 * u**3 - 15 * u**4 + 6 * u**5)) for k in range(1, n + 1) for u in [k / n]]

        error, seen = None, None
        r = go('tool_change', False, lambda: self._joint_move(self.q, q_lift, self.t))
        if r['ok']:
            r = go('tool_tap', True, lambda: press_move(self.q, q_press, TAUGHT_PRESS_S))
        if r['ok']:
            r = go('tool_tap', True, lambda: [(self.t + (k + 1) / c.rate_hz, self.q.copy()) for k in range(max(1, int(TAP_HOLD_S * c.rate_hz)))])
            if r['ok'] and self.contact is not None:
                seen = self.contact()
                if seen is None:
                    error = '펜 리더 신호 없음 (pen_hid.py 켜기)'
                elif not seen:
                    error = '저장된 자세로 눌렀는데 펜이 안 닿음 (태블릿이 움직였으면 button_map 다시 재기)'
        error = error or r.get('error')
        if not self.halted:
            r2 = go('tool', False, lambda: press_move(self.q, q_lift, TAUGHT_LIFT_S))
            if r2['ok'] and home:
                r2 = go('tool', False, lambda: self._joint_move(self.q, HOME, self.t))
            error = error or r2.get('error')
        return {'ok': error is None, 'action': f'tap {name}', 'moved': total[0] > 0, 'duration_s': round(total[0], 2),
                'draw_mm': 0.0, 'taught': True, 'error': error, 'retry': seen is False and not self.halted}

    # ---------------- 실행 ----------------
    def execute(self, plan: Plan):
        b = self.backend
        b.start_clock(self.t)
        for label, pen, samples in plan.segments:
            if isinstance(b, SimBackend):
                b.pen_down, b.label = pen, label
            x = b
            while x is not None:                 # 감싼 backend 안쪽까지 펜 구간 알림 (StsBackend 적분: STS_I_PEN=hold 면 누르는 동안 안 쌓음)
                try:
                    x.pen_seg = pen
                except AttributeError:
                    pass
                x = getattr(x, "inner", None)
            for t, q in samples:
                if self.stopped or self.halted:
                    return False
                why = self.interrupt() if self.interrupt else None
                if why:
                    self.halt(why)
                    return False
                b.send_joints(q, t)
                self.q, self.t = np.asarray(q), t
            done = getattr(self, "on_segment", None)   # 구간 하나 끝날 때마다 알림 (수퍼바이저: 획 하나 끝 = 'draw<i>:lift')
            if done:
                done(label)
        return True

    def halt(self, why="정지 요청"):
        """지금 자세에서 멈춤 (보내던 궤적을 버리고 실제 각도를 목표로 다시 보냄)"""
        self.halted = str(why)
        hold = getattr(self.backend, "hold", None)
        if hold:
            try:
                q = hold()
                if q is not None:
                    self.q = np.asarray(q)
            except Exception:
                pass

    def resume(self):
        self.halted = None

    def _run(self, make_plan, what):
        if self.halted:
            return {"ok": False, "action": what, "moved": False, "halted": self.halted,
                    "error": f"정지된 상태라 움직이지 않음 ({self.halted}). 작업자가 확인하고 다시 시작해야 함. 상태 확인·작업자 호출만 가능"}
        self.stopped, self.max_tilt = False, 0
        w0 = time.perf_counter()
        try:
            plan = make_plan()
        except PlanError as e:
            return {"ok": False, "action": what, "error": str(e), "moved": False}
        t_start, w1 = self.t, time.perf_counter()
        done = self.execute(plan)
        w2 = time.perf_counter()
        self.timing["plan_s"] += w1 - w0                     # 움직이기 전 계획(IK)에 쓴 실제 시간
        self.timing["run_s"] += w2 - w1                      # 보내는 데 쓴 실제 시간 (계획 시간 duration_s 보다 길면 보내기가 밀린 것)
        r = {"ok": done, "action": what, "moved": True, "duration_s": round(self.t - t_start, 2),
             "draw_mm": round(plan.draw_mm, 1), "tilt_deg": self.max_tilt, "error": None if done else "정지 요청으로 중단"}
        if not done and self.halted:
            r.update(halted=self.halted, error=f"움직이는 중에 멈춤: {self.halted}. 팔은 그 자리에 서 있음", planned_s=round(plan.t_end - t_start, 2))
        return r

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
