"""펜 홀더 흔들림 비교용: 같은 선을 정방향·역방향으로 두 번씩 긋고, 선 옆으로 벌어진 폭을 잼.
  방향 차이 = 긋는 방향에 따라 달라지는 몫 (펜 흔들림 + 관절 유격, 둘은 못 나눔) → 홀더를 바꿔 가며 비교
  반복 차이 = 같은 방향을 다시 그었을 때 (측정 바닥)
보정(잔차학습)은 끄고 그음. 홀더를 바꿔도 같은 선·같은 누름으로 재야 비교가 됨.

    python backend/supervisor/nodes/control/calibration/wobble_check.py --selftest
    python backend/supervisor/nodes/control/calibration/wobble_check.py --backend real --port COM4 --note "홀더 A"
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

LINES = [((80, 100), (220, 100)), ((110, 65), (110, 145)), ((200, 65), (200, 145))]


def profile(p0, p1, pts, margin=10.0, step=4.0):
    """선 p0→p1 을 따라 step mm 칸마다 옆으로 벗어난 거리의 중앙값 {칸: mm}. 양 끝 margin 은 뺌"""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    L = np.linalg.norm(p1 - p0)
    u = (p1 - p0) / L
    rel = np.asarray(pts, float).reshape(-1, 2) - p0
    s, e = rel @ u, rel @ np.array([-u[1], u[0]])
    ok = (s >= margin) & (s <= L - margin)
    k = (s[ok] // step).astype(int)
    return {int(i): float(np.median(e[ok][k == i])) for i in np.unique(k)}


def gap(a, b):
    """두 profile 의 (평균 차, RMS 차). 겹치는 칸이 5개 미만이면 None"""
    d = np.array([a[i] - b[i] for i in a.keys() & b.keys()])
    return None if len(d) < 5 else (float(d.mean()), float(np.sqrt(np.mean(d ** 2))))


def selftest():
    x = np.linspace(0, 100, 400)
    f = profile((0, 0), (100, 0), np.c_[x, np.full(400, 1.0)])
    b = profile((0, 0), (100, 0), np.c_[x[::-1], np.full(400, -0.5)])
    assert np.allclose(gap(f, b), (1.5, 1.5)) and np.allclose(gap(f, f), (0, 0))
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--press", type=float, default=3.0)
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--land-h", type=float, default=0.0, help="수평 접근 높이 mm (0 = 비스듬히 내려앉기)")
    ap.add_argument("--note", default="", help="어떤 홀더인지")
    ap.add_argument("--corrected", action="store_true", help="지금의 잔차학습 보정·3점 맞추기를 켠 채 그림")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()

    import robot_link as rl
    from residual import pen_rows
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    if a.corrected:
        import residual, register3
        model, reg = residual.load("residual.json"), register3.load("reg.json")
    path_for = (lambda s, e: residual.command_path([s, e], model, reg)) if a.corrected else (lambda s, e: [s, e])
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    lines = LINES if real else [((50, 100), (150, 100)), ((70, 65), (70, 145)), ((140, 65), (140, 145))]
    link = rl.SimLink(who="wobble_check").start()
    if a.backend == "real" and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음. 시뮬레이터_실행.bat 를 켜세요")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    out, seq = [], None
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.cfg.press_mm, ctrl.cfg.lead_mm, ctrl.cfg.land_h = a.press, 15.0, a.land_h
        ctrl.home()
        for i, (p0, p1) in enumerate(lines):
            prof = []
            for k, (s, e) in enumerate([(p0, p1), (p1, p0)] * 2):     # 정, 역, 정, 역
                link.push(calib={"t": time.time(), "paths": [[list(p0), list(p1)]], "phase": "흔들림 재기", "n": 12, "done": i * 4 + k})
                pts, stop = [], threading.Event()

                def watch():
                    nonlocal seq
                    while not stop.is_set():
                        r = pen.read()
                        if r:
                            more, seq = pen_rows(r, seq)
                            pts.extend((t[1], t[2]) for t in more if t[3] > 0)
                        time.sleep(0.02)

                th = threading.Thread(target=watch, daemon=True)
                th.start()
                ok = ctrl.execute(ctrl.plan_strokes([path_for(s, e)], speed=a.speed, t0=ctrl.t))
                time.sleep(0.2)
                stop.set(); th.join(1)
                if not ok:
                    raise SystemExit("정지 요청으로 중단")
                prof.append(profile(p0, p1, pts) if pts else {})
            dirs = [g for g in (gap(prof[0], prof[1]), gap(prof[2], prof[3])) if g]
            reps = [g for g in (gap(prof[0], prof[2]), gap(prof[1], prof[3])) if g]
            row = {"line": [p0, p1], "bins": [len(p) for p in prof],
                   "dir": float(np.mean([g[1] for g in dirs])) if dirs else None,
                   "rep": float(np.mean([g[1] for g in reps])) if reps else None}
            out.append(row)
            fmt = lambda v: "-" if v is None else f"{v:.2f} mm"
            print(f"  선 {i + 1} {p0}→{p1}: 방향 차이 {fmt(row['dir'])} · 반복 차이 {fmt(row['rep'])} · 닿은 칸 {row['bins']}")
        ctrl.home()
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐)
            ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()

    mean = lambda k: float(np.mean([r[k] for r in out if r[k] is not None])) if any(r[k] is not None for r in out) else None
    d, r = mean("dir"), mean("rep")
    if d is None:
        raise SystemExit("펜이 거의 안 닿아서 잴 수 없어요. --press 를 0.5 늘려 보세요.")
    print(f"\n평균: 방향 차이 {d:.2f} mm · 반복 차이 {'-' if r is None else f'{r:.2f} mm'}")
    if real:
        os.makedirs("runs_real", exist_ok=True)
        path = f"runs_real/wobble_{time.strftime('%m%d_%H%M')}.json"
        json.dump({"note": a.note, "press": a.press, "speed": a.speed, "dir": d, "rep": r, "lines": out}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path)


if __name__ == "__main__":
    main()
