"""가짜 실물 (팔 없이 흐름 확인·시험용): FakeArm(숨은 0점·태블릿 오차가 있는 가짜 팔), FakeSerial(가짜 STS 버스), FakeBackend.
robot_link.py 에서 옮겨 옴 (내용 그대로).
"""
from __future__ import annotations
import glob, json, math, os, shutil, sys, threading, time, urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
from so101_control.kinematics import Arm, JOINT_NAMES, HOME          # noqa: E402,F401
from so101_control.frames import Tablet                              # noqa: E402,F401
from so101_control.backends import JointMap                          # noqa: E402,F401
from sts_bus import *                                                 # noqa: E402,F401,F403
from sts_bus import _chk, _packet, _s16                               # noqa: E402,F401


class FakeArm:
    """팔 없이 시험용 '진짜 팔'. 숨은 오차를 갖고 있어서 캘리브레이션이 이것을 찾아내는지 확인합니다.
      - 엔코더 0점 오차 true_offset_deg (서보가 읽는 각도 = 물리 각도 − 오차)
      - 태블릿이 실제로는 true_tablet 위치에 놓여 있음
    명령이 없으면 태블릿 위에 원을 그리며 펜을 눌렀다 뗌 (자동 데모)."""

    def __init__(self, true_offset_deg=(0.8, -1.4, 1.1, -0.6, 0.0), true_tablet=dict(tilt=0.6, dist=3.0, side=2.5), seed=0):
        self.arm, self.tab_true = Arm(), Tablet(**true_tablet)
        self.off = np.radians(np.array(true_offset_deg, float))
        self.rng = np.random.default_rng(seed)
        self.conv = AngleConv()
        self.q_phys = np.array(HOME, float) + self.off      # 물리 각도
        self.goal_enc = None                                 # 외부 명령 (엔코더 기준 rad)
        self.torque = True
        self.temp = np.array([29.0, 31.0, 30.5, 28.5, 27.5, 27.0])
        self.t0 = time.monotonic()
        self._demo = None
        self.lock = threading.Lock()

    # 데모 경로: 태블릿 가운데 반지름 40 mm 원, 눌러서 2바퀴 → 들기
    def _demo_path(self):
        if self._demo is None:
            tab, pts, qs = Tablet(), [], []
            for a in np.linspace(0, 2 * math.pi, 48, endpoint=False):
                pts.append((150 + 40 * math.cos(a), 100 + 40 * math.sin(a)))
            q = np.array(HOME, float)
            for dz in (25, 8):
                q = self.arm.ik(tab.work_to_robot(190, 100, dz), -tab.normal, q).q
                qs.append(("air", q))
            for _ in range(2):
                for bx, by in pts:
                    q = self.arm.ik(tab.work_to_robot(bx, by, -1.5), -tab.normal, q).q
                    qs.append(("down", q))
            q2 = self.arm.ik(tab.work_to_robot(190, 100, 25), -tab.normal, q).q
            qs.append(("air", q2))
            self._demo = qs
        return self._demo

    def step(self):
        """시간에 따라 물리 각도 갱신 (서보가 목표를 1차 지연으로 따라감)"""
        with self.lock:
            t = time.monotonic() - self.t0
            if not self.torque:                       # 토크 꺼짐: 어깨·팔꿈치가 천천히 처짐
                self.q_phys[1] = min(self.q_phys[1] + 0.004, 0.2)
                self.q_phys[2] = max(self.q_phys[2] - 0.003, 0.0)
                return
            if self.goal_enc is not None:
                goal = self.goal_enc + self.off
            else:
                path = self._demo_path()
                k = (t * 6.0) % len(path)
                i = int(k); w = k - i
                goal = path[i][1] * (1 - w) + path[(i + 1) % len(path)][1] * w + self.off
            self.q_phys += (goal - self.q_phys) * 0.35 + self.rng.normal(0, np.radians(0.03), 5)
            self.temp += 0.01 * (27.0 + 0.5 * np.abs(self.load_pct()) - self.temp) / 90     # 부하에 따라 천천히 데워짐 (시간 상수 90 s)

    def load_pct(self):
        q = self.q_phys
        lift = 38 * math.sin(q[1] + q[2] * 0.5) + 6          # 중력 토크 흉내
        elbow = 22 * math.cos(q[1] + q[2])
        return np.array([2.0, lift, elbow, 7 * math.sin(q[1] + q[2] + q[3]), 1.0, 0.0])

    def q_enc(self):
        return self.q_phys - self.off

    def pen_reading(self):
        """태블릿이 실제로 읽는 값: 물리 펜 끝을 '진짜' 태블릿 위치로 본 좌표. 떠 있으면 hover."""
        p, _ = self.arm.fk_mm(self.q_phys)
        bx, by, dz = self.tab_true.robot_to_work(p)
        if not (-88 <= bx <= 388 and -51 <= by <= 217) or dz > 8:      # 화면 전체 (작업 영역 밖 툴 칸 포함)
            return None
        n = self.rng.normal(0, 0.08, 2)                       # 태블릿 디지타이저 떨림 (~0.1 mm)
        p_ = float(np.clip(0.15 + (-dz) * 0.18, 0, 1)) if dz < 0 else 0.0
        return {"bx": float(bx + n[0]), "by": float(by + n[1]), "p": p_, "state": "down" if dz < 0 else "hover", "type": "pen", "fake": True}

    def raw_regs(self, sid):
        i = sid - 1
        if i < 5:
            deg = math.degrees(self.q_enc()[i])
        else:
            deg = 0.0
        raw = self.conv.raw(SERVO_NAMES[i], deg) & 0xFFFF
        load = self.load_pct()[i] if self.torque else 0.0
        lv = int(abs(load) * 10) | (1 << 10 if load < 0 else 0)
        cur = int(abs(load) * 2.2 / 6.5 * 10)
        temp = int(self.temp[i])
        return bytes([raw & 0xFF, raw >> 8, 0, 0, lv & 0xFF, lv >> 8, 121, temp, 0, 0, 1 if self.torque else 0, 0, 0, cur & 0xFF, cur >> 8])


