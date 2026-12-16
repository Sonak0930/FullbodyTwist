"""방향 구간별 잔차 모델 만들기: 범용 신경망 1개 + 구간마다 신경망 (표본 MIN_N 미만 구간은 범용을 씀).
residual.predict 가 kind 'nn_dir' 를 알아들음 → real_run --residual / step_probe --model / ab_shapes --models 에 그대로 씀.

    python backend/supervisor/nodes/control/calibration/make_dir_model.py --data residual_p20_data.jsonl --bins 8 --out residual_p20_dir8.json
"""
import argparse, json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))
import model_compare as mc
import residual

MIN_N = 150


def nn(z, d):
    m = mc.MLP(32, residual.EPOCHS, 1e-2).fit(z, d[:, 5:7], d[:, 7])
    return {"v": 3, "kind": "nn", "extra": True, "on": True, "n": len(d), "nets": [[q.tolist() for q in p] for p in m.nets]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--bins", type=int, default=4, choices=[4, 8])
    ap.add_argument("--out", required=True)
    ap.add_argument("--motion", action="store_true", help="방향 + 동작 종류 (꺾임/곧음) 로 더 나눔")
    a = ap.parse_args()
    d = mc.load(a.data)
    z = mc.joint_z(d, extra=True)
    keys = np.array([residual.dir_key(r[3:5], a.bins) for r in d], dtype=object)
    if a.motion:
        bend = (d[:, 11] < np.cos(np.radians(30))) & (d[:, 9] < 10)
        keys = np.array([k if k == "점" else k + ("·꺾임" if b else "·곧음") for k, b in zip(keys, bend)], dtype=object)
    out = {"v": 4, "kind": "nn_dir", "bins": a.bins, "motion": a.motion, "on": True, "n": len(d), "src": a.data, "general": nn(z, d), "parts": {}}
    for k in np.unique(keys):
        sel = keys == k
        if sel.sum() >= MIN_N:
            out["parts"][k] = nn(z[sel], d[sel])
        print(f"  {k}: 표본 {int(sel.sum())}개 → {'구간 모델' if k in out['parts'] else '범용 사용'}", flush=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"))
    print("저장:", a.out)


if __name__ == "__main__":
    main()
