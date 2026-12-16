"""step_probe.py 기록 분석: 명령 간격 · 태블릿 좌표 반복률 · 동일 좌표 유지 시간 + 대표 구간 그래프.

    python backend/supervisor/nodes/control/calibration/step_analyze.py --ctrl runs_real/step_..._ctrl.jsonl --pen runs_real/pen_log.jsonl --check   # 첫 1회 직후: 세 기록이 같은 실행·시간대인지
    python backend/supervisor/nodes/control/calibration/step_analyze.py --ctrl runs_real/step_..._ctrl.jsonl --pen runs_real/pen_log.jsonl           # 분석 + 그래프(png)

모든 시각은 perf_counter_ns (같은 PC 공유 시계). 반복률 기준(기존 로그와 같음): 선 중앙 x 110~190 mm 에서 '연속한 두 표본이 모두 접촉 중'인 쌍 중 펜 좌표(소수 2자리)가 같은 쌍.
  - native : 태블릿이 보낸 보고서 하나하나 (pen_hid --log)
  - legacy : 20 ms 마다 '가장 최근 보고서'를 조회한 것처럼 다시 뽑음 (line_check.py 와 같은 방식). 같은 보고서를 두 번 조회한 쌍(재조회)과 새 보고서인데 좌표만 같은 쌍을 따로 셈.
"""
import argparse, json, os
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("--ctrl", required=True)
ap.add_argument("--pen", required=True)
ap.add_argument("--check", action="store_true")
ap.add_argument("--x-lo", type=float, default=110.0)
ap.add_argument("--x-hi", type=float, default=190.0)
ap.add_argument("--poll-ms", type=float, default=20.0)
ap.add_argument("--no-plot", action="store_true")
a = ap.parse_args()


def jl(path):
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


rows = jl(a.ctrl)
meta = rows[0]
assert meta["k"] == "meta", "첫 줄이 meta 가 아님"
ev = rows[1:]
run_id = meta["run_id"]
pen = [r for r in jl(a.pen)]
cmds = {r["cmd"]: r for r in ev if r["k"] == "cmd"}
encs = [r for r in ev if r["k"] == "enc"]
span = lambda xs: (min(xs), max(xs)) if len(xs) else (None, None)
ms = lambda ns: ns / 1e6
c_lo, c_hi = span([r["t"] for r in ev])
pen_run = [p for p in pen if p.get("run_id") == run_id]
pen_win = [p for p in pen if c_lo is not None and c_lo <= p["t"] <= c_hi]

if a.check:
    print(f"run_id {run_id} · 시계 {meta['clock']} · 조건 순서 {''.join(meta['order'])}")
    print(f"제어 기록: 명령 {len(cmds)}개, 엔코더 읽기 {len(encs)}개, 시간 {ms(c_hi - c_lo) / 1000:.1f} s")
    if pen:
        p_lo, p_hi = span([p["t"] for p in pen])
        ov = max(0.0, ms(min(c_hi, p_hi) - max(c_lo, p_lo)) / 1000)
        print(f"태블릿 기록: 보고서 {len(pen)}개 (이 run_id 표시 {len(pen_run)}, 제어 시간대 안 {len(pen_win)}), 시간 {ms(p_hi - p_lo) / 1000:.1f} s")
        print(f"겹치는 시간: {ov:.1f} s  (제어 기록 시작 대비 태블릿 첫 보고서 {ms(p_lo - c_lo) / 1000:+.1f} s)")
    ok = bool(pen) and len(pen_win) > 0
    for r in meta["reps"]:
        t = {e["k"]: e["t"] for e in ev if e["k"] in ("rep_start", "rep_end") and e["rep"] == r["rep"] and e["cond"] == r["cond"]}
        if len(t) < 2:
            print(f"  {r['cond']}{r['rep']}: rep_start/rep_end 없음"); ok = False; continue
        n_c = sum(1 for c in cmds.values() if t["rep_start"] <= c["t_w0"] <= t["rep_end"])
        n_e = sum(1 for e in encs if t["rep_start"] <= e["t0"] <= t["rep_end"])
        pw = [p for p in pen if t["rep_start"] <= p["t"] <= t["rep_end"]]
        dn = sum(1 for p in pw if p["st"] == "down")
        tagged = sum(1 for p in pw if p.get("run_id") == run_id and p.get("rep") == r["rep"] and p.get("cond") == r["cond"])
        pre = sum(1 for e in encs if t["rep_start"] <= e["t0"] <= t["rep_end"] and e["phase"] == "pre_write")
        post = sum(1 for e in encs if t["rep_start"] <= e["t0"] <= t["rep_end"] and e["phase"] == "post_write")
        flag = "OK" if n_c and n_e and dn and tagged >= 0.9 * len(pw) else "확인 필요"
        ok &= flag == "OK"
        print(f"  {r['cond']}{r['rep']}: {ms(t['rep_end'] - t['rep_start']) / 1000:5.1f} s · 명령 {n_c} · 엔코더 {n_e} (보내기 전 {pre}/뒤 {post}) · "
              f"태블릿 {len(pw)} (접촉 {dn}, 표지 일치 {tagged}) → {flag}")
    print("결과:", "세 기록이 같은 실행에 겹쳐 있음" if ok else "겹치지 않거나 빠진 것이 있음 (pen_hid --log 를 켰는지, --tag 경로가 같은지, 같은 PC 인지 확인)")
    raise SystemExit(0 if ok else 1)


