"""직선 긋기 시험: 두 점 사이를 긋고, 태블릿이 읽은 펜 자리로 직선에서 벗어난 정도·끊김·필압을 잼.

    python backend/supervisor/nodes/control/calibration/line_check.py                                  # 가짜 팔
    python backend/supervisor/nodes/control/calibration/line_check.py --backend real --port COM4 --from 90,100 --to 210,100 --press 1.0
    python backend/supervisor/nodes/control/calibration/line_check.py --fake-z 5,0.02 --no-touch                # 가짜 팔의 실제 면을 5 mm 높이고 기울여서 비교

touch-off (기본): 긋기 직전에 선 위 세 곳(시작·중간·끝)에서 펜을 조금씩 내려 처음 닿는 높이를 재고,
그 세 높이를 잇는 2차 곡선을 따라 '처음 닿은 높이 − --press' 로 긋는다. 저장된 높이 보정(tablet_pose z)이 낡아도 깊이가 일정.
--no-touch 면 예전처럼 저장된 높이 보정 기준 −press.
"""
import argparse, json, os, sys, threading, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                          # noqa: E402
import register3                                                 # noqa: E402
import residual                                                  # noqa: E402
from so101_control.controller import ArmController              # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
from press_check import PenReader, touch_line, touch_area, apply_cal, CAL_FILE   # noqa: E402
from dot_center import LinkedBackend                              # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--from", dest="a0", default="90,100")
ap.add_argument("--to", dest="a1", default="210,100")
ap.add_argument("--press", type=float, help="누름 mm. touch-off 면 처음 닿은 높이에서 더 누르는 깊이 (기본 1.0, 펜 슬리브 최대 5), 아니면 저장된 면 기준 (기본 2.5)")
ap.add_argument("--no-touch", action="store_true", help="높이·밀림 재기 안 함 (저장된 높이 보정·3점 맞추기만)")
ap.add_argument("--per-line", action="store_true", help="선마다 시작·중간·끝 세 곳을 찍어 잼 (기본: touch_cal.json 한 번 잰 값으로 바로 그음)")
ap.add_argument("--recal", action="store_true", help="touch_cal.json 을 버리고 다섯 곳을 다시 잼 (태블릿을 건드렸을 때)")
ap.add_argument("--no-shift", action="store_true", help="touch-off 때 태블릿이 읽은 자리로 잰 밀림만큼 선을 옮기지 않음")
ap.add_argument("--touch-top", type=float, default=15.0, help="touch-off 를 시작하는 높이 (저장된 면 위 mm)")
ap.add_argument("--fake-z", help="가짜 팔 전용: 실제 면이 저장된 높이 보정보다 '상수,x기울기' 만큼 높음 (예 5,0.02 = 5 mm 높고 x 로 기욺)")
ap.add_argument("--lead", type=float, default=15.0, help="시작점 앞에서 비스듬히 내려앉는 길이 mm (0 = 수직으로 찍기)")
ap.add_argument("--speed", type=float, default=20.0)
ap.add_argument("--land", default="off", choices=["off", "slow"], help="slow = 시작점 위에서 재고 xy 를 고친 뒤 z 만 천천히 내려 닿는 순간 멈추고 획 (backend/supervisor/nodes/control/calibration/landing.py)")
ap.add_argument("--land-hover", type=float, default=10.0)
ap.add_argument("--land-speed", type=float, default=1.5)
ap.add_argument("--land-press", type=float, default=0.5)
ap.add_argument("--land-dwell", type=float, default=0.5)
ap.add_argument("--land-fade", type=float, default=15.0)
ap.add_argument("--no-reg", action="store_true", help="3점 맞추기(reg.json) 적용 안 함")
ap.add_argument("--no-res", action="store_true", help="잔차학습 보정(residual.json) 적용 안 함")
ap.add_argument("--residual", help="잔차 모델 이름 (예: residual_p20 = 수퍼바이저 실제 작업과 같은 모델). 기본은 residual (또는 residual_touch)")
a = ap.parse_args()
touch = not a.no_touch
a.press = a.press if a.press is not None else (1.0 if touch else 2.5)   # 12-10 실물: 1 mm 가 꼬리·옆 오차 가장 작음 (0.5/1/2 mm 비교)
p0, p1 = (np.array([float(v) for v in s.split(",")]) for s in (a.a0, a.a1))
u = (p1 - p0) / np.linalg.norm(p1 - p0)
n = np.array([-u[1], u[0]])

