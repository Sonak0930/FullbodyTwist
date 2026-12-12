"""잔차학습: 여러 직선·다각형을 그려 '목표와 실제의 차이'를 모으고, 위치(=팔 자세)와 움직이는 방향의 함수로 맞춤.
다음부터는 그 오차만큼 미리 반대로 보냄. 데이터는 residual_data.jsonl, 가중치는 residual.json (지우면 처음부터).

    python llm_check/residual.py --selftest
    python llm_check/residual.py                                  # 가짜 팔 → residual_fake*
    python llm_check/residual.py --backend real --port COM4       # 3점 맞추기 → 도형 6개 → 학습

모델: 오차(x, y) = f(위치) + Σ b_j·(관절 j 가 도는 방향),  f = 가우시안 묶음, 전부 릿지 회귀.
관절 방향 항은 서보 헐거움(백래시) 몫. 펜 방향을 직접 쓰는 것보다 잘 맞았음 (12-08 직선: 1.38 → 0.85 mm 예상).
선을 그을 때는 선에 수직인 오차만 보이므로 각 표본은 n·오차 = e 한 줄. 여러 방향의 선이 모이면 x·y 가 다 정해짐.
"""
import argparse, functools, json, os, subprocess, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]

CENTERS = np.array([(x, y) for x in range(0, 301, 15) for y in range(0, 201, 15)], float)
CLIP = 6.0      # 보정 한계 mm
MARGIN = 4.0    # 꼭짓점·끝점 근처 표본은 버림 mm


@functools.lru_cache(maxsize=None)
def _arm():
    from so101_control.kinematics import Arm
    from so101_control.frames import Tablet
    tp = json.load(open("tablet_pose.json")) if os.path.exists("tablet_pose.json") else {}
    return Arm(), Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})


@functools.lru_cache(maxsize=100000)
def joint_signs(x, y, ux, uy):
    """(x, y) 에서 (ux, uy) 쪽으로 갈 때 관절 4개(손목 회전 제외)가 도는 방향 −1..1. 서 있으면 0"""
    if not (ux or uy):
        return (0.0,) * 4
    from so101_control.kinematics import HOME
    arm, tab = _arm()
    ik = lambda bx, by, q: arm.ik(tab.work_to_robot(bx, by, -2.5), -tab.normal, q).q
    q = ik(x, y, HOME)
    return tuple(float(v) for v in np.tanh((ik(x + ux, y + uy, q) - q)[:4] / 0.001))


def features(pos, u, sig):
    pos, u = np.atleast_2d(pos), np.atleast_2d(u)
    g = np.exp(-((pos[:, None, :] - CENTERS[None]) ** 2).sum(-1) / (2 * sig ** 2))
    g = np.c_[g, np.full(len(pos), 3.0)]      # 마지막 = 어디서나 같은 몫 (벌점이 약해지게 크게)
    S = [joint_signs(*(round(float(v), 3) for v in (*p, *d))) for p, d in zip(pos, u)]
    return np.c_[g, 2.0 * np.array(S)]        # 2 배 = 관절 항은 벌점을 1/4 만


def solve(rows, sig, lam):
    F = features(rows[:, 0:2], rows[:, 2:4], sig)
    A = np.c_[F * rows[:, 4:5], F * rows[:, 5:6]]
    return np.linalg.solve(A.T @ A + lam * np.eye(A.shape[1]), A.T @ rows[:, 6]).reshape(2, -1).T


def turn(u, pu):
    """이전 선분 방향 pu → 지금 u 의 꺾임 (cos, sin). 처음 선분은 pu=u (직진)"""
    return float(u @ pu), float(pu[0] * u[1] - pu[1] * u[0])


def xz(speed, s, rem, c, sn):
    """추가 입력 5개: 속도(÷20) · 선분 시작에서 거리(÷30, 최대 2) · 끝까지 거리 · 꺾임 cos·sin"""
    return np.array([speed / 20.0, min(s, 60.0) / 30.0, min(rem, 60.0) / 30.0, c, sn])


