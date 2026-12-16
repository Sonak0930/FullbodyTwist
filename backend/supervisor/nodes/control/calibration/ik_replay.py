"""IK 반복 가설 확인: 실험(step_probe.py)에 쓰인 제어기로 같은 경로를 모터 없이 다시 계획하며, IK 가 받은 목표·시작 자세·종료 검사·갱신 횟수를 스텝마다 기록.

    python backend/supervisor/nodes/control/calibration/ik_replay.py --ctrl runs_real/step_1210_090853_ctrl.jsonl            # 기본: 실험 때 쓴 보정(reg_1210_0906.json, 학습기록/19회차 모델) 복원
    python backend/supervisor/nodes/control/calibration/ik_replay.py --ctrl ... --reg reg.json --model residual.json         # 다른 보정으로 (근사 재현)

실물 포트는 열지 않음 (백엔드는 아무것도 안 하는 가짜). IK 는 so101_control/kinematics.py 의 Arm._ik_from / Arm.ik 를 줄 단위로 그대로 옮긴 TracedArm 으로 계측 —
종료 기준·계산 순서는 같고, 끝에서 원래 Arm.ik 결과와 비트 단위로 같은지 모든 호출에서 확인함 (다르면 중단).
"""
import argparse, csv, json, os, sys, time
from dataclasses import replace
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import so101_control.kinematics as K                              # noqa: E402
from so101_control.kinematics import Arm, IKResult, LOWER, UPPER, HOME, SEEDS, PEN_TOOL_V41   # noqa: E402
from so101_control.controller import ArmController, ControlConfig   # noqa: E402
from so101_control.backends import Backend, JointMap              # noqa: E402
from so101_control.frames import Tablet                           # noqa: E402
import residual                                                   # noqa: E402
import robot_link as rl                                           # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--ctrl", default="runs_real/step_1210_090853_ctrl.jsonl", help="원본 실험 기록 (메타데이터·비교 대상)")
ap.add_argument("--reg", default="runs_real/reg_1210_0906.json", help="실험 때 쓴 3점 맞추기 (그때 저장된 사본)")
ap.add_argument("--model", default="학습기록/19_1209_2039.json", help="실험 때 쓴 잔차 모델 (19회차 기록의 model 항목 = 그때의 residual.json)")
ap.add_argument("--out", default="runs_real")
ap.add_argument("--stroke-pos-mm", type=float, default=0.3, help="선 그리기(stroke) 구간 IK 의 위치 종료 기준 mm. 다른 구간은 항상 0.3 (재생 전용 옵션, 제품 기본값 불변)")
ap.add_argument("--state-out", help="각 반복 시작 때의 (자세, 시각) 저장 — 기준 조건에서 쓰고")
ap.add_argument("--state-in", help="비교 조건에서는 이 파일로 각 반복의 시작 자세·시각을 기준 조건과 똑같이 맞춤")
ap.add_argument("--tag", default="")
ap.add_argument("--x-lo", type=float, default=110.0)
ap.add_argument("--x-hi", type=float, default=190.0)
a = ap.parse_args()

rows = [json.loads(l) for l in open(a.ctrl, encoding="utf-8") if l.strip()]
meta, ev = rows[0], rows[1:]
log_cmd = {r["cmd"]: r for r in ev if r["k"] == "cmd"}
W_DIR = 0.04


