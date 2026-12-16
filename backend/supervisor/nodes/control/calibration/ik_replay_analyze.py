"""ik_replay.py 의 스텝별 CSV 분석: 원본 재현 정확도 · 반복 원인 분류 · 연속 스텝 표.
    python backend/supervisor/nodes/control/calibration/ik_replay_analyze.py --csv runs_real/ik_replay_..._steps.csv --ctrl runs_real/step_..._ctrl.jsonl"""
import argparse, csv, json
import numpy as np
ap = argparse.ArgumentParser()
ap.add_argument("--csv", required=True); ap.add_argument("--ctrl", required=True)
ap.add_argument("--x-lo", type=float, default=110.0); ap.add_argument("--x-hi", type=float, default=190.0)
ap.add_argument("--conds", default="B"); ap.add_argument("--show", type=int, default=10)
ap.add_argument("--md", help="결과 표를 이 파일에도 저장")
a = ap.parse_args()
R = list(csv.DictReader(open(a.csv, encoding="utf-8-sig")))
meta = json.loads(open(a.ctrl, encoding="utf-8").readline())
f = lambda r, k: float(r[k]) if r[k] not in ("", "None", "nan") else float("nan")
out = []
P = lambda *s: (print(*s), out.append(" ".join(str(x) for x in s)))

# 재현 정확도 (원본 로그의 같은 명령과 비교)
P("## 1. 재현 정확도 (재생 IK 출력 vs 원본 로그 q_deg / 정수 목표값)")
P("| 반복 | 선 구간 스텝(원본/재생) | q 5개가 비트 동일 | 최대 각도 차이 중앙/최대(°) | 정수 목표값 5개 동일 |")
P("|---|---|---|---|---|")
for rep in meta["reps"]:
    rr = [r for r in R if int(r["rep"]) == rep["rep"] and r["cond"] == rep["cond"] and r["segment"] == "stroke"]
    d = np.array([[abs(f(r, f"ik_out_{i}_deg") - f(r, f"log_q_{i}_deg")) for i in range(5)] for r in rr])
    ints = [all(r[f"sent_int_{i}"] == r[f"log_int_{i}"] for i in range(1, 6)) for r in rr]
    ex = int(((d == 0).all(axis=1)).sum())
    P(f"| {rep['cond']}{rep['rep']} | {rep['stroke_n']}/{len(rr)} | {ex}/{len(rr)} | {np.median(d.max(axis=1)):.4f} / {d.max():.4f} | {sum(ints)}/{len(rr)} |")

# 중앙 구간 연속 쌍
log = [json.loads(l) for l in open(a.ctrl, encoding="utf-8")][1:]
cmd = {e["cmd"]: e for e in log if e["k"] == "cmd"}
byk = {(int(r["rep"]), r["cond"], r["segment"], int(r["step"])): r for r in R}
P("\n## 2. 중앙 구간 x=%g~%g mm 에서 연속한 두 명령의 다섯 목표각이 모두 같은 쌍" % (a.x_lo, a.x_hi))
cat = {"A": {}, "B": {}}
tot = {c: dict(pairs=0, log_q=0, log_int=0, rep_q=0, rep_int=0, c1=0, c2=0, c3=0, c4=0, intonly=0) for c in "AB"}
for rep in meta["reps"]:
    wk = np.array(rep["stroke_work_mm"])
    mid = (wk[:, 0] >= a.x_lo) & (wk[:, 0] <= a.x_hi)
    for j in range(len(wk) - 1):
        if not (mid[j] and mid[j + 1]):
            continue
        r0, r1 = byk[(rep["rep"], rep["cond"], "stroke", j)], byk[(rep["rep"], rep["cond"], "stroke", j + 1)]
        t = tot[rep["cond"]]
        t["pairs"] += 1
        c0, c1 = cmd[rep["stroke_first"] + j], cmd[rep["stroke_first"] + j + 1]
        t["log_q"] += int(c0["q_deg"] == c1["q_deg"]); t["log_int"] += int(c0["goal"] == c1["goal"])
        q0 = [r0[f"ik_out_{i}_deg"] for i in range(5)]; q1 = [r1[f"ik_out_{i}_deg"] for i in range(5)]
        same_q = q0 == q1                                           # CSV 의 문자열 = 같은 float 의 repr
        same_int = all(r0[f"sent_int_{i}"] == r1[f"sent_int_{i}"] for i in range(1, 6))
        t["rep_q"] += int(same_q); t["rep_int"] += int(same_int)
        t["intonly"] += int((not same_q) and same_int)
        if same_q:
            same_tp = all(r0[k] == r1[k] for k in ("ik_target_robot_x_mm", "ik_target_robot_y_mm", "ik_target_robot_z_mm"))
            zero = r1["n_updates"] == "0" and r1["pos_ok0"] == "True" and r1["dir_ok0"] == "True"
            if same_tp: t["c1"] += 1
            elif zero: t["c2"] += 1
            else: t["c3"] += 1
