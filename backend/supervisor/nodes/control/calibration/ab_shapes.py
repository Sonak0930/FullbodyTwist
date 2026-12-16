"""보정 모델 실물 비교: 같은 무작위 도형(고정 시드) 8개를 모델별로 번갈아 그려 '그려진 오차'를 비교. 학습 데이터는 건드리지 않음.

    python backend/supervisor/nodes/control/calibration/ab_shapes.py --backend real --port COM4 --models none,residual.json,residual_nn.json --reps 2
(3점 맞추기는 먼저 따로 실행)
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--models", default="none,residual.json,residual_nn.json")
    ap.add_argument("--reps", type=int, default=2)
    ap.add_argument("--shapes", type=int, default=8)
    ap.add_argument("--seed", type=int, default=777)
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--press", type=float, default=2.5, help="누름 mm (높이 지도가 '처음 닿은 높이' 기준이면 처음 닿은 뒤 더 누르는 깊이)")
    ap.add_argument("--land-h", type=float, default=0.0, help="수평 접근 높이 mm (0 = 비스듬히 내려앉기)")
    ap.add_argument("--note", default="", help="조건 메모 (결과 파일에 남김)")
    a = ap.parse_args()

    import robot_link as rl, register3, residual
    from so101_control.controller import ArmController, PlanError
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    reg = register3.load("reg.json" if real else "reg_fake.json")
    xr, yr = ((60, 240), (40, 165)) if real else ((30, 170), (40, 165))
    rng = np.random.default_rng(a.seed)
    shapes = []
    while len(shapes) < a.shapes:
        pts = residual.random_shape(rng, xr, yr)
        if len(pts) > 3 and not residual.is_dot(pts):      # 직선은 짧아 표본이 적음 → 다각형만. 점 작업(같은 점 3~5개)은 선분 길이가 0이라 뺌
            shapes.append(pts)
    models = {m: (None if m == "none" else residual.load(m if real else m.replace(".json", "_fake.json"))) for m in a.models.split(",")}
    order = [m for _ in range(a.reps) for m in models]

    link = rl.SimLink(who="ab_shapes").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    rows, seq = [], None
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.cfg.press_mm, ctrl.cfg.lead_mm, ctrl.cfg.land_h = a.press, 15.0, a.land_h
        ctrl.home()
        for rep_i, name in enumerate(order):
            model, per = models[name], []
            for k, pts in enumerate(shapes):
                plan = ctrl.plan_strokes([residual.command_path(pts, model, reg)], speed=a.speed, t0=ctrl.t)
                link.push(calib={"t": time.time(), "paths": [[list(p) for p in pts]], "phase": "모델 비교", "n": len(shapes), "done": k})
                got, stop = [], threading.Event()

                def watch():
                    while not stop.is_set():
                        r = pen.read()
                        if r and r.get("state") == "down":
                            got.append((r["bx"], r["by"]))
                        time.sleep(0.02)

                th = threading.Thread(target=watch, daemon=True)
                th.start()
                ok = ctrl.execute(plan)
                stop.set(); th.join(1)
                if not ok:
                    raise SystemExit("정지 요청으로 중단")
                _, err = residual.samples(pts, got, model, 0, a.speed) if got else ([], [])
                per.append(float(np.sqrt(np.mean(np.square(err)))) if err else None)
            ok_ = [v for v in per if v is not None]
            m = float(np.sqrt(np.mean(np.square(ok_)))) if ok_ else None
            rows.append([name, rep_i // len(models) + 1, None if m is None else round(m, 3), [None if v is None else round(v, 2) for v in per]])
            print(f"  {name:18s} {rep_i // len(models) + 1}회째: 오차 RMS {m:.3f} mm · 도형별 {[None if v is None else round(v, 2) for v in per]}")
        ctrl.home()
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐)
            ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()
    summ = {}
    for n, _, m, _ in rows:
        summ.setdefault(n, []).append(m)
    for n, v in summ.items():
        print(f"{n}: 평균 {np.mean(v):.3f} mm")
    if real:
        path = time.strftime("runs_real/ab_%m%d_%H%M%S.json")
        json.dump({"title": f"보정 모델 실물 비교 (같은 도형 {a.shapes}개) · 누름 {a.press} · 수평 접근 {a.land_h} mm", "cols": ["모델 파일", "회", "오차 RMS mm", "도형별"], "rows": rows,
                   "press": a.press, "land_h": a.land_h, "seed": a.seed, "note": a.note, "z_time": tp.get("z_time"),
                   "model": "none=보정 없음, 그 밖=모델 파일 (residual.json = 12-11~12 누름 2.5 로 배운 것)"}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path)


if __name__ == "__main__":
    main()