class TracedArm(Arm):
    """Arm 의 IK 를 그대로 옮기고 호출마다 상세를 self.calls 에 쌓음. 수식·순서·종료 기준은 kinematics.Arm 과 같음 (끝에서 결과 동일성 검사)."""

    def __init__(self, tool, **kw):
        super().__init__(tool, **kw)
        self.calls, self.ctx = [], {}
        self.pos_stop = 3e-4

    def _ik_from(self, q0, tp, td, w_dir=0.04, iters=200):
        v = np.clip(np.asarray(q0, float), LOWER, UPPER)
        det = {"q_start": v.copy(), "n_updates": 0, "reason": "max_iters"}
        for it in range(iters):
            p, d = self.fk(v)
            e = np.concatenate([tp - p, (td - d) * w_dir])
            if it == 0:                                           # 첫 검사 시점의 값 (아무것도 갱신하기 전)
                det.update(fk_pos_mm=p * 1000, fk_dir=d.copy(), pos_err0_mm=float(np.linalg.norm(e[:3]) * 1000),
                           dir_e0=float(np.linalg.norm(e[3:])), dir_diff0=float(np.linalg.norm(td - d)),
                           dir_err0_deg=float(np.degrees(np.arccos(np.clip(d @ td, -1, 1)))))
            if np.linalg.norm(e[:3]) < self.pos_stop and np.linalg.norm(e[3:]) < 2e-3 * w_dir / 0.04:
                det["reason"] = "first_check" if it == 0 else "converged"
                break
            J = np.empty((6, 5))
            for k in range(5):
                w = v.copy(); w[k] += 1e-5
                p2, d2 = self.fk(w)
                J[:, k] = np.concatenate([p2 - p, (d2 - d) * w_dir]) / 1e-5
            smin = np.linalg.svd(J, compute_uv=False)[-1]
            lam2 = 1e-4 + (1e-2 if smin < 0.02 else 0.0)
            dq = np.linalg.solve(J.T @ J + lam2 * np.eye(5), J.T @ e)
            n = np.linalg.norm(dq)
            if n > 0.15:
                dq *= 0.15 / n
            v = np.clip(v + dq, LOWER, UPPER)
            det["n_updates"] += 1
        p, d = self.fk(v)
        pe = np.linalg.norm(tp - p) * 1000
        ae = np.degrees(np.arccos(np.clip(d @ td, -1, 1)))
        r = IKResult(v, pe, ae, pe <= self.pos_tol_mm and ae <= self.ang_tol_deg)
        det.update(pos_err_mm=float(pe), ang_err_deg=float(ae), ok=bool(r.ok), q_out=v.copy())
        self._dets.append(det)
        return r

    def ik(self, target_mm, direction=(0, 0, -1), q_start=None):
        tp = np.asarray(target_mm, float) / 1000
        td = np.asarray(direction, float); td = td / np.linalg.norm(td)
        q_start = HOME if q_start is None else np.asarray(q_start, float)
        self._dets = []
        best = self._ik_from(q_start, tp, td)
        adopted = -1                                              # -1 = 직전 자세에서 시작한 풀이를 그대로 채택
        if not best.ok:
            pan = np.clip(np.arctan2(tp[1], tp[0] - 0.0388), LOWER[0], UPPER[0])
            for si, sd in enumerate(SEEDS):
                r = self._ik_from([pan] + sd[1:], tp, td)
                if r.ok and (not best.ok or np.abs(r.q - q_start).sum() < np.abs(best.q - q_start).sum()):
                    best, adopted = r, si
                elif not best.ok and r.pos_err_mm + r.ang_err_deg * 0.3 < best.pos_err_mm + best.ang_err_deg * 0.3:
                    best, adopted = r, si
        d0 = self._dets[0]
        self.calls.append({**self.ctx, "tp_mm": tp * 1000, "td": td, "q_in": q_start.copy(), "first": d0, "n_attempts": len(self._dets),
                           "adopted": adopted, "q_out": best.q.copy(), "pos_err_mm": float(best.pos_err_mm), "ang_err_deg": float(best.ang_err_deg), "ok": bool(best.ok)})
        return best


class Null(Backend):
    """아무 데도 안 여는 가짜 백엔드: 보낸 명령만 받음"""

    def __init__(self):
        self.q = np.array(HOME, float)

    def read_joints(self):
        return self.q.copy()

    def send_joints(self, q, t):
        self.q = np.array(q, float)


# ---- 실험 조건 복원 ----
tp = json.load(open("tablet_pose.json", encoding="utf-8"))
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
reg = json.load(open(a.reg, encoding="utf-8")) if meta["reg"] else None
model = json.load(open(a.model, encoding="utf-8")) if a.model.endswith(".json") and meta["residual"] else None
if model and "model" in model:
    model = model["model"]
tool = replace(PEN_TOOL_V41, axis=np.array(tablet.pen)) if tablet.pen else PEN_TOOL_V41
arm = TracedArm(tool)
ctrl = ArmController(backend=Null(), tablet=tablet, arm=arm)
ctrl.cfg.press_mm, ctrl.cfg.lead_mm = meta["press_mm"], meta["lead_mm"]
orig_line = ctrl._line
_cnt = [0]
def _line_w(*a_, **k_):
    arm.pos_stop = a.stroke_pos_mm / 1000 if _cnt[0] % 4 == 2 else 3e-4   # 한 선분의 _line 호출 순서: descend, touch, stroke, lift
    _cnt[0] += 1
    return orig_line(*a_, **k_)
