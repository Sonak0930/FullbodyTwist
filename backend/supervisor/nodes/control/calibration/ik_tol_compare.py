"""IK 위치 종료 기준 0.3 vs 0.1 mm 재생 비교 (선 그리기 구간만 기준 변경).
재실행 (실물 포트 안 엶):
  python backend/supervisor/nodes/control/calibration/ik_replay.py --out runs_real/ik_tol --tag tol0.3 --state-out runs_real/ik_tol/state.json
  python backend/supervisor/nodes/control/calibration/ik_replay.py --out runs_real/ik_tol --tag tol0.1 --stroke-pos-mm 0.1 --state-in runs_real/ik_tol/state.json
  python backend/supervisor/nodes/control/calibration/ik_tol_compare.py --dir runs_real/ik_tol --ctrl runs_real/step_1210_090853_ctrl.jsonl"""
import argparse, csv, json, os
import numpy as np
ap = argparse.ArgumentParser(); ap.add_argument("--dir", default="runs_real/ik_tol"); ap.add_argument("--ctrl", default="runs_real/step_1210_090853_ctrl.jsonl")
ap.add_argument("--x-lo", type=float, default=110); ap.add_argument("--x-hi", type=float, default=190); a = ap.parse_args()
meta = json.loads(open(a.ctrl, encoding="utf-8").readline())
ev = [json.loads(l) for l in open(a.ctrl, encoding="utf-8")][1:]
cmd = {e["cmd"]: e for e in ev if e["k"] == "cmd"}
def load(tag):
    d = {}
    for r in csv.DictReader(open(f"{a.dir}/ik_replay_{tag}_steps.csv", encoding="utf-8-sig")):
        if r["segment"] == "stroke": d[(r["cond"], int(r["rep"]), int(r["step"]))] = r
    return d
D = {"0.3": load("tol0.3"), "0.1": load("tol0.1")}
f = float; ints = lambda r: np.array([int(r[f"sent_int_{i}"]) for i in range(1, 6)]); qs = lambda r: np.array([f(r[f"ik_out_{i}_deg"]) for i in range(5)])
out = []
P = lambda s="": (print(s), out.append(s))
reps = [r for r in meta["reps"] if r["cond"] == "B"]
# ---- 스텝별 CSV
rows = []
for rep in reps:
    n = rep["stroke_n"]; mid = [(a.x_lo <= x[0] <= a.x_hi) for x in rep["stroke_work_mm"]]
    for j in range(n):
        row = {"rep": f"B{rep['rep']}", "step": j, "orig_cmd_no": rep["stroke_first"] + j, "work_x_mm": rep["stroke_work_mm"][j][0], "mid_section": mid[j]}
        for t, d in D.items():
            r = d[("B", rep["rep"], j)]; pv = d.get(("B", rep["rep"], j - 1))
            row.update({f"adv_mm_{t}": r["target_advance_mm"], f"pre_err_mm_{t}": r["pos_err0_mm"], f"updates_{t}": r["n_updates"], f"exit_{t}": r["exit_reason"],
                        f"post_err_mm_{t}": r["pos_err_final_mm"], f"ok_{t}": r["ik_ok"],
                        f"dq_vs_prev_deg_{t}": float(np.abs(qs(r) - qs(pv)).max()) if pv else "", f"int_same_as_prev_{t}": bool((ints(r) == ints(pv)).all()) if pv else "",
                        f"dint_max_{t}": int(np.abs(ints(r) - ints(pv)).max()) if pv else "", f"ints_{t}": ",".join(map(str, ints(r)))})
        rows.append(row)
