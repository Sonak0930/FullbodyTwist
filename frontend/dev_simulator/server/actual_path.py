"""예상 경로 vs 실제 경로.

실물 팔에서는 컨트롤러가 보낸 관절 목표(예상)와 서보가 실제로 간 각도(STS3215 현재 위치)가 다를 수 있고,
태블릿은 펜이 실제로 닿은 좌표를 압니다. 이 파일은 그 둘을 기록·비교합니다.

  기록 (실물):  backend = RecordingBackend(LeRobotBackend("COM5"))   # 보낼 때마다 실제 각도를 읽어 남김
               ArmController(backend=backend) ... 작업 ...
               save_actual(backend, "run.actual.json", tablet_csv="so101_tablet_….csv")   # 태블릿 'E 기록' CSV 를 함께
  모의 (팔 없이): python frontend/dev_simulator/server/actual_path.py mock runs_playground/결과.json [--bias 0,0.4,-0.3,0,0] [--lag 0.04]
  비교:         python frontend/dev_simulator/server/actual_path.py compare 결과.json 결과.actual.json [--tol 2]

형식 so101-actual-v1: {"format", "source": "real"|"mock", "frames": [{"t", "q": [5 rad]}], "pen": [{"t", "bx", "by", "pressure"}]}
t 는 예상 궤적과 같은 시계(초). 시뮬레이터 '그래프 실험 → 예상 vs 실제' 에서 열면 겹쳐 그리고 오차를 보여 줍니다.
"""
from __future__ import annotations
import argparse, csv, json, os, sys
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from so101_control.kinematics import Arm
from so101_control.frames import Tablet
from so101_control.backends import Backend


class RecordingBackend(Backend):
    """다른 backend 를 감싸서, 관절 목표를 보낼 때마다 실제 각도를 읽어 (t, q_실제) 로 남김."""

    def __init__(self, inner: Backend):
        self.inner, self.actual = inner, []

    def connect(self): return self.inner.connect()
    def disconnect(self): return self.inner.disconnect()
    def read_joints(self): return self.inner.read_joints()
    def wait(self, dt): return self.inner.wait(dt)
    def start_clock(self, t_now): return self.inner.start_clock(t_now)

    def send_joints(self, q, t):
        self.inner.send_joints(q, t)
        try:
            self.actual.append((float(t), [float(v) for v in np.asarray(self.inner.read_joints())[:5]]))
        except Exception:
            pass

    def __getattr__(self, k):          # log 등은 안쪽 backend 것
        return getattr(self.inner, k)


def load_tablet_csv(path, planned=None):
    """tablet.html 'E 기록' CSV → pen 목록. 시계가 다르므로 첫 접촉을 예상 궤적의 첫 펜 내림 시각에 맞춤."""
    rows = [r for r in csv.reader(l for l in open(path, encoding="utf-8") if not l.startswith("#")) if r and r[0] != "t_ms"]
    pen = [{"t": float(r[0]) / 1000, "bx": float(r[2]), "by": float(r[3]), "pressure": float(r[4])} for r in rows if r[-1] == "1"]
    if pen and planned:
        t_down = next((f["t"] for f in planned if f.get("pen")), None)
        if t_down is not None:
            off = t_down - pen[0]["t"]
            for p in pen:
                p["t"] += off
    return pen


def save_actual(backend: RecordingBackend, path, tablet_csv=None, planned=None):
    out = {"format": "so101-actual-v1", "source": "real", "frames": [{"t": t, "q": q} for t, q in backend.actual],
           "pen": load_tablet_csv(tablet_csv, planned) if tablet_csv else []}
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    return path


def _interp(frames, t):
    ts = np.array([f["t"] for f in frames])
    k = int(np.clip(np.searchsorted(ts, t), 1, len(ts) - 1))
    a, b = frames[k - 1], frames[k]
    w = 0.0 if b["t"] == a["t"] else float(np.clip((t - a["t"]) / (b["t"] - a["t"]), 0, 1))
    return np.asarray(a["q"][:5]) * (1 - w) + np.asarray(b["q"][:5]) * w


def mock_actual(planned, bias_deg=(0, 0.4, -0.3, 0, 0), lag_s=0.04, noise_deg=0.08, droop_deg=0.8, seed=1):
    """팔 없이 시험용: 예상 궤적에 관절 오프셋(캘리브레이션 오차) + 지연 + 떨림 + 어깨 처짐(팔을 멀리 뻗을수록)을 넣은 '실제' 궤적."""
    rng, arm, tab = np.random.default_rng(seed), Arm(), Tablet()
    bias = np.radians(bias_deg)
    frames, pen = [], []
    for f in planned[::2]:
        q = _interp(planned, f["t"] - lag_s)
        reach = np.hypot(*arm.fk(q)[0][:2])                          # 팔을 뻗은 거리 (m)
        qa = q + bias + np.radians(rng.normal(0, noise_deg, 5))
        qa[1] += np.radians(droop_deg) * min(1.0, reach / 0.35)       # 멀리 뻗을수록 어깨가 처짐
        frames.append({"t": f["t"], "q": [float(v) for v in qa]})
        p, _ = arm.fk_mm(qa)
        bx, by, h = tab.robot_to_work(p)
        if f.get("pen") and h < 0.5:                                  # 필름에 닿았을 때만 태블릿이 좌표를 앎
            pen.append({"t": f["t"], "bx": round(float(bx + rng.normal(0, 0.1)), 2), "by": round(float(by + rng.normal(0, 0.1)), 2), "pressure": 0.5})
    return {"format": "so101-actual-v1", "source": "mock", "mock": {"bias_deg": list(bias_deg), "lag_s": lag_s, "noise_deg": noise_deg, "droop_deg": droop_deg},
            "frames": frames, "pen": pen}