ctrl._line = _line_w
orig_solve = ctrl.solve
ctrl.solve = lambda bx, by, dz, q_start, outside=False: (arm.ctx.update(work_mm=(float(bx), float(by), float(dz))), orig_solve(bx, by, dz, q_start, outside))[1]
p0, p1 = (np.array(meta[k], float) for k in ("from", "to"))
path = residual.command_path([p0, p1], model, reg, step=meta["step_mm_path"], speed=meta["speed"])

# 실물 쪽 정수 변환 (포트는 가짜 시리얼 — 실물 포트 안 엶). 실험 때 쓴 joint_map.json·sag.json·캘리브레이션 파일
sts = rl.StsBackend("FAKE", "so101_pen", JointMap.load("joint_map.json"), ser=rl.FakeSerial(rl.FakeArm()))
sts.connect()

csv_rows, plan_info = [], []
state_in = json.load(open(a.state_in)) if a.state_in else None
state_out = []
ctrl.home()
for r in meta["reps"]:
    ctrl.cfg.rate_hz = r["rate_hz"]
    arm.calls.clear(); _cnt[0] = 0
    if state_in:
        ctrl.q, ctrl.t = np.array(state_in[len(state_out)]["q"]), state_in[len(state_out)]["t"]
    state_out.append({"q": [float(v) for v in ctrl.q], "t": float(ctrl.t)})
    plan = ctrl.plan_strokes([path], speed=meta["speed"], t0=ctrl.t)
    calls = list(arm.calls)
    # 호출 ↔ 구간: plan_strokes 는 (1) q_up 풀이 1회 → 이동(관절 보간, IK 없음) → 내리기·닿기·선·들기 구간 각각 샘플마다 1회
    assert len(calls) == 1 + sum(len(sm) for lb, _pen, sm in plan.segments if not lb.endswith(":travel")), f"IK 호출 수가 구간 샘플 수와 안 맞음: {len(calls)}"
    ci = 1
    log_segs = {s["label"].split(":")[1]: s for s in r["segments"]}
    for label, pen, samples in plan.segments:
        name = label.split(":")[1]
        if name == "travel":
            continue
        ls = log_segs[name]
        assert ls["n"] == len(samples), f"{r['cond']}{r['rep']} {name}: 원본 {ls['n']}개 vs 재생 {len(samples)}개"
        prev_tp = None
        for j, (t, q) in enumerate(samples):
            c = calls[ci]; ci += 1
            assert np.array_equal(c["q_out"], q), "IK 출력과 계획 샘플이 다름"
            f = c["first"]
            tpm = c["tp_mm"]
            dt = float("nan") if j == 0 else float(np.linalg.norm(tpm - prev_tp))
            prev_tp = tpm
            g = sts._goal(q)
            n = ls["first"] + j
            lg = log_cmd.get(n)
            csv_rows.append({
                "rep": r["rep"], "cond": r["cond"], "segment": name, "step": j, "t_plan_s": round(float(t), 6), "orig_cmd_no": n,
                "ik_target_work_x_mm": c["work_mm"][0], "ik_target_work_y_mm": c["work_mm"][1], "ik_target_work_height_mm": c["work_mm"][2],
                "ik_target_robot_x_mm": tpm[0], "ik_target_robot_y_mm": tpm[1], "ik_target_robot_z_mm": tpm[2],
                "ik_dir_robot_x": c["td"][0], "ik_dir_robot_y": c["td"][1], "ik_dir_robot_z": c["td"][2],
                "target_advance_mm": dt,
                **{f"ik_start_{i}_deg": float(np.degrees(f["q_start"][i])) for i in range(5)},
                "fk_start_x_mm": f["fk_pos_mm"][0], "fk_start_y_mm": f["fk_pos_mm"][1], "fk_start_z_mm": f["fk_pos_mm"][2],
                "fk_start_dir_x": f["fk_dir"][0], "fk_start_dir_y": f["fk_dir"][1], "fk_start_dir_z": f["fk_dir"][2],
                "pos_err0_mm": f["pos_err0_mm"], "pos_thresh_mm": 0.3, "pos_ok0": f["pos_err0_mm"] / 1000 < 3e-4,
                "dir_e0_used_in_test": f["dir_e0"], "dir_e_thresh_used_in_test": 2e-3, "dir_ok0": f["dir_e0"] < 2e-3,
                "dir_err0_deg": f["dir_err0_deg"], "dir_thresh_equiv_deg": float(np.degrees(2 * np.arcsin(min(1.0, 2e-3 / W_DIR / 2)))),
                "n_updates": f["n_updates"], "exit_reason": f["reason"], "n_attempts": c["n_attempts"], "adopted_seed": c["adopted"],
                **{f"ik_out_{i}_deg": float(np.degrees(c["q_out"][i])) for i in range(5)},
                "max_dq_vs_prev_out_deg": float("nan"), "q_out_same_as_start": bool(np.array_equal(c["q_out"], np.clip(c["q_in"], LOWER, UPPER))),
                "ik_ok": c["ok"], "pos_err_final_mm": c["pos_err_mm"], "ang_err_final_deg": c["ang_err_deg"],
                **{f"sent_int_{i + 1}": int(g[i + 1]) for i in range(5)},
                **{f"log_int_{i + 1}": (int(lg["goal"][i]) if lg else None) for i in range(5)},
                **{f"log_q_{i}_deg": (lg["q_deg"][i] if lg else None) for i in range(5)},
            })
    plan_info.append((r["cond"], r["rep"]))
    ctrl.execute(plan)                                               # 실험 때처럼 상태(q, t)를 이어 감 (Null 백엔드라 아무것도 안 움직임)