def pct(x, q):
    return float(np.percentile(x, q)) if len(x) else None


def rep_metrics(r):
    t = {e["k"]: e["t"] for e in ev if e["k"] in ("rep_start", "rep_end") and e["rep"] == r["rep"] and e["cond"] == r["cond"]}
    ta, tb = t["rep_start"], t["rep_end"]
    idx = np.arange(r["stroke_first"], r["stroke_first"] + r["stroke_n"])
    wk = np.array(r["stroke_work_mm"])
    mid = (wk[:, 0] >= a.x_lo) & (wk[:, 0] <= a.x_hi)
    ci = [i for i, m in zip(idx, mid) if m and i in cmds]
    iv, plan_iv, sched, rd, wr = [], [], [], [], []
    for i, j in zip(ci[:-1], ci[1:]):
        if j == i + 1:
            iv.append(ms(cmds[j]["t_w0"] - cmds[i]["t_w0"])); plan_iv.append((cmds[j]["t_plan"] - cmds[i]["t_plan"]) * 1000)
    for i in ci:
        sched.append(ms(cmds[i]["t_w0"] - cmds[i]["t_sched"])); wr.append(ms(cmds[i]["t_w1"] - cmds[i]["t_w0"]))
    pre = {e["cmd"]: e for e in encs if e["phase"] == "pre_write"}
    for i in ci:
        if i in pre:
            rd.append(ms(cmds[i]["t_w0"] - pre[i]["t1"]))          # 엔코더 읽기가 끝난 뒤 몇 ms 뒤에 명령을 썼나
    P = [p for p in pen if ta <= p["t"] <= tb]
    P.sort(key=lambda p: p["t"])
    key = lambda p: (p["bx"], p["by"])
    inmid = lambda p: p["st"] == "down" and a.x_lo <= p["bx"] <= a.x_hi
    pairs = [(p, q) for p, q in zip(P[:-1], P[1:]) if inmid(p) and inmid(q)]
    same = [(p, q) for p, q in pairs if key(p) == key(q)]
    raw_pairs = [(p, q) for p, q in pairs if p.get("raw") and q.get("raw")]
    raw_same = [(p, q) for p, q in raw_pairs if p["raw"][:2] == q["raw"][:2]]
    # legacy: 20 ms 간격으로 가장 최근 보고서를 조회
    tt = np.array([p["t"] for p in P])
    grid = np.arange(ta, tb, int(a.poll_ms * 1e6))
    pos = np.searchsorted(tt, grid, side="right") - 1
    L = [(P[k] if k >= 0 else None) for k in pos]
    lp = [(p, q) for p, q in zip(L[:-1], L[1:]) if p and q and inmid(p) and inmid(q)]
    l_same = [(p, q) for p, q in lp if key(p) == key(q)]
    l_resample = [1 for p, q in l_same if p["seq"] == q["seq"]]
    # 같은 좌표가 이어진 시간 (첫 보고서 → 다른 좌표가 처음 온 보고서)
    D, runs = [], []
    k = 0
    M = [p for p in P if inmid(p)]
    while k < len(M):
        j = k
        while j + 1 < len(M) and key(M[j + 1]) == key(M[k]):
            j += 1
        if j > k:
            end = M[j + 1]["t"] if j + 1 < len(M) else M[j]["t"]
            D.append(ms(end - M[k]["t"])); runs.append((M[k]["t"], end, j - k + 1))
        k = j + 1
    gaps = [ms(q["t"] - p["t"]) for p, q in pairs]
    return {"rep": r["rep"], "cond": r["cond"], "rate_hz": r["rate_hz"], "t": (ta, tb), "n_cmd_mid": len(ci),
            "cmd_iv_med_ms": pct(iv, 50), "cmd_iv_p95_ms": pct(iv, 95), "plan_iv_med_ms": pct(plan_iv, 50),
            "sched_err_med_ms": pct(sched, 50), "sched_err_p95_ms": pct(sched, 95), "write_ms_med": pct(wr, 50), "read_to_write_ms_med": pct(rd, 50),
            "pen_iv_med_ms": pct(gaps, 50), "pairs": len(pairs), "same": len(same), "rate": len(same) / len(pairs) if pairs else None,
            "raw_pairs": len(raw_pairs), "raw_same": len(raw_same),
            "legacy_pairs": len(lp), "legacy_same": len(l_same), "legacy_resample": len(l_resample), "legacy_new_same": len(l_same) - len(l_resample),
            "legacy_rate": len(l_same) / len(lp) if lp else None,
            "hold_runs": len(D), "hold_med_ms": pct(D, 50), "hold_max_ms": max(D) if D else None, "_runs": runs}


