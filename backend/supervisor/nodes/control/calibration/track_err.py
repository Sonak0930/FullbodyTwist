"""step_probe.py 기록에서 서보 추종 오차(목표 − 엔코더)를 선 긋는 구간만 뽑아 관절별·펜끝 환산으로 요약.

    python backend/supervisor/nodes/control/calibration/track_err.py runs_real/step_..._ctrl.jsonl [더 ...]

엔코더 값 = 그 명령을 보낸 뒤 다음 명령 직전에 읽은 값(약 20 ms 뒤). 펜끝 환산 = FK(명령 각도) − FK(명령 각도 − 오차) 를 작업 영역 mm 로.
"""
import json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
from so101_control.controller import ArmController              # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402

TICK = 2 * np.pi / 4096
tp = json.load(open("tablet_pose.json"))
tab = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
arm = ArmController(tablet=tab).arm
names = ["pan", "lift", "elbow", "wflex", "wroll"]


def summarize(path):
    rows = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    meta, ev = rows[0], rows[1:]
    out = []
    for r in meta["reps"]:
        lo, hi = r["stroke_first"], r["stroke_first"] + r["stroke_n"]
        cmds = {e["cmd"]: e for e in ev if e["k"] == "cmd" and e["rep"] == r["rep"] and e["cond"] == r["cond"]}
        nxt = {e["cmd"] - 1: e["raw"] for e in ev if e["k"] == "enc" and e["phase"] == "pre_write" and e["rep"] == r["rep"] and e["cond"] == r["cond"]}
        E, D = [], []
        for n in range(lo + 25, hi - 25):                           # 양 끝 0.5 s (가감속) 제외
            if n in cmds and n in nxt:
                e = np.subtract(cmds[n]["goal"], nxt[n]) - np.asarray(cmds[n].get("integ", 0.0))   # 적분 보정을 켰으면 보낸 목표에 integ 가 더해져 있음 → 원래 목표 기준
                q = np.radians(cmds[n]["q_deg"])
                d = np.subtract(tab.robot_to_work(arm.fk_mm(q)[0]), tab.robot_to_work(arm.fk_mm(q - e * TICK)[0]))
                E.append(e); D.append(d)
        E, D = np.array(E), np.array(D)
        out.append({"rep": r["rep"], "n": len(E), "tick_mean": E.mean(0).round(1).tolist(), "tick_sd": E.std(0).round(1).tolist(),
                    "tip_mean_mm": D.mean(0).round(2).tolist(), "tip_xy_mm": round(float(np.linalg.norm(D[:, :2], axis=1).mean()), 2)})
    return meta, out


if __name__ == "__main__":
    for p in sys.argv[1:]:
        meta, out = summarize(p)
        print(f"{os.path.basename(p)}  {meta['from']} → {meta['to']}  누름 {meta['press_mm']}  서보 I={meta['servo_regs']['1']['I'] if meta.get('servo_regs') else '-'}")
        for o in out:
            print(f"  {o['rep']}회 (명령 {o['n']}개)  목표−엔코더 칸 평균 " + " ".join(f"{n} {m:+.1f}±{s:.1f}" for n, m, s in zip(names, o["tick_mean"], o["tick_sd"]))
                  + f"  | 펜끝 환산 (x, y, 높이) {o['tip_mean_mm']} mm · 평면 크기 평균 {o['tip_xy_mm']} mm")