# 직전 출력 대비 차이
prev, prev_key = None, None
for row in csv_rows:
    cur = np.array([row[f"ik_out_{i}_deg"] for i in range(5)])
    key = (row["rep"], row["cond"], row["segment"])
    row["max_dq_vs_prev_out_deg"] = float(np.abs(cur - prev).max()) if prev is not None and key == prev_key else float("nan")
    prev, prev_key = cur, key

# ---- 동일성 검사: 계측 IK == 원래 Arm.ik (기본 기준일 때만)
n_same = n_all = 0
if a.stroke_pos_mm == 0.3:
    base = Arm(tool)
    # (호출 입력을 다시 만들 수 있게 arm.calls 는 마지막 rep 만 남아 있으므로, 같은 계획을 한 번 더 돌려 비교)
    chk = ArmController(backend=Null(), tablet=tablet, arm=Arm(tool))
    chk.cfg.press_mm, chk.cfg.lead_mm = meta["press_mm"], meta["lead_mm"]
    n_same = n_all = 0
    tr2 = TracedArm(tool)
    ctrl2 = ArmController(backend=Null(), tablet=tablet, arm=tr2)
    ctrl2.cfg.press_mm, ctrl2.cfg.lead_mm = meta["press_mm"], meta["lead_mm"]
    ctrl2.home(); chk.home()
    for r in meta["reps"]:
        ctrl2.cfg.rate_hz = chk.cfg.rate_hz = r["rate_hz"]
        p_a = ctrl2.plan_strokes([path], speed=meta["speed"], t0=ctrl2.t)
        p_b = chk.plan_strokes([path], speed=meta["speed"], t0=chk.t)
        for (_, _, sa), (_, _, sb) in zip(p_a.segments, p_b.segments):
            for (ta, qa), (tb, qb) in zip(sa, sb):
                n_all += 1; n_same += int(ta == tb and np.array_equal(qa, qb))
        ctrl2.execute(p_a); chk.execute(p_b)
    assert n_same == n_all, f"계측 IK 가 원래 IK 와 다름: {n_same}/{n_all}"


stamp = time.strftime("%m%d_%H%M%S")
out_csv = os.path.join(a.out, f"ik_replay_{a.tag or stamp}_steps.csv")
cols = list(csv_rows[0].keys())
with open(out_csv, "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=cols)
    w.writeheader()
    w.writerows(csv_rows)
if a.state_out: json.dump(state_out, open(a.state_out, 'w'))
print(f"스텝별 CSV: {out_csv} ({len(csv_rows)}행) · 계측 IK 와 원래 IK 결과 동일 {n_same}/{n_all}")
json.dump({"csv": out_csv, "n_rows": len(csv_rows), "identity_check": [n_same, n_all], "reg": a.reg, "model": a.model, "ctrl": a.ctrl}, open(os.path.join(a.out, f"ik_replay_{stamp}_meta.json"), "w"))
print(out_csv)
