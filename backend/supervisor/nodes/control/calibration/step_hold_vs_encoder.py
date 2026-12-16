"""같은 펜 좌표가 이어진 구간(2개 이상 보고서)마다: 그 동안 엔코더가 변했나 / 명령(정수 목표값)이 변했나 / 명령이 몇 번 나갔나.
    python backend/supervisor/nodes/control/calibration/step_hold_vs_encoder.py --ctrl runs_real/step_..._ctrl.jsonl --pen runs_real/pen_log.jsonl"""
import argparse, json
import numpy as np
ap = argparse.ArgumentParser(); ap.add_argument("--ctrl", required=True); ap.add_argument("--pen", required=True)
ap.add_argument("--x-lo", type=float, default=110); ap.add_argument("--x-hi", type=float, default=190)
a = ap.parse_args()
jl = lambda p: [json.loads(l) for l in open(p, encoding="utf-8") if l.strip()]
rows = jl(a.ctrl); meta, ev = rows[0], rows[1:]
pen = sorted(jl(a.pen), key=lambda p: p["t"])
enc = [e for e in ev if e["k"] == "enc" and e["phase"] == "pre_write"]; cmd = [e for e in ev if e["k"] == "cmd"]
te, tc = np.array([e["t1"] for e in enc]), np.array([c["t_w0"] for c in cmd])
for cond in sorted({r["cond"] for r in meta["reps"]}):
    tot = enc_same = enc_move = goal_move = ncmd = 0
    for r in [r for r in meta["reps"] if r["cond"] == cond]:
        t = {e["k"]: e["t"] for e in ev if e["k"] in ("rep_start", "rep_end") and e["rep"] == r["rep"] and e["cond"] == cond}
        M = [p for p in pen if t["rep_start"] <= p["t"] <= t["rep_end"] and p["st"] == "down" and a.x_lo <= p["bx"] <= a.x_hi]
        k = 0
        while k < len(M):
            j = k
            while j + 1 < len(M) and (M[j + 1]["bx"], M[j + 1]["by"]) == (M[k]["bx"], M[k]["by"]):
                j += 1
            if j > k and j + 1 < len(M):
                t0, t1 = M[k]["t"], M[j + 1]["t"]
                ie = np.where((te >= t0) & (te <= t1))[0]; ic = np.where((tc >= t0) & (tc <= t1))[0]
                if len(ie) >= 2 and len(ic) >= 1:
                    tot += 1
                    R = np.array([enc[i]["raw"] for i in ie]); G = np.array([cmd[i]["goal"] for i in ic])
                    enc_same += int((R == R[0]).all()); enc_move += int(not (R == R[0]).all())
                    goal_move += int(not (G == G[0]).all()); ncmd += len(ic)
            k = j + 1
    print(f"조건 {cond}: 같은 좌표 구간 {tot}개 · 그 동안 엔코더 5개 전부 안 변함 {enc_same}개 ({100 * enc_same / max(tot, 1):.0f}%) · 변함 {enc_move} · 명령 정수값이 변한 구간 {goal_move} · 구간당 명령 평균 {ncmd / max(tot, 1):.1f}개")
