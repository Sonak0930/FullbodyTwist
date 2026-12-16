"""잔차 강화학습 1차: 기본 동작(3점 맞추기 + 릿지 보정, 누름 2.5, 내려앉기 15 mm) 위에 '추가 조정'만 배움.

  행동 θ (4개, 0 = 기본 동작):  누름 깊이 [전체, 앞뒤 기울기, 좌우 기울기], 내려앉는 거리
  보상 = −비용,  비용 = 선 어긋남(mm) + 5·안 시킨 선 + 5·빠진 선 + 3·필압 흔들림 + 0.1·|θ|²
  방법 = CEM(교차 엔트로피) 정책 탐색: 후보 여러 개를 같은 선 3개로 시험 → 좋은 것 쪽으로 평균·폭을 옮김

    python backend/supervisor/nodes/control/calibration/rl_residual.py --selftest
    python backend/supervisor/nodes/control/calibration/rl_residual.py --gens 1 --pop 3                  # 가짜 팔
    python backend/supervisor/nodes/control/calibration/rl_residual.py --backend real --port COM4        # 3점 맞추기부터, 10분 안팎
"""
import argparse, glob, json, os, subprocess, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

LINES = [((75, 65), (135, 65)), ((150, 80), (150, 140)), ((170, 140), (230, 140))]   # 왼쪽 앞 · 가운데 세로 · 오른쪽 뒤
W = {"dev": 1.0, "extra": 5.0, "missing": 5.0, "press": 3.0, "act": 0.1}


def action(theta, p0, p1):
    """θ → (누름 mm, 내려앉기 mm). 선 가운데 위치에서의 깊이. 범위를 벗어나지 않게 자름"""
    t = np.clip(theta, -2, 2)
    x, y = np.add(p0, p1) / 2
    press = 2.5 + 0.5 * t[0] + 0.4 * t[1] * (y - 105) / 40 + 0.4 * t[2] * (x - 150) / 80
    return float(np.clip(press, 1.5, 3.5)), float(np.clip(15 + 5 * t[3], 5, 20))


