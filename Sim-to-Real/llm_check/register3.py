"""시작 전 3점 맞추기: 세 곳에 십자(가로·세로 왕복 20 mm)를 긋고, 태블릿이 읽은 자리로 '밀림 + 회전'을 구해 reg.json 에 저장.
이후 dot_center / line_check 는 목표를 그만큼 미리 틀어서 보냄. 태블릿이나 받침을 건드리면 다시 실행.
다시 실행하면 지난번과 비교해 줌: 세 점이 같은 모양으로 밀림/회전 = 태블릿·받침 이동, 점마다 제각각 = 로봇 쪽.

    python llm_check/register3.py --selftest
    python llm_check/register3.py                                  # 가짜 팔 → reg_fake.json
    python llm_check/register3.py --backend real --port COM4       # reg.json
"""
import argparse, json, os, sys, threading, time, shutil
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]

POINTS = [(60.0, 50.0), (240.0, 60.0), (150.0, 155.0)]


def fit_rigid(cmd, meas):
    """meas ≈ R(cmd − c) + m"""
    cmd, meas = np.asarray(cmd, float), np.asarray(meas, float)
    c, m = cmd.mean(0), meas.mean(0)
    a, b = cmd - c, meas - m
    th = np.arctan2((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum(), (a * b).sum())
    return {"c": c.tolist(), "m": m.tolist(), "theta": float(th)}


def _rot(th):
    return np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])


def predict(r, p):
    return _rot(r["theta"]) @ (np.asarray(p, float) - r["c"]) + r["m"]


def aim(r, target):
    """target 에 찍히게 하려면 어디로 보내야 하나"""
    return _rot(r["theta"]).T @ (np.asarray(target, float) - r["m"]) + r["c"]


def cross_center(hor, ver):
    """가로선에서는 y 만, 세로선에서는 x 만 씀. 선 방향 좌표는 닿고 떼며 머문 쪽으로 치우치기 때문"""
    return [float(np.median(np.asarray(ver)[:, 0])), float(np.median(np.asarray(hor)[:, 1]))]


def load(path):
    if not os.path.exists(path):
        return None
    r = json.load(open(path, encoding="utf-8"))
    print(f"[3점 맞추기] {path} 적용 ({r['time']}) · 태블릿·받침을 건드렸으면 register3.py 를 다시 실행하세요")
    return r


def selftest():
    true = {"c": [150, 88], "m": [153, 93], "theta": np.radians(1.5)}
    r = fit_rigid(POINTS, [predict(true, p) for p in POINTS])
    for t in ((10, 10), (200, 150)):
        assert np.linalg.norm(predict(true, aim(r, t)) - t) < 1e-6
    dwell = [(-10, 0.0)] * 30 + [(x, 0.0) for x in range(-10, 11)]          # 시작점에 오래 머문 십자
    got = cross_center(np.add(dwell, (50, 60)), np.add(np.asarray(dwell)[:, ::-1], (50, 60)))
    assert np.allclose(got, (50, 60)), got
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--press", type=float, default=2.5)
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()

    import robot_link as rl
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    real = a.backend == "real"
    path = "reg.json" if real else "reg_fake.json"
    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    link = rl.SimLink(who="register3").start()
    if a.backend == "real" and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음. 시뮬레이터_실행.bat 를 켜세요")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    meas = []
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.cfg.press_mm = a.press
        ctrl.home()
        for i, (x, y) in enumerate(POINTS):
            link.push(calib={"t": time.time(), "grid": [list(p) for p in POINTS], "cur": i, "phase": "3점 맞추기", "n": 3, "done": i})
            lines = []
            for dx, dy in ((10, 0), (0, 10)):
                got, stop = [], threading.Event()

                def watch():
                    while not stop.is_set():
                        r = pen.read()
                        if r and r.get("state") == "down":
                            got.append((r["bx"], r["by"]))
                        time.sleep(0.02)

                th = threading.Thread(target=watch, daemon=True)
                th.start()
                a_, b_ = (x - dx, y - dy), (x + dx, y + dy)
                ok = ctrl.execute(ctrl.plan_strokes([[a_, b_, a_]], t0=ctrl.t))      # 왕복: 방향에 따른 밀림은 상쇄
                stop.set(); th.join(1)
                if not ok:
                    raise SystemExit("정지 요청으로 중단 (안 닿았거나 덜 그린 점이 있어 저장하지 않음)")
                if len(got) < 10:
                    raise SystemExit(f"{i + 1}번 점({x:.0f},{y:.0f})에 펜이 거의 안 닿았어요. --press 를 0.5 늘려 다시 하세요.")
                lines.append(got)
            meas.append(cross_center(*lines))
            print(f"  {i + 1}/3 목표 ({x:.0f},{y:.0f}) → ({meas[-1][0]:.1f}, {meas[-1][1]:.1f})")
        ctrl.home()
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐). 비상 정지면 home 이 스스로 거부
            ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()

    r = fit_rigid(POINTS, meas)
    shift = np.subtract(r["m"], r["c"])
    left = [float(np.linalg.norm(predict(r, p) - m)) for p, m in zip(POINTS, meas)]
    print(f"밀림 x {shift[0]:+.1f}, y {shift[1]:+.1f} mm · 회전 {np.degrees(r['theta']):+.2f}° · 맞춘 뒤 남는 오차 {max(left):.1f} mm 이하")
    if np.linalg.norm(shift) > 20 or abs(np.degrees(r["theta"])) > 5:
        raise SystemExit("너무 크게 어긋나요 → 저장하지 않음. calibrate.py 부터 다시 하세요.")
    if os.path.exists(path):
        old = json.load(open(path, encoding="utf-8"))
        d = [np.subtract(m, o) for m, o in zip(meas, old["meas"])]
        move = fit_rigid(old["meas"], meas)
        odd = max(float(np.linalg.norm(predict(move, o) - m)) for o, m in zip(old["meas"], meas))
        print(f"지난번({old['time']}) 대비: 점별 이동 {', '.join(f'{np.linalg.norm(v):.1f}' for v in d)} mm · "
              f"회전 {np.degrees(move['theta']):+.2f}° · 한 덩어리 이동으로 설명 안 되는 몫 {odd:.1f} mm")
    json.dump({**r, "meas": meas, "press": a.press, "time": time.strftime("%Y-%m-%d %H:%M")}, open(path, "w", encoding="utf-8"))
    if a.backend == "real":
        os.makedirs("runs_real", exist_ok=True)
        shutil.copy(path, time.strftime("runs_real/reg_%m%d_%H%M.json"))
    print("저장:", path)


if __name__ == "__main__":
    main()
