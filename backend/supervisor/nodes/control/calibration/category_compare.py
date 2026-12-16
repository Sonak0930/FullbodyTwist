"""분류별 모델 비교 (오프라인, 팔 안 씀): 범용 신경망 하나 vs 방향 구간별 vs 방향 + 동작 종류별.
같은 도형 묶음 교차검증 (model_compare.cv 와 같은 접기), 입력 11개 · 은닉 32×2 · 200 에포크 · 감쇠 1e-2 (지금 실물 모델과 같음).
분류 안 표본이 MIN_N 보다 적으면 그 분류는 범용 모델 예측을 씀.

    python backend/supervisor/nodes/control/calibration/category_compare.py [--data residual_p10_data.jsonl]
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))
import model_compare as mc

MIN_N = 150
DIRS = ["+x", "+y", "-x", "-y"]


def direction(d):
    """선 방향 4구간 (진행 방향 기준, 45° 경계). 점 작업(u = 0) = '점'"""
    ux, uy = d[:, 3], d[:, 4]
    k = np.round(np.arctan2(uy, ux) / (np.pi / 2)).astype(int) % 4
    out = np.array([DIRS[i] for i in k], dtype=object)
    out[np.hypot(ux, uy) < 0.5] = "점"
    return out


def motion(d):
    """동작 종류: 점 / 꺾인 곳 근처 (앞 선분과 30° 넘게 꺾임, 선분 시작 10 mm 안) / 곧은 구간"""
    out = np.full(len(d), "곧음", dtype=object)
    cos_turn, s_from = d[:, 11], d[:, 9]
    out[(cos_turn < np.cos(np.radians(30))) & (s_from < 10)] = "꺾임"
    out[np.hypot(d[:, 3], d[:, 4]) < 0.5] = "점"
    return out


def cv_by(cat, d, z, folds=4, make=lambda: mc.MLP(32, 200, 1e-2)):
    """분류마다 따로 학습 (cat=None 이면 범용 하나). 반환: 뺀 데이터의 남는 오차 (행마다)"""
    ids = np.unique(d[:, 0])
    f = np.searchsorted(ids, d[:, 0]) % folds
    n, e = d[:, 5:7], d[:, 7]
    left = np.zeros(len(d))
    for k in range(folds):
        te, tr = f == k, f != k
        g = make().fit(z[tr], n[tr], e[tr])
        pred = g.predict(z[te], n[te])
        if cat is not None:
            for c in np.unique(cat):
                trc, tec = tr & (cat == c), (cat == c)[te]
                if trc.sum() >= MIN_N and tec.any():
                    pred[tec] = make().fit(z[trc], n[trc], e[trc]).predict(z[te][tec], n[te][tec])
        left[te] = e[te] - pred
    return left


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="residual_p10_data.jsonl")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        d = np.zeros((6, 13)); d[:, 3:5] = [[1, 0], [0, 1], [-1, 0], [0, -1], [0, 0], [0.9, 0.1]]; d[:, 11] = 1.0
        assert list(direction(d)) == ["+x", "+y", "-x", "-y", "점", "+x"], direction(d)
        d[1, 11], d[1, 9] = 0.0, 3.0
        assert list(motion(d)) == ["곧음", "꺾임", "곧음", "곧음", "점", "곧음"], motion(d)
        return print("selftest ok")
    d = mc.load(a.data)
    z = mc.joint_z(d, extra=True)
    dr, mo = direction(d), motion(d)
    combo = np.array([f"{x}·{y}" for x, y in zip(dr, mo)], dtype=object)
    raw = mc.rms(d[:, 7])
    print(f"표본 {len(d)}개, 도형 {len(np.unique(d[:, 0]))}개, 보정 없음 RMS {raw:.3f} mm")
    print("분류별 표본:", {c: int((combo == c).sum()) for c in np.unique(combo)})
    res, per = {}, {}
    a8 = np.round(np.arctan2(d[:, 4], d[:, 3]) / (np.pi / 4)).astype(int) % 8
    dr8 = np.array([f"d{k}" for k in a8], dtype=object); dr8[np.hypot(d[:, 3], d[:, 4]) < 0.5] = "점"
    print("8방향 표본:", {c: int((dr8 == c).sum()) for c in np.unique(dr8)})
    for name, cat in [("범용 하나", None), ("방향 구간별", dr), ("8방향 구간별", dr8), ("방향 + 동작 종류별", combo)]:
        t = time.time()
        left = cv_by(cat, d, z)
        res[name] = round(mc.rms(left), 3)
        per[name] = {c: round(mc.rms(left[dr == c]), 3) for c in np.unique(dr)}
        print(f"  {name:12s} 처음 보는 도형 RMS {res[name]:.3f} mm · 방향별 {per[name]} · {time.time() - t:.0f}초", flush=True)
    per["보정 없음"] = {c: round(mc.rms(d[dr == c, 7]), 3) for c in np.unique(dr)}
    path = time.strftime("runs_real/category_%m%d_%H%M.json")
    json.dump({"n": len(d), "raw": round(raw, 3), "cv": res, "by_direction": per, "min_n": MIN_N,
               "counts": {c: int((combo == c).sum()) for c in np.unique(combo)}}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print("저장:", path)


if __name__ == "__main__":
    main()
