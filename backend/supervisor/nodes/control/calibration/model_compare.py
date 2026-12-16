"""오프라인 모델 비교 (팔 안 움직임): residual_data.jsonl 의 표본으로, '처음 보는 도형'에서 어느 모델이 오차를 더 줄이는지 겨룸.
평가 = 도형 단위 교차검증 (도형 4묶음으로 나눠 한 묶음씩 빼고 학습 → 뺀 묶음 예측). 값 = 남는 오차 RMS (mm).

    python backend/supervisor/nodes/control/calibration/model_compare.py --selftest
    python backend/supervisor/nodes/control/calibration/model_compare.py
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]


def load(path="residual_data.jsonl"):
    """[[shape, x, y, ux, uy, nx, ny, e]] (도형 번호는 회차를 넘어 겹치지 않게)"""
    out = []
    for r, line in enumerate(open(path, encoding="utf-8")):
        for row in json.loads(line):
            out.append([row[0] + 100 * r] + row[1:])
    import residual
    return np.array(residual.augment(out), float)


def joint_z(d, extra=False, more=False):
    """모델 입력: 위치(mm) + 관절 회전 방향(−1..1). 위치는 30 mm 를 1 로 줄임. extra=True 면 + 속도·선분 안 위치·꺾임 5개"""
    import residual
    S = np.array([residual.joint_signs(*(round(float(v), 3) for v in (r[1], r[2], r[3], r[4]))) for r in d])
    z = np.c_[d[:, 1:3] / 30.0, S]
    if extra:
        import residual
        z = np.c_[z, [residual.xz(*r[8:13]) for r in d]]
    if more:
        z = np.c_[z, [residual.joint_more(*(round(float(v), 3) for v in (r[1], r[2], r[3], r[4]))) for r in d]]
    return z


def rms(a):
    return float(np.sqrt(np.mean(np.square(a))))


# ---- 모델: fit(z, n, e) → predict(z, n) (n = 선에 수직 방향, 반환 = 예상 e)
class Zero:
    def fit(self, z, n, e, d=None): return self
    def predict(self, z, n, d=None): return np.zeros(len(z))


class Ridge:
    """지금 쓰는 모델 (residual.py 의 가우시안 묶음 + 관절 방향)"""
    def __init__(self, sig=25.0, lam=30.0): self.sig, self.lam = sig, lam

    def fit(self, z, n, e, d=None):
        import residual
        rows = np.c_[d[:, 1:3], d[:, 3:5], n, e]
        self.w = residual.solve(rows, self.sig, self.lam)
        return self

    def predict(self, z, n, d=None):
        import residual
        F = residual.features(d[:, 1:3], d[:, 3:5], self.sig)
        return ((F @ self.w) * n).sum(1)


class Kernel:
    """커널 릿지: 입력(위치+관절 방향)이 비슷하면 오차도 비슷하다 (가우시안 커널). 2차원 오차를 n 으로 사영해 맞춤"""
    def __init__(self, s=1.0, lam=1.0): self.s, self.lam = s, lam

    def k(self, a, b): return np.exp(-((a[:, None] - b[None]) ** 2).sum(-1) / (2 * self.s ** 2))

    def fit(self, z, n, e, d=None):
        self.z = z
        K = self.k(z, z)
        P = np.c_[K * n[:, :1], K * n[:, 1:]]
        self.a = np.linalg.solve(P.T @ P + self.lam * np.eye(P.shape[1]), P.T @ e)
        return self

    def predict(self, z, n, d=None):
        K = self.k(z, self.z)
        N = len(self.z)
        return (K @ self.a[:N]) * n[:, 0] + (K @ self.a[N:]) * n[:, 1]


class MLP:
    """작은 신경망 (은닉 2층 × 32, 세 개 평균, 가중치 감쇠). 출력 2개 = 오차 벡터, 학습은 n 으로 사영한 값에 맞춤"""
    def __init__(self, h=32, epochs=800, wd=1e-3, seeds=3): self.h, self.epochs, self.wd, self.seeds = h, epochs, wd, seeds

    def _net(self, rng, din):
        h = self.h
        return [rng.normal(0, 1 / np.sqrt(din), (din, h)), np.zeros(h), rng.normal(0, 1 / np.sqrt(h), (h, h)), np.zeros(h),
                rng.normal(0, 0.1 / np.sqrt(h), (h, 2)), np.zeros(2)]

    @staticmethod
    def _fwd(p, z):
        a1 = np.tanh(z @ p[0] + p[1]); a2 = np.tanh(a1 @ p[2] + p[3])
        return a1, a2, a2 @ p[4] + p[5]

    def fit(self, z, n, e, d=None):
        self.nets = []
        for sd in range(self.seeds):
            rng = np.random.default_rng(sd)
            p = self._net(rng, z.shape[1]); m = [np.zeros_like(q) for q in p]; v = [np.zeros_like(q) for q in p]
            for t in range(1, self.epochs + 1):
                a1, a2, o = self._fwd(p, z)
                r = (o * n).sum(1) - e                            # 사영 오차
                go = (2 * r / len(z))[:, None] * n
                g4, g5 = a2.T @ go, go.sum(0)
                d2 = (go @ p[4].T) * (1 - a2 ** 2)
                g2, g3 = a1.T @ d2, d2.sum(0)
                d1 = (d2 @ p[2].T) * (1 - a1 ** 2)
                g = [z.T @ d1, d1.sum(0), g2, g3, g4, g5]
                for i in range(6):                                # Adam
                    g[i] = g[i] + self.wd * p[i]
                    m[i] = 0.9 * m[i] + 0.1 * g[i]; v[i] = 0.999 * v[i] + 0.001 * g[i] ** 2
                    p[i] = p[i] - 0.01 * (m[i] / (1 - 0.9 ** t)) / (np.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-8)
            self.nets.append(p)
        return self

    def predict(self, z, n, d=None):
        return np.mean([(self._fwd(p, z)[2] * n).sum(1) for p in self.nets], axis=0)


def cv(model_fn, d, z, folds=4):
    """도형 묶음별 교차검증 → (뺀 데이터의 남는 오차 RMS, 보정 없을 때 RMS)"""
    ids = np.unique(d[:, 0])
    f = np.searchsorted(ids, d[:, 0]) % folds
    n, e = d[:, 5:7], d[:, 7]
    left = np.zeros(len(d))
    for k in range(folds):
        te = f == k
        m = model_fn().fit(z[~te], n[~te], e[~te], d=d[~te])
        left[te] = e[te] - m.predict(z[te], n[te], d=d[te])
    return rms(left), rms(e)


def new_round(model_fn, d, z):
    """마지막 회차를 뺀 모든 회차로 학습 → 마지막 회차 (진짜 '다음 회차' 예측)"""
    last = d[:, 0] >= 100 * int(d[:, 0].max() // 100)
    m = model_fn().fit(z[~last], d[~last, 5:7], d[~last, 7], d=d[~last])
    return rms(d[last, 7] - m.predict(z[last], d[last, 5:7], d=d[last])), rms(d[last, 7])


def selftest():
    rng = np.random.default_rng(0)
    N = 200
    x = rng.uniform(0, 8, (N, 2)); u = rng.normal(size=(N, 2)); u /= np.linalg.norm(u, axis=1, keepdims=True)
    n = np.c_[-u[:, 1], u[:, 0]]
    true = np.c_[np.sin(x[:, 0]), np.cos(x[:, 1])]                # 위치에 따라 매끄럽게 변하는 오차 벡터
    e = (true * n).sum(1)
    z = np.c_[x, np.zeros((N, 4))]
    d = np.c_[np.arange(N) % 8, x * 30, u, n, e]
    for fn in (lambda: Kernel(1.0, 0.1), lambda: MLP(epochs=400)):
        left, raw = cv(fn, d, z)
        assert left < 0.6 * raw, (left, raw)
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    d = load()
    z = joint_z(d)
    print(f"표본 {len(d)}개, 도형 {len(np.unique(d[:, 0]))}개, 보정 없을 때 RMS {rms(d[:, 7]):.3f} mm")
    cands = [("보정 없음", "-", lambda: Zero())]
    cands += [(f"릿지 σ{s:.0f} λ{l:.0f}", "릿지 회귀 (현재 방식)", (lambda s=s, l=l: Ridge(s, l))) for s in (12.0, 25.0) for l in (10.0, 30.0)]
    cands += [(f"커널 s{s} λ{l}", "커널 릿지 (위치+관절 방향)", (lambda s=s, l=l: Kernel(s, l))) for s in (0.6, 1.0, 1.6) for l in (0.3, 1.0, 3.0)]
    cands += [(f"신경망 h{h} wd{w}", "신경망 2층, 3개 평균", (lambda h=h, w=w: MLP(h, 600, w))) for h in (16, 32) for w in (1e-3, 1e-2)]
    rows = []
    for name, kind, fn in cands:
        t = time.time()
        left, raw = cv(fn, d, z)
        nl, nraw = new_round(fn, d, z)
        rows.append([name, kind, round(left, 3), round(nl, 3), round(time.time() - t, 1)])
        print(f"  {name:22s} 도형교차검증 {left:.3f} · 다음 회차 예측 {nl:.3f} (보정 없음 {nraw:.3f}) · {time.time() - t:.0f}초")
    best = min(rows[1:], key=lambda r: r[2])
    print(f"가장 좋은 것: {best[0]} ({best[1]}) {best[2]:.3f} mm")
    path = time.strftime("runs_real/models_%m%d_%H%M.json")
    json.dump({"title": "모델 비교 (오프라인)", "cols": ["후보", "모델", "처음 보는 도형 RMS mm", "다음 회차 예측 RMS mm", "걸린 초"],
               "rows": rows, "model": f"표본 {len(d)}개, 보정 없음 {rms(d[:, 7]):.3f} mm"}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print("저장:", path)


if __name__ == "__main__":
    main()
