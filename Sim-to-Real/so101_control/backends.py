"""5단계: 실행 장치(백엔드). 컨트롤러는 관절 각도(rad, URDF 기준)만 보내고, 백엔드가 실제로 움직입니다.

- SimBackend: 지금 바로 사용. 보낸 각도를 시간과 함께 기록 → JSON 으로 내보내 시뮬레이터에서 재생.
- LeRobotBackend: SO-101 이 도착하면 사용. LeRobot 의 SO101Follower 로 STS3215 에 보냄.
  URDF 각도와 LeRobot 각도(°)는 방향·0점이 다를 수 있어서 JointMap 으로 맞춥니다 (캘리브레이션 후 측정).
"""
from __future__ import annotations
from dataclasses import dataclass, field
import json, time
import numpy as np
from .kinematics import JOINT_NAMES, HOME


class Backend:
    def connect(self): ...
    def disconnect(self): ...
    def read_joints(self) -> np.ndarray: raise NotImplementedError
    def send_joints(self, q: np.ndarray, t: float): raise NotImplementedError
    def wait(self, dt: float): time.sleep(dt)
    def start_clock(self, t_now: float): ...


class SimBackend(Backend):
    """가상 로봇. realtime=False 면 기다리지 않고 기록만 함 (테스트·경로 미리보기)."""

    def __init__(self, q0=HOME, realtime=False):
        self.q = np.array(q0, float)
        self.realtime = realtime
        self.t = 0.0
        self.log = []          # (t, q[5], pen_down, label)
        self.pen_down = False
        self.label = ""

    def read_joints(self):
        return self.q.copy()

    def send_joints(self, q, t):
        self.q = np.array(q, float)
        self.t = t
        self.log.append((round(t, 4), [round(float(v), 5) for v in q], self.pen_down, self.label))

    def wait(self, dt):
        if self.realtime:
            time.sleep(dt)

    def export(self, path, meta=None):
        """시뮬레이터에서 재생할 궤적 파일. 각도는 rad, 순서는 joints."""
        data = {"format": "so101-traj-v1", "joints": JOINT_NAMES, "units": "rad", "meta": meta or {},
                "frames": [{"t": t, "q": q, "pen": p, "label": l} for t, q, p, l in self.log]}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        return path


@dataclass
class JointMap:
    """URDF 각도(rad) ↔ LeRobot 관절값(°). lerobot_deg = sign * deg(urdf) + offset_deg.
    기본값은 '캘리브레이션 중간 자세 = URDF 0' 가정. 실물 도착 후 verify 스크립트로 확인해 고칩니다."""
    sign: dict = field(default_factory=lambda: {n: 1.0 for n in JOINT_NAMES})
    offset_deg: dict = field(default_factory=lambda: {n: 0.0 for n in JOINT_NAMES})

    def to_robot(self, q):
        return {f"{n}.pos": self.sign[n] * float(np.degrees(v)) + self.offset_deg[n] for n, v in zip(JOINT_NAMES, q)}

    def from_robot(self, obs):
        return np.array([np.radians((obs[f"{n}.pos"] - self.offset_deg[n]) / self.sign[n]) for n in JOINT_NAMES])

    @classmethod
    def load(cls, path):
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        return cls(d["sign"], d["offset_deg"])


class LeRobotBackend(Backend):
    """실물 SO-101 (Feetech STS3215, LeRobot). 라즈베리 파이/노트북 어디서든 같은 코드.
    port 예: 리눅스 '/dev/ttyACM0', 윈도우 'COM5'. robot_id 는 lerobot-calibrate 때 쓴 id."""

    def __init__(self, port, robot_id="so101_pen", joint_map: JointMap | None = None, max_step_deg=3.0):
        self.port, self.robot_id = port, robot_id
        self.map = joint_map or JointMap()
        self.max_step_deg = max_step_deg     # 한 번에 보내는 최대 변화 (안전)
        self.robot = None
        self.t0 = None

    def connect(self):
        try:   # LeRobot 버전마다 모듈 위치가 다름 (0.7 은 so_follower, 그 전은 so101_follower)
            from lerobot.robots.so_follower import SO101Follower, SO101FollowerConfig
        except ImportError:
            try:
                from lerobot.robots.so101_follower import SO101Follower, SO101FollowerConfig
            except ImportError:
                from lerobot.common.robots.so101_follower import SO101Follower, SO101FollowerConfig
        cfg = SO101FollowerConfig(port=self.port, id=self.robot_id, use_degrees=True)
        self.robot = SO101Follower(cfg)
        self.robot.connect()

    def start_clock(self, t_now):
        self.t0 = time.monotonic() - t_now

    def disconnect(self):
        if self.robot:
            self.robot.disconnect()
            self.robot = None

    def read_joints(self):
        return self.map.from_robot(self.robot.get_observation())

    def send_joints(self, q, t):
        cur = self.read_joints()
        step = np.degrees(np.abs(np.asarray(q) - cur)).max()
        if step > self.max_step_deg * 4:
            raise RuntimeError(f"한 번에 {step:.1f}° 이동 요청: 경로 보간이 빠졌거나 캘리브레이션이 틀렸을 수 있어 멈춤")
        # 컨트롤러가 정한 시각에 맞춰 보냄
        delay = (self.t0 + t) - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        self.robot.send_action(self.map.to_robot(q))

    def wait(self, dt):
        time.sleep(dt)

    def hold(self):
        """움직이던 중 정지: 지금 실제 각도를 목표로 보내서 그 자리에 세움 (토크는 켠 채)"""
        q = self.read_joints()
        self.robot.send_action(self.map.to_robot(q))
        return q
