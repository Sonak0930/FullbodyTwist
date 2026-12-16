"""높이 격자 확인 (저장 안 함): 지금 격자(z)를 켠 채 고른 점에서 0.5 mm 씩 내려 처음 닿는 높이를 잼.
격자가 맞으면 처음 닿음 ≈ 0 mm. 양수 = 표면이 격자보다 높음 (그 근처에서 접근 중 일찍 닿음).

    python backend/supervisor/nodes/control/calibration/height_probe.py --backend real --port COM4 --at 30,138 47,154 85,75
"""
import argparse, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--at", nargs="+", required=True, help="bx,by 여러 개")
    ap.add_argument("--top", type=float, default=6.0)
    ap.add_argument("--bottom", type=float, default=-4.0)
    a = ap.parse_args()
    import robot_link as rl
    from so101_control.controller import ArmController, Plan, PlanError
    from so101_control.frames import Tablet, height_offset
    from so101_control.backends import JointMap
    from press_check import PenReader, move
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    link = rl.SimLink(who="height_probe").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    rows, ctrl = [], None
    try:
        ctrl = ArmController(backend=backend, tablet=Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp}))
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.home()
        for s in a.at:
            bx, by = (float(v) for v in s.split(","))
            pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, a.top + 8.0, ctrl.q, outside=True), ctrl.t)); ctrl.execute(pl)
            move(ctrl, [(bx, by, a.top + 8.0), (bx, by, a.top)], 20.0)
            first, h = None, a.top
            while h >= a.bottom:
                if ctrl.halted:
                    raise SystemExit(f"정지: {ctrl.halted}")
                time.sleep(0.15)
                r = pen.read() or {}
                if r.get("state") == "down" and r.get("p", 0) > 0:
                    first = h
                    break
                try:
                    move(ctrl, [(bx, by, h), (bx, by, h - 0.5)], 5.0)
                except PlanError:            # 손목이 화면에 너무 가까움 → 더 못 내려감
                    print(f"  ({bx:5.1f},{by:5.1f}) {h} mm 아래로는 손목이 화면에 너무 가까워 못 내려감")
                    break
                h -= 0.5
            move(ctrl, [(bx, by, h), (bx, by, a.top + 8.0)], 20.0)
            g = height_offset(tp["z"], bx, by) if tp.get("z") else 0.0
            rows.append({"at": [bx, by], "first": first, "grid": round(float(g), 2)})
            print(f"  ({bx:5.1f},{by:5.1f}) 처음 닿음 {first} mm (격자 기준) · 격자값 {g:+.2f}")
        ctrl.home()
    finally:
        try:                    # 오류로 끝나도 먼저 기본 자세로: disconnect 는 힘을 꺼서 화면 근처면 팔이 떨어짐 (height_check 와 같음)
            if ctrl:
                ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()
    if real:
        os.makedirs("runs_real", exist_ok=True)
        json.dump({"rows": rows, "time": time.strftime("%Y-%m-%d %H:%M")}, open(time.strftime("runs_real/hprobe_%m%d_%H%M.json"), "w"))


if __name__ == "__main__":
    main()
