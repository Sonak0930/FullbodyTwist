"""실물 SO-101 ↔ 시뮬레이터 연결 (sim_server.py 가 씀).

    python llm_check/sim_server.py                  # 기본 --robot auto : USB 서보 어댑터를 2초마다 찾음
    python llm_check/sim_server.py --robot fake     # 팔 없이 흐름 확인: 가짜 STS3215 6개가 태블릿에 원을 그림
    python llm_check/sim_server.py --robot COM5     # 포트 고정
    python llm_check/sim_server.py --robot off      # 끔

하는 일
  1) 감지: CH340/CH343(VID 1A86) 등 USB 직렬 포트를 열고 ID 1~6 에 PING → 답하면 '연결됨'.
  2) 읽기 (읽기 전용, 토크는 건드리지 않음): 현재 위치·속도·부하·전압·온도를 sync read 로 약 50 Hz.
     위치(raw 0~4095) → LeRobot 각도(°, 캘리브레이션 파일의 range 중간 = 0) → JointMap → URDF rad.
  3) 시뮬레이터로 보냄: WebSocket /ws/robot (30 Hz). 안 되면 /api/robot/state 를 폴링.
  4) 태블릿 펜: tablet_weld.html 이 /api/robot/pen 으로 펜 좌표·필압을 보냄 → 서보 각도로 계산한 펜 끝(FK)과 비교.
  5) real_run.py / calibrate.py 가 팔을 움직일 때는 포트를 그쪽에 넘기고(/api/robot/release),
     그 프로그램이 /api/robot/push 로 상태를 보내 줌. 응답에 비상 정지 신호가 실려 감.
  6) 비상 정지(/api/robot/estop): 서버가 포트를 쥐고 있으면 전체 토크 끔(팔이 내려앉음),
     real_run·calibrate 가 쥐고 있으면 그 프로그램이 다음 명령(≤20 ms) 전에 멈춤.
     ※ 소프트웨어 정지입니다. 진짜 비상 정지는 서보 전원 플러그(12 V)를 뽑는 것. 손을 전원 가까이에 두세요.

실물 미확인: 레지스터 주소·부하 부호·LeRobot 각도 변환은 STS3215 문서와 LeRobot 코드 기준으로 작성, SO-101 도착 후 확인 필요.
"""
from __future__ import annotations
import glob, json, math, os, shutil, sys, threading, time, urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from so101_control.kinematics import Arm, JOINT_NAMES, HOME          # noqa: E402
from so101_control.frames import Tablet                              # noqa: E402
from so101_control.backends import JointMap                          # noqa: E402

SERVO_NAMES = JOINT_NAMES + ["gripper"]          # ID 1~6
IDS = [1, 2, 3, 4, 5, 6]
BAUD = 1_000_000
# STS3215 레지스터 (Feetech 메모리 표, LeRobot feetech/tables.py 와 같은 주소)
ADDR_TORQUE = 40
ADDR_PRESENT = 56            # 56 위치(2) 58 속도(2) 60 부하(2) 62 전압(1) 63 온도(1) 64 비동기(1) 65 상태(1) 66 움직임(1) 67-68 (2) 69 전류(2)
LEN_PRESENT = 15
INST_PING, INST_READ, INST_WRITE, INST_SYNC_READ, INST_SYNC_WRITE = 0x01, 0x02, 0x03, 0x82, 0x83
ADDR_ACC, ADDR_GOAL = 41, 42      # 가속도(1), 목표 위치(2)
BROADCAST = 0xFE
USB_VIDS = {0x1A86}      # QinHeng CH340/CH343 (Waveshare/Feetech 버스 서보 어댑터)
USB_HINTS = ("CH34", "USB-SERIAL", "USB SINGLE SERIAL", "USB SERIAL")


def _chk(b) -> int:
    return (~sum(b)) & 0xFF


def _packet(sid, inst, params=()):
    body = [sid, len(params) + 2, inst, *params]
    return bytes([0xFF, 0xFF, *body, _chk(body)])


def _s16(v, bit):            # Feetech 부호 비트 방식 (bit 번째가 부호)
    mag = v & ((1 << bit) - 1)
    return -mag if v & (1 << bit) else mag


# ---------------------------------------------------------------- 버스 (실물·가짜 공통)
class StsBus:
    """Feetech STS 프로토콜 최소 구현. ser 는 pyserial Serial 또는 FakeSerial."""

    def __init__(self, ser):
        self.ser = ser

    def _rx(self, timeout=0.02):
        """응답 하나 → (id, error, data) / 없으면 None"""
        end, buf = time.monotonic() + timeout, b""
        while time.monotonic() < end:
            buf += self.ser.read(max(1, getattr(self.ser, "in_waiting", 0) or 1))
            i = buf.find(b"\xff\xff")
            if i < 0 or len(buf) < i + 4:
                continue
            sid, ln = buf[i + 2], buf[i + 3]
            if len(buf) < i + 4 + ln:
                continue
            pkt = buf[i + 2:i + 4 + ln]
            if _chk(pkt[:-1]) != pkt[-1]:
                buf = buf[i + 2:]
                continue
            return sid, pkt[2], bytes(pkt[3:-1])
        return None

    def ping(self, sid):
        self.ser.reset_input_buffer()
        self.ser.write(_packet(sid, INST_PING))
        r = self._rx(0.03)
        return bool(r and r[0] == sid)

    def read(self, sid, addr, n):
        self.ser.reset_input_buffer()
        self.ser.write(_packet(sid, INST_READ, (addr, n)))
        r = self._rx()
        return r[2] if r and r[0] == sid and len(r[2]) == n else None

    def sync_read(self, ids, addr, n):
        self.ser.reset_input_buffer()
        self.ser.write(_packet(BROADCAST, INST_SYNC_READ, (addr, n, *ids)))
        out = {}
        for _ in ids:
            r = self._rx(0.02)
            if not r:
                break
            if len(r[2]) == n:
                out[r[0]] = r[2]
        return out

    def write_byte(self, sid, addr, val):
        if sid != BROADCAST:
            self.ser.reset_input_buffer()
        self.ser.write(_packet(sid, INST_WRITE, (addr, val & 0xFF)))
        if sid != BROADCAST:
            self._rx()                  # 대답을 받고 넘어감 (바로 다음 것을 보내면 겹쳐서 일부 서보에 안 써짐)

    def torque_off_all(self):
        self.write_byte(BROADCAST, ADDR_TORQUE, 0)

    def sync_write2(self, addr, vals: dict):
        """{id: 0~4095} 를 한 패킷으로 (응답 없음)"""
        prm = [addr, 2]
        for sid, v in vals.items():
            v = int(v) & 0xFFFF
            prm += [sid, v & 0xFF, v >> 8]
        self.ser.write(_packet(BROADCAST, INST_SYNC_WRITE, prm))


def decode_present(d: bytes):
    pos = d[0] | d[1] << 8
    return {"raw": pos, "speed": _s16(d[2] | d[3] << 8, 15), "load": _s16(d[4] | d[5] << 8, 10) / 10.0,   # % (0.1% 단위)
            "volt": d[6] / 10.0, "temp": d[7], "moving": d[10], "current_ma": round((d[13] | d[14] << 8) * 6.5, 1)}


# ---------------------------------------------------------------- 각도 변환
def find_calibration(robot_id):
    """LeRobot 캘리브레이션 파일 (lerobot-calibrate 결과). 0.7: robots/so_follower, 이전: robots/so101_follower"""
    home = os.environ.get("HF_LEROBOT_HOME") or os.path.join(os.path.expanduser("~"), ".cache", "huggingface", "lerobot")
    for p in sorted(glob.glob(os.path.join(home, "calibration", "robots", "*", f"{robot_id}.json"))):
        try:
            return p, json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return None, None


class AngleConv:
    """raw(0~4095) → LeRobot ° (use_degrees: (raw − range 중간) × 360/4095) → URDF rad (JointMap)."""

    def __init__(self, calib=None, jmap: JointMap | None = None):
        self.calib, self.map = calib or {}, jmap or JointMap()

    def mid(self, name):
        c = self.calib.get(name)
        return (c["range_min"] + c["range_max"]) / 2 if c else 2047.5

    def deg(self, name, raw):
        return (raw - self.mid(name)) * 360.0 / 4095

    def raw(self, name, deg):
        return int(round(deg * 4095 / 360.0 + self.mid(name)))

    def urdf(self, lerobot_deg: dict):
        return self.map.from_robot({f"{n}.pos": lerobot_deg[n] for n in JOINT_NAMES})


