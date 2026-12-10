"""직선 긋기 시험: 두 점 사이를 긋고, 태블릿이 읽은 펜 자리로 직선에서 벗어난 정도·끊김·필압을 잼.

    python llm_check/line_check.py                                  # 가짜 팔
    python llm_check/line_check.py --backend real --port COM4 --from 90,100 --to 210,100 --press 2.5
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                          # noqa: E402
import register3                                                 # noqa: E402
import residual                                                  # noqa: E402
from so101_control.controller import ArmController              # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
from press_check import PenReader                                # noqa: E402
from dot_center import LinkedBackend                              # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--from", dest="a0", default="90,100")
ap.add_argument("--to", dest="a1", default="210,100")
ap.add_argument("--press", type=float, default=2.5)
ap.add_argument("--lead", type=float, default=15.0, help="시작점 앞에서 비스듬히 내려앉는 길이 mm (0 = 수직으로 찍기)")
ap.add_argument("--speed", type=float, default=20.0)
ap.add_argument("--no-reg", action="store_true", help="3점 맞추기(reg.json) 적용 안 함")
ap.add_argument("--no-res", action="store_true", help="잔차학습 보정(residual.json) 적용 안 함")
a = ap.parse_args()
p0, p1 = (np.array([float(v) for v in s.split(",")]) for s in (a.a0, a.a1))
u = (p1 - p0) / np.linalg.norm(p1 - p0)
n = np.array([-u[1], u[0]])

real = a.backend == "real"
jm = JointMap.load("joint_map.json") if real else None
tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="line_check").start()
inner = rl.make_real_backend(a.port, "so101_pen", jm) if real else rl.FakeBackend()
pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
backend = LinkedBackend(inner, link)
backend.connect()
rows, run = [], threading.Event()


def watch():
    while not run.is_set():
        r = pen.read()
        if r and "bx" in r and r.get("state") != "out":
            rows.append((r["bx"], r["by"], r.get("p", 0), r.get("state") == "down"))
        time.sleep(0.02)


try:
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: link.take_stop()
    ctrl.cfg.press_mm = a.press
    ctrl.cfg.lead_mm = a.lead
    ctrl.home()
    link.push(calib={"t": time.time(), "grid": [p0.tolist(), p1.tolist()], "paths": [[p0.tolist(), p1.tolist()]], "phase": "직선 긋기 (빨간 선)", "n": 2, "done": 0})
    reg = None if a.no_reg else register3.load("reg.json" if real else "reg_fake.json")
    model = None if a.no_res else residual.load("residual.json" if real else "residual_fake.json")
    path = residual.command_path([p0, p1], model, reg)                  # 보낼 곳 (평가는 원래 목표로)
    plan = ctrl.plan_strokes([path], speed=a.speed, t0=ctrl.t)
    th = threading.Thread(target=watch, daemon=True)
    th.start()
    ctrl.execute(plan)
    run.set(); th.join(1)
    ctrl.home()
finally:
    run.set()
    backend.disconnect()
    link.close()

down = np.array([r[:3] for r in rows if r[3]])
if len(down) < 2:
    raise SystemExit("접촉이 거의 없었어요. --press 를 0.5 늘려 보세요.")
down = down[(down[:, :2] - p0) @ u >= 0]                       # 시작점 앞 진입 자국은 평가에서 뺌
along = (down[:, :2] - p0) @ u
side = (down[:, :2] - p0) @ n
fit = np.polyfit(along, side, 1)
wob = side - np.polyval(fit, along)
L = np.linalg.norm(p1 - p0)
# 끊김: 접촉으로 읽힌 구간이 10 mm 칸마다 있는지
cells = int(np.ceil(L / 10))
hit = len({int(v // 10) for v in along if 0 <= v < L})
print(f"목표: ({a.a0}) → ({a.a1}) mm, 길이 {L:.0f} mm · 누름 {a.press} mm")
print(f"그려진 범위: {along.min():+.1f} ~ {along.max():.1f} mm (목표 0 ~ {L:.0f}) · 이어진 정도 {hit}/{cells} 칸")
print(f"옆으로 벗어남: 평균 {np.mean(np.abs(side)):.2f} mm, 최대 {np.abs(side).max():.2f} mm")
print(f"흔들림(맞춘 직선 기준): RMS {np.sqrt(np.mean(wob**2)):.2f} mm, 최대 {np.abs(wob).max():.2f} mm · 기울어진 각 {np.degrees(np.arctan(fit[0])):+.2f}°")
print(f"필압: 평균 {down[:, 2].mean():.2f}, 최소 {down[:, 2].min():.2f}, 최대 {down[:, 2].max():.2f}")
os.makedirs("runs_real", exist_ok=True)
if real:
    out = os.path.join("runs_real", time.strftime("line_%m%d_%H%M%S.json"))
    json.dump({"from": p0.tolist(), "to": p1.tolist(), "press": a.press, "speed": a.speed, "lead": a.lead, "pen": [[float(v) for v in r] for r in rows]}, open(out, "w"))
    print("저장:", out)
