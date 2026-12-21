"""펜 누르는 깊이 맞추기: 몇 군데에서 깊이를 0.5 mm 씩 늘려 가며 눌러 보고, 태블릿 필압이
'확실히 닿음' 범위에 처음 들어오는 깊이를 고릅니다. --save 를 주면 tablet_pose.json 의 press_mm 에 저장합니다.
real_run.py 는 이 값을 읽어 씁니다 (없으면 기본 1.5 mm).

    # 팔 없이 흐름 확인
    python backend/supervisor/nodes/control/calibration/press_check.py --backend fake
    # 실물 (calibrate.py 다음에. 시뮬레이터 서버를 켜 두고 태블릿에 tablet_weld.html 을 띄움)
    python backend/supervisor/nodes/control/calibration/press_check.py --backend real --port COM5

왜 필요한가: v4.1 펜은 슬리브 안에서 최대 5 mm 밀려 올라가는 스프링 구조라, 너무 얕으면 선이 끊기고
너무 깊으면 서보가 힘을 많이 써서(부하·발열) 경로가 흔들립니다. 태블릿 위치 오차도 여기서 흡수됩니다.

고르는 규칙
  - 점마다 깊이 d 에서 0.5 초 동안 필압 평균 p, 접촉 비율 c (필압 문턱 이상인 샘플 비율)
  - 합격 깊이 = 모든 점에서 c ≥ 0.95 이고 p ≥ --p-min (기본 0.25)
  - 고른 값 = 가장 얕은 합격 깊이 + 0.3 mm 여유 (최대 --max, 기본 3.5 mm)
  - 마지막으로 그 깊이로 40 mm 직선을 긋고 접촉 비율을 확인
실물 미확인: 필압 값 범위(Kamvas 드라이버·Windows Ink), 스프링 세기, 서보 처짐은 도착 후 확인해야 합니다.
"""
from __future__ import annotations
import argparse, json, os, sys, time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
from so101_control.controller import ArmController, Plan        # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402
from so101_control.backends import JointMap, LeRobotBackend      # noqa: E402
import robot_link as rl                                          # noqa: E402


class PenReader:
    def __init__(self, url=None, fake=None, th=0.05):
        self.url, self.fake, self.th = (url or "").rstrip("/"), fake, th

    def read(self):
        if self.fake is not None:
            return self.fake.pen_reading()
        import urllib.request
        try:
            s = json.loads(urllib.request.urlopen(self.url + "/api/robot/state", timeout=0.3).read().decode())
        except Exception:
            return None
        p = s.get("pen")
        return p if p and time.time() - p.get("ts", 0) < 0.3 else None

    def sample(self, dur=0.5):
        ps, n, t_end = [], 0, time.monotonic() + dur
        while time.monotonic() < t_end:
            r = self.read()
            n += 1
            ps.append(float(r.get("p", 0)) if r and r.get("state") == "down" else 0.0)
            time.sleep(0.02)
        a = np.array(ps)
        return {"p": round(float(a.mean()), 3), "contact": round(float((a >= self.th).mean()), 3), "n": n}


def move(ctrl, pts3, speed):
    p = Plan()
    p.add("press", True, ctrl._line(pts3, speed, ctrl.q, ctrl.t, outside=True))
    ctrl.execute(p)