# ---------------------------------------------------------------- 가짜 장치 (패킷 수준)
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
def candidate_ports():
    try:
        from serial.tools import list_ports
    except ImportError:
        return None
    out = []
    for p in list_ports.comports():
        desc = f"{p.description} {p.manufacturer or ''} {p.product or ''}".upper()
        if (p.vid in USB_VIDS) or any(h in desc for h in USB_HINTS):
            out.append((p.device, p.description))
    return out


def open_port(dev):
    import serial
    return serial.Serial(dev, BAUD, timeout=0.002, write_timeout=0.05)


# ---------------------------------------------------------------- 서버 쪽 허브
class RobotLink:
    """sim_server 안에서 도는 연결 관리자. state() 가 시뮬레이터로 보내는 JSON."""

    def __init__(self, mode="auto", robot_id="so101_pen", map_path="joint_map.json", tablet: Tablet | None = None):
        self.mode, self.robot_id = mode, robot_id
        self.map_path = map_path
        self.tablet = tablet or Tablet()
        self.arm = Arm()
        self.lock = threading.Lock()
        self.status, self.source, self.port, self.msg = "off", None, None, ""
        self.ser = self.bus = self.fake = None
        self.ids = []
        self.last = None              # 마지막 관절 읽기
        self.pen = None               # 태블릿 펜 (tablet_weld.html 또는 가짜)
        self.estop = False
        self.estop_msg = ""
        self.stop_req = None          # 부드러운 정지 (움직이던 동작을 그 자리에서 멈추고 토크는 유지)
        self.tablet_mode = None       # real_run 이 태블릿에 알리는 '실제 접촉 반영' 모드 {run, scenario, t}
        # 시뮬레이터 관절 슬라이더 → 실물 (따라 움직이기). 버스 쓰기는 전부 _loop 스레드에서만 함
        self.follow, self.follow_req, self.follow_msg = False, None, ""
        self.goal_q, self.goal_t, self.cmd_raw = None, 0.0, None
        self.hold, self._over_n, self.load_peak = None, {}, {}   # 과부하로 멈춘 이유 / 연속 과부하 횟수 / 관절별 최대 부하 %
        self.released_by = None       # real_run/calibrate 가 포트를 가져감
        self.push_t = 0.0
        self.calib = None             # calibrate.py 진행 상황
        self.teach = None             # 손 보정(teach_op) 진행: samples [{target, meas, q}]
        self._v = {}                  # 따라가기 관절별 속도 (칸/번)
        self.hz, self._n, self._nt = 0.0, 0, time.monotonic()
        self.seq = 0
        self._reload_conv()
        if mode != "off":
            threading.Thread(target=self._loop, daemon=True).start()

    def _reload_conv(self):
        jm = JointMap.load(self.map_path) if os.path.exists(self.map_path) else JointMap()
        cpath, calib = find_calibration(self.robot_id)
        self.conv = AngleConv(calib, jm)
        self.calib_file = cpath
        tpath = os.path.join(os.path.dirname(os.path.abspath(self.map_path)), "tablet_pose.json")
        if os.path.exists(tpath):
            try:
                tp = json.load(open(tpath, encoding="utf-8"))
                self.tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
            except Exception:
                pass

    # --- 연결 관리
    def _close(self):
        try:
            if self.ser:
                self.ser.close()
        except Exception:
            pass
        self.ser = self.bus = None
        self.follow, self.goal_q, self.cmd_raw = False, None, None

    def _try_connect(self):
        if self.mode == "fake":
            self.fake = self.fake or FakeArm()
            self.ser = FakeSerial(self.fake)
            self.bus = StsBus(self.ser)
            self.ids = [i for i in IDS if self.bus.ping(i)]
            self.status, self.source, self.port, self.msg = "connected", "fake", "FAKE", "가짜 장치 (팔 없이 흐름 확인용)"
            return True
        if self.mode == "auto":
            cands = candidate_ports()
            if cands is None:
                self.status, self.msg = "error", "pyserial 이 없어요: pip install pyserial"
                return False
            if not cands:
                self.status, self.msg = "searching", "USB 서보 어댑터를 찾는 중"
                return False
            devs = [c[0] for c in cands]
        else:
            devs = [self.mode]
        for dev in devs:
            try:
                ser = open_port(dev)
            except Exception as e:
                self.status, self.msg = "searching", f"{dev} 를 열 수 없어요 (다른 프로그램이 쓰는 중?): {type(e).__name__}"
                continue
            bus = StsBus(ser)
            ids = [i for i in IDS if bus.ping(i)]
            if ids:
                self.ser, self.bus, self.ids = ser, bus, ids
                self.status, self.source, self.port = "connected", "serial", dev
                self.msg = f"서보 {len(ids)}개 응답 (ID {','.join(map(str, ids))})" + ("" if self.calib_file else " · 캘리브레이션 파일 없음: 각도는 0점 미보정")
                return True
            ser.close()
            self.status, self.msg = "searching", f"{dev} 는 열렸지만 서보가 답하지 않아요 (서보 전원·케이블 확인)"
        return False

    def _loop(self):
        while True:
            if self.released_by:
                if time.monotonic() - self.push_t > 15 and self.push_t:     # 가져간 프로그램이 말없이 끝남
                    self.resume()
                time.sleep(0.2)
                continue
            if not self.bus:
                if not self._try_connect():
                    time.sleep(2.0)
                    continue
            try:
                regs = self.bus.sync_read(self.ids, ADDR_PRESENT, LEN_PRESENT)
                if len(regs) < len(self.ids):                         # sync read 를 안 받는 펌웨어 대비
                    for i in self.ids:
                        if i not in regs:
                            d = self.bus.read(i, ADDR_PRESENT, LEN_PRESENT)
                            if d:
                                regs[i] = d
                if not regs:
                    raise IOError("서보 응답 없음")
                self._ingest_regs(regs)
                self._follow_step(regs)
                if self.fake and (not self.pen or self.pen.get("fake") or time.time() - self.pen.get("ts", 0) > 2):
                    pr = self.fake.pen_reading()
                    self._set_pen(pr) if pr else self._set_pen({"state": "out", "fake": True})
            except Exception as e:
                self._close()
                self.status, self.msg, self.last = "searching", f"연결이 끊겼어요: {e}", None
                time.sleep(1.0)
                continue
            time.sleep(0.012)

    # --- 시뮬레이터 관절 → 실물
    FOLLOW_STEP = 12          # 한 번(약 15 ms)에 움직이는 최대 칸 수 (12칸 ≈ 1°, 약 60°/s)
    FOLLOW_ACC = 30
    FOLLOW_A = 1.0            # 칸/번² : 한 번에 바꿀 수 있는 속도 (가속·감속을 부드럽게. 12칸 최고 속도까지 약 0.18 s)

    LOAD_LIMIT = 85.0         # % 이 값을 넘는 부하가
    LOAD_N = 12               # 연속 12번(약 0.2 s) 이어지면 과부하로 봄 (실물 자세별 부하를 보고 조절)
    BACKOFF = 25              # 과부하 관절을 밀던 반대쪽으로 물리는 칸 수 (25칸 ≈ 2.2°)
    TEMP_LIMIT = 65           # °C
    FLOOR_MM = 2.0            # 태블릿 몸체 위에서 필름 아래로 이만큼보다 깊게는 안 보냄
    TEACH_FLOOR_MM = 10.0     # 손 보정(teach) 중에만: 지금 보정이 틀려서 실제 면이 더 아래일 수 있으니 10 mm 까지 허용

    TAB_KEYS = {"hud": bool, "grid": bool, "aruco": bool, "th": float, "clear": float}
    TAB_FILE = "tablet_settings.json"

    def tab_settings(self, body=None):
        """태블릿 화면 설정: 시뮬레이터 '설정' → 여기 저장 → 태블릿 창이 /api/robot/state 의 tab_set 으로 읽음 (두 창은 브라우저 프로필이 달라 직접 못 주고받음)"""
        if getattr(self, "tab_set", None) is None:
            try:
                self.tab_set = json.load(open(self.TAB_FILE, encoding="utf-8"))
            except Exception:
                self.tab_set = {}
        new = {k: t(body[k]) for k, t in self.TAB_KEYS.items() if body and k in body}
        if "th" in new:
            new["th"] = min(max(new["th"], 0.0), 1.0)
        if new:
            self.tab_set = {**self.tab_set, **new}
            json.dump(self.tab_set, open(self.TAB_FILE, "w", encoding="utf-8"))
        return {"ok": True, "tab_set": self.tab_set}

    def tablet_alive(self, body):
        """실제 태블릿 창(tablet_weld.html, embed 아님)이 2초마다 보내는 신호 → 시뮬레이터가 '태블릿 연결됨/안 열림' 표시"""
        self.tab_seen = time.time()
        if "fs" in body:
            self.tab_screen = {k: body.get(k) for k in ("fs", "w", "h", "sw", "sh")}
        return {"ok": True}

    def tablet_open(self, body):
        """시뮬레이터 버튼: 태블릿 작업 화면을 태블릿 모니터(주 모니터가 아닌 화면)에 전체 화면 크롬 창으로 띄움"""
        import subprocess
        chrome = next((p for p in [os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
                                   os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
                                   os.path.expandvars(r"%LocalAppData%\Google\Chrome\Application\chrome.exe")] if os.path.exists(p)), None)
        if not chrome:
            return {"ok": False, "error": "크롬을 못 찾았어요"}
        import socket
        try:
            socket.create_connection(("localhost", 5174), timeout=0.5).close()
        except OSError:
            return {"ok": False, "error": "태블릿 화면 서버가 꺼져 있어요. frontend 폴더에서 npm run dev 를 먼저 켜세요"}
        x, y, w, h = _tablet_monitor()
        prof = os.path.join(os.path.dirname(os.path.abspath(self.map_path)), ".tablet_chrome")   # 태블릿 창 전용 프로필 (펜 위치 보정 등이 여기 저장)
        subprocess.Popen([chrome, f"--user-data-dir={prof}", "--no-first-run", f"--window-position={x},{y}", f"--window-size={w},{h}",
                          "--kiosk", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
                          "--app=http://localhost:5174/tablet.html"])   # frontend 화면 (예전 화면: 8770/tablet_weld.html). 모니터 하나: 가려져도 크롬이 페이지를 줄이지 않게
        return {"ok": True, "monitor": [x, y, w, h]}

    def teach_op(self, body):
        """손 보정: 태블릿 '펜 위치 맞추기'가 + 를 띄우고, 사용자가 시뮬레이터(화살표·PgDn)로 실물 펜을 + 에 대면
        태블릿이 add(목표 작업 좌표)를 보냄 → 그 순간 서보 각도를 기록. fit = calibrate.py 와 같은 맞추기(관절 0점 5개 + 태블릿 자세),
        apply=true 면 joint_map.json(.bak) · tablet_pose.json 에 저장."""
        op = (body or {}).get("op")
        if op == "start":
            self.teach = {"samples": [], "t": time.time(), "result": None}
            return {"ok": True}
        if op == "stop":
            self.teach = None
            return {"ok": True}
        if not self.teach:
            return {"ok": False, "error": "손 보정이 시작되지 않았어요"}
        if op == "mark":                                                  # 시뮬레이터에서 Enter = '지금 펜 자리로 찍기' (태블릿이 보고 기록)
            self.teach["mark"] = self.teach.get("mark", 0) + 1
            return {"ok": True, "mark": self.teach["mark"]}
        if op == "add":
            last = self.last or {}
            if self.source != "serial" or time.time() - last.get("ts", 0) > 1.0 or not last.get("q"):
                return {"ok": False, "error": "실물 팔 각도를 못 읽고 있어요"}
            t = [float(v) for v in body.get("target")]
            self.teach["samples"].append({"target": t, "meas": t, "q": [float(v) for v in last["q"][:5]]})
            return {"ok": True, "n": len(self.teach["samples"]), "tip": last.get("tip")}
        if op == "fit":
            import calibrate as cb
            sm = self.teach["samples"]
            if len(sm) < 4:
                return {"ok": False, "error": f"점이 {len(sm)}개뿐이에요 (4개 이상)"}
            th0 = np.array([0, 0, 0, 0, 0, self.tablet.side, self.tablet.dist, self.tablet.tilt], float)
            b = cb.xy_err(sm, th0, self.arm)
            th = cb.fit(sm, self.arm, th0)
            a = cb.xy_err(sm, th, self.arm)
            res = {"before": [round(b[0], 2), round(b[1], 2)], "after": [round(a[0], 2), round(a[1], 2)], "n": len(sm),
                   "params": dict(zip(cb.PARAMS, [round(float(v), 3) for v in th]))}
            self.teach["result"] = res
            if body.get("apply"):
                d = json.load(open(self.map_path, encoding="utf-8-sig")) if os.path.exists(self.map_path) else {}
                if os.path.exists(self.map_path):
                    shutil.copy(self.map_path, self.map_path + ".bak")
                sign = d.get("sign") or dict(self.conv.map.sign)
                off = d.get("offset_deg") or dict(self.conv.map.offset_deg)
                d["sign"], d["offset_deg"] = sign, {n: round(float(off.get(n, 0.0)) - sign.get(n, 1.0) * float(th[i]), 3) for i, n in enumerate(JOINT_NAMES)}
                d["calibrated"] = time.strftime("%Y-%m-%d %H:%M") + " (손 보정)"
                json.dump(d, open(self.map_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                tpath = os.path.join(os.path.dirname(os.path.abspath(self.map_path)), "tablet_pose.json")
                tp = json.load(open(tpath, encoding="utf-8")) if os.path.exists(tpath) else {}
                tp.update({"side": round(float(th[5]), 2), "dist": round(float(th[6]), 2), "tilt": round(float(th[7]), 3)})
                json.dump(tp, open(tpath, "w"), indent=1)
                self._reload_conv()
                self.teach = None
                res["applied"] = True
            return {"ok": True, **res}
        return {"ok": False, "error": "op = start | add | fit | stop"}

    def _below_tablet(self, q):
        """q 자세의 툴 끝이 태블릿 몸체 위에 있고 필름보다 FLOOR_MM 넘게 아래면 그 깊이(mm), 아니면 0"""
        bx, by, dz = self.tablet.robot_to_work(self.arm.fk_mm(q)[0])
        inside = -128 < bx < 428 and -83 < by < 250          # 본체 546×323 mm (작업 영역 좌표) + 5 mm
        fl = self.TEACH_FLOOR_MM if self.teach else self.FLOOR_MM          # 손으로 찍어 보정하는 중에는 보정 오차만큼 더 내려갈 수 있게
        return float(-dz - fl) if inside and dz < -fl else 0.0

    def _overload(self, regs):
        """과부하 · 과열 감시. 걸리면 그 관절을 밀던 반대쪽으로 조금 물리고 따라 움직이기를 '멈춤' 상태로 (토크는 켠 채)"""
        bad = []
        for i, r in self.cmd_raw.items():
            if i not in regs:
                continue
            v = decode_present(regs[i])
            n = SERVO_NAMES[i - 1]
            self.load_peak[n] = max(self.load_peak.get(n, 0.0), abs(v["load"]))
            over = abs(v["load"]) > self.LOAD_LIMIT or v["temp"] >= self.TEMP_LIMIT
            self._over_n[i] = self._over_n.get(i, 0) + 1 if over else 0
            if self._over_n[i] >= self.LOAD_N:
                bad.append((i, n, v))
        if not bad:
            return False
        nxt = {}
        for i, r in self.cmd_raw.items():
            pres = decode_present(regs[i])["raw"] if i in regs else r
            nxt[i] = pres
        for i, n, v in bad:
            push = self.cmd_raw[i] - nxt[i]                 # 목표가 지금 자리보다 앞이면 그쪽으로 밀던 것
            if push:
                nxt[i] -= self.BACKOFF if push > 0 else -self.BACKOFF
        self.bus.sync_write2(ADDR_GOAL, nxt)
        self.cmd_raw, self.goal_q = nxt, None
        self._over_n = {}
        why = ", ".join(f"{n} 부하 {v['load']:.0f}% · {v['temp']}°C" for _, n, v in bad)
        self.hold = f"과부하로 멈추고 조금 물렸어요 ({why}). 걸린 곳을 치운 뒤 '따라 움직이기'를 껐다 켜세요"
        self.follow_msg = self.hold
        return True

    def _goal_raw(self, q):
        cmd, out = self.conv.map.to_robot(q), {}
        for sid in self.ids:
            n = SERVO_NAMES[sid - 1]
            if n not in JOINT_NAMES:
                continue
            r = self.conv.raw(n, cmd[f"{n}.pos"])
            c = (self.conv.calib or {}).get(n)
            if c and n != "wrist_roll":
                r = min(max(r, c["range_min"] + 10), c["range_max"] - 10)      # 끝 범위에서 10칸 안쪽
            out[sid] = min(max(r, 0), 4095)
        return out

    def _follow_step(self, regs):
        req, self.follow_req = self.follow_req, None
        if req == "off" or (self.follow and (self.estop or self.released_by)):
            if self.follow or req == "off":
                for _ in range(2):
                    self.bus.torque_off_all()
            self.follow, self.goal_q, self.cmd_raw = False, None, None
            self.follow_msg = "따라 움직이기 끔 (토크 끔: 팔이 처져요)"
            return
        if req == "on":
            ids = [i for i in self.ids if SERVO_NAMES[i - 1] in JOINT_NAMES]
            if any(i not in regs for i in ids):
                self.follow_msg = "서보 5개를 다 못 읽어서 켜지 않았어요"
                return
            raw = {i: decode_present(regs[i])["raw"] for i in ids}
            self.bus.sync_write2(ADDR_GOAL, raw)                         # 지금 자리 = 목표 (켜는 순간 안 튀게)
            for i in ids:
                self.bus.write_byte(i, ADDR_ACC, self.FOLLOW_ACC)
                self.bus.write_byte(i, ADDR_TORQUE, 1)
            if self.fake:
                self.fake.torque = True
            self.follow, self.cmd_raw, self.goal_q, self._v = True, raw, None, {}
            self.hold, self._over_n = None, {}
            self.follow_msg = "따라 움직이기 켬: 시뮬레이터 관절을 움직이면 실물이 따라가요"
            return
        if not self.follow or self.cmd_raw is None:
            return
        if self._overload(regs) or self.hold or self.goal_q is None:
            self._v = {}
            return
        tgt, nxt, moved = self._goal_raw(self.goal_q), {}, False
        for i, r in self.cmd_raw.items():
            e, v = tgt.get(i, r) - r, self._v.get(i, 0.0)
            want = math.copysign(min(self.FOLLOW_STEP, math.sqrt(2 * self.FOLLOW_A * abs(e))), e)   # 남은 거리에서 멈출 수 있는 속도
            if want * v < 0:
                v = 0.0                                                                            # 목표가 뒤로 바뀌면 지나치지 않게 바로 멈춤
            elif abs(want) < abs(v):
                v = want                                                                           # 감속은 '멈출 수 있는 속도' 곡선을 그대로 따름 (안 지나침)
            else:
                v += max(-self.FOLLOW_A, min(self.FOLLOW_A, want - v))                             # 가속만 FOLLOW_A 씩 = 부드러운 출발
            if abs(e) <= 1 and abs(v) <= self.FOLLOW_A:
                v, d = 0.0, e                                                                      # 거의 다 왔으면 딱 맞춤
            else:
                d = int(round(v))
                if abs(d) > abs(e) and d * e > 0:
                    d = e                                                                          # 지나치지 않게
            self._v[i] = v
            nxt[i] = r + d
            moved = moved or d != 0
        if moved:
            self.bus.sync_write2(ADDR_GOAL, nxt)
            self.cmd_raw = nxt

    def follow_set(self, body):
        body = body or {}
        if not body.get("on"):
            self.follow_req = "off"
            return {"ok": True, "note": "토크를 끕니다. 팔이 처지니 손으로 받쳐 주세요."}
        if self.status != "connected" or not self.bus:
            return {"ok": False, "error": "실물 팔이 연결돼 있지 않아요"}
        if self.released_by:
            return {"ok": False, "error": f"{self.released_by} 가 포트를 쓰는 중이에요"}
        if self.estop:
            return {"ok": False, "error": "비상 정지가 걸려 있어요. '정지 해제' 후 다시 켜 주세요"}
        if self.source == "serial" and not self.calib_file:
            return {"ok": False, "error": "캘리브레이션 파일이 없어요 (calibrate_range.py 먼저)"}
        if len([i for i in self.ids if SERVO_NAMES[i - 1] in JOINT_NAMES]) < len(JOINT_NAMES):
            return {"ok": False, "error": f"서보 {len(JOINT_NAMES)}개가 다 대답해야 해요 (지금 ID {self.ids})"}
        self.follow_msg, self.follow_req = "", "on"
        end = time.monotonic() + 1.5                 # _loop 스레드가 토크를 켤 때까지 기다림
        while time.monotonic() < end and self.follow_req == "on":
            time.sleep(0.02)
        if not self.follow:
            return {"ok": False, "error": self.follow_msg or "토크를 켜지 못했어요"}
        return {"ok": True}

    def goal_set(self, body):
        q = (body or {}).get("q")
        if not self.follow:
            return {"ok": False, "follow": False}
        if not q or len(q) < 5 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in q[:5]):
            return {"ok": False, "error": "q 는 관절 5개 (rad)"}
        if self.hold:
            return {"ok": False, "follow": True, "hold": self.hold}
        q = [float(v) for v in q[:5]]
        deep = self._below_tablet(q)
        if deep and (self.last is None or self.last.get("q") is None or deep > self._below_tablet(self.last["q"]) + 0.1):
            return {"ok": False, "follow": True, "floor_mm": round(deep, 1)}     # 태블릿 속으로 더 들어가는 목표는 버림 (빠져나오는 쪽은 받음)
        self.goal_q, self.goal_t = q, time.monotonic()
        return {"ok": True, "follow": True}

    def calib_start(self, body):
        """시뮬레이터 버튼 → calibrate.py 를 띄움: 펜으로 태블릿 grid×grid 점을 살짝 찍고, 태블릿이 잰 자리와 비교해
        관절 0점 5개 + 태블릿 위치·기울기를 맞춰 joint_map.json · tablet_pose.json 에 저장 (그동안 포트는 calibrate 가 씀)"""
        import subprocess
        p = getattr(self, "_calib_proc", None)
        if p and p.poll() is None:
            return {"ok": False, "error": "이미 캘리브레이션 중이에요"}
        if self.follow:
            return {"ok": False, "error": "먼저 '따라 움직이기'를 꺼 주세요"}
        if self.estop:
            return {"ok": False, "error": "비상 정지를 먼저 해제해 주세요"}
        fake = self.source == "fake"
        if not fake and (self.status != "connected" or not self.port):
            return {"ok": False, "error": "실물 팔이 연결돼 있지 않아요"}
        grid = max(3, min(5, int((body or {}).get("grid", 4))))
        root = os.path.dirname(os.path.abspath(self.map_path))
        args = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "calibrate.py"), "--grid", str(grid), "--no-confirm",
                "--map", os.path.abspath(self.map_path)] + (["--backend", "fake", "--speedup", "4"] if fake else ["--backend", "real", "--port", self.port])
        os.makedirs(os.path.join(root, "runs_real"), exist_ok=True)
        log = open(os.path.join(root, "runs_real", "calibrate_log.txt"), "w", encoding="utf-8")
        self._calib_proc = subprocess.Popen(args, cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        return {"ok": True, "note": f"{grid}×{grid} 점 찍기 시작 (로그: runs_real/calibrate_log.txt)"}

    def reg3(self, body):
        """시뮬레이터 '3점 맞추기' 버튼 → register3.py"""
        return self._tool(body, "register3", ("밀림", "지난번", "너무"))

    def learn(self, body):
        """시뮬레이터 '학습하기' 버튼 → residual.py (3점 맞추기부터 함). status 에는 회차별 오차 기록도 붙임"""
        r = self._tool(body, "residual", ("결과", "다음부터", "너무", "접촉 표본", "정지"))
        if (body or {}).get("op") == "status":
            f = os.path.join(os.path.dirname(os.path.abspath(self.map_path)), "residual_fake.json" if self.source == "fake" else "residual.json")
            r["history"] = json.load(open(f, encoding="utf-8")).get("history", []) if os.path.exists(f) else []
        return r

    def _tool(self, body, script, keys):
        """llm_check/<script>.py 를 띄움. {op:'status'} = 진행 중인지 + 결과 줄"""
        import subprocess
        root = os.path.dirname(os.path.abspath(self.map_path))
        log = os.path.join(root, "runs_real", script + "_log.txt")
        p = getattr(self, "_tool_proc", None)
        running = bool(p and p.poll() is None)
        if (body or {}).get("op") == "status":
            lines = open(log, encoding="utf-8", errors="replace").read().strip().splitlines() if os.path.exists(log) else []
            keep = [x for x in lines if x.startswith(keys) or "안 닿았" in x]
            return {"ok": True, "running": running, "code": p.poll() if p else None, "line": " · ".join(keep) or (lines[-1] if lines else "")}
        c = getattr(self, "_calib_proc", None)
        if running or (c and c.poll() is None):
            return {"ok": False, "error": "이미 맞추는 중이에요"}
        if self.follow:
            return {"ok": False, "error": "먼저 '따라 움직이기'를 꺼 주세요"}
        if self.estop:
            return {"ok": False, "error": "비상 정지를 먼저 해제해 주세요"}
        fake = self.source == "fake"
        if not fake and (self.status != "connected" or not self.port):
            return {"ok": False, "error": "실물 팔이 연결돼 있지 않아요"}
        args = [sys.executable, "-u", os.path.join(os.path.dirname(os.path.abspath(__file__)), script + ".py")] + ([] if fake else ["--backend", "real", "--port", self.port])
        os.makedirs(os.path.dirname(log), exist_ok=True)
        self._tool_proc = subprocess.Popen(args, cwd=root, stdout=open(log, "w", encoding="utf-8"), stderr=subprocess.STDOUT, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        return {"ok": True}

    def zero_here(self, body):
        """0점 보정: 지금 실물 자세 = 시뮬레이터 각도 q(rad 5개)라고 보고 joint_map.json 의 offset_deg 를 다시 계산해 저장.
        offset = 지금 LeRobot 각도 − sign × q(°). 따라 움직이기가 켜져 있으면 실물이 화면을 따라가는 중이라 거부."""
        q = (body or {}).get("q")
        if self.follow:
            return {"ok": False, "error": "따라 움직이기를 먼저 끄고, 실물을 손으로 화면 자세에 맞춘 뒤 눌러 주세요"}
        if not q or len(q) < 5 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in q[:5]):
            return {"ok": False, "error": "q 는 관절 5개 (rad)"}
        last = self.last or {}
        if self.source != "serial" or time.time() - last.get("ts", 0) > 1.0:
            return {"ok": False, "error": "실물 팔 값을 읽지 못하고 있어요"}
        ldeg = {s["name"]: s["deg_lerobot"] for s in last.get("servos") or []}
        if any(n not in ldeg for n in JOINT_NAMES):
            return {"ok": False, "error": "서보 5개를 다 못 읽었어요"}
        d = json.load(open(self.map_path, encoding="utf-8-sig")) if os.path.exists(self.map_path) else {"sign": dict(self.conv.map.sign)}
        if os.path.exists(self.map_path):
            with open(self.map_path + ".prev", "w", encoding="utf-8") as f:       # 되돌리기용
                json.dump(d, f, ensure_ascii=False, indent=1)
        sign = d.get("sign") or dict(self.conv.map.sign)
        old = d.get("offset_deg") or {}
        new = {n: round(ldeg[n] - sign.get(n, 1.0) * math.degrees(q[i]), 2) for i, n in enumerate(JOINT_NAMES)}
        d["sign"], d["offset_deg"], d["zeroed"] = sign, new, time.strftime("%Y-%m-%d %H:%M")
        with open(self.map_path, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=1)
        self._reload_conv()
        return {"ok": True, "offset_deg": new, "change_deg": {n: round(new[n] - float(old.get(n, 0.0)), 2) for n in JOINT_NAMES}}

    def _ingest_regs(self, regs):
        servos, ldeg = [], {}
        for sid in sorted(regs):
            v = decode_present(regs[sid])
            name = SERVO_NAMES[sid - 1]
            v["deg_lerobot"] = round(self.conv.deg(name, v["raw"]), 2)
            ldeg[name] = v["deg_lerobot"]
            servos.append({"id": sid, "name": name, **v})
        q = None
        if all(n in ldeg for n in JOINT_NAMES):
            q = [float(x) for x in self.conv.urdf(ldeg)]
        self._set_joints(q, servos, None)

    def _set_joints(self, q, servos, target, t_ctrl=None):
        tip = err = None
        if q is not None:
            p, _ = self.arm.fk_mm(q)
            bx, by, dz = self.tablet.robot_to_work(p)
            tip = {"bx": round(float(bx), 2), "by": round(float(by), 2), "dz": round(float(dz), 2)}
            if target is not None:
                pt, _ = self.arm.fk_mm(target)
                err = round(float(np.linalg.norm(p - pt)), 2)
        with self.lock:
            self.last = {"ts": time.time(), "q": q, "servos": servos, "target": target, "tip": tip, "track_err_mm": err, "t": t_ctrl}
            self.seq += 1
            self._n += 1
            now = time.monotonic()
            if now - self._nt >= 1.0:
                self.hz, self._n, self._nt = self._n / (now - self._nt), 0, now

    def _set_pen(self, pen):
        pen = dict(pen); pen["ts"] = time.time()
        with self.lock:
            self.pen = pen

    # --- 외부 API
    def pen_post(self, body):
        if self.fake and not body.get("fake"):
            body = dict(body); body["fake"] = False
        self._set_pen(body)
        return {"ok": True}

    def release(self, who):
        """real_run / calibrate 가 포트를 쓰려고 할 때"""
        with self.lock:
            self.released_by, self.push_t = who or "다른 프로그램", 0.0
            if self.source != "fake":
                self._close()
            self.status, self.msg = "external", f"{self.released_by} 가 포트를 쓰는 중 (그 프로그램이 상태를 보내 줌)"
        return {"ok": True, "estop": self.estop}

    def resume(self):
        with self.lock:
            self.released_by = None
            if self.source != "fake":
                self._close()
                self.status, self.msg = "searching", "다시 찾는 중"
            else:
                self.status, self.msg = "connected", "가짜 장치 (팔 없이 흐름 확인용)"
                if self.fake:
                    self.fake.goal_enc = None
        return {"ok": True}

    def push(self, body):
        """real_run/calibrate → 서버. body: q(rad 5) target(rad 5) servos[...] t calib{...}"""
        self.push_t = time.monotonic()
        if not self.released_by:
            self.released_by = body.get("who", "다른 프로그램")
            self.status, self.msg = "external", f"{self.released_by} 가 포트를 쓰는 중"
        if "calib" in body:
            self.calib = body["calib"]
        if body.get("q") is not None:
            servos = body.get("servos") or (self.last or {}).get("servos") or []      # 부하·온도는 5 Hz 로만 옴 → 이전 값 유지
            self._set_joints(body["q"], servos, body.get("target"), body.get("t"))
        if body.get("pen_fake"):
            self._set_pen(body["pen_fake"])
        return {"ok": True, "estop": self.estop, "estop_msg": self.estop_msg, "stop": self.stop_req}

    def do_stop(self, body=None):
        """부드러운 정지: real_run 이 지금 동작을 다음 관절 명령(≤20 ms)에서 끊고 그 자리에 세움. 토크는 켠 채"""
        self.stop_req = (body or {}).get("why") or "시뮬레이터에서 정지"
        if self.fake and not self.released_by:
            self.fake.goal_enc = self.fake.q_enc().copy()
        return {"ok": True, "delivered": bool(self.released_by),
                "note": f"{self.released_by} 에 정지 신호를 보냈어요 (움직이던 동작을 그 자리에서 멈춤)" if self.released_by else "팔을 움직이는 프로그램이 없어요"}

    def clear_stop(self, body=None):
        self.stop_req = None
        return {"ok": True}

    def set_tablet_mode(self, body=None):
        body = body or {}
        self.tablet_mode = None if body.get("off") else {"run": body.get("run"), "scenario": body.get("scenario"), "t": time.time()}
        return {"ok": True, "tablet_mode": self.tablet_mode}

    def do_estop(self, body=None):
        self.estop = True
        self.estop_msg = "시뮬레이터에서 비상 정지"
        done = []
        if self.bus and not self.released_by:
            try:
                for _ in range(3):
                    self.bus.torque_off_all()
                done.append("서보 토크 끔 (팔이 내려앉음)")
            except Exception as e:
                done.append(f"토크 끄기 실패: {e}")
        if self.released_by:
            done.append(f"{self.released_by} 에 정지 신호 (다음 명령 전에 멈춤)")
        return {"ok": True, "done": done, "note": "소프트웨어 정지입니다. 확실히 멈추려면 서보 전원 플러그를 뽑으세요."}

    def clear_estop(self, body=None):
        self.estop, self.estop_msg = False, ""
        if self.fake:
            self.fake.torque = True
        return {"ok": True}

    def state(self):
        with self.lock:
            pen, last = self.pen, self.last
            gap = pen_err = None
            if pen and last and last.get("tip") and pen.get("state") == "down" and "bx" in pen and time.time() - pen["ts"] < 0.5:
                gap = round(float(math.hypot(pen["bx"] - last["tip"]["bx"], pen["by"] - last["tip"]["by"])), 2)
                pen_err = {"dx": round(pen["bx"] - last["tip"]["bx"], 2), "dy": round(pen["by"] - last["tip"]["by"], 2), "ts": pen["ts"]}
            return {"status": self.status, "source": self.source, "port": self.port, "msg": self.msg, "mode": self.mode,
                    "hz": round(self.hz, 1), "seq": self.seq, "estop": self.estop, "estop_msg": self.estop_msg,
                    "stop": self.stop_req, "tablet_mode": self.tablet_mode,
                    "follow": self.follow, "follow_msg": self.follow_msg,
                    "external": self.released_by, "calib_file": bool(self.calib_file), "joint_map": os.path.exists(self.map_path),
                    "joints": JOINT_NAMES, "last": last, "pen": pen, "pen_gap_mm": gap, "pen_err": pen_err,
                    "hold": self.hold, "load_peak": {k: round(v, 1) for k, v in self.load_peak.items()}, "calib": self.calib, "tab_set": self.tab_settings()["tab_set"], "tablet_alive": time.time() - getattr(self, "tab_seen", 0) < 5, "tablet_screen": getattr(self, "tab_screen", None), "teach": ({"n": len(self.teach["samples"]), "result": self.teach["result"], "mark": self.teach.get("mark", 0)} if self.teach else None),
                    "tablet": {"tilt": self.tablet.tilt, "dist": self.tablet.dist, "side": self.tablet.side}}

    def api(self, path, method, body):
        if path == "/api/robot/state":
            return self.state()
        if path == "/api/robot/firstrun":
            import firstrun
            return firstrun.status(self)
        if method != "POST":
            return None
        return {"/api/robot/pen": self.pen_post, "/api/robot/release": lambda b: self.release(b.get("who")),
                "/api/robot/resume": lambda b: self.resume(), "/api/robot/push": self.push,
                "/api/robot/estop": self.do_estop, "/api/robot/estop_clear": self.clear_estop,
                "/api/robot/stop": self.do_stop, "/api/robot/stop_clear": self.clear_stop, "/api/robot/tablet_mode": self.set_tablet_mode,
                "/api/robot/follow": self.follow_set, "/api/robot/goal": self.goal_set, "/api/robot/zero_here": self.zero_here, "/api/robot/calibrate": self.calib_start, "/api/robot/register3": self.reg3, "/api/robot/learn": self.learn, "/api/robot/teach": self.teach_op,
                "/api/robot/tab_set": self.tab_settings, "/api/robot/tablet_alive": self.tablet_alive, "/api/robot/tablet_open": self.tablet_open,
                "/api/robot/reload": lambda b: (self._reload_conv(), {"ok": True})[1]}.get(path, lambda b: None)(body)


def _tablet_monitor():
    """Kamvas(모니터 id HAT2150) 화면의 (x, y, w, h). 못 찾으면 주 모니터가 아닌 첫 화면, 윈도우가 아니거나 화면이 하나면 주 화면"""
    try:
        import ctypes
        from ctypes import wintypes
        mons = []
        class MI(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD), ("szDevice", wintypes.WCHAR * 32)]
        class DD(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("DeviceName", wintypes.WCHAR * 32), ("DeviceString", wintypes.WCHAR * 128),
                        ("StateFlags", wintypes.DWORD), ("DeviceID", wintypes.WCHAR * 128), ("DeviceKey", wintypes.WCHAR * 128)]
        def cb(h, hdc, rc, lp):
            mi = MI(); mi.cbSize = ctypes.sizeof(MI)
            ctypes.windll.user32.GetMonitorInfoW(h, ctypes.byref(mi))
            r = mi.rcMonitor
            d = DD(); d.cb = ctypes.sizeof(DD)
            ctypes.windll.user32.EnumDisplayDevicesW(mi.szDevice, 0, ctypes.byref(d), 0)
            mons.append((r.left, r.top, r.right - r.left, r.bottom - r.top, bool(mi.dwFlags & 1), "HAT2150" in d.DeviceID))
            return True
        P = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
        ctypes.windll.user32.EnumDisplayMonitors(None, None, P(cb), 0)
        m = next((m for m in mons if m[5]), None) or next((m for m in mons if not m[4]), mons[0])
        return m[:4]
    except Exception:
        return (0, 0, 1920, 1080)