def augment(rows):
    """옛 표본(8칸)에 속도·선분 안 위치·꺾임 5칸을 채움 (옛 회차는 속도 20, 위치는 같은 방향으로 이어진 표본들로 추정). 이미 13칸이면 그대로"""
    rows, by = [list(r) for r in rows], {}
    for i, r in enumerate(rows):
        by.setdefault(r[0], []).append(i)
    for idx in by.values():
        if len(rows[idx[0]]) >= 13:
            continue
        runs = []
        for i in idx:
            u = tuple(rows[i][3:5])
            if runs and runs[-1][0] == u:
                runs[-1][1].append(i)
            else:
                runs.append((u, [i]))
        for k, (u, ii) in enumerate(runs):
            u_, pu = np.array(u), np.array(runs[k - 1][0] if k else u)
            p0, pl = np.array(rows[ii[0]][1:3]), np.array(rows[ii[-1]][1:3])
            for i in ii:
                p = np.array(rows[i][1:3])
                rows[i] += [20.0, float((p - p0) @ u_ + MARGIN), float((pl - p) @ u_ + MARGIN), *turn(u_, pu)]
    return rows


def predict(model, pos, u=(0.0, 0.0), ctx=None):
    """위치 pos 를 방향 u 로 지날 때의 예상 오차 (mm). 모델이 없거나 꺼져 있으면 0"""
    if model and model.get("kind") == "nn" and model.get("on"):      # 신경망 (model_compare.py 의 MLP, nn_apply.py 가 만듦)
        z = np.r_[np.asarray(pos, float) / 30.0, joint_signs(*(round(float(v), 3) for v in (*pos, *u)))]
        if model.get("extra"):                                       # 속도·선분 안 위치·꺾임 (v3 신경망 11개 입력)
            z = np.r_[z, xz(*(ctx or (20.0, 30.0, 30.0, 1.0, 0.0)))]
        out = []
        for p in model["nets"]:
            a = np.tanh(np.tanh(z @ np.array(p[0]) + np.array(p[1])) @ np.array(p[2]) + np.array(p[3]))
            out.append(a @ np.array(p[4]) + np.array(p[5]))
        return np.clip(np.mean(out, axis=0), -CLIP, CLIP)
    if not model or not model.get("on") or model.get("v") != 2:      # v2 = 관절 방향 모델
        return np.zeros(2)
    return np.clip(features(pos, u, model["sig"]) @ np.asarray(model["w"]), -CLIP, CLIP)[0]


def fit(data):
    """data: [[shape_id, x, y, ux, uy, nx, ny, e]] → 모델. 도형 단위 교차검증으로 안 나아지면 on=False"""
    d = np.asarray(data, float)
    ids, rows = d[:, 0].astype(int), d[:, 1:]
    uniq = np.unique(ids)
    folds = np.searchsorted(uniq, ids) % min(5, len(uniq))
    raw = float(np.sqrt(np.mean(rows[:, 6] ** 2)))
    best = (np.inf, 15.0, 3.0)
    for sig in (8.0, 12.0, 25.0):
        for lam in (1.0, 3.0, 10.0, 30.0):
            if len(uniq) < 2:
                break
            err = []
            for k in range(folds.max() + 1):
                te = folds == k
                w = solve(rows[~te], sig, lam)
                F = features(rows[te, 0:2], rows[te, 2:4], sig)
                err.extend(rows[te, 6] - ((F @ w) * rows[te, 4:6]).sum(1))
            cv = float(np.sqrt(np.mean(np.square(err))))
            if cv < best[0]:
                best = (cv, sig, lam)
    cv, sig, lam = best
    return {"v": 2, "on": bool(cv < raw * 0.95), "sig": sig, "lam": lam, "cv": round(min(cv, 99.0), 3), "raw": round(raw, 3),
            "n": len(rows), "w": np.round(solve(rows, sig, lam), 5).tolist()}


def fit_best(data):
    """릿지와 신경망(model_compare.MLP, 은닉 2층×32, 3개 평균)을 둘 다 학습해 도형 교차검증이 더 낮은 쪽을 씀.
    신경망은 도형이 8개 이상 모였을 때만 (그 전엔 릿지)"""
    d = np.asarray(augment(data), float)
    ridge = {**fit(d[:, :8]), "kind": "ridge"}
    if len(np.unique(d[:, 0])) < 8:
        return ridge
    import model_compare as mc
    best = None
    for extra in (False, True):                       # 입력 6개(위치·관절 방향) 대 11개(+속도·선분 안 위치·꺾임)
        z = mc.joint_z(d, extra)
        cv, raw = mc.cv(lambda: mc.MLP(32, 600, 1e-2), d, z)
        if best is None or cv < best[0]:
            best = (cv, raw, extra, z)
    cv, raw, extra, z = best
    if cv >= ridge["cv"]:
        return ridge
    m = mc.MLP(32, 600, 1e-2).fit(z, d[:, 5:7], d[:, 7])
    return {"v": 3, "kind": "nn", "extra": extra, "on": bool(cv < raw * 0.95), "cv": round(cv, 3), "raw": round(raw, 3), "n": len(d),
            "ridge_cv": ridge["cv"], "nets": [[q.tolist() for q in p] for p in m.nets]}