class FakeSerial:
    """pyserial 처럼 생긴 가짜 포트. StsBus 의 패킷을 해석해 FakeArm 값을 STS3215 형식으로 돌려줌."""
    port = "FAKE"

    def __init__(self, arm: FakeArm | None = None):
        self.arm = arm or FakeArm()
        self.out = bytearray()
        self.timeout = 0.02
        self.is_open = True
        self._run = True
        threading.Thread(target=self._tick, daemon=True).start()

    def _tick(self):
        while self._run:
            self.arm.step()
            time.sleep(0.01)

    @property
    def in_waiting(self):
        return len(self.out)

    def reset_input_buffer(self):
        self.out.clear()

    def read(self, n=1):
        if not self.out:
            time.sleep(0.0005)
            return b""
        d = bytes(self.out[:n]); del self.out[:n]
        return d

    def _reply(self, sid, data=b""):
        body = [sid, len(data) + 2, 0, *data]
        self.out += bytes([0xFF, 0xFF, *body, _chk(body)])

    def write(self, b):
        b = bytes(b)
        if len(b) < 6 or b[:2] != b"\xff\xff" or _chk(b[2:-1]) != b[-1]:
            return len(b)
        sid, inst, prm = b[2], b[4], b[5:-1]
        if inst == INST_PING and 1 <= sid <= 6:
            self._reply(sid)
        elif inst == INST_READ and 1 <= sid <= 6 and prm[0] == ADDR_PRESENT:
            self._reply(sid, self.arm.raw_regs(sid)[:prm[1]])
        elif inst == INST_SYNC_READ and prm[0] == ADDR_PRESENT:
            for s in prm[2:]:
                if 1 <= s <= 6:
                    self._reply(s, self.arm.raw_regs(s)[:prm[1]])
        elif inst == INST_WRITE and prm[0] == ADDR_TORQUE:
            self.arm.torque = bool(prm[1])
        elif inst == INST_SYNC_WRITE and prm[0] == ADDR_GOAL and prm[1] == 2:
            with self.arm.lock:
                g = self.arm.q_enc().copy() if self.arm.goal_enc is None else self.arm.goal_enc.copy()
                for k in range(2, len(prm) - 2, 3):
                    sid, raw = prm[k], prm[k + 1] | prm[k + 2] << 8
                    if 1 <= sid <= 5:
                        g[sid - 1] = math.radians(self.arm.conv.deg(SERVO_NAMES[sid - 1], raw))
                self.arm.goal_enc = g
        return len(b)

    def close(self):
        self._run = False
        self.is_open = False


# ---------------------------------------------------------------- 포트 찾기


# ---------------------------------------------------------------- 가짜 실물 backend (real_run / calibrate --backend fake)
from so101_control.backends import Backend      # noqa: E402


class FakeBackend(Backend):
    """LeRobotBackend 자리에 끼우는 가짜 실물. JointMap 을 똑같이 거치므로 캘리브레이션 결과가 실제로 효과를 냄.
    팔 안에는 숨은 0점 오차·태블릿 위치 오차가 있음 (FakeArm 기본값)."""

    def __init__(self, fake: FakeArm | None = None, joint_map: JointMap | None = None, speedup=1.0):
        self.fake = fake or FakeArm()
        self.map = joint_map or JointMap()
        self.speedup = speedup
        self.t0 = None
        self.robot = None
        self._run = False

    def connect(self):
        self.fake.goal_enc = self.fake.q_enc().copy()
        self._run = True

        def tick():
            while self._run:
                self.fake.step(); time.sleep(0.01 / self.speedup)
        threading.Thread(target=tick, daemon=True).start()

    def disconnect(self):
        self._run = False
        self.fake.torque = False

    def start_clock(self, t_now):
        self.t0 = time.monotonic() - t_now / self.speedup

    def read_joints(self):
        d = np.degrees(self.fake.q_enc())
        return self.map.from_robot({f"{n}.pos": float(v) for n, v in zip(JOINT_NAMES, d)})

    def send_joints(self, q, t):
        if self.t0 is None:
            self.start_clock(t)
        delay = (self.t0 + t / self.speedup) - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        cmd = self.map.to_robot(q)
        with self.fake.lock:
            self.fake.goal_enc = np.radians([cmd[f"{n}.pos"] for n in JOINT_NAMES])

    def wait(self, dt):
        time.sleep(dt / self.speedup)

    def hold(self):
        q = self.read_joints()
        cmd = self.map.to_robot(q)
        with self.fake.lock:
            self.fake.goal_enc = np.radians([cmd[f"{n}.pos"] for n in JOINT_NAMES])
        return q

    def extras(self):
        ld = self.fake.load_pct()
        return [{"id": i + 1, "name": n, "load": round(float(ld[i]), 1), "temp": int(self.fake.temp[i]), "volt": 12.1} for i, n in enumerate(SERVO_NAMES)]


# ---------------------------------------------------------------- LeRobot 없이 서보 5개 직접 (그리퍼 없는 SO-101)
