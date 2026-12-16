"""떠 있을 때 읽은 자리 → 닿은 자리가 얼마나, 얼마나 일정하게 바뀌는지 잼.
일정하면(반복 흔들림이 작으면) '떠 있을 때 맞추고 내려가기'가 통함.

    python backend/supervisor/nodes/control/calibration/hover_check.py --selftest
    python backend/supervisor/nodes/control/calibration/hover_check.py                                  # 가짜 팔
    python backend/supervisor/nodes/control/calibration/hover_check.py --backend real --port COM4       # runs_real/ 에 저장
    ... --lead 15     # 15 mm 앞에서 비스듬히 내려앉는 방식으로 (선 그을 때와 같음)
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]


def analyze(rows):
    """rows: [높이, 점 번호, 바뀐 x, 바뀐 y]. 높이마다 (개수, 평균 변화, 평균 빼고 남는 RMS, 같은 점 반복 RMS)"""
    out = {}
    for h in sorted({r[0] for r in rows}, reverse=True):
        sel = [r for r in rows if r[0] == h]
        d = np.array([r[2:4] for r in sel], float)
        rest = d - d.mean(0)
        within, dof = 0.0, 0
        for i in {r[1] for r in sel}:
            g = d[[r[1] == i for r in sel]]
            within += float(((g - g.mean(0)) ** 2).sum())
            dof += len(g) - 1
        out[h] = (len(d), d.mean(0), float(np.sqrt((rest ** 2).sum(1).mean())), float(np.sqrt(within / dof)) if dof else None)
    return out


def selftest():
    # 점마다 다른 변화(±1) + 같은 점 반복은 똑같음 → 반복 흔들림 0
    rows = [[5, i, 2 + (1 if i else -1), 0] for i in (0, 1) for _ in range(2)]
    n, mean, rest, rep = analyze(rows)[5]
    assert n == 4 and np.allclose(mean, (2, 0)) and np.isclose(rest, 1) and np.isclose(rep, 0)
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--heights", default="8,5,3", help="멈춰서 읽는 높이 mm")
    ap.add_argument("--repeat", type=int, default=2)
    ap.add_argument("--press", type=float, default=2.5)
    ap.add_argument("--lead", type=float, default=0.0)
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()

    import robot_link as rl
    from so101_control.controller import ArmController, Plan
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader, move
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    xs = (75, 150, 230) if real else (50, 100, 150)              # 가짜 팔은 오른쪽이 안 닿음
    points = [(float(x), float(y)) for y in (60, 145) for x in xs]
    link = rl.SimLink(who="hover_check").start()
    if a.backend == "real" and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음. 시뮬레이터_실행.bat 를 켜세요")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()

    def read(state):
        """멈춘 뒤 0.8초 동안 그 상태로 읽힌 자리의 중앙값. 절반도 안 읽히면 None"""
        time.sleep(0.5)
        got = []
        for _ in range(40):
            r = pen.read()
            if r and r.get("state") == state:
                got.append((r["bx"], r["by"]))
            time.sleep(0.02)
        return np.median(got, axis=0) if len(got) >= 20 else None

    rows, missed = [], {}
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.home()
        for rep in range(a.repeat):
            for h in [float(v) for v in a.heights.split(",")]:
                for i, (x, y) in enumerate(points):
                    link.push(calib={"t": time.time(), "grid": [list(p) for p in points], "cur": i, "phase": "떠서 재기", "n": len(points), "done": i})
                    sx, up = x - a.lead, ctrl.cfg.lift_mm
                    p = Plan()
                    p.add("travel", False, ctrl._joint_move(ctrl.q, ctrl.solve(sx, y, up, ctrl.q), ctrl.t))
                    ok = ctrl.execute(p)
                    if ok:
                        move(ctrl, [(sx, y, up), (sx, y, h)], ctrl.cfg.descend_speed)
                        hov = read("hover")
                        move(ctrl, [(sx, y, h), (x, y, -a.press)], ctrl.cfg.approach_speed)
                        dn = read("down")
                        move(ctrl, [(x, y, -a.press), (x, y, up)], ctrl.cfg.approach_speed * 2)
                    if not ok or ctrl.halted:
                        raise SystemExit("정지 요청으로 중단")
                    if hov is None or dn is None:
                        missed[h] = missed.get(h, 0) + 1
                        print(f"  높이 {h:.0f} · 점 {i + 1}: " + ("떠 있는 값이 안 읽힘" if hov is None else "눌렀는데 안 닿음"))
                        continue
                    d = dn - hov - (a.lead, 0)
                    rows.append([h, i, float(d[0]), float(d[1]), float(hov[0]), float(hov[1])])
                    print(f"  높이 {h:.0f} · 점 {i + 1} ({x:.0f},{y:.0f}): 닿으면서 x {d[0]:+.2f}, y {d[1]:+.2f} mm")
        ctrl.home()
    finally:
        backend.disconnect()
        link.close()

    if not rows:
        raise SystemExit("잰 값이 없어요")
    print("\n높이별 결과 (mm)")
    for h, (n, mean, rest, rp) in analyze(rows).items():
        print(f"  {h:.0f} mm: {n}번 · 평균 변화 x {mean[0]:+.2f}, y {mean[1]:+.2f} · 점마다 다른 몫 {rest:.2f} · "
              f"같은 점 반복 흔들림 {'-' if rp is None else f'{rp:.2f}'} · 실패 {missed.get(h, 0)}번")
    if real:
        os.makedirs("runs_real", exist_ok=True)
        path = f"runs_real/hover_check_{time.strftime('%m%d_%H%M')}.json"
        json.dump({"lead": a.lead, "press": a.press, "points": points, "rows": rows, "missed": missed}, open(path, "w", encoding="utf-8"))
        print("저장:", path)


if __name__ == "__main__":
    main()