# ---------------------------------------------------------------- real_run / calibrate 쪽 클라이언트
class EStop(BaseException):      # Exception 이 아니라서 도구 안의 except Exception 에 삼켜지지 않음
    pass


class SimLink:
    """팔을 움직이는 프로그램 → 시뮬레이터 서버. 서버가 없으면 조용히 아무것도 안 함.
    push() 는 최신 값만 남겨 두고 뒤 스레드가 30 Hz 로 보냄 (제어 루프를 막지 않음)."""

    def __init__(self, url="http://localhost:8770", who="real_run"):
        self.url, self.who = url.rstrip("/"), who
        self.ok, self.estop, self.estop_msg = False, False, ""
        self.stop_req = None                    # 시뮬레이터 '정지' 버튼 (부드러운 정지)
        self._latest, self._ev, self._run = None, threading.Event(), True

    def _post(self, path, body, timeout=0.5):
        req = urllib.request.Request(self.url + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode() or "{}")

    def start(self):
        try:
            r = self._post("/api/robot/release", {"who": self.who})
            self.ok = True
            print(f"[시뮬레이터] {self.url} 에 연결 · 실물 상태를 보냄")
            if r.get("estop"):
                print("[시뮬레이터] 비상 정지가 걸려 있어요. 시뮬레이터 패널에서 '해제' 후 다시 실행하세요.")
                self.estop = True
            time.sleep(0.3)                     # 서버가 포트를 닫을 시간
        except Exception:
            self.ok = False
        if self.ok:
            threading.Thread(target=self._loop, daemon=True).start()
        if os.name == "nt":                    # 서버가 없어도 F4 는 동작
            threading.Thread(target=self._f4_loop, daemon=True).start()
            print("[긴급 중단] F4 를 누르면 팔이 그 자리에서 멈춰요 (어느 창이 앞에 있어도 됨)")
        return self

    def _f4_loop(self):
        """F4 를 누르면 비상 정지: interrupt(take_stop)가 다음 관절 명령(≤20 ms)에서 끊고, 이후 움직이는 명령은 다 거부됨.
        토크는 켠 채 그 자리에 섬. 소프트웨어 정지라 진짜 비상 정지는 서보 전원을 뽑는 것"""
        import ctypes
        key = ctypes.windll.user32.GetAsyncKeyState
        while self._run:
            if key(0x73) & 0x8000 and not self.estop:      # 0x73 = VK_F4, 0x8000 = 지금 눌려 있음
                self.estop, self.estop_msg = True, "F4 긴급 중단"
                print("\n[긴급 중단] F4 → 팔을 멈춥니다", flush=True)
            time.sleep(0.02)

    def _loop(self):
        while self._run:
            self._ev.wait(0.5); self._ev.clear()
            body, self._latest = self._latest, None
            if body is None:
                body = {"who": self.who}           # 살아 있음 신호
            try:
                r = self._post("/api/robot/push", body)
                if r.get("estop") and not self.estop:
                    self.estop, self.estop_msg = True, r.get("estop_msg", "비상 정지")
                if r.get("stop") and not self.stop_req:
                    self.stop_req = r["stop"]
            except Exception:
                pass
            time.sleep(1 / 30)

    def push(self, **kw):
        if self.ok:
            kw["who"] = self.who
            self._latest = kw
            self._ev.set()

    def check(self):
        if self.estop:
            raise EStop(self.estop_msg or "시뮬레이터에서 비상 정지")

    def take_stop(self):
        """정지 요청이 왔으면 이유를 돌려주고 서버 쪽 요청을 지움 (한 번만 받음)"""
        if self.estop:                      # 비상 정지는 지우지 않고 계속 알림 (모든 프로그램의 interrupt 가 이 함수를 씀)
            return self.estop_msg or "시뮬레이터에서 비상 정지"
        why, self.stop_req = self.stop_req, None
        if why and self.ok:
            try:
                self._post("/api/robot/stop_clear", {})
            except Exception:
                pass
        return why

    def tablet(self, run=None, scenario=None, surface=None, off=False):
        """태블릿(tablet_weld.html)을 '실제 접촉 반영' 모드로: 시나리오 처음 표면을 띄우고, 펜이 실제로 닿은 곳만 지워짐"""
        if not self.ok:
            return False
        try:
            if not off:
                self._post("/api/tablet_state", {"scenario": scenario, **({"surface": surface} if surface else {})})
            self._post("/api/robot/tablet_mode", {"run": run, "scenario": scenario, "off": off})
            return True
        except Exception:
            return False

    def close(self):
        self._run = False
        if self.ok:
            try:
                self._post("/api/robot/resume", {})
            except Exception:
                pass


