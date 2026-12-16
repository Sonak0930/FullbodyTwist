"""펜 각도 실험: 펜을 수직 대신 조금 눕혀서 그었을 때 정확도·도달 범위가 달라지는지 본다.
기존 파일은 건드리지 않음. ArmController 를 상속해서 IK 에 주는 펜 방향만 기울임 (기본 = 수직 그대로).
'+' = 펜 윗부분이 로봇에서 먼 쪽(y) 또는 x+ 로 눕는 쪽 (tilt_check.py 와 같은 약속). 로봇 쪽으로 눕히기 = y 의 음수.

    python backend/supervisor/nodes/control/calibration/pen_tilt_check.py --plan                                  # 팔이 안 움직임: 조건마다 풀리는지·손목 여유
    python backend/supervisor/nodes/control/calibration/pen_tilt_check.py --selftest                              # 가짜 팔로 전체 흐름
    python backend/supervisor/nodes/control/calibration/pen_tilt_check.py lines --backend real --port COM4        # 실험 1: 수직 / y-10 / y-12 선 비교 (3바퀴)
    python backend/supervisor/nodes/control/calibration/pen_tilt_check.py edge  --backend real --port COM4        # 실험 2: y-12 로 먼 쪽 가장자리 (사람이 지켜볼 것)

실험 1: wobble_check 와 같은 선 3개를 정·역·정·역으로 긋고 방향 차이·반복 차이를 조건별로 비교. 조건을 번갈아 돌려 시간에 따른 변화가 섞이지 않게 함.
실험 2: 점마다 필름 위 20 mm 에서 --hold 초 멈춤 (손목이 화면에 닿을 듯하면 시뮬레이터 정지 버튼) → 조금씩 내려 닿으면 멈춤.
결과: runs_real/pentilt_lines_*.json, runs_real/pentilt_edge_*.json
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

from so101_control.controller import ArmController, Plan, PlanError      # noqa: E402
from so101_control.frames import Tablet                                  # noqa: E402
from so101_control.kinematics import HOME                                # noqa: E402
from wobble_check import LINES, profile, gap                             # noqa: E402

CONDS = [("y", 0.0), ("y", -10.0), ("y", -12.0)]
EDGE = [(150.0, 190.0), (30.0, 180.0), (270.0, 180.0)]
EDGE_H = (20.0, 14.0, 10.0, 7.0, 5.0, 4.0, 3.0, 2.0, 1.5, 1.0, 0.5, 0.0, -0.5, -1.0, -1.5)
CLEAR_MIN = 30.0     # 눕혔을 때 손목 관절 중심이 필름에서 떨어져야 하는 거리 (수직 기본 40). 12° 에서 계산값 30~35


class TiltController(ArmController):
    """펜을 axis 쪽으로 deg 만큼 눕힌 채 움직이는 제어기. deg = 0 이면 원래와 완전히 같음"""

    def set_tilt(self, axis="y", deg=0.0, clear=None):
        self.tilt_axis, self.tilt_deg = axis, float(deg)
        if clear is not None:
            self.cfg.min_clearance_mm = clear

    def direction(self):
        n = self.tablet.normal
        deg = getattr(self, "tilt_deg", 0.0)
        if not deg:
            return -n
        ax = getattr(self, "tilt_axis", "y")
        o = self.tablet.work_to_robot(150.0, 100.0)
        e = self.tablet.work_to_robot(150.0 + (ax == "x"), 100.0 + (ax == "y")) - o
        e = e - n * (e @ n)
        e /= np.linalg.norm(e)
        t = np.radians(deg)
        return -(np.cos(t) * n + np.sin(t) * e)

    zc = 0.0   # 눕힌 조건의 높이 보정 mm (수직 대비 첫 닿는 높이 차). 눕히면 관절 오차 때문에 펜끝 높이가 달라져서 누름이 달라짐

    def solve(self, bx, by, dz, q_start, outside=False):
        dz += self.zc
        if not getattr(self, "tilt_deg", 0.0):
            return super().solve(bx, by, dz, q_start, outside)
        if not outside and not self._in_work(bx, by):
            raise PlanError(f"작업 영역 밖: ({bx:.1f}, {by:.1f}) mm")
        r = self.arm.ik(self.tablet.work_to_robot(bx, by, dz), self.direction(), q_start)
        if not r.ok:
            raise PlanError(f"도달 불가(기울임 {self.tilt_axis}{self.tilt_deg:+.0f}°): ({bx:.1f}, {by:.1f}, 높이 {dz:.1f}) mm, 오차 {r.pos_err_mm:.1f} mm / {r.ang_err_deg:.1f}°")
        if not self._clearance_ok(r.q):
            raise PlanError(f"팔이 태블릿에 너무 가까움(기울임 {self.tilt_axis}{self.tilt_deg:+.0f}°, 여유 {self.clearance(r.q):.0f} mm): ({bx:.1f}, {by:.1f}) mm")
        return r.q

    def clearance(self, q):
        return min(self.tablet.robot_to_work(T[:3, 3] * 1000)[2] for T in self.arm.frames(q)[2:])


def load_tablet(real):
    tp = json.load(open("tablet_pose.json")) if (real or os.path.exists("tablet_pose.json")) else {}
    return Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})


def set_cfg(ctrl, a):
    ctrl.cfg.press_mm, ctrl.cfg.lead_mm, ctrl.cfg.land_h = a.press, 15.0, a.land_h


def clear_for(deg, a):
    return a.clear if deg else None


def plan_report(a):
    """팔을 움직이지 않고 조건별로 풀리는지 확인"""
    ctrl = TiltController(tablet=load_tablet(False))
    set_cfg(ctrl, a)
    base = ctrl.cfg.min_clearance_mm
    ok_all = True
    for ax, deg in CONDS:
        ctrl.cfg.min_clearance_mm = base
        ctrl.set_tilt(ax, deg, clear_for(deg, a))
        print(f"조건 {ax}{deg:+.0f}° (손목 여유 기준 {ctrl.cfg.min_clearance_mm:.0f} mm)")
        for p0, p1 in LINES:
            try:
                q = np.array(HOME, float)
                cl = []
                for s, e in ((p0, p1), (p1, p0)):
                    pl = ctrl.plan_strokes([[s, e]], speed=a.speed, q_start=q, t0=0.0)
                    for _, _, seg in pl.segments:
                        cl += [ctrl.clearance(qq) for _, qq in seg[::10]]
                    q = pl.segments[-1][2][-1][1]
                print(f"  선 {p0}→{p1}: 풀림 · 손목 여유 최소 {min(cl):.1f} mm")
            except PlanError as e:
                ok_all = False
                print(f"  선 {p0}→{p1}: 실패 · {e}")
    ctrl.cfg.min_clearance_mm = base
    ctrl.set_tilt("y", a.edge_deg, a.clear)
    print(f"먼 쪽 가장자리, y{a.edge_deg:+.0f}°")
    for bx, by in EDGE:
        try:
            q = np.array(HOME, float)
            cl = []
            for h in EDGE_H:
                q = ctrl.solve(bx, by, h, q, outside=True)
                cl.append(ctrl.clearance(q))
            print(f"  ({bx:.0f}, {by:.0f}): 풀림 · 손목 여유 {cl[0]:.1f} → {cl[-1]:.1f} mm")
        except PlanError as e:
            ok_all = False
            print(f"  ({bx:.0f}, {by:.0f}): 실패 · {e}")
    return ok_all


def draw_line(ctrl, link, pen, pen_rows, s, e, speed, state):
    pts, stop = [], threading.Event()

    def watch():
        while not stop.is_set():
            r = pen.read()
            if r:
                more, state["seq"] = pen_rows(r, state["seq"])
                pts.extend((t[1], t[2]) for t in more if t[3] > 0)
            time.sleep(0.02)

    th = threading.Thread(target=watch, daemon=True)
    th.start()
    try:
        ok = ctrl.execute(ctrl.plan_strokes([[s, e]], speed=speed, t0=ctrl.t))
        time.sleep(0.2)
    finally:
        stop.set(); th.join(1)
    if not ok:
        raise SystemExit(f"정지 요청으로 중단: {ctrl.halted}")
    return pts


def touch_offsets(a, ctrl, pen, lines):
    """조건·선마다 가운데 점에서 처음 닿는 높이를 재서, 수직과의 차이를 돌려줌 (같은 누름으로 비교하려고)"""
    from press_check import touch_height
    base, h = ctrl.cfg.min_clearance_mm, {}
    for ax, deg in CONDS:                                        # 첫 조건 = 수직 (기준)
        ctrl.cfg.min_clearance_mm = base
        ctrl.set_tilt(ax, deg, clear_for(deg, a))
        for i, (p0, p1) in enumerate(lines):
            h[(ax, deg), i] = touch_height(ctrl, pen, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, 15.0)[0]
        ctrl.set_tilt(ax, 0.0)
        ctrl.cfg.min_clearance_mm = base
    off = {(c, i): v - h[CONDS[0], i] for (c, i), v in h.items()}
    for (c, i), v in off.items():
        print(f"  닿는 높이 {c[0]}{c[1]:+.0f}° 선 {i + 1}: {h[c, i]:+.1f} mm (수직 대비 {v:+.1f})", flush=True)
    if max(abs(v) for v in off.values()) > a.max_off:
        raise SystemExit(f"닿는 높이가 수직과 {a.max_off:.0f} mm 넘게 달라요 → 확인 필요")
    return off


def run_lines(a, ctrl, link, pen, lines):
    from residual import pen_rows
    state, rows = {"seq": None}, []
    base = ctrl.cfg.min_clearance_mm
    total, done = a.rounds * len(CONDS) * len(lines) * 4, 0
    off = touch_offsets(a, ctrl, pen, lines)
    for rnd in range(a.rounds):
        order = CONDS if rnd % 2 == 0 else CONDS[::-1]          # 바퀴마다 순서를 뒤집어 시간 변화가 한 조건에 몰리지 않게
        for ax, deg in order:
            ctrl.cfg.min_clearance_mm = base
            ctrl.set_tilt(ax, deg, clear_for(deg, a))
            for i, (p0, p1) in enumerate(lines):
                prof, mid = [], []
                ctrl.zc = off[(ax, deg), i]
                for s, e in [(p0, p1), (p1, p0)] * 2:
                    link.push(calib={"t": time.time(), "paths": [[list(p0), list(p1)]], "phase": f"펜 각도 {ax}{deg:+.0f}°", "n": total, "done": done})
                    pts = draw_line(ctrl, link, pen, pen_rows, s, e, a.speed, state)
                    done += 1
                    prof.append(profile(p0, p1, pts) if pts else {})
                    mid.append(float(np.mean(list(prof[-1].values()))) if prof[-1] else None)
                dirs = [g for g in (gap(prof[0], prof[1]), gap(prof[2], prof[3])) if g]
                reps = [g for g in (gap(prof[0], prof[2]), gap(prof[1], prof[3])) if g]
                row = {"round": rnd + 1, "axis": ax, "deg": deg, "line": [p0, p1], "bins": [len(p) for p in prof],
                       "dir": float(np.mean([g[1] for g in dirs])) if dirs else None,
                       "rep": float(np.mean([g[1] for g in reps])) if reps else None, "zc": ctrl.zc,
                       "offset": [None if m is None else round(m, 3) for m in mid]}      # 선에서 옆으로 벗어난 평균 (정, 역, 정, 역)
                rows.append(row)
                f = lambda v: "-" if v is None else f"{v:.2f}"
                print(f"  {rnd + 1}바퀴 {ax}{deg:+.0f}° 선 {i + 1}: 방향 차이 {f(row['dir'])} · 반복 차이 {f(row['rep'])} mm · 닿은 칸 {row['bins']}", flush=True)
            ctrl.zc = 0.0
            ctrl.set_tilt(ax, 0.0)
            ctrl.cfg.min_clearance_mm = base
    return rows


def summarize(rows, lines):
    out = []
    for ax, deg in CONDS:
        R = [r for r in rows if (r["axis"], r["deg"]) == (ax, deg)]
        m = lambda k, sel=lambda r: True: (lambda v: None if not v else float(np.mean(v)))([r[k] for r in R if sel(r) and r[k] is not None])
        per = [m("dir", lambda r, L=L: [list(r["line"][0]), list(r["line"][1])] == [list(L[0]), list(L[1])]) for L in lines]
        sd = (lambda v: None if len(v) < 2 else float(np.std(v, ddof=1)))([r["dir"] for r in R if r["dir"] is not None])
        out.append({"axis": ax, "deg": deg, "dir": m("dir"), "dir_sd": sd, "rep": m("rep"), "dir_per_line": per, "n": len(R)})
    return out


def run_edge(a, ctrl, link, pen):
    rows = []
    ctrl.set_tilt("y", a.edge_deg, a.clear)

    def go(q):
        pl = Plan()
        pl.add("edge", False, ctrl._joint_move(ctrl.q, q, ctrl.t))
        if not ctrl.execute(pl):
            raise SystemExit(f"정지: {ctrl.halted}")

    for bx, by in EDGE:
        try:
            q, qs = ctrl.q, []
            for h in EDGE_H:
                q = ctrl.solve(bx, by, h, q, outside=True)
                qs.append((h, q))
        except PlanError as e:
            rows.append({"at": [bx, by], "ok": False, "why": str(e)})
            print(f"  ({bx:.0f}, {by:.0f}): 계획 실패 · {e}", flush=True)
            continue
        link.push(calib={"t": time.time(), "paths": [], "phase": f"먼 쪽 가장자리 ({bx:.0f}, {by:.0f}) · 손목이 닿을 듯하면 정지", "n": len(EDGE), "done": len(rows)})
        used, touch, p = [], None, 0.0
        for h, q in qs:
            go(q)
            used.append(q)
            if h == EDGE_H[0]:
                print(f"  ({bx:.0f}, {by:.0f}) 위 {h:.0f} mm 에서 {a.hold:.0f}초 멈춤 · 계산상 손목 여유 {ctrl.clearance(q):.0f} mm", flush=True)
                end = time.monotonic() + a.hold
                while time.monotonic() < end:
                    if link.take_stop():
                        ctrl.halt("사람이 정지")
                        raise SystemExit("정지 요청으로 중단")
                    time.sleep(0.05)
                continue
            time.sleep(0.25)
            r = pen.read() or {}
            p = float(r.get("p", 0)) if r.get("state") == "down" else 0.0
            if p >= 0.1:
                touch = {"h": h, "p": round(p, 2), "bx": r.get("bx", r.get("x")), "by": r.get("by", r.get("y")), "clear": round(ctrl.clearance(q), 1)}
                break
        for q in used[::-1][1:]:
            go(q)
        rows.append({"at": [bx, by], "ok": True, "touch": touch, "clear_end": round(ctrl.clearance(used[-1]), 1)})
        print(f"  ({bx:.0f}, {by:.0f}): " + ("안 닿음 (높이 -1.5 까지)" if touch is None else f"높이 {touch['h']} mm 에서 닿음 · 필압 {touch['p']} · 손목 여유 {touch['clear']} mm"), flush=True)
    ctrl.set_tilt("y", 0.0)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", nargs="?", default="lines", choices=["lines", "edge"])
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--press", type=float, default=1.0)
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--land-h", type=float, default=1.0)
    ap.add_argument("--rounds", type=int, default=3)
    ap.add_argument("--clear", type=float, default=CLEAR_MIN, help="눕힌 조건의 손목 여유 기준 mm")
    ap.add_argument("--max-off", type=float, default=4.0, help="눕힌 조건의 높이 보정 한도 mm")
    ap.add_argument("--edge-deg", type=float, default=-12.0)
    ap.add_argument("--hold", type=float, default=6.0, help="가장자리 점 위에서 멈춰 있는 시간 (눈으로 확인)")
    ap.add_argument("--note", default="")
    ap.add_argument("--plan", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.plan:
        raise SystemExit(0 if plan_report(a) else 1)
    if a.selftest:
        a.backend, a.rounds, a.hold, a.max_off = "fake", 1, 0.2, 8.0

    import robot_link as rl
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tablet = load_tablet(real) if real else Tablet()
    lines = LINES if real else [((50, 100), (150, 100)), ((70, 65), (70, 145)), ((140, 65), (140, 145))]
    link = rl.SimLink(who="pen_tilt_check").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend(speedup=20.0 if a.selftest else 1.0)
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    ctrl, res = None, {}
    try:
        ctrl = TiltController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        set_cfg(ctrl, a)
        ctrl.home()
        modes = ["lines", "edge"] if a.selftest else [a.mode]
        if "lines" in modes:
            rows = run_lines(a, ctrl, link, pen, lines)
            res["lines"] = {"rows": rows, "summary": summarize(rows, lines)}
            print("\n조건별 평균 (방향 차이 ± 실행 간 표준편차 · 반복 차이, mm)")
            for s in res["lines"]["summary"]:
                f = lambda v: "-" if v is None else f"{v:.2f}"
                print(f"  {s['axis']}{s['deg']:+.0f}°: {f(s['dir'])} ± {f(s['dir_sd'])} · {f(s['rep'])} · 선별 {[f(v) for v in s['dir_per_line']]}")
        if "edge" in modes and not real:
            ctrl.home()
        if "edge" in modes:
            res["edge"] = run_edge(a, ctrl, link, pen)
        ctrl.set_tilt("y", 0.0)
        ctrl.home()
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐)
            if ctrl is not None and not ctrl.halted:
                ctrl.zc = 0.0
                ctrl.set_tilt("y", 0.0)
                ctrl.home()
        except BaseException:
            pass
        backend.disconnect()
        link.close()
        if real and res:
            os.makedirs("runs_real", exist_ok=True)
            for k, v in res.items():
                path = f"runs_real/pentilt_{k}_{time.strftime('%m%d_%H%M')}.json"
                json.dump({"note": a.note, "press": a.press, "speed": a.speed, "land_h": a.land_h, "clear": a.clear, "result": v},
                          open(path, "w", encoding="utf-8"), ensure_ascii=False)
                print("저장:", path)
    if a.selftest:
        assert all(r["dir"] is not None for r in res["lines"]["rows"]), "선 측정 실패"
        print("selftest ok")


if __name__ == "__main__":
    main()