os.makedirs(a.dir, exist_ok=True)
csvp = f"{a.dir}/ik_tol_compare_steps.csv"
with open(csvp, "w", newline="", encoding="utf-8-sig") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
# ---- 지표
def stats(d, rep):
    n = rep["stroke_n"]; mid = [(a.x_lo <= x[0] <= a.x_hi) for x in rep["stroke_work_mm"]]
    S = [d[("B", rep["rep"], j)] for j in range(n)]
    pairs = [j for j in range(1, n) if mid[j] and mid[j - 1]]
    m = dict(n=n, pairs=len(pairs))
    m["int"] = sum((ints(S[j]) == ints(S[j - 1])).all() for j in pairs)
    m["q"] = sum((qs(S[j]) == qs(S[j - 1])).all() for j in pairs)
    m["zero"] = sum(S[j]["n_updates"] == "0" for j in pairs)
    m["intonly"] = sum(((ints(S[j]) == ints(S[j - 1])).all() and not (qs(S[j]) == qs(S[j - 1])).all()) for j in pairs)
    m["dq"] = [float(np.abs(qs(S[j]) - qs(S[j - 1])).max()) for j in pairs]
    m["dint"] = [int(np.abs(ints(S[j]) - ints(S[j - 1])).max()) for j in pairs]
    m["post"] = [f(s["pos_err_final_mm"]) for s in S]; m["upd"] = [int(s["n_updates"]) for s in S]
    m["cap"] = sum(int(s["n_updates"]) >= 200 for s in S); m["fail"] = sum(s["ik_ok"] != "True" for s in S); m["last"] = f(S[-1]["pos_err_final_mm"])
    return m
M = {t: [stats(D[t], r) for r in reps] for t in D}
# 기준값 검증: 원본 로그
og = sum((cmd[r["stroke_first"] + j]["q_deg"] == cmd[r["stroke_first"] + j - 1]["q_deg"]) for r in reps for j in range(1, r["stroke_n"]) if all(a.x_lo <= r["stroke_work_mm"][k][0] <= a.x_hi for k in (j, j - 1)))
oi = sum((cmd[r["stroke_first"] + j]["goal"] == cmd[r["stroke_first"] + j - 1]["goal"]) for r in reps for j in range(1, r["stroke_n"]) if all(a.x_lo <= r["stroke_work_mm"][k][0] <= a.x_hi for k in (j, j - 1)))
tot = lambda t, k: sum(m[k] for m in M[t]); P_ = tot("0.3", "pairs")
P("## 0. 기준값 검증 (0.3 mm 재생 vs 원본)")
P(f"- 직선 구간 스텝 수: 재생 {sum(m['n'] for m in M['0.3'])} / 원본 {sum(r['stroke_n'] for r in reps)} (B1·B2·B3) → 일치. 두 조건 모두 같은 {sum(m['n'] for m in M['0.1'])}.")
P(f"- 중앙 구간 x {a.x_lo:g}~{a.x_hi:g} mm 연속 쌍: {P_}. 목표각 5개 반복: 재생 {tot('0.3','q')} / 원본 로그 {og} · 정수 목표값 반복: 재생 {tot('0.3','int')} / 원본 로그 {oi}  (친구 기준 600/1279, 625/1279)")
P("\n## 1. 정수 목표값 반복 (중앙 구간, 다섯 서보 모두 직전과 같음)")
P("| 반복 | 쌍 | 0.3 mm | 0.1 mm | 차이 |"); P("|---|---|---|---|---|")
for i, r in enumerate(reps):
    a3, a1 = M["0.3"][i], M["0.1"][i]
    P(f"| B{r['rep']} | {a3['pairs']} | {a3['int']} ({100*a3['int']/a3['pairs']:.1f}%) | {a1['int']} ({100*a1['int']/a1['pairs']:.1f}%) | {100*(a1['int']-a3['int'])/a3['pairs']:+.1f} %p |")
