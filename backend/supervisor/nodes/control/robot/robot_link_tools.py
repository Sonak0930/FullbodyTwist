"""RobotLink 의 보정·태블릿 화면 기능 (팔을 움직이는 핵심이 아닌 것): 태블릿 화면 설정·창 띄우기, 손 보정(teach),
캘리브레이션·3점 맞추기·잔차학습 프로그램 띄우기, 0점 보정. RobotLink 가 이 클래스를 물려받는다.
robot_link.py 의 RobotLink 에서 옮겨 옴 (내용 그대로).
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
from robot_paths import CALIBRATION, TABLET_CHROME                    # noqa: E402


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



class RobotLinkTools:
    """RobotLink 에 섞어 쓰는 보정·태블릿 화면 기능. self 의 상태(last, follow, estop, conv, tablet …)는 RobotLink 것"""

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
        prof = TABLET_CHROME   # 태블릿 창 전용 프로필 (펜 위치 보정 등이 여기 저장)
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
            sys.path.append(CALIBRATION) if CALIBRATION not in sys.path else None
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
        args = [sys.executable, os.path.join(CALIBRATION, "calibrate.py"), "--grid", str(grid), "--no-confirm",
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
        """control/calibration/<script>.py 를 띄움. {op:'status'} = 진행 중인지 + 결과 줄"""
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
        args = [sys.executable, "-u", os.path.join(CALIBRATION, script + ".py")] + ([] if fake else ["--backend", "real", "--port", self.port])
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
