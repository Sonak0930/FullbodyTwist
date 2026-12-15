"""STS3215 서보 버스 (가장 아래층): 패킷·레지스터 주소·읽기/쓰기·각도 변환·USB 포트 찾기.
팔을 움직이는 쪽(robot_drive.py)과 서버 쪽(robot_link.py)이 둘 다 이것을 쓴다. robot_link.py 에서 옮겨 옴 (내용 그대로).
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
