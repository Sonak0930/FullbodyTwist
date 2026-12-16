"""step_probe 직선 기록 + pen_hid --log 전체 기록 → 선 연속성·필압·원인 단서 (반복마다 한 줄).

    python backend/supervisor/nodes/control/calibration/line_quality.py --pen runs_real/pen_raw_1213.jsonl runs_real/step_1213_17*_ctrl.jsonl

한 반복의 '선 긋는 구간' = stroke 첫 명령 ~ 마지막 명령 (같은 perf_counter_ns 시계).
- cover / breaks / longest : continuity.py 와 같은 계산 (목표선 = --from→--to, 보정 전)
- lifts  : 선 긋는 동안 down → hover/out 으로 바뀐 횟수 (펜이 실제로 뜸). 보고서가 안 온 빈틈(>30 ms)은 gaps 로 따로
- p_mean / p_std / p_low : 필압 (0~1), p_low = 0.05 미만 비율
- 상관 r(필압, x) : 선 위 위치 (높이 지도·판 기울기면 위치를 따라 변함)
  r(필압, 관절 지연) : 명령−엔코더 (lift·elbow, 서보가 못 따라가 눌림이 변하면)
  hf : 필압의 빠른 흔들림 비율 (10 표본 이동평균을 뺀 표준편차 / 전체 표준편차, 떨림이면 큼)
"""
import argparse, glob, json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE)
from continuity import continuity


def corr(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    return float(np.corrcoef(a, b)[0, 1]) if len(a) > 5 and a.std() > 1e-9 and b.std() > 1e-9 else float("nan")


def analyze(ctrl_path, pen):
    L = [json.loads(l) for l in open(ctrl_path, encoding="utf-8")]
    meta = L[0]
    cmds = [x for x in L if x["k"] == "cmd"]
    out = []
    for r in meta.get("reps", []):
        a, n = r["stroke_first"], r["stroke_n"]
        if a + n > len(cmds):
            continue
        t0, t1 = cmds[a]["t_w0"], cmds[a + n - 1]["t_w0"]
        rows = pen[(pen[:, 0] >= t0) & (pen[:, 0] <= t1)]
        if not len(rows):
            out.append({"run": meta["run_id"], "rep": r["rep"], "note": "펜 기록 없음"}); continue
        down = rows[:, 1] == 1
        lifts = int(((rows[:-1, 1] == 1) & (rows[1:, 1] != 1)).sum())
        gaps = int((np.diff(rows[:, 0]) > 30e6).sum())
        line = [list(map(float, meta["from"])), list(map(float, meta["to"]))]
        c = continuity(rows[down][:, 2:4], [line])
        p = rows[down][:, 4]
        u = np.subtract(line[1], line[0]); u = u / np.linalg.norm(u)
        s = (rows[down][:, 2:4] - line[0]) @ u
        tc = np.array([x["t_w0"] for x in cmds[a:a + n]]); lag = np.array([x.get("lag_deg") or [0] * 5 for x in cmds[a:a + n]], float)
        k = np.clip(np.searchsorted(tc, rows[down][:, 0]), 0, n - 1)
        hf = float("nan")
        if len(p) > 20:
            sm = np.convolve(p, np.ones(10) / 10, mode="same")
            hf = float((p - sm)[10:-10].std() / max(p.std(), 1e-9))
        nrm = np.array([-u[1], u[0]]); Ln = float(np.linalg.norm(np.subtract(line[1], line[0])))
        mid = (s > 2) & (s < Ln - 2)
        off = (rows[down][:, 2:4] - line[0]) @ nrm
        lat = {"lat_mean": round(float(off[mid].mean()), 3), "lat_rms": round(float(np.sqrt((off[mid] ** 2).mean())), 3)} if mid.any() else {}
        d = "+x" if abs(u[0]) > abs(u[1]) and u[0] > 0 else "-x" if abs(u[0]) > abs(u[1]) else "+y" if u[1] > 0 else "-y"
        out.append({"run": meta["run_id"], "rep": r["rep"], "dir": d, "from": meta["from"], "speed": meta["speed"], "model": bool(meta.get("residual")),
                    "cover": c["cover"], "breaks": c["breaks"], "longest": c["longest_mm"], "lifts": lifts, "gaps": gaps, "n": int(len(rows)),
                    "p_mean": round(float(p.mean()), 3) if len(p) else None, "p_std": round(float(p.std()), 3) if len(p) else None,
                    "p_low": round(float((p < 0.05).mean()), 3) if len(p) else None, "r_p_pos": round(corr(p, s), 2),
                    "r_p_lag_lift": round(corr(p, lag[k, 1]), 2), "r_p_lag_elbow": round(corr(p, lag[k, 2]), 2), "hf": round(hf, 2), **lat})
    return out


def load_pen(path):
    rows = []
    for l in open(path, encoding="utf-8"):
        try:
            x = json.loads(l)
        except ValueError:
            continue
        if x.get("bx") is None:
            rows.append([x["t"], 0, np.nan, np.nan, 0.0]); continue
        rows.append([x["t"], 1 if x.get("st") == "down" else 0, x["bx"], x["by"], x.get("p") or 0.0])
    a = np.array(rows, float)
    return a[np.argsort(a[:, 0])]


def selftest():
    t = np.arange(0, 1000) * 5e6
    pen = np.c_[t, np.ones(1000), np.linspace(0, 100, 1000), np.zeros(1000), np.full(1000, 0.5)]
    pen[400:450, 1] = 0                                                 # 50 보고서 동안 뜸
    meta = {"k": "meta", "run_id": "t", "from": [0, 0], "to": [100, 0], "speed": 20, "residual": True,
            "reps": [{"rep": 1, "stroke_first": 0, "stroke_n": 100}]}
    cmds = [{"k": "cmd", "t_w0": float(i * 50e6), "lag_deg": [0, 0, 0, 0, 0]} for i in range(100)]
    import tempfile
    f = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8")
    f.write("\n".join(json.dumps(x) for x in [meta] + cmds)); f.close()
    r = analyze(f.name, pen)[0]
    os.unlink(f.name)
    assert r["lifts"] == 1 and r["breaks"] == 1 and 4 < r["longest"] < 6.5 and r["dir"] == "+x", r
    print("selftest ok")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--pen")
    ap.add_argument("ctrl", nargs="*")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        selftest(); sys.exit()
    pen = load_pen(a.pen)
    res = [r for p in sorted(sum((glob.glob(c) for c in a.ctrl), [])) for r in analyze(p, pen)]
    for r in res:
        print(json.dumps(r, ensure_ascii=False))
    out = "runs_real/line_quality_" + os.path.basename(a.pen).replace(".jsonl", ".json")
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print("저장:", out)
