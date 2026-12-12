"""펜 높이 맞추기: 9곳에서 위에서부터 0.5 mm 씩 내려, 처음 닿는 높이와 필압이 --p 가 되는 높이를 잰다.
누름 --press(기본 2.5) 일 때 필압이 --p 가 되도록 높이 보정 곡면 z 를 tablet_pose.json 에 저장.
홀더·펜을 다시 끼웠으면 다시 실행.

    python llm_check/height_check.py --selftest
    python llm_check/height_check.py --backend real --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]

POINTS = [(x, y) for y in (55, 100, 150) for x in (70, 150, 230)]
WIDE = [(x, y) for y in (30, 80, 130, 180) for x in (20, 85, 150, 215, 280)]       # 작업 영역 거의 전체 (20곳)


def fit(pts, h):
    from so101_control.frames import surface
    A = np.array([surface(x, y) for x, y in pts])
    z = np.linalg.lstsq(A, h, rcond=None)[0]
    return z, np.asarray(h) - A @ z


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--p", type=float, default=0.2)
    ap.add_argument("--press", type=float, default=2.5)
    ap.add_argument("--verify", action="store_true", help="저장한 보정을 켠 채, 잰 점 사이에서 필압 확인")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--wide", action="store_true", help="작업 영역 거의 전체 20곳에서 잼")
    a = ap.parse_args()
    if a.selftest:
        want = [1, 0.01, -0.02, 0.0005, 0.0002]
        f = lambda x, y: float(np.dot(want, [1, x - 150, y - 100, (x - 150) ** 2, (y - 100) ** 2]))
        z, res = fit(POINTS, [f(*p) for p in POINTS])
        assert np.allclose(z, want) and np.abs(res).max() < 1e-9
        return print("selftest ok")

    import robot_link as rl
    from so101_control.controller import ArmController, Plan
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader, move
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    link = rl.SimLink(who="height_check").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    rows = []
    try:
        # 잴 때는 지난 보정을 빼고(z 없음) 잰다
        ctrl = ArmController(backend=backend, tablet=Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "pen") if k in tp}))
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.home()
        if a.verify:
            ctrl.tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
            got = []
            for bx, by in [(x, y) for y in (75, 125) for x in (90, 130, 170, 210)]:
                pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, 20.0, ctrl.q), ctrl.t)); ctrl.execute(pl)
                move(ctrl, [(bx, by, 20.0), (bx, by, 5.0), (bx, by, -a.press)], 8.0)
                if ctrl.halted:
                    raise SystemExit(f"정지: {ctrl.halted}")
                time.sleep(0.3)
                r = pen.read() or {}
                got.append([bx, by, r.get("p", 0) if r.get("state") == "down" else 0])
                print(f"  ({bx},{by}) 필압 {r.get('p', 0) if r.get('state') == 'down' else 0:.2f}")
                move(ctrl, [(bx, by, -a.press), (bx, by, 20.0)], 20.0)
            if real:
                json.dump({"rows": got}, open(time.strftime("runs_real/heightv_%m%d_%H%M.json"), "w"))
            return ctrl.home()
        for bx, by in (WIDE if a.wide else POINTS):
            top = 26.0 if a.wide else 20.0          # 12-10: 펜이 14 mm 위에서도 닿아서 기본도 20 부터
            pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, 34.0 if a.wide else 28.0, ctrl.q), ctrl.t)); ctrl.execute(pl)
            move(ctrl, [(bx, by, 34.0 if a.wide else 28.0), (bx, by, top)], 20.0)
            first = at_p = tilt = None
            h = top
            while h >= -6.0:
                if ctrl.halted:
                    raise SystemExit(f"정지: {ctrl.halted}")
                time.sleep(0.15)
                r = pen.read() or {}
                p = r.get("p", 0) if r.get("state") == "down" else 0.0
                if p > 0 and first is None:
                    first = h
                if p >= a.p:
                    at_p, tilt = h, [r.get("tx"), r.get("ty")]
                    break
                move(ctrl, [(bx, by, h), (bx, by, h - 0.5)], 5.0)
                h -= 0.5
            move(ctrl, [(bx, by, h), (bx, by, 34.0 if a.wide else 28.0)], 20.0)
            rows.append({"at": [bx, by], "first": first, "at_p": at_p, "tilt": tilt})
            print(f"  ({bx:3.0f},{by:3.0f}) 처음 닿음 {first} mm · 필압 {a.p} 높이 {at_p} mm · 기울기 {tilt}°")
            if first == top:
                raise SystemExit(f"{top:.0f} mm 위에서도 닿아 있어요 → 펜·홀더를 확인하세요")
        ctrl.home()
    finally:
        backend.disconnect()
        link.close()

    good = [r for r in rows if r["at_p"] is not None]
    if len(good) < 6:
        raise SystemExit("잰 곳이 6곳 미만 → 저장하지 않음")
    z, res = fit([r["at"] for r in good], [r["at_p"] + a.press for r in good])
    print("보정 곡면:", np.round(z, 5).tolist(), f"· 곡면에서 벗어남 최대 {np.abs(res).max():.2f} mm")
    if np.abs(res).max() > 1.5:
        raise SystemExit("곡면이 잰 값과 1.5 mm 넘게 달라요 → 저장하지 않음")
    if real:
        os.makedirs("runs_real", exist_ok=True)
        json.dump({"rows": rows, "z": z.tolist()}, open(time.strftime("runs_real/height_%m%d_%H%M.json"), "w"))
        json.dump({**tp, "z": [round(float(v), 7) for v in z]}, open("tablet_pose.json", "w"), indent=1)
        print("저장: tablet_pose.json 의 z")


if __name__ == "__main__":
    main()