res = [rep_metrics(r) for r in meta["reps"]]
f = lambda v, n=1: "-" if v is None else f"{v:.{n}f}"
print(f"run {run_id} · 누름 {meta['press_mm']} mm · 속도 {meta['speed']} mm/s · 중앙 x {a.x_lo:.0f}~{a.x_hi:.0f} mm · 서보 설정 {meta.get('servo_regs') and '있음' or '기록 없음(모의)'}")
print("반복  계획Hz | 명령간격 중앙/95% ms (계획) | 예정대비 지연 중앙/95% | 읽기→쓰기 ms | 태블릿 간격 ms | 반복률 native (분자/분모) | legacy (재조회+새 보고서) | 유지시간 중앙/최대 ms (구간수)")
for m in res:
    print(f"{m['cond']}{m['rep']}   {m['rate_hz']:5.0f} | {f(m['cmd_iv_med_ms'])}/{f(m['cmd_iv_p95_ms'])} ({f(m['plan_iv_med_ms'])}) | {f(m['sched_err_med_ms'])}/{f(m['sched_err_p95_ms'])} | "
          f"{f(m['read_to_write_ms_med'])} | {f(m['pen_iv_med_ms'])} | {f(100 * m['rate'] if m['rate'] is not None else None)}% ({m['same']}/{m['pairs']}) | "
          f"{f(100 * m['legacy_rate'] if m['legacy_rate'] is not None else None)}% ({m['legacy_same']}/{m['legacy_pairs']} = 재조회 {m['legacy_resample']} + 새 {m['legacy_new_same']}) | "
          f"{f(m['hold_med_ms'])}/{f(m['hold_max_ms'])} ({m['hold_runs']})")
for c in sorted({m["cond"] for m in res}):
    g = [m for m in res if m["cond"] == c]
    s, n = sum(m["same"] for m in g), sum(m["pairs"] for m in g)
    ls, ln = sum(m["legacy_same"] for m in g), sum(m["legacy_pairs"] for m in g)
    print(f"조건 {c} 합계: native {s}/{n} = {f(100 * s / n if n else None)}% · legacy {ls}/{ln} = {f(100 * ls / ln if ln else None)}%")
json.dump([{k: v for k, v in m.items() if k != "_runs"} for m in res], open(os.path.splitext(a.ctrl)[0] + "_summary.json", "w"), indent=1)

