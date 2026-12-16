"""선 시작·끝 꼬리 측정: python backend/supervisor/nodes/control/calibration/tail_check.py --pen runs_real/pen_log_tol.jsonl --runs a b ... (선 y=100, x 90→210)"""
import json, sys, argparse, numpy as np
ap = argparse.ArgumentParser(); ap.add_argument("--pen"); ap.add_argument("--runs", nargs="+"); a = ap.parse_args()
L = [json.loads(l) for l in open(a.pen, encoding="utf-8")]
for run in a.runs:
    for rep in (1, 2, 3):
        c = [r for r in L if r.get("run_id") == run and r.get("rep") == rep and r["st"] != "out" and r["p"] > 0]
        if not c: print(run, rep, "접촉 없음"); continue
        x = np.array([r["bx"] for r in c]); y = np.array([r["by"] for r in c]); b = (x >= 95) & (x <= 205)
        print(f"{run[-6:]} B{rep}: 접촉 x {x.min():.1f}~{x.max():.1f} · 시작 앞 꼬리 {max(0, 90 - x.min()):.1f} mm · 끝 뒤 꼬리 {max(0, x.max() - 210):.1f} mm · 시작부(90~100) y 평균 {y[x < 100].mean():.2f} (몸통 {y[b].mean():.2f})")