def compare(planned, actual, tol_mm=2.0, per_frame=False):
    """실제 각도로 구한 펜 끝 vs 같은 시각 예상 펜 끝 (mm). 태블릿 좌표가 있으면 그것도 비교."""
    arm, tab = Arm(), Tablet()
    ts = np.array([f["t"] for f in planned])
    errs, work, worst = [], [], (0.0, None)
    for f in actual["frames"]:
        pa, _ = arm.fk_mm(np.asarray(f["q"][:5]))
        pp, _ = arm.fk_mm(_interp(planned, f["t"]))
        e = float(np.linalg.norm(pa - pp)); errs.append(e)
        k = int(np.clip(np.searchsorted(ts, f["t"]), 0, len(ts) - 1))
        if planned[k].get("pen"):
            work.append(e)
            if e > worst[0]:
                worst = (e, {"t": f["t"], "label": planned[k].get("label"), "mm": round(e, 2)})
    pen_e = []
    for p in actual.get("pen", []):
        pp, _ = arm.fk_mm(_interp(planned, p["t"]))
        bx, by, _ = tab.robot_to_work(pp)
        pen_e.append(float(np.hypot(bx - p["bx"], by - p["by"])))
    e = np.array(errs or [0.0])
    out = {"n": len(errs), "mean_mm": round(float(e.mean()), 2), "p95_mm": round(float(np.percentile(e, 95)), 2), "max_mm": round(float(e.max()), 2),
           "over_tol_pct": round(100 * float((e > tol_mm).mean()), 1), "tol_mm": tol_mm, "worst": worst[1]}
    if pen_e:
        pe = np.array(pen_e)
        out["pen"] = {"n": len(pen_e), "mean_mm": round(float(pe.mean()), 2), "max_mm": round(float(pe.max()), 2)}
    if work:                                       # 펜이 태블릿에 닿아 일하는 구간 — 허용 오차는 여기로 판정
        w = np.array(work)
        out["work"] = {"n": len(work), "mean_mm": round(float(w.mean()), 2), "max_mm": round(float(w.max()), 2), "over_tol_pct": round(100 * float((w > tol_mm).mean()), 1)}
    out["ok"] = (out["work"]["max_mm"] if work else out["max_mm"]) <= tol_mm
    if per_frame:
        out["err"] = [round(x, 2) for x in errs]
    return out


def api(body):
    """시뮬레이터 /api/actual: {planned: 예상 프레임, actual?: so101-actual-v1, tol?} → actual 이 없으면 모의로 만들고, 비교해서 돌려줌."""
    planned = sorted([f for f in body.get("planned") or [] if isinstance(f, dict) and len(f.get("q", [])) >= 5], key=lambda f: f["t"])
    if len(planned) < 2:
        return {"ok": False, "error": "예상 궤적이 없어요. 먼저 실행하거나 결과 파일을 재생해 주세요."}
    act = body.get("actual")
    if not act:
        act = mock_actual(planned, **{k: body[k] for k in ("bias_deg", "lag_s", "noise_deg", "droop_deg", "seed") if k in body})
    elif act.get("format") != "so101-actual-v1" or not act.get("frames"):
        return {"ok": False, "error": "so101-actual-v1 형식의 실제 기록이 아니에요."}
    return {"ok": True, "actual": act, "stats": compare(planned, act, float(body.get("tol", 2.0)), per_frame=True)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("mock"); m.add_argument("result"); m.add_argument("--bias", default="0,0.4,-0.3,0,0"); m.add_argument("--lag", type=float, default=0.04)
    m.add_argument("--noise", type=float, default=0.08); m.add_argument("--tol", type=float, default=2.0)
    c = sub.add_parser("compare"); c.add_argument("result"); c.add_argument("actual"); c.add_argument("--tol", type=float, default=2.0)
    a = ap.parse_args()
    planned = json.load(open(a.result, encoding="utf-8"))["frames"]
    if a.cmd == "mock":
        act = mock_actual(planned, [float(x) for x in a.bias.split(",")], a.lag, a.noise)
        path = os.path.splitext(a.result)[0] + ".actual.json"
        json.dump(act, open(path, "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path)
    else:
        act = json.load(open(a.actual, encoding="utf-8"))
    print(json.dumps(compare(planned, act, a.tol), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
