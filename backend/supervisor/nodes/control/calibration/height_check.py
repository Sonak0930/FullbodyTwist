"""펜 높이 맞추기: 9곳에서 위에서부터 0.5 mm 씩 내려, 처음 닿는 높이와 필압이 --p 가 되는 높이를 잰다.
누름 --press(기본 2.5) 일 때 필압이 --p 가 되도록 높이 보정 곡면 z 를 tablet_pose.json 에 저장.
홀더·펜을 다시 끼웠으면 다시 실행.

    python backend/supervisor/nodes/control/calibration/height_check.py --selftest
    python backend/supervisor/nodes/control/calibration/height_check.py --backend real --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

POINTS = [(x, y) for y in (55, 100, 150) for x in (70, 150, 230)]
WIDE = [(x, y) for y in (30, 75, 120, 165) for x in (20, 85, 150, 215, 280)]       # 팔이 닿는 작업 영역 거의 전체 (20곳, 못 닿는 구석은 건너뜀). so101_control/frames.py 의 SURF_X·SURF_Y 와 같은 범위


def fit(pts, h):
    from so101_control.frames import surface
    A = np.array([surface(x, y) for x, y in pts])
    z = np.linalg.lstsq(A, h, rcond=None)[0]
    return z, np.asarray(h) - A @ z


def grid_from_rows(rows):
    """잰 점들 → 격자 {"x","y","h"}. 값 = 처음 닿은 높이. 못 잰 칸(팔이 안 닿는 구석 등)은 잰 점들로 맞춘 2차 곡면 값으로 채움"""
    xs, ys = sorted({r["at"][0] for r in rows}), sorted({r["at"][1] for r in rows})
    got = {tuple(r["at"]): r["first"] for r in rows if r["first"] is not None}
    if len(got) < 6:
        raise SystemExit("닿은 곳이 6곳 미만 → 저장하지 않음")
    z2, _ = fit(list(got), list(got.values()))
    from so101_control.frames import surface
    h = [[round(float(got.get((x, y), np.dot(z2, surface(x, y)))), 2) for x in xs] for y in ys]
    filled = len(xs) * len(ys) - len(got)
    spread = max(max(r) for r in h) - min(min(r) for r in h)
    if spread > 25:
        raise SystemExit(f"격자 높이 차이가 {spread:.1f} mm 로 너무 커요 → 저장하지 않음 (접촉 판정을 확인하세요)")
    return {"x": xs, "y": ys, "h": h}, f"격자 {len(xs)}×{len(ys)} · 잰 곳 {len(got)} · 곡면으로 채운 곳 {filled} · 높이 범위 {spread:.1f} mm"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--p", type=float, default=0.2)
    ap.add_argument("--press", type=float, default=2.5)
    ap.add_argument("--verify", action="store_true", help="저장한 보정을 켠 채, 잰 점 사이에서 필압 확인")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--wide", action="store_true", help="작업 영역 거의 전체 20곳에서 잼")
    ap.add_argument("--top", type=float, help="내려가기 시작하는 높이 mm (기본 20, --wide 는 26). 지그·홀더가 바뀌어 모델과 실제 높이가 크게 다르면 조정")
    ap.add_argument("--bottom", type=float, default=-6.0, help="여기까지 내려가도 안 닿으면 그 점은 포기 (mm)")
    ap.add_argument("--grid", action="store_true", help="2차 곡면 대신 잰 점 사이를 보간하는 격자로 저장 (--wide 와 함께). "
                    "기준은 '처음 닿은 높이' = 0 이라서, 다른 스크립트의 누름(press) 값이 곧 '처음 닿은 뒤 더 누르는 깊이'가 됨")
    a = ap.parse_args()
    if a.selftest:
        want = [1, 0.01, -0.02, 0.0005, 0.0002]
        f = lambda x, y: float(np.dot(want, [1, x - 150, y - 100, (x - 150) ** 2, (y - 100) ** 2]))
        z, res = fit(POINTS, [f(*p) for p in POINTS])
        assert np.allclose(z, want) and np.abs(res).max() < 1e-9
        from so101_control.frames import height_offset
        rows = [{"at": [x, y], "first": round(0.01 * x - 0.02 * y + (1.0 if (x, y) == (150, 75) else 0.0), 3)} for x, y in WIDE if (x, y) != (20, 165)]
        g, _ = grid_from_rows(rows)
        assert abs(height_offset(g, 150, 75) - rows[[r["at"] for r in rows].index([150, 75])]["first"]) < 0.01      # 잰 점은 그대로 지남
        assert abs(height_offset(g, 117.5, 75) - (height_offset(g, 85, 75) + height_offset(g, 150, 75)) / 2) < 0.01  # 사이는 직선 보간
        assert abs(height_offset(g, 0, 0) - height_offset(g, 20, 30)) < 1e-9                                          # 밖은 가장자리 값
        assert abs(height_offset(z, 150, 100) - 1.0) < 1e-9                                                           # 곡면 형식도 그대로
        return print("selftest ok")

    import robot_link as rl
    from so101_control.controller import ArmController, Plan, PlanError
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
    rows, ctrl = [], None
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
            top = a.top if a.top is not None else 26.0 if a.wide else 20.0     # 12-10: 펜이 14 mm 위에서도 닿아서 기본도 20 부터. 이동 높이 = top + 8
            try:
                q_air = ctrl.solve(bx, by, top + 8.0, ctrl.q)
            except PlanError as e:                       # 팔이 안 닿는 곳 (새 지그에서는 먼 쪽 구석) → 그 점만 건너뜀
                print(f"  ({bx:3.0f},{by:3.0f}) 건너뜀: {e}")
                continue
            pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, q_air, ctrl.t)); ctrl.execute(pl)
            move(ctrl, [(bx, by, top + 8.0), (bx, by, top)], 20.0)
            first = at_p = tilt = None
            h = top
            while h >= a.bottom:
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
                try:
                    move(ctrl, [(bx, by, h), (bx, by, h - 0.5)], 5.0)
                except PlanError:                        # 더 내리면 손목이 화면에 너무 가까움 → 이 점은 '안 닿음'으로 두고 올라감
                    break
                h -= 0.5
            move(ctrl, [(bx, by, h), (bx, by, top + 8.0)], 20.0)
            rows.append({"at": [bx, by], "first": first, "at_p": at_p, "tilt": tilt})
            print(f"  ({bx:3.0f},{by:3.0f}) 처음 닿음 {first} mm · 필압 {a.p} 높이 {at_p} mm · 기울기 {tilt}°")
            if first == top:
                raise SystemExit(f"{top:.0f} mm 위에서도 닿아 있어요 → 펜·홀더를 확인하세요")
        ctrl.home()
    finally:
        # 오류로 끝나도 먼저 기본 자세로 올림: disconnect 는 힘을 끄므로, 화면 근처에서 끄면 팔이 펜째 화면에 떨어짐 (2026-12-11 실제로 떨어짐).
        # 비상 정지(halted)면 home 이 스스로 거부하고 그 자리에 섬.
        try:
            ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()

    if a.grid:
        z, msg = grid_from_rows(rows)
        print(msg)
        if real:
            os.makedirs("runs_real", exist_ok=True)
            json.dump({"rows": rows, "z": z, "ref": "first touch"}, open(time.strftime("runs_real/height_grid_%m%d_%H%M.json"), "w"))
            json.dump({**tp, "z": z, "z_ref": "first touch", "z_time": time.strftime("%Y-%m-%d %H:%M")}, open("tablet_pose.json", "w"), indent=1)
            print("저장: tablet_pose.json 의 z (격자)")
        return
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