if not a.no_plot:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams["font.family"] = "Malgun Gothic"
    plt.rcParams["axes.unicode_minus"] = False
    JN = meta["joint_order_deg"]
    for c in sorted({m["cond"] for m in res}):
        best = max(((m, rn) for m in res if m["cond"] == c for rn in m["_runs"]), key=lambda z: z[1][1] - z[1][0], default=None)
        if not best:                                   # 반복이 없으면 선 중앙 시각 근처 300 ms 를 그림 (표본 간격·명령 간격 확인용)
            m = next((m for m in res if m["cond"] == c), None)
            mc = sorted(x["t_w0"] for x in cmds.values() if m and m["t"][0] <= x["t_w0"] <= m["t"][1])
            if not mc:
                continue
            r0 = r1 = mc[len(mc) // 2]; n = 0
            print(f"조건 {c}: 같은 좌표가 이어진 구간이 없어 반복 없는 중앙 300 ms 를 그림")
        else:
            m, (r0, r1, n) = best
        w0, w1 = r0 - int(120e6), max(r1 + int(120e6), r0 + int(300e6))
        cw = sorted([x for x in cmds.values() if w0 <= x["t_w0"] <= w1], key=lambda x: x["t_w0"])
        ew = [e for e in encs if w0 <= e["t1"] <= w1]
        pw = [p for p in pen if w0 <= p["t"] <= w1 and p["st"] != "out"]
        T = lambda ns: (np.asarray(ns, float) - w0) / 1e6
        fig, ax = plt.subplots(4, 1, figsize=(11, 10), sharex=True)
        col = plt.cm.tab10.colors
        if cw:
            tw = T([x["t_w0"] for x in cw]); qd = np.array([x["q_deg"] for x in cw]); gl = np.array([x["goal"] for x in cw], float)
            for j in range(qd.shape[1]):
                ax[0].plot(tw, qd[:, j] - qd[0, j], "o-", ms=3, lw=0.6, color=col[j], label=JN[j])
                ax[1].step(tw, gl[:, j] - gl[0, j], where="post", color=col[j], lw=1)
                ax[1].plot(tw, gl[:, j] - gl[0, j], "o", ms=3, color=col[j])
            for x in (ax[2], ax[3]):
                x.vlines(tw, *x.get_ylim(), color="0.85", lw=0.6, zorder=0)
        if ew:
            te_pre = [(e["t1"], e["raw"]) for e in ew if e["phase"] == "pre_write"]
            te_post = [(e["t1"], e["raw"]) for e in ew if e["phase"] == "post_write"]
            r00 = np.array((te_pre or te_post)[0][1], float)
            for lst, mk in ((te_pre, "o"), (te_post, "x")):
                if lst:
                    tt = T([z[0] for z in lst]); rr = np.array([z[1] for z in lst], float) - r00
                    for j in range(rr.shape[1]):
                        ax[2].plot(tt, rr[:, j], mk, ms=4, color=col[j], label=("보내기 전 읽기 o" if mk == "o" else "보낸 뒤 읽기 x") if j == 0 else None)
        if pw:
            tp = T([p["t"] for p in pw]); x_ = np.array([p["bx"] for p in pw]); y_ = np.array([p["by"] for p in pw])
            ax[3].plot(tp, x_ - x_[0], "o", ms=4, color="C0", label="펜 x (보고서마다 한 점)")
            ax[3].plot(tp, y_ - y_[0], "s", ms=3, color="C1", label="펜 y")
            if n:
                ax[3].axvspan(T([r0])[0], T([r1])[0], color="gold", alpha=0.3, label=f"같은 좌표 유지 {ms(r1 - r0):.0f} ms ({n}개 보고서)")
        ax[0].set_ylabel("목표각 변화 (°)\n(URDF, 보정 전)"); ax[1].set_ylabel("버스로 보낸 정수값 변화\n(1 = 0.088°)")
        ax[2].set_ylabel("엔코더 원시값 변화"); ax[3].set_ylabel("태블릿 펜 좌표 변화 (mm)"); ax[3].set_xlabel(f"ms (창 시작 = {w0} ns)")
        ax[0].legend(ncol=5, fontsize=8, loc="upper left"); ax[2].legend(fontsize=8, loc="upper left"); ax[3].legend(fontsize=8, loc="upper left")
        for x in ax:
            x.grid(alpha=0.3)
        fig.suptitle(f"{run_id} · {c}{m['rep']} · 회색 세로선 = 명령을 실제로 쓴 순간 · 점이 없는 곳 = 그 구간 표본 없음")
        fig.tight_layout()
        out = os.path.splitext(a.ctrl)[0] + f"_{c}.png"
        fig.savefig(out, dpi=110); plt.close(fig)
        print("그래프:", out)