def touch_height(ctrl, pen, bx, by, top):
    """(bx, by) 에서 펜이 처음 닿는 높이 (저장된 면 기준 mm) 와 그때 태블릿이 읽은 자리 (작업 mm). 2 mm 씩 내려 찾고, 2 mm 올라가 0.5 mm 씩 다시"""
    seen = []

    def down():
        if ctrl.halted:
            raise SystemExit(f"정지: {ctrl.halted}")
        time.sleep(0.15)
        r = pen.read() or {}
        ok = r.get("state") == "down" and r.get("p", 0) > 0
        if ok:
            seen.append((r["bx"], r["by"]))
        return ok

    def go(h0, h1, v):
        move(ctrl, [(bx, by, h0), (bx, by, h1)], v)

    pl = Plan(); pl.add("touch_air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, top, ctrl.q, outside=True), ctrl.t)); ctrl.execute(pl)
    if down():
        raise SystemExit(f"({bx:.0f},{by:.0f}) 에서 {top:.0f} mm 위인데도 닿아 있어요 → 시작 높이를 올리거나 펜·홀더 확인")
    h = top
    while not down():
        if h - 2 < -10:                 # 저장된 면보다 10 mm 아래까지 (안 닿으면 태블릿이 없거나 크게 어긋남)
            go(h, top, 20.0)
            raise SystemExit(f"({bx:.0f},{by:.0f}) 에서 −10 mm 까지 내려도 안 닿아요 (태블릿·펜 확인)")
        go(h, h - 2, 5.0); h -= 2
    go(h, h + 2, 10.0); h += 2
    while not down():
        go(h, h - 0.5, 5.0); h -= 0.5
    go(h, top, 20.0)
    return h, seen[-1]


def touch_line(ctrl, pen, path, p0, p1, top=15.0, shift=True):
    """touch-off: 보낼 경로(command_path, p0→p1 같은 간격)의 시작·중간·끝에서 처음 닿는 높이와 태블릿이 읽은 자리를 잼.
    높이는 세 점을 지나는 2차 곡선으로 경로 점마다 붙이고(x, y, h), shift 면 세 곳의 밀림+회전(태블릿이 놓인 자리)을 반대로 고침.
    돌려줌: (경로 [(x, y, h)], 기록, 세 곳 밀림 (읽은 자리 − 목표), 평균으로 옮긴 양)"""
    import register3
    P = np.asarray(path, float)
    s = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]; s /= s[-1]
    idx = [0, len(P) // 2, len(P) - 1]
    got = [touch_height(ctrl, pen, *P[i], top) for i in idx]
    hs = [g[0] for g in got]
    T = np.asarray(p0, float) + np.outer(np.linspace(0, 1, len(P)), np.subtract(p1, p0))
    miss = np.array([np.subtract(g[1], T[i]) for g, i in zip(got, idx)])
    moved = np.zeros(2)
    if shift:
        fit = register3.fit_rigid(T[idx], [g[1] for g in got])
        fix = np.array([register3.aim(fit, t) for t in T]) - T
        P, moved = P + fix, -fix.mean(0)
    hz = np.polyval(np.polyfit(s[idx], hs, 2), s)
    touched = [{"at": P[i].round(2).tolist(), "h": h, "read": list(g[1]), "miss": miss[k].round(2).tolist()} for k, (i, h, g) in enumerate(zip(idx, hs, got))]
    return [(x, y, h) for (x, y), h in zip(P, hz)], touched, miss, moved


CAL_POINTS = [(50, 40), (250, 40), (50, 165), (250, 165), (150, 100)]   # 네 모서리 + 가운데 (태블릿이 1~2 cm 밀려도 팔이 닿음, 12-10 확인)
CAL_FILE = "touch_cal.json"


def _hfeat(x, y):
    """높이 모델 항: 평면 + 가운데가 낮은 그릇 (12-10 높이 측정에서 가운데가 4 mm 낮았음)"""
    return np.array([1.0, x - 150, y - 100, ((x - 150) ** 2 + (y - 100) ** 2) / 1e4])


def touch_area(ctrl, pen, top=15.0, pts=CAL_POINTS, path=None):
    """작업을 시작할 때 한 번: 다섯 곳에서 처음 닿는 높이와 태블릿이 읽은 자리를 재서 높이 곡면 + 밀림·회전을 구함.
    path 를 주면 저장 (line_check 가 다음 실행에서 다시 씀). 다섯 곳 → 높이 항 4개라 1개가 남아 맞음을 확인할 수 있음"""
    import register3
    got = [touch_height(ctrl, pen, x, y, top) for x, y in pts]
    hs = np.array([g[0] for g in got])
    A = np.array([_hfeat(x, y) for x, y in pts])
    hz = np.linalg.lstsq(A, hs, rcond=None)[0]
    fit = register3.fit_rigid(pts, [g[1] for g in got])
    pred = np.array([register3.predict(fit, q) for q in pts])
    cal = {"time": time.strftime("%Y-%m-%d %H:%M:%S"), "h": hz.tolist(), "fit": fit,
           "points": [{"at": list(q), "h": g[0], "read": list(g[1])} for q, g in zip(pts, got)],
           "h_res_max": round(float(np.abs(A @ hz - hs).max()), 2),
           "xy_res_max": round(float(np.linalg.norm(pred - [g[1] for g in got], axis=1).max()), 2)}
    if path:
        json.dump(cal, open(path, "w", encoding="utf-8"), indent=1)
    return cal


def apply_cal(cal, path, p0, p1):
    """touch_area 결과로 보낼 경로(command_path, p0→p1 같은 간격)를 고침: 밀림·회전을 반대로 + 점마다 높이 (x, y, h)"""
    import register3
    P = np.asarray(path, float)
    T = np.asarray(p0, float) + np.outer(np.linspace(0, 1, len(P)), np.subtract(p1, p0))
    P = P + np.array([register3.aim(cal["fit"], t) for t in T]) - T
    return [(x, y, float(_hfeat(x, y) @ cal["h"])) for x, y in P]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--id", default="so101_pen")
    ap.add_argument("--driver", default="sts", choices=["sts", "lerobot"])
    ap.add_argument("--map", default="joint_map.json")
    ap.add_argument("--sim-url", default="http://localhost:8770")
    ap.add_argument("--depths", default="0.5,1,1.5,2,2.5,3,3.5")
    ap.add_argument("--p-min", type=float, default=0.25, help="확실히 닿았다고 볼 필압 평균")
    ap.add_argument("--max", type=float, default=3.5)
    ap.add_argument("--points", default="150,100;60,50;240,150", help="눌러 볼 점 (작업 영역 mm)")
    ap.add_argument("--no-confirm", action="store_true")
    ap.add_argument("--out", default="runs_real")
    ap.add_argument("--save", action="store_true", help="고른 깊이를 tablet_pose.json press_mm 에 저장 (없으면 보고서만)")
    a = ap.parse_args()

    jm = JointMap.load(a.map) if os.path.exists(a.map) else None
    tpath = os.path.join(os.path.dirname(os.path.abspath(a.map)), "tablet_pose.json")
    tp = json.load(open(tpath, encoding="utf-8")) if os.path.exists(tpath) else {}
    if not tp:
        print("[주의] tablet_pose.json 이 없어요. calibrate.py 를 먼저 하면 깊이가 덜 흔들려요.")
    if jm is None:
        print("[주의] joint_map.json 이 없어요. hw_check.py · calibrate.py 를 먼저 하세요.")
    link = rl.SimLink(a.sim_url, who="press_check").start()
    if a.backend == "real":
        if not a.port:
            raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM5)")
        backend, pen = rl.make_real_backend(a.port, a.id, jm, a.driver), PenReader(a.sim_url)
    else:
        backend = rl.FakeBackend(joint_map=jm)
        pen = PenReader(fake=backend.fake)
    backend.connect()
    ctrl = ArmController(backend=backend, tablet=Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp}))
    ctrl.interrupt = lambda: link.take_stop()
    depths = [float(v) for v in a.depths.split(",")]
    pts = [tuple(float(v) for v in p.split(",")) for p in a.points.split(";")]
    rows, chosen = [], None
    try:
        if a.backend == "real" and not a.no_confirm:
            input("펜을 끼우고 태블릿(tablet_weld.html, 전체 화면)을 띄웠는지 확인하세요. 서보 전원에 손을 두고 Enter ")
        print(ctrl.home())
        for d in depths:
            res = []
            for bx, by in pts:
                h = ctrl.cfg.hover_mm
                q_air = ctrl.solve(bx, by, ctrl.cfg.lift_mm, ctrl.q)
                pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, q_air, ctrl.t)); ctrl.execute(pl)
                move(ctrl, [(bx, by, ctrl.cfg.lift_mm), (bx, by, h), (bx, by, -d)], 8.0)
                if ctrl.halted:
                    raise rl.EStop(ctrl.halted)
                s = pen.sample()
                link.push(calib={"phase": "깊이", "depth": d, "at": [bx, by], **s})
                move(ctrl, [(bx, by, -d), (bx, by, ctrl.cfg.lift_mm)], 15.0)
                res.append({"at": [bx, by], **s})
                print(f"  깊이 {d:.1f} mm @ ({bx:.0f},{by:.0f}) → 필압 {s['p']:.2f} · 접촉 {s['contact']:.0%}")
            ok = all(r["contact"] >= 0.95 and r["p"] >= a.p_min for r in res)
            rows.append({"depth": d, "points": res, "ok": ok})
            if ok:
                chosen = min(a.max, d + 0.3)
                break
        line = None
        if chosen is not None:
            y = 100.0
            q_air = ctrl.solve(130, y, ctrl.cfg.lift_mm, ctrl.q)
            pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, q_air, ctrl.t)); ctrl.execute(pl)
            move(ctrl, [(130, y, ctrl.cfg.lift_mm), (130, y, -chosen)], 8.0)
            cs = []
            for x in np.linspace(130, 170, 41):
                move(ctrl, [(x - 1 if x > 130 else x, y, -chosen), (x, y, -chosen)], 20.0)
                r = pen.read()
                cs.append(bool(r and r.get("state") == "down" and r.get("p", 0) >= pen.th))
            move(ctrl, [(170, y, -chosen), (170, y, ctrl.cfg.lift_mm)], 15.0)
            line = round(float(np.mean(cs)), 3)
            print(f"  직선 40 mm 접촉 비율 {line:.0%}")
        print(ctrl.home())
    except rl.EStop as e:
        print(f"\n정지: {e}. 저장하지 않았어요.")
        chosen = None
    finally:
        backend.disconnect()
        link.close()
    os.makedirs(a.out, exist_ok=True)
    rep = {"format": "so101-press-v1", "time": time.strftime("%Y-%m-%d %H:%M:%S"), "backend": a.backend, "p_min": a.p_min,
           "rows": rows, "press_mm": chosen, "line_contact": line if chosen is not None else None}
    path = os.path.join(a.out, time.strftime("press_%m%d_%H%M%S.json"))
    json.dump(rep, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if chosen is None:
        print(f"\n{depths[-1]} mm 까지 눌러도 확실히 닿지 않았어요 (또는 정지). 태블릿 위치(calibrate.py)·펜 끼움을 확인하세요. 보고서: {path}")
        return
    if not a.save:      # press_mm 는 real_run·수퍼바이저가 바로 쓰는 값이라 점검만으로는 바꾸지 않음 (12-21: 점검이 2.0 → 1.3 으로 덮어씀)
        print(f"\n고른 깊이 {chosen:.1f} mm (지금 저장값 {tp.get('press_mm')} mm 그대로). 저장하려면 --save. 보고서: {path}")
        return
    tp["press_mm"] = round(chosen, 2)
    json.dump(tp, open(tpath, "w"), indent=1)
    print(f"\n누르는 깊이 {chosen:.1f} mm 를 {tpath} 에 저장했어요. 보고서: {path}")


if __name__ == "__main__":
    main()