P(f"| **합계** | {P_} | {tot('0.3','int')} ({100*tot('0.3','int')/P_:.1f}%) | {tot('0.1','int')} ({100*tot('0.1','int')/P_:.1f}%) | {100*(tot('0.1','int')-tot('0.3','int'))/P_:+.1f} %p |")
P("\n## 2. 반복의 종류 (중앙 구간 쌍 기준 합계)")
P("| | 0.3 mm | 0.1 mm |"); P("|---|---|---|")
for lab, k in (("IK 갱신 0회(첫 검사 종료)", "zero"), ("다섯 목표각 모두 반복", "q"), ("목표각은 달랐지만 정수 변환 뒤 같음", "intonly"), ("정수 목표값 반복(합)", "int")):
    P(f"| {lab} | {tot('0.3',k)} | {tot('0.1',k)} |")
P("\n## 3. 연속 명령 사이 변화량 (중앙 구간 쌍)")
P("| | 0.3 mm | 0.1 mm |"); P("|---|---|---|")
for lab, k, fmt in (("최대 관절각 변화 중앙값/95%/최대 (°)", "dq", "{:.3f}/{:.3f}/{:.3f}"), ("정수 명령 변화(5개 중 최대) 중앙값/95%/최대 (틱)", "dint", "{:.0f}/{:.0f}/{:.0f}")):
    c = {t: np.concatenate([m[k] for m in M[t]]) for t in M}
    P(f"| {lab} | " + " | ".join(fmt.format(np.median(c[t]), np.percentile(c[t], 95), c[t].max()) for t in ("0.3", "0.1")) + " |")
P("\n## 4. IK 계산 결과 (직선 구간 전체 스텝)")
P("| | 0.3 mm | 0.1 mm |"); P("|---|---|---|")
c = {t: np.concatenate([m["post"] for m in M[t]]) for t in M}; u = {t: np.concatenate([m["upd"] for m in M[t]]) for t in M}
P("| 계산 후 위치오차 중앙/95%/최대 (mm) | " + " | ".join(f"{np.median(c[t]):.3f}/{np.percentile(c[t],95):.3f}/{c[t].max():.3f}" for t in ("0.3", "0.1")) + " |")
P("| 갱신 횟수 평균/최대 | " + " | ".join(f"{u[t].mean():.2f}/{u[t].max()}" for t in ("0.3", "0.1")) + " |")
P("| 반복 한도(200) 도달 | " + " | ".join(str(tot(t, "cap")) for t in ("0.3", "0.1")) + " |")
P("| 최종 실패 | " + " | ".join(str(tot(t, "fail")) for t in ("0.3", "0.1")) + " |")
P("| 마지막 목표점의 모델상 위치오차 (B1/B2/B3, mm) | " + " | ".join("/".join(f"{m['last']:.3f}" for m in M[t]) for t in ("0.3", "0.1")) + " |")
P("\n## 5. B2 스텝 175~184 (같은 명령 번호)")
P("| 스텝 | 전진(mm) | 계산 전 위치오차 0.3 / 0.1 | 갱신 0.3 / 0.1 | 직전 대비 최대각(°) 0.3 / 0.1 | 정수 반복 0.3 / 0.1 |"); P("|---|---|---|---|---|---|")
r2 = next(r for r in reps if r["rep"] == 2)
for j in range(175, 185):
    x, y = D["0.3"][("B", 2, j)], D["0.1"][("B", 2, j)]; px, py = D["0.3"][("B", 2, j - 1)], D["0.1"][("B", 2, j - 1)]
    P(f"| {j} | {f(x['target_advance_mm']):.3f} | {f(x['pos_err0_mm']):.3f} / {f(y['pos_err0_mm']):.3f} | {x['n_updates']} / {y['n_updates']} | {np.abs(qs(x)-qs(px)).max():.4f} / {np.abs(qs(y)-qs(py)).max():.4f} | {'반복' if (ints(x)==ints(px)).all() else '변화'} / {'반복' if (ints(y)==ints(py)).all() else '변화'} |")
open(f"{a.dir}/ik_tol_compare.md", "w", encoding="utf-8").write("\n".join(out) + "\n")
print("CSV:", csvp)
