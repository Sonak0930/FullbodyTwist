"""팔을 움직이는 프로그램 쪽 (real_run · calibrate · residual · 수퍼바이저 real_arm): 실물 드라이버 StsBackend, 서버 연결 SimLink·EStop,
make_real_backend. 안전 기능(F4 정지·과열/과부하 감시·적분 보정·처짐 보정)이 여기 있다. backend/supervisor/nodes/control/robot/robot_link.py 에서 옮겨 옴 (내용 그대로).
"""
from __future__ import annotations
import glob, json, math, os, shutil, sys, threading, time, urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from so101_control.kinematics import Arm, JOINT_NAMES, HOME          # noqa: E402,F401
from so101_control.frames import Tablet                              # noqa: E402,F401
from so101_control.backends import JointMap                          # noqa: E402,F401
from sts_bus import *                                                 # noqa: E402,F401,F403
from sts_bus import _chk, _packet, _s16                               # noqa: E402,F401
from robot_fake import FakeArm, FakeSerial, FakeBackend               # noqa: E402,F401
from so101_control.backends import Backend                            # noqa: E402,F401
from robot_paths import calib                                         # noqa: E402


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
        was = False
        while self._run:
            down = bool(key(0x73) & 0x8000)                # 0x73 = VK_F4, 0x8000 = 지금 눌려 있음
            if down and not self.estop:
                self.estop, self.estop_msg = True, "F4 긴급 중단"
                if not was:                                # 누르는 순간만 알림 (누르고 있는 동안 복귀 감시가 다시 세우는 건 기록 안 함)
                    print("\n[긴급 중단] F4 → 팔을 멈춥니다", flush=True)
                    self.report_f4()
            was = down
            time.sleep(0.02)

    def report_f4(self, msg="F4 긴급 중단"):
        """F4 로 멈춘 것을 서버(8770)에 알림 → 대시보드 빨간 띠·기록에 남음. 서버 estop 은 세우지 않음 (복귀가 끊기지 않게).
        뒤 스레드로 보내서 정지를 늦추지 않음. 서버가 없으면 조용히 넘어감"""
        if not self.ok:
            return
        body = {"who": self.who, "msg": msg, "source": "F4"}
        threading.Thread(target=lambda: self._try_post("/api/robot/estop_note", body), daemon=True).start()

    def _try_post(self, path, body):
        try:
            return self._post(path, body, timeout=1.0)
        except Exception:
            return None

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
        self.sag = np.array(json.load(open(calib("sag.json")))["W"]) if os.path.exists(calib("sag.json")) else None
        self.max_step_deg, self.accel = max_step_deg, accel
        self.ser, self.bus, self.t0 = ser, None, None
        self.robot = None                     # (LeRobotBackend 와 모양 맞춤)
        self.ids = [1, 2, 3, 4, 5]
        self.keep_torque = False                              # True 면 끊을 때 힘을 풀지 않음 (복귀 중 다시 정지: 팔이 내려앉지 않게)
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
        from robot_link import RobotLink      # 한계값 원본은 RobotLink 하나 (robot_link 가 이 파일을 import 하므로 여기서 불러 순환을 피함)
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
            if self.bus and not self.keep_torque:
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
    b = StsBackend(port, robot_id, joint_map)
    b.keep_torque = os.environ.get("KEEP_TORQUE", "1") != "0"   # 스크립트가 끝나도 그 자세로 힘을 줌 (팔이 툭 떨어져 태블릿을 치지 않게). KEEP_TORQUE=0 이면 예전처럼 토크 끔
    return b


# ---------------------------------------------------------------- dot_center.py 에서 옮겨 옴 (내용 그대로)
class LinkedBackend:
    """보낸 관절 명령마다 시뮬레이터 서버에 현재 각도를 알려 줌 (3D 화면에 실물 자세 표시용)"""

    def __init__(self, inner, link):
        self.inner, self.link = inner, link
        self._servo_t = 0.0

    def __getattr__(self, k):
        return getattr(self.inner, k)

    def send_joints(self, q, t):
        self.inner.send_joints(q, t)        # (inner._phase 는 이 안에서 post_write 로 끝남 → 아래 읽기가 '보낸 뒤 값'으로 기록됨)
        body = {"q": [float(v) for v in self.inner.read_joints()[:5]], "target": [float(v) for v in q[:5]], "t": float(t)}
        fake = getattr(self.inner, "fake", None)
        if fake is not None:
            body["pen_fake"] = fake.pen_reading()
        now = time.monotonic()
        if now - self._servo_t >= 0.2:                       # 모터별 부하·온도·전압·전류: 5 Hz 로만 보냄 (서버가 이전 값을 유지) → 대시보드 모터 기록(DB)에 쌓임
            self._servo_t = now
            sv = self._servos()
            if sv:
                body["servos"] = sv
        self.link.push(**body)

    def _servos(self):
        """직전에 읽은 서보 레지스터(StsBackend._regs)를 robot_link 가 쓰는 servos 목록 모양으로 바꿈. 못 읽으면 빈 목록"""
        regs = getattr(self.inner, "_regs", None)
        if not regs:
            return []
        try:
            from sts_bus import decode_present, SERVO_NAMES as _N
            return [{"id": i, "name": _N[i - 1], **decode_present(regs[i])} for i in sorted(regs) if i <= len(_N)]
        except Exception:
            return []