for c in a.conds:
    t = tot[c]
    P(f"- 조건 {c}: 중앙 구간 연속 쌍 {t['pairs']}")
    P(f"  - 원본 로그: 5개 목표각(q_deg) 동일 {t['log_q']}/{t['pairs']} ({100 * t['log_q'] / t['pairs']:.1f}%) · 버스 정수 목표값 5개 동일 {t['log_int']}/{t['pairs']} ({100 * t['log_int'] / t['pairs']:.1f}%)")
    P(f"  - 재생: IK 출력 동일 {t['rep_q']}/{t['pairs']} ({100 * t['rep_q'] / t['pairs']:.1f}%) · 정수 목표값 동일 {t['rep_int']}/{t['pairs']} ({100 * t['rep_int'] / t['pairs']:.1f}%)")
    P(f"  - 재생 IK 출력이 같은 {t['rep_q']}쌍의 원인: ① 입력 목표점부터 같음 {t['c1']} · ② 목표점은 움직였고 직전 자세가 위치·방향 종료 기준을 모두 만족해 갱신 0회 {t['c2']} · ③ 그 밖 {t['c3']}")
    P(f"  - IK 출력은 달랐지만 정수 변환 뒤 같아진 쌍(④): {t['intonly']}")

# 입력 이동량
P("\n## 3. IK 에 실제 들어간 목표점의 스텝당 이동량 (선 구간)")
for c in a.conds:
    adv = np.array([f(r, "target_advance_mm") for r in R if r["cond"] == c and r["segment"] == "stroke"])
    adv = adv[~np.isnan(adv)]
    P(f"- {c}: 중앙값 {np.median(adv):.3f} mm · 5/95% {np.percentile(adv, 5):.3f}/{np.percentile(adv, 95):.3f} mm · 0.3 mm 미만 {100 * (adv < 0.3).mean():.1f}% (위치 종료 기준 0.3 mm)")
    rr = [r for r in R if r["cond"] == c and r["segment"] == "stroke"]
    z = sum(1 for r in rr if r["n_updates"] == "0")
    P(f"  - 갱신 0회로 끝난 스텝 {z}/{len(rr)} ({100 * z / len(rr):.1f}%) · 첫 검사에서 위치 조건 통과 {sum(1 for r in rr if r['pos_ok0'] == 'True')} · 방향 조건 통과 {sum(1 for r in rr if r['dir_ok0'] == 'True')} (갱신 0회 = 둘 다 통과)")
    P(f"  - 시작 위치오차(mm) 중앙/최대 {np.median([f(r, 'pos_err0_mm') for r in rr]):.3f}/{max(f(r, 'pos_err0_mm') for r in rr):.3f} · 시작 방향오차(°) 중앙/최대 {np.median([f(r, 'dir_err0_deg') for r in rr]):.2f}/{max(f(r, 'dir_err0_deg') for r in rr):.2f} · 다른 초기값으로 재시도한 스텝 {sum(1 for r in rr if int(r['n_attempts']) > 1)} · 최종 ik_ok 아님 {sum(1 for r in rr if r['ik_ok'] != 'True')}")

# 연속 스텝 표: B2 중앙 구간에서 '같음'과 '달라짐'이 섞인 첫 10스텝
P("\n## 4. 연속 %d 스텝의 실제 로그 (B2, 중앙 구간)" % a.show)
rep = next(r for r in meta["reps"] if r["cond"] == "B" and r["rep"] == 2)
wk = np.array(rep["stroke_work_mm"]); idx = [j for j in range(len(wk)) if 135 <= wk[j, 0] <= 150]
j0 = idx[0]
P("| 스텝 | x(mm,작업) | 목표 전진(mm) | 시작 위치오차(mm) [기준 0.3] | 시작 방향오차(°) [기준 %.2f] | 갱신 횟수 | 종료 | 직전 출력 대비 최대 각도차(°) | 정수 목표값 |" % float(R[0]["dir_thresh_equiv_deg"]))
P("|---|---|---|---|---|---|---|---|---|")
for j in range(j0, j0 + a.show):
    r = byk[(2, "B", "stroke", j)]
    ints = ",".join(r[f"sent_int_{i}"] for i in range(1, 6))
    P(f"| {j} | {f(r, 'ik_target_work_x_mm'):.3f} | {f(r, 'target_advance_mm'):.3f} | {f(r, 'pos_err0_mm'):.3f} | {f(r, 'dir_err0_deg'):.2f} | {r['n_updates']} | {r['exit_reason']} | {f(r, 'max_dq_vs_prev_out_deg'):.4f} | {ints} |")
if a.md:
    open(a.md, "w", encoding="utf-8").write("\n".join(out) + "\n")