def lerobot_extras(robot):
    """LeRobot SO101Follower 에서 부하·온도·전압 읽기 (실물 미확인: LeRobot 0.7 bus.sync_read 이름 기준)"""
    out = []
    try:
        bus = robot.bus
        load = bus.sync_read("Present_Load", normalize=False)
        temp = bus.sync_read("Present_Temperature", normalize=False)
        volt = bus.sync_read("Present_Voltage", normalize=False)
        for i, n in enumerate(SERVO_NAMES):
            if n in load:
                out.append({"id": i + 1, "name": n, "load": _s16(int(load[n]), 10) / 10.0,
                            "temp": int(temp.get(n, 0)), "volt": volt.get(n, 0) / 10.0})
    except Exception:
        pass
    return out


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
def sag_features(q):
    """어깨·팔꿈치·손목의 누적 피치각 → 중력 처짐은 이 각들의 sin/cos 에 거의 비례"""
    a, b, c = q[1], q[1] + q[2], q[1] + q[2] + q[3]
    return np.array([1.0, np.sin(a), np.cos(a), np.sin(b), np.cos(b), np.sin(c), np.cos(c)])


class StsBackend(Backend):
    """실물 SO-101 서보 5개(ID 1~5)를 pyserial 로 직접 움직임. LeRobot 의 SO101Follower 는 그리퍼(6번)까지 있어야 연결돼서
    우리 팔(서보 5개)에는 이걸 씀. 각도 기준은 calibrate_range.py 가 쓴 캘리브레이션 파일(LeRobot 형식)과 같음.

    - connect: ID 1~5 PING → 캘리브레이션 파일 읽기 → 지금 위치를 목표로 쓴 뒤 토크 켬 (켜는 순간 튀지 않게)
    - send_joints: URDF rad → JointMap → LeRobot ° → raw (범위 안으로 자름) → 동기 쓰기 (주소 42)
    - hold: 지금 위치를 목표로 다시 씀 (움직이는 중 정지)
    - disconnect: 토크 끔 (팔이 내려앉음, LeRobot 과 같음)
    실물 미확인: 가속도·PID 는 서보 기본값. 떨리면 LeRobot 처럼 P 계수를 16 으로 낮추는 걸 검토.
    """

    def __init__(self, port, robot_id="so101_pen", joint_map: JointMap | None = None, max_step_deg=3.0, accel=40, ser=None):
        self.port, self.robot_id, self.map = port, robot_id, joint_map or JointMap()
        # 처짐 선보정 (sag_map.py 가 만듦). 파일을 지우면 꺼짐. 움직이는 중 되먹임이 아니라 목표에 미리 더하는 값
        self.sag = np.array(json.load(open("sag.json"))["W"]) if os.path.exists("sag.json") else None
        self.max_step_deg, self.accel = max_step_deg, accel
        self.ser, self.bus, self.t0 = ser, None, None
        self.robot = None                     # (LeRobotBackend 와 모양 맞춤)
        self.ids = [1, 2, 3, 4, 5]
        self._regs, self._over_n, self.peak = {}, {}, {}      # peak: ID → (최고 °C, 최대 부하 %)
        self.trace, self._n, self._phase, self.t0_ns = None, 0, "other", None   # trace: 기록기(trace_log.Trace). 없으면 아무것도 안 함
        # 느린 적분 보정: 서보가 P 만 써서 목표보다 몇 칸 못 미친 채 서 있음(12-12 pan ±7, lift −10, elbow −17 칸) → 명령마다
        # integ += ki × (직전 목표 − 지금 엔코더), ±i_lim 칸, 목표에 더함. 빠른 이동(명령 사이 i_slow_deg 넘게) 중에는 쌓지 않고 값은 그대로 둠
        # (펜 들 때 0 으로 지우면 내릴 때마다 높이가 획 도중에 천천히 변함). 프로그램마다 0 에서 시작. 기본 0.02, STS_KI=0 이면 꺼짐(옛 동작)
        self.ki, self.i_lim, self.i_slow_deg = float(os.environ.get("STS_KI", "0.02")), 30.0, 0.5   # 12-12: 높이 격자·reg·residual_p10 이 0.02 로 잰 것
        self.integ, self._prev, self._last_raw = np.zeros(len(self.ids)), None, {}

    def connect(self):
        if self.ser is None:
            self.ser = open_port(self.port)
        self.bus = StsBus(self.ser)
        miss = [i for i in self.ids if not self.bus.ping(i)]
        if miss:
            raise RuntimeError(f"{self.port} 에서 서보 ID {miss} 가 대답하지 않아요 (전원·케이블, set_servo_ids.py)")
        path, calib = find_calibration(self.robot_id)
        if calib is None and not isinstance(self.ser, FakeSerial):
            raise RuntimeError(f"캘리브레이션 파일({self.robot_id}.json)이 없어요. calibrate_range.py 를 먼저 하세요")
        self.calib, self.calib_path = calib or {}, path
        self.conv = AngleConv(self.calib, self.map)
        raw = self._raw()
        self.bus.sync_write2(ADDR_GOAL, raw)          # 지금 자리 = 목표
        for i in self.ids:
            self.bus.write_byte(i, ADDR_ACC, self.accel)
            self.bus.write_byte(i, ADDR_TORQUE, 1)

    def _raw(self):
        t0 = time.perf_counter_ns()
        regs = self.bus.sync_read(self.ids, ADDR_PRESENT, LEN_PRESENT)
        for i in self.ids:
            if i not in regs:
                d = self.bus.read(i, ADDR_PRESENT, LEN_PRESENT)
                if d is None:
                    raise IOError(f"서보 {i} 위치를 못 읽었어요")
                regs[i] = d
        self._regs = regs                             # _guard 가 온도·부하를 여기서 봄
        raw = {i: regs[i][0] | regs[i][1] << 8 for i in self.ids}
        self._last_raw = raw
        if self.trace:                                # 메모리에만 쌓음 (디스크는 끝난 뒤)
            self.trace.add("enc", t0=t0, t1=time.perf_counter_ns(), cmd=self._n, phase=self._phase, raw=[raw[i] for i in self.ids])
        return raw

    def _guard(self):
        """직전에 읽은 값으로 과열·과부하 감시. 한계값은 '따라 움직이기'와 같음. 걸리면 예외 → 프로그램이 끝나며 토크 꺼짐"""
        for i, d in self._regs.items():
            v = decode_present(d)
            t, load = self.peak.get(i, (0, 0.0))
            self.peak[i] = (max(t, v["temp"]), max(load, abs(v["load"])))
            over = abs(v["load"]) > RobotLink.LOAD_LIMIT or v["temp"] >= RobotLink.TEMP_LIMIT
            self._over_n[i] = self._over_n.get(i, 0) + 1 if over else 0
            if self._over_n[i] >= RobotLink.LOAD_N:
                raise RuntimeError(f"{SERVO_NAMES[i - 1]} 서보 과열·과부하로 멈춤 (온도 {v['temp']}°C, 부하 {v['load']:.0f}%)")

    def read_joints(self):
        raw = self._raw()
        return self.map.from_robot({f"{SERVO_NAMES[i - 1]}.pos": self.conv.deg(SERVO_NAMES[i - 1], raw[i]) for i in self.ids})

    def _goal(self, q):
        if self.sag is not None:
            q = np.array(q, float)
            q[:5] += np.clip(self.sag @ sag_features(q), -np.radians(6), np.radians(6))
        cmd, out = self.map.to_robot(q), {}
        for i in self.ids:
            n = SERVO_NAMES[i - 1]
            r = self.conv.raw(n, cmd[f"{n}.pos"])
            c = self.calib.get(n)
            if c and n != "wrist_roll":
                r = min(max(r, c["range_min"]), c["range_max"])
            out[i] = min(max(r, 0), 4095)
        return out

    def _integrate(self, q, base):
        """base(적분 없는 목표 raw) 에 적분 보정을 더한 목표. self._last_raw = 이 명령 직전에 읽은 엔코더"""
        if not self.ki:
            return base
        hold = os.environ.get("STS_I_PEN") == "hold" and getattr(self, "pen_seg", False)    # 펜이 화면을 누르는 구간: 면이 막아 생긴 오차를 쌓지 않음 (값은 유지)
        if not hold and self._prev is not None and np.degrees(np.abs(q[:5] - self._prev[0][:5])).max() < self.i_slow_deg:
            e = np.array([self._prev[1][i] - self._last_raw[i] for i in self.ids], float)
            if np.abs(e).max() < 4 * self.i_lim:                     # 막혔거나 크게 뒤처진 때는 쌓지 않음
                self.integ = np.clip(self.integ + self.ki * e, -self.i_lim, self.i_lim)
        self._prev = (q.copy(), base)
        out = {}
        for k, i in enumerate(self.ids):
            r, c = base[i] + int(round(self.integ[k])), self.calib.get(SERVO_NAMES[i - 1])
            if c and SERVO_NAMES[i - 1] != "wrist_roll":
                r = min(max(r, c["range_min"]), c["range_max"])
            out[i] = min(max(r, 0), 4095)
        return out

    def start_clock(self, t_now):
        self.t0 = _clock() - t_now
        self.t0_ns = time.perf_counter_ns() - int(t_now * 1e9)      # 기록용 같은 기준 (perf_counter: time.monotonic 은 윈도우에서 15.6 ms 단위라 명령 간격이 흔들림)

    def send_joints(self, q, t):
        q = np.asarray(q, float)
        self._n += 1
        self._phase = "pre_write"                      # 이 명령을 보내기 전에 읽는 값
        lag = np.degrees(np.abs(q[:5] - self.read_joints()[:5]))
        self._phase = "lag_wait"
        self._guard()
        if lag.max() > self.max_step_deg * 4:          # 서보가 명령을 못 따라옴 (전압이 낮아 힘이 모자라거나 걸림): 2초까지 따라오길 기다림
            end = _clock() + 2.0
            while lag.max() > self.max_step_deg * 2 and _clock() < end:
                time.sleep(0.05)
                lag = np.degrees(np.abs(q[:5] - self.read_joints()[:5]))
                self._guard()
            if lag.max() > self.max_step_deg * 4:
                j = int(lag.argmax())
                raise RuntimeError(f"{JOINT_NAMES[j]} 가 명령보다 {lag[j]:.1f}° 뒤처진 채 2초 동안 못 따라와서 멈춤 "
                                   f"(서보 전압이 낮아 힘이 모자라거나, 팔이 어딘가에 걸렸을 수 있어요)")
            self.start_clock(t)                        # 기다린 만큼 시간 기준을 다시 잡음
        if self.t0 is None:
            self.start_clock(t)
        delay = (self.t0 + t) - _clock()
        if delay > 0:
            time.sleep(delay)
        goal = self._integrate(q, self._goal(q))
        t_w0 = time.perf_counter_ns()
        self.bus.sync_write2(ADDR_GOAL, goal)
        if self.trace:
            self.trace.add("cmd", cmd=self._n, t_plan=float(t), t_sched=self.t0_ns + int(t * 1e9), t_w0=t_w0, t_w1=time.perf_counter_ns(),
                           delay_s=float(delay), q_deg=np.degrees(q[:5]).tolist(), goal=[goal[i] for i in self.ids], lag_deg=lag.tolist(), integ=self.integ.round(2).tolist())
        self._phase = "post_write"                     # 이어서 오는 읽기(LinkedBackend 가 부름)는 보낸 뒤 값

    def hold(self):
        self._phase = "hold"
        raw = self._raw()
        self.bus.sync_write2(ADDR_GOAL, raw)
        return self.read_joints()

    def extras(self):
        try:
            regs = self.bus.sync_read(self.ids, ADDR_PRESENT, LEN_PRESENT)
        except Exception:
            return []
        out = []
        for i, d in sorted(regs.items()):
            v = decode_present(d)
            out.append({"id": i, "name": SERVO_NAMES[i - 1], "load": v["load"], "temp": v["temp"], "volt": v["volt"]})
        return out

    def disconnect(self):
        try:
            if self.bus:
                for _ in range(2):
                    self.bus.torque_off_all()
            if self.ser and not isinstance(self.ser, FakeSerial):
                self.ser.close()
        except Exception:
            pass