def segments(pts):
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.asarray(a, float), np.asarray(b, float)
        L = float(np.linalg.norm(b - a))
        yield a, b, L, (b - a) / L


def command_path(pts, model, reg=None, step=3.0, speed=20.0):
    """목표 꺾은선 → 팔에 보낼 꺾은선 (예상 오차만큼 반대로, 3점 맞추기 적용)"""
    import register3
    out = []
    prev = None
    for a, b, L, u in segments(pts):
        tn = turn(u, u if prev is None else prev)
        prev = u
        for s in np.linspace(0, L, max(2, int(L / step) + 1)):
            p = a + u * s
            c = p - predict(model, p, u, (speed, float(s), float(L - s), *tn))
            out.append(tuple(register3.aim(reg, c) if reg else c))
    return out


def samples(pts, meas, model, shape_id, speed=20.0):
    """접촉 표본 → 학습 줄 + (그려진 그대로의 오차). 선분마다 2 mm 칸의 중앙값 (멈춰 있던 곳이 몰리지 않게)"""
    segs = list(segments(pts))
    bins = {}
    for m in np.asarray(meas, float):
        best = None
        for i, (a, b, L, u) in enumerate(segs):
            s = float(np.clip((m - a) @ u, 0, L))
            dist = float(np.linalg.norm(m - (a + u * s)))
            if best is None or dist < best[0]:
                best = (dist, i, s)
        dist, i, s = best
        a, b, L, u = segs[i]
        mg, bw = (MARGIN, 2) if L >= 16 else (max(0.8, L / 4), 1)       # 짧은 선분(<16 mm)은 끝 여유와 칸을 줄임 (작은 도형)
        if dist <= 10 and mg <= s <= L - mg:
            bins.setdefault((i, int(s // bw)), []).append((s, float((m - a) @ np.array([-u[1], u[0]]))))
    rows, drawn = [], []
    for (i, _), v in bins.items():
        a, b, L, u = segs[i]
        s, e = np.median(v, axis=0)
        p, n = a + u * s, np.array([-u[1], u[0]])
        pu = segs[i - 1][3] if i else u
        ctx = (speed, float(s), float(L - s), *turn(u, pu))
        rows.append([shape_id, *p, *u, *n, float(e + n @ predict(model, p, u, ctx)), *ctx])   # 보정 안 했으면 났을 오차 + 속도·선분 안 위치·꺾임
        drawn.append(float(e))
    return [[round(float(x), 4) for x in r] for r in rows], drawn


def is_dot(pts):
    """점 작업 = 같은 점이 3~5번 (찍는 횟수만큼) 들어 있는 도형"""
    return len(pts) >= 2 and len({tuple(p) for p in pts}) == 1


def dot_samples(p, taps, model, shape_id):
    """점 작업 표본: 찍을 때마다 (태블릿이 읽은 자리의 중앙값 − 목표) 를 x·y 두 줄로. 방향 u = 0 (서 있음)"""
    rows, drawn = [], []
    p = np.asarray(p, float)
    ctx = (0.0, 0.0, 0.0, 1.0, 0.0)
    for t in taps:
        if len(t) < 3:
            continue
        e = np.median(np.asarray(t, float), axis=0) - p
        e_off = e + predict(model, p, (0.0, 0.0), ctx)               # 보정 안 했으면 났을 오차
        for n in ((1.0, 0.0), (0.0, 1.0)):
            rows.append([shape_id, *p, 0.0, 0.0, *n, float(e_off @ np.array(n)), *ctx])
        drawn.append(float(np.linalg.norm(e)))
    return [[round(float(x), 4) for x in r] for r in rows], drawn


def _shape(rng, xr, yr, lines=False):
    """lines=True (--touch): 두 점 직선만 20~120 mm. 아니면 점·ㄹ자 채우기·긴 선·직선을 섞음"""
    k = 1.0 if lines else rng.random()
    if k < 0.12:                                                  # 점 작업: 같은 지점을 3~5번 찍음
        p = (round(float(rng.uniform(*xr)), 1), round(float(rng.uniform(*yr)), 1))
        return [p] * int(rng.integers(3, 6))
    if k < 0.52:                                                   # ㄹ자 채우기 (면 작업): 크기 15~100 × 10~70 mm, 간격 3~8 mm
        swap = rng.random() < 0.35                                 # 세로 획 ㄹ자 (2026-12-11: 세로로 그을 때 방향에 따른 어긋남이 최대 4.7 mm 인데 세로 표본이 거의 없었음)
        xr0, yr0 = xr, yr
        if swap:
            xr, yr = yr, xr
        w, h, gap = min(rng.uniform(6, 100), 0.9 * (xr[1] - xr[0])), min(rng.uniform(6, 70), 0.9 * (yr[1] - yr[0])), rng.uniform(2, 8)
        x0, y0 = rng.uniform(xr[0], xr[1] - w), rng.uniform(yr[0], yr[1] - h)
        ys = np.arange(y0, y0 + h + 1e-6, gap)
        xr, yr = xr0, yr0
        if len(ys) >= 2:
            lo, hi = np.full(len(ys), x0), np.full(len(ys), x0 + w)
            if rng.random() < 0.6 and w >= 30:                     # 직사각형이 아닌 면: 획마다 좌우 끝이 달라짐 (획 길이는 10 mm 이상 유지)
                t = np.linspace(0, 1, len(ys))
                wave = lambda: 0.5 + 0.5 * np.sin(2 * np.pi * (rng.uniform(0.3, 1.2) * t + rng.random()))
                lo, hi = x0 + 0.4 * w * rng.random() * wave(), x0 + w - 0.4 * w * rng.random() * wave()
                hi = np.maximum(hi, lo + 10.0)
            pts = [(round(float(x), 1), round(float(y), 1)) for i, y in enumerate(ys) for x in ((lo[i], hi[i]) if i % 2 == 0 else (hi[i], lo[i]))]
            return [(y, x) for x, y in pts] if swap else pts
    if k < 0.72:                                                   # 작업 영역을 가로지르는 긴 선 (범위의 60~100 %)
        L = float(rng.uniform(0.6, 1.0) * min(xr[1] - xr[0], 260.0))
        th = rng.choice([0.0, np.pi]) + rng.uniform(-0.5, 0.5)      # 좌우로 가로지름, ±30° 안에서 비스듬히
    else:
        L = float(np.exp(rng.uniform(np.log(20 if lines else 3), np.log(120 if lines else 110))))   # 직선 (선 작업, 3 mm 짧은 것은 점에 가까움). lines: 두 점 직선만 20~120 mm
        th = rng.uniform(0, 2 * np.pi)
    d = L * np.array([np.cos(th), np.sin(th)])
    lo = np.array([xr[0], yr[0]]) + np.maximum(-d, 0); hi = np.array([xr[1], yr[1]]) - np.maximum(d, 0)
    if np.any(hi < lo):
        return _shape(rng, xr, yr, lines)
    a = rng.uniform(lo, hi)
    return [tuple(np.round(a, 1)), tuple(np.round(a + d, 1))]


def random_shape(rng, xr, yr, data=None, tries=12, lines=False):
    """무작위 도형. data(지금까지의 표본)가 있으면 후보 12개 중 표본이 가장 적은 20 mm 칸을 지나는 것을 고름 → 빈 곳부터 채움"""
    cand = [_shape(rng, xr, yr, lines) for _ in range(tries if data is not None and len(data) else 1)]
    if len(cand) == 1:
        return cand[0]
    d = np.asarray(data, float)
    H, ex, ey = np.histogram2d(d[:, 1], d[:, 2], [np.arange(0, 281, 20), np.arange(0, 201, 20)])
    def thin(pts):
        q = np.concatenate([np.linspace(a, b, max(2, int(np.linalg.norm(np.subtract(b, a)) // 5) + 1)) for a, b in zip(pts[:-1], pts[1:])])
        i, j = np.clip((q[:, 0] // 20).astype(int), 0, H.shape[0] - 1), np.clip((q[:, 1] // 20).astype(int), 0, H.shape[1] - 1)
        return float(np.mean(H[i, j]))
    return min(cand, key=thin)


def load(path):
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else None


def record(folder, model, rows, drawn, reg, pen=None):
    """회차마다 남기는 기록: 기록.md 한 줄 + 그때의 가중치(json) + 그림(png). rows 와 drawn 은 같은 순서"""
    os.makedirs(folder, exist_ok=True)
    h, k = model["history"][-1], len(model["history"])
    stem = f"{k:02d}_{time.strftime('%m%d_%H%M')}"
    json.dump({"round": h, "reg": reg, "samples": rows, "drawn": drawn, "model": model,
               "pen_cols": "seq, bx, by, 필압(0=떠 있음), 틸트x, 틸트y (틸트는 태블릿 원래 방향)", "pen": pen}, open(os.path.join(folder, stem + ".json"), "w", encoding="utf-8"))
    md = os.path.join(folder, "기록.md")
    new = not os.path.exists(md)
    with open(md, "a", encoding="utf-8") as f:
        if new:
            f.write("# 잔차학습 기록\n\n오차는 RMS mm. '보정 없었다면'은 계산값.\n\n"
                    "| 회차 | 시각 | 그려진 오차 | 보정 없었다면 | 학습 후 예상 | 누적 표본 | 다음 보정 | 그림 | 최고 °C/부하% (관절 1~5) |\n|---|---|---|---|---|---|---|---|---|\n")
        f.write(f"| {k} | {h['time']} | {h['drawn']} | {h['off'] if h['used'] else '-'} | {model['cv'] if model['on'] else '-'} | {model['n']} | "
                f"{'켬' if model['on'] else '끔'} | [{stem}.png]({stem}.png) | {h.get('peak', '-')} |\n")
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        plt.rcParams["font.family"] = "Malgun Gothic"
        fig, ax = plt.subplots(1, 2, figsize=(13, 4.8))
        r = np.asarray(rows, float)
        p = r[:, 1:3]
        m = p + r[:, 5:7] * np.asarray(drawn)[:, None]
        ax[0].plot(*p.T, ".", color="red", ms=3, label="목표")
        ax[0].plot(*m.T, ".", color="tab:blue", ms=3, label="그려진 자리")
        ax[0].set_title(f"{k}회차 · 그려진 오차 {h['drawn']} mm"); ax[0].legend()
        g = np.array([(x, y) for x in range(60, 241, 20) for y in range(40, 171, 20)], float)
        c = np.array([predict({**model, "on": True}, q) for q in g])
        ax[1].quiver(*g.T, *c.T, np.linalg.norm(c, axis=1), angles="xy", scale_units="xy", scale=0.25)
        ax[1].set_title("지금까지 배운 예상 오차 (화살표 4배, 방향 몫 제외)")
        for x in ax:
            x.set_xlim(30, 270); x.set_ylim(190, 20); x.set_aspect("equal")
        fig.savefig(os.path.join(folder, stem + ".png"), dpi=110, bbox_inches="tight")
        plt.close(fig)
    except Exception as e:
        print("그림은 못 만듦:", e)
    return os.path.join(folder, stem)


def pen_rows(r, last):
    """펜 읽기 한 번 → (새 [seq,bx,by,p,tx,ty] 줄들, 마지막 seq). 실물은 서버의 trail 로 빠진 샘플 없이,
    가짜 팔은 지금 값 하나(틸트 없음). last=None 이면 첫 읽기: 그 전에 쌓인 것은 버림"""
    if "trail" not in r:
        n = (last or 0) + 1
        return ([[n, r["bx"], r["by"], r["p"], None, None]], n) if r.get("state") in ("down", "hover") else ([], last)
    trail = r["trail"]
    if not trail:
        return [], last
    return ([] if last is None else [t for t in trail if t[0] > last]), trail[-1][0]


def selftest_shapes():
    """도형 만들기·점 작업 표본 (빠름): python -c "import residual; residual.selftest_shapes()" """
    rng, kinds = np.random.default_rng(0), {"dot": 0, "fill": 0, "long": 0, "line": 0}
    for _ in range(400):
        pts = _shape(rng, (70, 230), (55, 150))
        assert all(70 - 1e-6 <= x <= 230 + 1e-6 and 55 - 1e-6 <= y <= 150 + 1e-6 for x, y in pts), pts
        if is_dot(pts):
            assert 3 <= len(pts) <= 5; kinds["dot"] += 1
        elif len(pts) > 2:
            w = [max(abs(a[0] - b[0]), abs(a[1] - b[1])) for a, b in zip(pts[::2], pts[1::2])]   # 획 길이 (가로 획이든 세로 획이든)
            assert min(w) >= min(10.0, max(w)) - 0.11, pts          # 획 길이가 변하는 면도 가로 획은 10 mm 이상 (원래 좁은 직사각형은 그대로)
            kinds["fill"] += 1
        else:
            kinds["long" if np.hypot(*np.subtract(pts[1], pts[0])) >= 95 else "line"] += 1
    assert min(kinds.values()) > 20, kinds
    rows, drawn = dot_samples((100, 80), [[(101.0, 79.5)] * 5, [(101.2, 79.5)] * 5, [(0, 0)]], None, 7)   # 3번째는 표본이 너무 적어 버림
    assert len(rows) == 4 and rows[0][:8] == [7, 100, 80, 0, 0, 1, 0, 1.0] and rows[1][7] == -0.5 and abs(drawn[0] - np.hypot(1, 0.5)) < 1e-9
    print("selftest_shapes ok", kinds)


def selftest():
    selftest_shapes()
    tr = lambda *n: {"state": "down", "trail": [[i, 0, 0, 0.5, 1, 2] for i in n]}
    assert pen_rows(tr(1, 2), None) == ([], 2)                                    # 첫 읽기 전 것은 버림
    assert [t[0] for t in pen_rows(tr(1, 2, 3, 4), 2)[0]] == [3, 4]               # 새 것만, 빠짐없이
    assert pen_rows({"state": "hover", "bx": 1, "by": 2, "p": 0}, None) == ([[1, 1, 2, 0, None, None]], 1)
    def true(p, u):
        S = joint_signs(*(round(float(v), 3) for v in (*p, *u)))
        return np.array([1.5 * np.sin(p[0] / 25) + 0.8 * S[0], 1.2 * np.cos(p[1] / 20) - 0.6 * S[1] + 0.4 * S[2]])

    rng = np.random.default_rng(0)

    def draw(model, k):
        pts = random_shape(rng, (60, 240), (40, 165))
        meas = []
        for a, b, L, u in segments(pts):
            for s in np.arange(0, L, 0.7):
                p = a + u * s
                meas.append(p - predict(model, p, u) + true(p, u) + rng.normal(0, 0.15, 2))
        return samples(pts, meas, model, k)

    data = []
    for k in range(30):
        data += draw(None, k)[0]
    m = fit(data)
    after = [e for k in range(8) for e in draw(m, 100 + k)[1]]
    rms = float(np.sqrt(np.mean(np.square(after))))
    assert m["on"] and rms < 0.45 and rms < m["raw"] / 2, (m["on"], m["raw"], m["cv"], rms)
    import tempfile, shutil
    d = tempfile.mkdtemp()
    rows, drawn = draw(m, 200)
    stem = record(d, {**m, "history": [{"time": "t", "off": 1, "drawn": 0.1, "used": True}]}, rows, drawn, None)
    assert os.path.exists(stem + ".json") and os.path.exists(stem + ".png"), stem
    shutil.rmtree(d)
    noise = [r[:7] + [float(rng.normal())] for r in data]
    assert not fit(noise)["on"], "잡음만 있으면 꺼져야 함"
    print(f"selftest ok · 처음 보는 도형 오차 {m['raw']:.2f} → {rms:.2f} mm")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--shapes", type=int, default=6)
    ap.add_argument("--press", type=float, help="누름 mm (기본 2.5, --touch 면 처음 닿은 높이에서 1.0)")
    ap.add_argument("--touch", action="store_true", help="무작위 두 점 직선만 · 선마다 세 곳 높이·밀림 재기(line_check 와 같음) · 3점 맞추기 안 함 · residual_touch* 에 따로 학습")
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--wide", action="store_true", help="학습 범위를 작업 영역 거의 전체로 (높이 곡면을 넓게 잰 뒤에만)")
    ap.add_argument("--no-reg", action="store_true", help="시작 전 3점 맞추기 생략")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--no-fit", action="store_true", help="그리고 표본만 쌓음 (모델 계산은 --fit-only 로 따로. 계산하는 동안 팔이 쉬지 않게)")
    ap.add_argument("--fit-only", action="store_true", help="팔은 안 움직이고, 쌓인 표본 전체로 모델만 다시 계산")
    a = ap.parse_args()
    if a.selftest:
        return selftest()

    real = a.backend == "real"
    a.press = a.press if a.press is not None else (1.0 if a.touch else 2.5)
    a.no_reg = a.no_reg or a.touch
    if a.fit_only:
        name = ("residual_touch" if a.touch else "residual") + ("" if real else "_fake")
        lines = [json.loads(l) for l in open(name + "_data.jsonl", encoding="utf-8")]
        history = (load(name + ".json") or {}).get("history", [])
        rms = lambda v: float(np.sqrt(np.mean(np.square(v))))
        for rows in lines[len(history):]:               # --no-fit 로 쌓인 회차를 이력에 채움 (그때 모델은 꺼져 있었다고 봄)
            history.append({"peak": "-", "time": time.strftime("%m-%d %H:%M"), "off": round(rms([r[7] for r in rows]), 2), "drawn": round(rms([r[7] for r in rows]), 2), "used": False})
        model = {**fit_best(augment([r for rows in lines for r in rows])), "history": history}
        json.dump(model, open(name + ".json", "w", encoding="utf-8"))
        print("기록:", record("학습기록" if real else "학습기록_fake", model, lines[-1], [r[7] for r in lines[-1]], None, []))
        return print(f"모델 다시 계산 ({len(history)}회차까지): 보정 {'켬' if model['on'] else '끔'} · 예상 {model['raw']:.2f} → {model['cv']:.2f} mm · 누적 표본 {model['n']}개")
    if not a.no_reg:    # 태블릿이 밀린 것을 팔 오차로 배우지 않게
        cmd = [sys.executable, "-u", os.path.join(HERE, "register3.py")] + (["--backend", "real", "--port", a.port] if real else [])
        if subprocess.run(cmd).returncode:
            raise SystemExit("너무 크게 어긋났거나 펜이 안 닿았어요 → 학습을 시작하지 않음 (위 3점 맞추기 출력 확인)")
        time.sleep(1)

    import robot_link as rl
    import register3
    from so101_control.controller import ArmController, PlanError
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap
    from press_check import PenReader, touch_line
    from dot_center import LinkedBackend

    name = ("residual_touch" if a.touch else "residual") + ("" if real else "_fake")      # touch 는 누름·밀림 고침이 달라서 따로 배움
    data_path, model_path = name + "_data.jsonl", name + ".json"
    data = augment([r for line in open(data_path, encoding="utf-8") for r in json.loads(line)]) if os.path.exists(data_path) else []
    model = load(model_path)
    history = (model or {}).get("history", [])
    reg = None if a.no_reg else register3.load("reg.json" if real else "reg_fake.json")
    tp = json.load(open("tablet_pose.json")) if real else {}
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    xr, yr = (((15, 285), (15, 185)) if a.wide else ((70, 230), (55, 150))) if real else ((30, 170), (40, 165))    # --wide: 작업 영역 거의 전체. 단 가장자리 높이 곡면이 아직 틀려서(5~10 mm) 기본은 잰 범위만. 가짜 팔은 오른쪽이 안 닿음
    next_id = int(max((r[0] for r in data), default=-1)) + 1
    rng = np.random.default_rng(len(history) + next_id)      # next_id 도 넣음: --no-fit 로 이력이 안 늘어도 회차마다 다른 도형

    link = rl.SimLink(who="residual").start()
    if a.backend == "real" and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값·비상 정지가 안 됨) → 팔을 움직이지 않음. 시뮬레이터_실행.bat 를 켜세요")
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    backend.connect()
    new, drawn, pen_log, seq = [], [], [], None        # pen_log: 도형마다 펜이 보낸 값 전부
    try:
        ctrl = ArmController(backend=backend, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()
        ctrl.cfg.press_mm = a.press
        ctrl.cfg.lead_mm = 15.0                      # 시작점 앞에서 비스듬히 내려앉기
        ctrl.home()
        done = tries = 0
        targets = []
        while done < a.shapes and tries < a.shapes * 10:
            tries += 1
            pts = random_shape(rng, xr, yr, data + new, lines=a.touch)     # --touch 는 두 점 직선만 (점·면·긴 선은 안 나옴)
            dot = is_dot(pts)
            try:
                if dot:                                 # 점 작업: 같은 자리를 len(pts) 번 찍음 (획 하나 = 점 하나)
                    c = np.asarray(pts[0], float) - predict(model, pts[0], (0.0, 0.0), (0.0, 0.0, 0.0, 1.0, 0.0))
                    c = tuple(register3.aim(reg, c) if reg else c)
                    plan = ctrl.plan_strokes([[c]] * len(pts), speed=a.speed, t0=ctrl.t)
                else:
                    path = command_path(pts, model, reg, speed=a.speed)
                    if a.touch:
                        try:
                            path, touched, miss, moved = touch_line(ctrl, pen, path, pts[0], pts[1])
                        except SystemExit as e:          # F4·못 닿음: 지금까지 그린 선의 표본은 저장하고 끝냄
                            print(f"  {e} → 이번 회차 여기까지")
                            break
                        print(f"    ({pts[0][0]:.0f},{pts[0][1]:.0f})→({pts[1][0]:.0f},{pts[1][1]:.0f}) 높이 " + " ".join(f"{t['h']:+.1f}" for t in touched) + f" mm · 옮김 ({-moved[0]:+.1f}, {-moved[1]:+.1f})")
                    plan = ctrl.plan_strokes([path], speed=a.speed, t0=ctrl.t)
            except PlanError:
                continue
            targets.append([[float(v) for v in p] for p in pts])     # 태블릿에 빨간 목표선으로 계속 남김
            link.push(calib={"t": time.time(), "paths": targets, "phase": "잔차학습", "n": a.shapes, "done": done})
            got, stop = [], threading.Event()
            pen_log.append([])

            def watch():
                nonlocal seq
                while not stop.is_set():
                    r = pen.read()
                    if r:
                        more, seq = pen_rows(r, seq)
                        pen_log[-1].extend(more)
                    if r and r.get("state") == "down":
                        got.append((r["bx"], r["by"]))
                    elif got and got[-1] is not None:
                        got.append(None)                # 펜이 떨어진 자리 표시 (점 작업에서 찍은 횟수를 나눔)
                    time.sleep(0.02)

            th = threading.Thread(target=watch, daemon=True)
            th.start()
            ok = ctrl.execute(plan)
            stop.set(); th.join(1)
            if not ok:
                print("정지 요청으로 중단")
                break
            taps = [[]]
            for g in got:                               # None 으로 끊어 '한 번 닿은 구간'들로 나눔
                taps.append([]) if g is None else taps[-1].append(g)
            got = [g for g in got if g is not None]
            if dot:
                rows, err = dot_samples(pts[0], taps, model, next_id + done)
            else:
                rows, err = samples(pts, got, model, next_id + done, a.speed) if got else ([], [])
            done += 1
            new += rows; drawn += err
            kind = f"점 {len(pts)}번" if dot else "직선" if len(pts) == 2 else f"{len(pts) - 1}각형"
            print(f"  {done}/{a.shapes} {kind}: 표본 {len(rows)}개" + (f", 오차 RMS {np.sqrt(np.mean(np.square(err))):.2f} mm" if err else " (펜이 안 닿음)"))
        if not ctrl.halted:
            ctrl.home()
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐). 정지(halted)면 home 이 스스로 거부
            ctrl.home()
        except Exception:
            pass
        backend.disconnect()
        link.close()

    if len(new) < 12:
        raise SystemExit("접촉 표본이 너무 적어서 저장하지 않음. --press 를 0.5 늘려 보세요.")
    with open(data_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(new) + "\n")
    rms = lambda v: float(np.sqrt(np.mean(np.square(v))))
    if a.no_fit:                                        # 표본과 펜 원본만 남기고 끝 (모델은 --fit-only 가 따로 계산)
        folder = "학습기록" if real else "학습기록_fake"
        os.makedirs(folder, exist_ok=True)
        raw = os.path.join(folder, time.strftime("raw_%m%d_%H%M%S.json"))
        json.dump({"reg": reg, "samples": new, "drawn": drawn, "targets": targets, "pen_cols": "seq, bx, by, 필압, 틸트x, 틸트y", "pen": pen_log}, open(raw, "w", encoding="utf-8"))
        return print(f"표본만 저장 (모델 계산 안 함): {len(new)}개 · 그려진 오차 {rms(drawn):.2f} mm · 원본 {raw}")
    peak = " · ".join(f"{t}/{load:.0f}" for _, (t, load) in sorted(getattr(inner, "peak", {}).items())) or "-"
    history.append({"peak": peak, "time": time.strftime("%m-%d %H:%M"), "off": round(rms([r[7] for r in new]), 2), "drawn": round(rms(drawn), 2), "used": bool(model and model.get("on"))})
    model = {**fit_best(data + new), "history": history}
    json.dump(model, open(model_path, "w", encoding="utf-8"))
    print("기록:", record(("학습기록" if real else "학습기록_fake") + ("_touch" if a.touch else ""), model, new, drawn, reg, pen_log))
    h = history[-1]
    print(f"결과 {len(history)}회차: 그려진 오차 {h['drawn']:.2f} mm" + (f" (보정 안 했으면 {h['off']:.2f})" if h["used"] else " (보정 없이 그림)"))
    print(f"다음부터 보정 {'켬' if model['on'] else '끔 (아직 처음 보는 도형에서 안 나아짐)'}: 예상 {model['raw']:.2f} → {model['cv'] if model['on'] else model['raw']:.2f} mm · 누적 표본 {model['n']}개")


if __name__ == "__main__":
    main()
