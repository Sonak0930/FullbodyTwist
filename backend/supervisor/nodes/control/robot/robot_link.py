"""실물 SO-101 ↔ 시뮬레이터 연결 (sim_server.py 가 씀).

    python frontend/dev_simulator/server/sim_server.py                  # 기본 --robot auto : USB 서보 어댑터를 2초마다 찾음
    python frontend/dev_simulator/server/sim_server.py --robot fake     # 팔 없이 흐름 확인: 가짜 STS3215 6개가 태블릿에 원을 그림
    python frontend/dev_simulator/server/sim_server.py --robot COM5     # 포트 고정
    python frontend/dev_simulator/server/sim_server.py --robot off      # 끔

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
     F4(윈도우): 이 서버가 포트를 쥐고 있을 때(대시보드 관절 따라 움직이기 포함)도 F4 를 감시해서 그 자리에 세움(토크 유지).
     포트를 넘긴 동안에는 그 프로그램의 F4 감시가 멈추고 여기 /api/robot/estop_note 로 알려 줌.
     모든 비상 정지(대시보드·F4)는 estop_log 에 남고(estop_log.jsonl 파일에도), /api/robot/estop_log 로 화면이 읽음.
     ※ 소프트웨어 정지입니다. 진짜 비상 정지는 서보 전원 플러그(12 V)를 뽑는 것. 손을 전원 가까이에 두세요.

실물 미확인: 레지스터 주소·부하 부호·LeRobot 각도 변환은 STS3215 문서와 LeRobot 코드 기준으로 작성, SO-101 도착 후 확인 필요.
"""
from __future__ import annotations
import glob, json, math, os, shutil, sys, threading, time, urllib.request, uuid
from datetime import datetime

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from so101_control.kinematics import Arm, JOINT_NAMES, HOME          # noqa: E402,F401
from so101_control.frames import Tablet                              # noqa: E402,F401
from so101_control.backends import JointMap                          # noqa: E402,F401

# 아래층 모듈 (robot_link.py 에 있던 것을 나눔). 예전 `import robot_link as rl` 코드가 그대로 돌게 전부 다시 내보낸다
from sts_bus import *                                                 # noqa: E402,F401,F403
from sts_bus import _chk, _packet, _s16                               # noqa: E402,F401
from robot_fake import FakeArm, FakeSerial, FakeBackend               # noqa: E402,F401
from robot_drive import (EStop, SimLink, lerobot_extras, sag_features, StsBackend,  # noqa: E402,F401
                         _clock, check_tablet_fullscreen, make_real_backend)
from robot_link_tools import RobotLinkTools, _tablet_monitor          # noqa: E402,F401
from robot_paths import CALIB_DIR                                     # noqa: E402
from so101_control.backends import Backend                            # noqa: E402,F401