real = a.backend == "real"
jm = JointMap.load("joint_map.json") if real else None
tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="line_check").start()
if real:
    inner = rl.make_real_backend(a.port, "so101_pen", jm)
else:
    inner = rl.FakeBackend()
    if a.fake_z:      # 가짜 팔의 필름은 평평하므로, 저장된 높이 보정을 반대로 틀어서 '실제 면이 저장값보다 높음'을 흉내
        fz = [float(v) for v in a.fake_z.split(",")]
        tablet.z = tuple(-v for v in (fz + [0.0] * 5)[:5])
pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
backend = LinkedBackend(inner, link)
backend.connect()
rows, run, land = [], threading.Event(), None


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
    reg = None if (a.no_reg or (touch and not a.per_line)) else register3.load("reg.json" if real else "reg_fake.json")   # 한 번 재기가 태블릿 위치를 대신함
    mname = a.residual or (("residual_touch" if touch and os.path.exists(("residual_touch" if real else "residual_touch_fake") + ".json") else "residual") + ("" if real else "_fake"))
    model = None if a.no_res else residual.load(mname + ".json")      # touch-off 로 배운 모델(residual.py --touch)이 있으면 그것
    print(f"[잔차 보정] {mname}.json" + ("" if model else " 없음/끔"))
    path = residual.command_path([p0, p1], model, reg)                  # 보낼 곳 (평가는 원래 목표로)
    touched = None
    if touch and not a.per_line:         # 작업 시작에 한 번 잰 값 (없거나 --recal 이면 지금 다섯 곳을 잼)
        cal_path = CAL_FILE if real else "touch_cal_fake.json"
        if a.recal or not os.path.exists(cal_path):
            cal = touch_area(ctrl, pen, a.touch_top, path=cal_path)
            print(f"[높이·위치 재기] 다섯 곳 · 높이 " + " ".join(f"{q['h']:+.1f}" for q in cal['points']) + f" mm · 맞춤 오차 높이 {cal['h_res_max']} / 위치 {cal['xy_res_max']} mm → {cal_path}")
        else:
            cal = json.load(open(cal_path, encoding="utf-8"))
            print(f"[높이·위치 재기] {cal_path} ({cal['time']}) 사용 · 태블릿을 건드렸으면 --recal")
        path = apply_cal(cal, path, p0, p1)
        touched = {"cal": cal_path, "time": cal["time"]}
    elif touch:
        path, touched, miss, shift = touch_line(ctrl, pen, path, p0, p1, a.touch_top, shift=not a.no_shift)
        print("처음 닿는 높이 (저장된 면 기준): " + " · ".join(f"({t['at'][0]:.0f},{t['at'][1]:.0f}) {t['h']:+.1f} mm" for t in touched))
        print(f"태블릿이 읽은 밀림: 세 곳 " + " · ".join(f"({m[0]:+.1f},{m[1]:+.1f})" for m in miss) + f" mm → 선을 ({-shift[0]:+.1f}, {-shift[1]:+.1f}) mm 옮겨 그음")
    if a.land == "off":
        plan = ctrl.plan_strokes([path], speed=a.speed, t0=ctrl.t)
    th = threading.Thread(target=watch, daemon=True)
    th.start()
    if a.land == "off":
        ctrl.execute(plan)
    else:
        import landing
        land = landing.land_and_stroke(ctrl, backend, pen, path, p0, a.speed, hover=a.land_hover, land_speed=a.land_speed,
                                       press=a.land_press, dwell=a.land_dwell, fade=a.land_fade)
        print("[착지]", json.dumps(land, ensure_ascii=False))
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
mid = down[(along > 0.1 * L) & (along < 0.9 * L), 2]
print(f"필압: 평균 {down[:, 2].mean():.2f}, 최소 {down[:, 2].min():.2f}, 최대 {down[:, 2].max():.2f} · 가운데 80% 표준편차 {mid.std() if len(mid) else float('nan'):.3f}")
os.makedirs("runs_real", exist_ok=True)
if real:
    out = os.path.join("runs_real", time.strftime("line_%m%d_%H%M%S.json"))
    json.dump({"from": p0.tolist(), "to": p1.tolist(), "press": a.press, "speed": a.speed, "lead": a.lead, "touch": touched, **({"land": land} if land else {}), "pen": [[float(v) for v in r] for r in rows]}, open(out, "w"))
    print("저장:", out)