def _clock():
    """명령 시계: 기본 perf_counter (윈도우 monotonic 은 15.6 ms 단위). STS_CLOCK=monotonic = 12-12 이전 (실물 A/B 용)"""
    return time.monotonic() if os.environ.get("STS_CLOCK") == "monotonic" else time.perf_counter()


def check_tablet_fullscreen(url="http://localhost:8770"):
    """태블릿 창(tablet_weld.html)이 전체화면이 아니면 멈춤. 펜 좌표 mm 변환·목표선 그리기가 '캔버스 = 화면 전체'를 가정해서,
    창 모드면 목표와 측정이 같이 밀림. 창이 안 열렸거나 서버가 꺼져 있으면 경고만. 끄기: 환경변수 TABLET_FS_CHECK=0"""
    if os.environ.get("TABLET_FS_CHECK", "1") == "0":
        return
    try:
        s = json.loads(urllib.request.urlopen(url + "/api/robot/state", timeout=0.5).read().decode())
    except Exception:
        print("[태블릿] 서버에 연결이 안 돼서 전체화면인지 확인 못 함")
        return
    scr = s.get("tablet_screen")
    if not s.get("tablet_alive") or scr is None:
        print("[태블릿] 태블릿 화면 창이 안 열렸거나 전체화면 신호가 없음 (창을 새로고침하면 보냄) · 확인 못 함")
        return
    if not scr.get("fs"):
        raise SystemExit(f"[태블릿] 화면이 전체화면이 아니에요 (창 {scr.get('w')}×{scr.get('h')}, 화면 {scr.get('sw')}×{scr.get('sh')}). "
                         "태블릿 창을 누르고 F 키로 전체화면을 만든 뒤 다시 실행하세요 (검사 끄기: TABLET_FS_CHECK=0)")
    print("[태블릿] 전체화면 확인")


def make_real_backend(port, robot_id="so101_pen", joint_map=None, driver="sts"):
    """--backend real 의 팔. driver: sts(기본, 서보 5개 직접) / lerobot(그리퍼까지 6개일 때 LeRobot)"""
    check_tablet_fullscreen()
    if driver == "lerobot":
        from so101_control.backends import LeRobotBackend
        return LeRobotBackend(port, robot_id, joint_map)
    return StsBackend(port, robot_id, joint_map)
