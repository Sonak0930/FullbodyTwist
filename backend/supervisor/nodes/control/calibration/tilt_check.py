"""펜 기울기 시험: 가운데 한 점에서 펜을 일부러 기울여 대고, 태블릿이 읽는 틸트를 본다.
x 방향(화면 좌우)·y 방향(앞뒤)으로 0 ±15 ±20 ±25°. '+' = 펜 윗부분이 x+ (또는 로봇에서 먼 쪽) 로 눕는 쪽.

    python backend/supervisor/nodes/control/calibration/tilt_check.py --plan                       # 팔이 만들 수 있는 각도만 계산 (안 움직임)
    python backend/supervisor/nodes/control/calibration/tilt_check.py --backend real --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

AT = (150.0, 100.0)
ANGLES = [("x", 0)]+ [(ax, s * a) for ax in ("x", "y") for s in (1, -1) for a in (15, 20, 25)]
HEIGHTS = (20.0, 14.0, 10.0, 8.0, 6.0, 4.0, 2.0, 0.5, -0.5, -1.5, -2.5, -3.5, -4.5, -5.5, -6.5, -7.5)


def direction(tablet, axis, deg):
    """펜이 가리키는 방향 (필름 쪽). deg 만큼 기울임"""
    n = tablet.normal
    e = tablet.work_to_robot(AT[0] + (axis == "x"), AT[1] + (axis == "y")) - tablet.work_to_robot(*AT)
    e = e - n * (e @ n)
    e /= np.linalg.norm(e)
    t = np.radians(deg)
    return -(np.cos(t) * n + np.sin(t) * e)


def solve_all(ctrl, axis, deg):
    """높이마다 관절 각도. 위치를 못 맞추면 None. got = 실제로 만들어지는 기울기 (°)"""
    d = direction(ctrl.tablet, axis, deg)
    q, qs = ctrl.q, []
    for h in HEIGHTS:
        r = ctrl.arm.ik(ctrl.tablet.work_to_robot(*AT, h), d, q)
        if r.pos_err_mm > 1.5 or not ctrl._clearance_ok(r.q):
            return None, None
        q = r.q
        qs.append((h, q))
    got = float(np.degrees(np.arccos(np.clip(ctrl.arm.fk(qs[-1][1])[1] @ -ctrl.tablet.normal, -1, 1))))
    return qs, got


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--plan", action="store_true")
    a = ap.parse_args()

    import robot_link as rl
    from so101_control.controller import ArmController, Plan
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    tp = json.load(open("tablet_pose.json"))
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    if a.plan:
        ctrl = ArmController(tablet=tablet)
        for axis, deg in ANGLES:
            qs, got = solve_all(ctrl, axis, deg)
            print(f"  {axis} {deg:+3d}° → " + ("못 만듦" if qs is None else f"실제 {got:.1f}°"))
        return

    real = a.backend == "real"
    link = rl.SimLink(who="tilt_check").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    rows = []
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()

        def go(q):
            pl = Plan()
            pl.add("tilt", False, ctrl._joint_move(ctrl.q, q, ctrl.t))
            if not ctrl.execute(pl):
                raise SystemExit(f"정지: {ctrl.halted}")

        ctrl.home()
        for axis, deg in ANGLES:
            qs, got = solve_all(ctrl, axis, deg)
            if qs is None:
                rows.append([axis, deg, "못 만듦", "-", "-"])
                continue
            read, p, used = None, 0.0, []
            for h, q in qs:
                go(q)
                used.append(q)
                time.sleep(0.2)
                r = pen.read() or {}
                p = r.get("p", 0) if r.get("state") == "down" else 0.0
                if p > 0:
                    read = [r.get("tx"), r.get("ty")]
                if p >= 0.2:                                  # 닿으면 더 누르지 않음
                    break
            for q in used[::-1][1:]:                          # 온 길로 올라감
                go(q)
            go(used[0])
            rows.append([axis, deg, round(got, 1), "-" if read is None else f"{read[0]}, {read[1]}", round(p, 2)])
            print(f"  {axis} {deg:+3d}° (팔 {got:.1f}°) → 태블릿 틸트 {rows[-1][3]} · 필압 {p:.2f}")
        ctrl.home()
    finally:
        backend.disconnect()
        link.close()
        if real and rows:
            os.makedirs("runs_real", exist_ok=True)
            path = time.strftime("runs_real/tilt_%m%d_%H%M.json")
            json.dump({"title": "펜 기울기", "cols": ["기울인 쪽", "시킨 각도 °", "계산상 팔 각도 °", "태블릿 틸트 x, y", "필압"], "rows": rows},
                      open(path, "w", encoding="utf-8"), ensure_ascii=False)
            print("저장:", path)


if __name__ == "__main__":
    main()