def terms(p0, p1, pts, p_goal):
    """pts: 닿은 표본 [(x, y, 필압)] → 항목별 값. 위치 칸으로 묶어서 오래 머문 곳이 몰리지 않게"""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    L = float(np.linalg.norm(p1 - p0))
    u = (p1 - p0) / L
    a = np.asarray(pts, float).reshape(-1, 3)
    s, e = (a[:, :2] - p0) @ u, (a[:, :2] - p0) @ np.array([-u[1], u[0]])
    out = (s < -2) | (s > L + 2) | (np.abs(e) > 4)                      # 시키지 않은 곳에 그은 것
    extra = len({(int(i), int(j)) for i, j in zip(np.floor(s[out]), np.floor(e[out]))}) / L
    on = ~out & (s >= 0) & (s <= L)
    n = int(L // 2)
    k = np.minimum((s[on] // 2).astype(int), n - 1)
    cells = np.unique(k)
    if not len(cells):
        return {"dev": 4.0, "extra": float(extra), "missing": 1.0, "press": float(p_goal), "p": 0.0}
    dev = np.array([np.median(e[on][k == i]) for i in cells])
    pr = np.array([np.median(a[on, 2][k == i]) for i in cells])
    return {"dev": float(np.sqrt(np.mean(dev ** 2))), "extra": float(extra), "missing": float(1 - len(cells) / n),
            "press": float(np.sqrt(np.mean((pr - p_goal) ** 2))), "p": float(pr.mean())}


def cost(t, theta):
    return sum(W[k] * t[k] for k in ("dev", "extra", "missing", "press")) + W["act"] * float(np.sum(np.square(theta)))


def cem_step(thetas, costs, elite=2, floor=0.2):
    best = np.asarray(thetas)[np.argsort(costs)[:elite]]
    return best.mean(0), np.maximum(best.std(0), floor)


def selftest():
    x = np.linspace(0, 60, 600)
    good = np.c_[x, np.zeros(600), np.full(600, 0.5)]
    t = terms((0, 0), (60, 0), good, 0.5)
    assert t["dev"] == 0 and t["extra"] == 0 and t["missing"] == 0 and t["press"] == 0
    half = terms((0, 0), (60, 0), good[:300], 0.5)
    assert 0.45 < half["missing"] < 0.55
    tail = terms((0, 0), (60, 0), np.r_[good, [[-8, 0, 0.3], [-6, 0, 0.3]]], 0.5)
    assert tail["extra"] > 0
    assert action(np.zeros(4), (0, 0), (10, 0)) == (2.5, 15.0) and action([9, 9, 9, 9], (230, 140), (230, 150))[0] == 3.5
    rng, mean, std, goal = np.random.default_rng(0), np.zeros(4), np.full(4, 0.7), np.array([0.8, -0.5, 0.3, -1.0])
    for _ in range(25):
        th = mean + std * rng.standard_normal((12, 4))
        mean, std = cem_step(th, ((th - goal) ** 2).sum(1), elite=4, floor=0.05)
    assert np.abs(mean - goal).max() < 0.3, mean
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--gens", type=int, default=3)
    ap.add_argument("--pop", type=int, default=6)
    ap.add_argument("--no-reg", action="store_true")
    ap.add_argument("--model-file", default="residual.json", help="보정 모델 파일 (none = 보정 없음)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    real = a.backend == "real"
    if real and not a.no_reg:
        if subprocess.run([sys.executable, "-u", os.path.join(HERE, "register3.py"), "--backend", "real", "--port", a.port]).returncode:
            raise SystemExit("3점 맞추기 실패 → 시작하지 않음")
        time.sleep(1)

    import robot_link as rl
    import register3
    import residual
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader
    from dot_center import LinkedBackend

    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    lines = LINES if real else [((50, 65), (110, 65)), ((100, 80), (100, 140)), ((110, 140), (170, 140))]
    model = (None if a.model_file == "none" else residual.load(a.model_file)) if real else None
    reg = register3.load("reg.json") if real else None
    p_goal = 0.5
    rounds = sorted(glob.glob("학습기록/06_*.json"))
    if real and rounds:                                   # 목표 필압 = 6회차에서 닿았을 때의 중앙값
        p_goal = float(np.median([r[3] for s in json.load(open(rounds[-1], encoding="utf-8"))["pen"] for r in s if r[3] > 0]))

    link = rl.SimLink(who="rl_residual").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    episodes, seq, hist = [], None, []
    stamp = time.strftime("%m%d_%H%M")
    path = f"runs_real/rl_{stamp}.json" if real else None

    def save():
        if path:
            os.makedirs("runs_real", exist_ok=True)
            json.dump({"base_model": {"kind": model.get("kind", "ridge"), **{k: model.get(k) for k in ("sig", "lam", "n")}} if model else {"kind": "none"}, "p_goal": p_goal, "weights": W, "lines": lines, "generations": hist, "episodes": episodes}, open(path, "w", encoding="utf-8"))

    def draw(ctrl, theta, i, tag):
        """선 하나 긋고 (비용, 항목) 을 돌려줌"""
        nonlocal seq
        p0, p1 = lines[i]
        ctrl.cfg.press_mm, ctrl.cfg.lead_mm = action(theta, p0, p1)
        link.push(calib={"t": time.time(), "paths": [[list(p0), list(p1)]], "phase": "강화학습", "n": 0, "done": len(episodes)})
        pts, stop = [], threading.Event()

        def watch():
            nonlocal seq
            while not stop.is_set():
                r = pen.read()
                if r:
                    more, seq = residual.pen_rows(r, seq)
                    pts.extend((t[1], t[2], t[3]) for t in more if t[3] > 0)
                time.sleep(0.02)

        th = threading.Thread(target=watch, daemon=True)
        th.start()
        ok = ctrl.execute(ctrl.plan_strokes([residual.command_path([p0, p1], model, reg)], speed=20.0, t0=ctrl.t))
        time.sleep(0.2)
        stop.set(); th.join(1)
        if not ok:
            raise SystemExit("정지 요청으로 중단")
        t = terms(p0, p1, pts, p_goal)
        c = cost(t, theta)
        episodes.append({"tag": tag, "line": i, "theta": [float(v) for v in theta], "press_mm": ctrl.cfg.press_mm, "lead_mm": ctrl.cfg.lead_mm, "cost": c, **t, "pts": pts})
        save()
        return c, t

    def evaluate(ctrl, theta, tag):
        res = [draw(ctrl, theta, i, tag) for i in range(len(lines))]
        mean = {k: float(np.mean([r[1][k] for r in res])) for k in res[0][1]}
        return float(np.mean([r[0] for r in res])), mean

    show = lambda c, t: f"비용 {c:.2f} (어긋남 {t['dev']:.2f} mm · 안 시킨 {t['extra']:.2f} · 빠짐 {t['missing'] * 100:.0f}% · 필압차 {t['press']:.2f} · 평균필압 {t['p']:.2f})"
    rng, mean, std = np.random.default_rng(1), np.zeros(4), np.full(4, 0.7)
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.home()
        print(f"목표 필압 {p_goal:.2f}")
        for g in range(a.gens):
            thetas = [mean + std * rng.standard_normal(4) for _ in range(a.pop)]
            costs = []
            for j, th in enumerate(thetas):
                c, t = evaluate(ctrl, th, f"gen{g + 1}")
                costs.append(c)
                print(f"  세대 {g + 1} 후보 {j + 1}/{a.pop} θ={np.round(th, 1).tolist()}: {show(c, t)}")
            mean, std = cem_step(thetas, costs)
            hist.append({"gen": g + 1, "cost_mean": float(np.mean(costs)), "cost_best": float(min(costs)), "theta": mean.tolist()})
            save()
            print(f"세대 {g + 1} 끝: 평균 비용 {np.mean(costs):.2f}, 최고 {min(costs):.2f}, 새 θ={np.round(mean, 2).tolist()}")
        # 같은 선으로 기본(θ=0) 대 학습 결과, 번갈아 2번씩
        final = {"기본": [], "학습": []}
        for rep in range(2):
            for name, th in (("기본", np.zeros(4)), ("학습", mean)):
                final[name].append(evaluate(ctrl, th, "final_" + name))
        ctrl.home()
    finally:
        backend.disconnect()
        link.close()
        save()

    summary = {}
    for name, res in final.items():
        c = float(np.mean([r[0] for r in res]))
        t = {k: float(np.mean([r[1][k] for r in res])) for k in res[0][1]}
        summary[name] = {"cost": c, **t}
        print(f"{name}: {show(c, t)}")
    print("학습된 θ:", np.round(mean, 2).tolist(), "→ 선별 (누름, 내려앉기):", [tuple(round(v, 1) for v in action(mean, *l)) for l in lines])
    if real:
        json.dump({"theta": mean.tolist(), "p_goal": p_goal, "summary": summary, "time": stamp}, open("rl_policy.json", "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path, "· rl_policy.json")


if __name__ == "__main__":
    main()