class RobotLink(RobotLinkTools):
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
        self.estop_log, self.estop_seq = [], 0      # 비상 정지 기록 (대시보드·F4·프로그램이 알린 F4). 화면·백엔드가 읽음
        self._f4_down = False         # F4 가 눌려 있던 상태 (누르는 순간만 잡음)
        self.f4_watch = False         # 이 서버의 F4 감시 스레드가 도는지 (estop_check.py 가 확인)
        self.stop_req = None          # 부드러운 정지 (움직이던 동작을 그 자리에서 멈추고 토크는 유지)
        self.tablet_mode = None       # real_run 이 태블릿에 알리는 '실제 접촉 반영' 모드 {run, scenario, t}
        # 시뮬레이터 관절 슬라이더 → 실물 (따라 움직이기). 버스 쓰기는 전부 _loop 스레드에서만 함
        self.follow, self.follow_req, self.follow_msg = False, None, ""
        self.goal_q, self.goal_t, self.cmd_raw = None, 0.0, None
        self.clamped = []             # 마지막 목표에서 보정 범위 끝에 잘린 관절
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
            if os.name == "nt" and os.environ.get("ROBOT_F4", "1") != "0":
                threading.Thread(target=self._f4_loop, daemon=True).start()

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
                # 다른 프로그램(real_run·점검 스크립트)이 토크를 켠 채 포트를 돌려주면 서보는 힘을 주고 있는데 화면은 '꺼짐'이었음 →
                # 토크가 다 켜져 있으면 지금 자세 그대로 '따라 움직이기'를 켜서 화면과 실물을 맞춘다
                torq = [bus.read(i, ADDR_TORQUE, 1) for i in ids]
                if self.calib_file and not self.estop and len(ids) >= len(JOINT_NAMES) and all(t and t[0] == 1 for t in torq):
                    self.follow_req = "on"
                else:
                    self.follow_msg = "따라 움직이기 꺼짐 (서보 토크 꺼짐)"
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
        cmd, out, cut = self.conv.map.to_robot(q), {}, []
        for sid in self.ids:
            n = SERVO_NAMES[sid - 1]
            if n not in JOINT_NAMES:
                continue
            r0 = r = self.conv.raw(n, cmd[f"{n}.pos"])
            c = (self.conv.calib or {}).get(n)
            if c and n != "wrist_roll":
                r = min(max(r, c["range_min"] + 10), c["range_max"] - 10)      # 끝 범위에서 10칸 안쪽
            out[sid] = min(max(r, 0), 4095)
            if abs(out[sid] - r0) > 1:
                cut.append(n)
        self.clamped = cut                                                    # goal_set 이 응답에 알림 (범위 끝에서 잘린 관절)
        return out

    def _follow_step(self, regs):
        req, self.follow_req = self.follow_req, None
        if self.follow and self.estop and self.estop_msg.startswith("F4") and req != "off":
            ids = [i for i in (self.cmd_raw or {}) if i in regs]
            if ids:                                                       # F4: 지금 자리를 목표로 → 그 자리에 섬 (토크 유지, 팔이 안 떨어짐)
                self.bus.sync_write2(ADDR_GOAL, {i: decode_present(regs[i])["raw"] for i in ids})
            else:
                for _ in range(2):
                    self.bus.torque_off_all()
            self.follow, self.goal_q, self.cmd_raw, self._v = False, None, None, {}
            self.follow_msg = "F4 긴급 중단: 그 자리에 멈췄어요 (토크 유지). '정지 해제' 후 다시 켜세요"
            return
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
        while time.monotonic() < end and (self.follow_req == "on" or not self.follow_msg):   # 요청을 꺼낸 뒤 토크를 켜는 중일 수 있어 결과 문구가 생길 때까지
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
        self._goal_raw(q)
        if self.clamped:                                  # 보정 범위 끝에서 잘려 목표까지 못 감 (예전엔 ok 만 줘서 안 움직여도 몰랐음)
            return {"ok": True, "follow": True, "clamped": self.clamped}
        return {"ok": True, "follow": True}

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

    # --- 비상 정지 기록 · F4
    LOG_FILE = os.path.join(CALIB_DIR, "estop_log.jsonl")      # 보정 데이터 폴더(control/calib_data)에 한 줄씩 남김

    def note_estop(self, source, msg, who=None, event_id=None, active=True):
        """비상 정지(또는 해제)를 기록. 같은 event_id 는 한 번만 (대시보드가 직접·백엔드 거쳐 두 번 보냄). 돌려주는 값 = 기록 한 줄"""
        with self.lock:
            if event_id:
                for e in self.estop_log:
                    if e["id"] == event_id:
                        return e
            self.estop_seq += 1
            e = {"seq": self.estop_seq, "id": event_id or uuid.uuid4().hex, "t": datetime.now().isoformat(timespec="milliseconds"),
                 "active": bool(active), "source": source, "who": who or self.released_by, "msg": msg}
            self.estop_log = (self.estop_log + [e])[-50:]
        try:
            with open(self.LOG_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
        except OSError:
            pass
        print(f"[비상 정지] {e['t']} {source} · {msg}" + (f" · {e['who']}" if e["who"] else ""), flush=True)
        return e

    def f4_pressed(self):
        """F4 를 누른 순간. 포트를 넘긴 동안은 그 프로그램이 직접 멈추고 estop_note 로 알려 주므로 여기선 안 함
        (서버 estop 을 세우면 그 프로그램의 '펜 들고 복귀'가 바로 끊김)"""
        if self.released_by or self.estop:
            return None
        self.estop, self.estop_msg = True, "F4 긴급 중단"
        if self.fake and not self.follow:
            self.fake.goal_enc = self.fake.q_enc().copy()
        return self.note_estop("F4", "F4 긴급 중단")

    def _f4_poll(self, down):
        """F4 키 상태 한 번 확인 (눌림이 새로 시작될 때만 정지)"""
        hit = down and not self._f4_down
        self._f4_down = down
        return self.f4_pressed() if hit else None

    def _f4_loop(self):
        import ctypes
        key = ctypes.windll.user32.GetAsyncKeyState
        print("[긴급 중단] 로봇 연결 서버도 F4 를 감시해요 (대시보드에서 관절을 움직이는 중에도 F4 로 멈춤)")
        self.f4_watch = True
        while True:
            try:
                self._f4_poll(bool(key(0x73) & 0x8000))       # 0x73 = VK_F4
            except Exception as e:
                print(f"[긴급 중단] F4 감시 오류: {e}", flush=True)
            time.sleep(0.02)

    def estop_note(self, body=None):
        """팔을 움직이는 프로그램이 스스로 멈췄다고 알림 (F4). 서버 estop 은 세우지 않음 (그 프로그램의 복귀가 끊기지 않게)"""
        body = body or {}
        e = self.note_estop(body.get("source") or "F4", body.get("msg") or "F4 긴급 중단", who=body.get("who"), event_id=body.get("id"))
        return {"ok": True, "event": e}

    def estop_log_get(self, body=None):
        with self.lock:
            return {"ok": True, "estop": self.estop, "estop_msg": self.estop_msg, "seq": self.estop_seq, "f4_watch": self.f4_watch,
                    "events": list(self.estop_log)}

    def f4_sim(self, body=None):
        """F4 를 누른 것과 같은 처리 (키보드가 없는 가짜 팔 시험용. 실물에서는 estop_check.py 가 진짜 키 입력을 씀)"""
        e = self._f4_poll(True)
        self._f4_poll(False)
        return {"ok": True, "event": e}

    def do_estop(self, body=None):
        body = body or {}
        src = body.get("source") or "simulator"
        self.estop = True
        self.estop_msg = body.get("msg") or ("대시보드 비상 정지" if src == "dashboard" else "시뮬레이터에서 비상 정지")
        ev = self.note_estop(src, self.estop_msg, event_id=body.get("id"))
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
        return {"ok": True, "done": done, "event": ev, "note": "소프트웨어 정지입니다. 확실히 멈추려면 서보 전원 플러그를 뽑으세요."}

    def clear_estop(self, body=None):
        body = body or {}
        if self.estop:
            self.note_estop(body.get("source") or "simulator", "비상 정지 해제", event_id=body.get("id"), active=False)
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
                    "estop_seq": self.estop_seq, "estop_last": self.estop_log[-1] if self.estop_log else None,
                    "stop": self.stop_req, "tablet_mode": self.tablet_mode,
                    "follow": self.follow, "follow_msg": self.follow_msg,
                    "external": self.released_by, "calib_file": bool(self.calib_file), "joint_map": os.path.exists(self.map_path),
                    "joints": JOINT_NAMES, "last": last, "pen": pen, "pen_gap_mm": gap, "pen_err": pen_err,
                    "hold": self.hold, "load_peak": {k: round(v, 1) for k, v in self.load_peak.items()}, "calib": self.calib, "tab_set": self.tab_settings()["tab_set"], "tablet_alive": time.time() - getattr(self, "tab_seen", 0) < 5, "tablet_screen": getattr(self, "tab_screen", None), "teach": ({"n": len(self.teach["samples"]), "result": self.teach["result"], "mark": self.teach.get("mark", 0)} if self.teach else None),
                    "tablet": {"tilt": self.tablet.tilt, "dist": self.tablet.dist, "side": self.tablet.side}}

    def api(self, path, method, body):
        if path == "/api/robot/state":
            return self.state()
        if path == "/api/robot/estop_log":
            return self.estop_log_get()
        if path == "/api/robot/firstrun":
            import firstrun                     # 같은 폴더 (control/robot)
            return firstrun.status(self)
        if method != "POST":
            return None
        return {"/api/robot/pen": self.pen_post, "/api/robot/release": lambda b: self.release(b.get("who")),
                "/api/robot/resume": lambda b: self.resume(), "/api/robot/push": self.push,
                "/api/robot/estop": self.do_estop, "/api/robot/estop_clear": self.clear_estop, "/api/robot/estop_note": self.estop_note, "/api/robot/f4_sim": self.f4_sim,
                "/api/robot/stop": self.do_stop, "/api/robot/stop_clear": self.clear_stop, "/api/robot/tablet_mode": self.set_tablet_mode,
                "/api/robot/follow": self.follow_set, "/api/robot/goal": self.goal_set, "/api/robot/zero_here": self.zero_here, "/api/robot/calibrate": self.calib_start, "/api/robot/register3": self.reg3, "/api/robot/learn": self.learn, "/api/robot/teach": self.teach_op,
                "/api/robot/tab_set": self.tab_settings, "/api/robot/tablet_alive": self.tablet_alive, "/api/robot/tablet_open": self.tablet_open,
                "/api/robot/reload": lambda b: (self._reload_conv(), {"ok": True})[1]}.get(path, lambda b: None)(body)
