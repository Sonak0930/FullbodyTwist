"""점·선·면 작업 평가: 같은 과제를 보정 모델별로 그려서 오차와 감점(안 시킨 곳에 그림 · 시킨 곳을 못 그림)을 잼.

    python backend/supervisor/nodes/control/calibration/task_bench.py                                   # 가짜 팔로 흐름 확인
    python backend/supervisor/nodes/control/calibration/task_bench.py --backend real --port COM4 --models none,residual.json --reps 1
    python backend/supervisor/nodes/control/calibration/task_bench.py --list                                         # 항목 번호 보기 (팔 안 움직임)
    python backend/supervisor/nodes/control/calibration/task_bench.py --backend real --port COM4 --models residual.json --only 선 --item 3   # 하나만

  점: 같은 세 곳을 5번씩 연속으로 찍음 → 목표와 평균 위치 차이, 흩어짐(반복 정밀도), 못 찍은 횟수
  선: 두 점 사이 직선 5개 → 선에 수직인 어긋남 RMS, 안 시킨 곳 · 빠진 곳
  면: ㄹ자로 여러 크기(35×18 ~ 110×80 mm)·간격(3~8 mm)을 한 번에 채움 → 경로에서 어긋남 RMS, 안 시킨 곳 · 빠진 곳
  비용 = 어긋남(mm) + 5×안 시킨 곳 + 5×빠진 곳 (점은 어긋남 + 흩어짐 + 5×못 찍은 비율)   ← 작을수록 좋음
3점 맞추기는 먼저 따로 실행. 결과: runs_real/task_MMDD_HHMM.json (실험 기록에 자동으로 보임)
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

# 가짜 팔은 오른쪽이 안 닿아서 따로. 실물은 작업 범위 전체(x 60~240, y 40~165)에 크기도 12~110 mm 로 다양하게
DOTS = {"fake": [(70, 80), (100, 100), (130, 120)], "real": [(70, 55), (150, 100), (230, 150), (225, 60), (80, 150)]}
LINES = {"fake": [((60, 70), (120, 70)), ((70, 90), (70, 140)), ((90, 130), (150, 80)), ((100, 75), (160, 110)), ((140, 140), (100, 100))],
         "real": [((65, 60), (77, 60)), ((100, 150), (110, 142)), ((70, 90), (70, 150)), ((90, 130), (200, 70)), ((235, 55), (180, 110)),
                  ((120, 45), (230, 45)), ((150, 100), (215, 138)), ((90, 100), (130, 100))]}
FILLS = {"fake": [dict(x0=70, x1=130, y0=70, y1=110, gap=5.0)],
         "real": [dict(x0=70, x1=130, y0=70, y1=110, gap=5.0), dict(x0=180, x1=215, y0=100, y1=118, gap=3.0), dict(x0=100, x1=210, y0=60, y1=140, gap=8.0)]}
CELL, OUT = 2.0, 4.0           # 빠짐을 세는 칸(mm) · 이보다 멀리 그리면 '안 시킨 곳'
W = {"extra": 5.0, "missing": 5.0}


def zigzag(x0=70, x1=130, y0=70, y1=110, gap=5.0):
    ys = np.arange(y0, y1 + 1e-6, gap)
    pts = []
    for i, y in enumerate(ys):
        a, b = (x0, x1) if i % 2 == 0 else (x1, x0)
        pts += [(a, y), (b, y)]
    return [tuple(map(float, p)) for p in pts]


def score_path(path, meas):
    """path: 목표 꺾은선, meas: 닿은 점 [(x, y)] → 어긋남 RMS(mm), 안 시킨 곳(비율), 빠진 곳(비율)
    안 시킨 곳 = 경로에서 OUT mm 넘게 먼 곳에 닿은 1 mm 칸 수 ÷ 경로 길이. 빠진 곳 = 경로를 CELL mm 칸으로 나눴을 때 닿은 점이 하나도 없는 칸 비율"""
    segs = [(np.asarray(a, float), np.asarray(b, float)) for a, b in zip(path[:-1], path[1:])]
    lens = [float(np.linalg.norm(b - a)) for a, b in segs]
    L, off = sum(lens), np.cumsum([0] + lens)
    m = np.asarray(meas, float).reshape(-1, 2)
    n = max(1, int(L // CELL))
    dist, arc = [], []
    for p in m:
        best = None
        for i, (a, b) in enumerate(segs):
            u = (b - a) / lens[i]
            s = float(np.clip((p - a) @ u, 0, lens[i]))
            d = float(np.linalg.norm(p - (a + u * s)))
            if best is None or d < best[0]:
                best = (d, off[i] + s)
        dist.append(best[0]); arc.append(best[1])
    dist, arc = np.array(dist), np.array(arc)
    out = dist > OUT
    extra = len({(int(x // 1), int(y // 1)) for x, y in m[out]}) / L
    cells = {min(n - 1, int(s // CELL)) for s in arc[~out]}
    on = dist[~out]
    dev = float(np.sqrt(np.mean(on ** 2))) if len(on) else 4.0
    return dev, float(extra), float(1 - len(cells) / n)


def picked(only, item, kind, i):
    """--only/--item 거르기. 둘 다 없으면 전부"""
    return (not only or only == kind) and (not item or item == i)


def _selftest():
    assert picked(None, None, "선", 3) and picked("선", 3, "선", 3)
    assert not picked("선", 3, "선", 2) and not picked("면", None, "선", 1)
    p = zigzag()
    pts = []
    for a, b in zip(p[:-1], p[1:]):
        a, b = np.array(a), np.array(b)
        pts += [tuple(a + (b - a) * t + [0.0, 0.5]) for t in np.linspace(0, 1, 60)]
    dev, ex, mi = score_path(p, pts)
    assert 0.3 < dev <= 0.5 and ex == 0 and mi < 0.02, (dev, ex, mi)
    assert score_path(p, pts[:len(pts) // 2])[2] > 0.4                       # 절반만 그리면 빠짐
    assert score_path(p, pts + [(200.0, 200.0), (201.0, 200.0)])[1] > 0      # 엉뚱한 곳에 그리면 안 시킨 곳
    assert score_path([(0, 0), (10, 0)], [(5, 6)])[1] > 0
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--models", default="none,residual.json")
    ap.add_argument("--reps", type=int, default=1)
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--strikes", type=int, default=5)
    ap.add_argument("--only", choices=["점", "선", "면"], help="이 작업만 (점/선/면)")
    ap.add_argument("--item", type=int, help="그 작업의 몇 번째 하나만 (1부터, --list 로 번호 확인)")
    ap.add_argument("--list", action="store_true", help="항목 번호·좌표만 보여주고 끝냄 (팔 안 움직임)")
    ap.add_argument("--land", type=float, default=0.0, help="꼬리 방지: 이 높이(mm)로 수평 접근 후 시작점 2 mm 앞에서 내려찍음 (0 = 기존)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return _selftest()
    if a.list:
        for i, d in enumerate(DOTS[a.backend], 1):
            print(f"점 {i}: {d}")
        for i, (p, q) in enumerate(LINES[a.backend], 1):
            print(f"선 {i}: {p} → {q}, 길이 {np.hypot(q[0] - p[0], q[1] - p[1]):.0f} mm")
        for i, f in enumerate(FILLS[a.backend], 1):
            print(f"면 {i}: ㄹ자 {f['x1'] - f['x0']}×{f['y1'] - f['y0']} mm, x {f['x0']}~{f['x1']}, y {f['y0']}~{f['y1']}, 간격 {f['gap']} mm")
        return
    want = lambda kind, i: picked(a.only, a.item, kind, i)

    import robot_link as rl, register3, residual
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    reg = register3.load("reg.json" if real else "reg_fake.json")
    models = {m: (None if m == "none" else residual.load(m if real else m.replace(".json", "_fake.json"))) for m in a.models.split(",")}
    link = rl.SimLink(who="task_bench").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    rows, pen_log, seq = [], [], [0]

    def run(ctrl, path, model, phase):
        """path 를 한 획으로 그리고 닿은 점들을 돌려줌"""
        plan = ctrl.plan_strokes([residual.command_path(path, model, reg, speed=a.speed)], speed=a.speed, t0=ctrl.t)
        seq[0] += 1                                    # done 을 늘려 보내야 태블릿이 항목마다 새로 표시
        link.push(calib={"t": time.time(), "paths": [[list(p) for p in path]], "phase": phase, "n": 0, "done": seq[0]})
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
        pen_log.append({"phase": phase, "target": [list(map(float, p)) for p in path], "pen": [list(map(float, g)) for g in got]})
        return got

    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.cfg.press_mm, ctrl.cfg.lead_mm, ctrl.cfg.land_h = 2.5, 15.0, a.land
        ctrl.home()
        for rep in range(a.reps):
            for name, model in models.items():
                start = len(rows)
                # 점: 같은 곳을 연속으로 찍음 (0.6 mm 짧은 획 = 내려가 찍고 올라감)
                dev_, spread_, miss_ = [], [], []
                dots = [d for i, d in enumerate(DOTS[a.backend], 1) if want("점", i)]
                for d in dots:
                    ctr = []
                    for _ in range(a.strikes):
                        g = run(ctrl, [d, (d[0] + 0.6, d[1])], model, "점")
                        if len(g) >= 2:
                            ctr.append(np.mean(np.asarray(g), axis=0))
                    miss_.append(1 - len(ctr) / a.strikes)
                    if ctr:
                        c = np.asarray(ctr)
                        dev_.append(float(np.linalg.norm(c.mean(0) - np.array(d) - [0.3, 0.0])))      # 찍은 평균 위치 − 목표
                        spread_.append(float(np.sqrt(np.mean(np.sum((c - c.mean(0)) ** 2, axis=1)))))   # 평균에서 흩어짐
                if dots:
                    dev, spread, miss = (float(np.mean(v)) if v else 4.0 for v in (dev_, spread_, miss_))
                    rows.append([name, rep + 1, "점", round(dev, 3), round(spread, 3), 0.0, round(miss, 3), round(dev + spread + W["missing"] * miss, 3)])
                # 선
                r = [score_path(list(l), run(ctrl, list(l), model, f"선 {i}")) for i, l in enumerate(LINES[a.backend], 1) if want("선", i)]
                if r:
                    dev, ex, mi = (float(np.mean([x[i] for x in r])) for i in range(3))
                    rows.append([name, rep + 1, "선", round(dev, 3), "-", round(ex, 3), round(mi, 3), round(dev + W["extra"] * ex + W["missing"] * mi, 3)])
                # 면 (ㄹ자 채우기)
                for i, fl in enumerate(FILLS[a.backend], 1):
                    if not want("면", i):
                        continue
                    zz = zigzag(**fl)
                    dev, ex, mi = score_path(zz, run(ctrl, zz, model, f"면 {i}"))
                    rows.append([name, rep + 1, f"면 {fl['x1'] - fl['x0']}×{fl['y1'] - fl['y0']}", round(dev, 3), "-", round(ex, 3), round(mi, 3), round(dev + W["extra"] * ex + W["missing"] * mi, 3)])
                for rr in rows[start:]:
                    print(f"  {rr[0]:18s} {rr[1]}회 {rr[2]}: 어긋남 {rr[3]} mm · 흩어짐 {rr[4]} · 안 시킨 곳 {rr[5]} · 빠진 곳 {rr[6]} → 비용 {rr[7]}")
        ctrl.home()
    finally:
        backend.disconnect()
        link.close()
    for name in models:
        for t in ("점", "선", "면"):
            v = [r[7] for r in rows if r[0] == name and r[2].startswith(t)]
            if v: print(f"{name:18s} {t}: 평균 비용 {np.mean(v):.3f}")
    if real:
        path = time.strftime("runs_real/task_%m%d_%H%M%S.json")
        json.dump({"title": "점·선·면 작업 평가", "cols": ["모델 파일", "회", "작업", "어긋남 mm", "흩어짐 mm", "안 시킨 곳", "빠진 곳", "비용"], "rows": rows,
                   "pick": {"only": a.only, "item": a.item, "land": a.land}, "pen": pen_log,
                   "model": "none=보정 없음, residual.json=" + ((residual.load("residual.json") or {}).get("kind", "ridge")),
                   "note": f"속도 {a.speed} mm/s · 점 {len(DOTS[a.backend])}곳 × {a.strikes}번 · 선 {len(LINES[a.backend])}개 (12~110 mm) · 면 ㄹ자 {len(FILLS[a.backend])}개 (35×18 ~ 110×80 mm)"}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path)


if __name__ == "__main__":
    main()
