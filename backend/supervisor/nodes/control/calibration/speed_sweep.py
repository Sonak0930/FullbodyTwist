"""선 긋기 배속 비교: 같은 직선을 1·2·4·10배속(기본 20 mm/s 기준)으로 번갈아 긋고, 가이드선 허용 오차(2 mm) 안에 들면서
1배속과 양상이 비슷한 가장 빠른 속도를 찾음.

    python backend/supervisor/nodes/control/calibration/speed_sweep.py                                   # 가짜 팔
    python backend/supervisor/nodes/control/calibration/speed_sweep.py --backend real --port COM4        # 실물 (태블릿 tablet_weld.html 전체화면)
    python backend/supervisor/nodes/control/calibration/speed_sweep.py --backend real --port COM4 --mults 1,2,4,10 --reps 2 --use-cal

긋는 방법은 line_check.py 기본과 같음 (한 번 재기 touch_cal.json, 잔차 보정, 누름 1 mm, 비스듬히 내려앉기 15 mm).
배속만 바꿈: stroke 구간 최고 속도 = 20 mm/s × 배속. 내려앉기·떼기 속도는 그대로.
기본은 시작에 다섯 곳을 다시 잼 (어제 저녁 값이라). --use-cal 이면 저장된 값을 그대로 씀.
순서는 1,2,4,10,1,2,4,10 … 로 번갈아 (시간에 따라 태블릿·팔이 조금씩 바뀌는 몫이 한 배속에 몰리지 않게).

재는 것 (선마다):
  옆 오차 평균/최대 · 허용 오차 안 비율 · 흔들림 RMS · 그려진 범위(시작·끝 모자람) · 이어진 칸 · 필압
  실제 긋는 데 걸린 시간 (계획 대비) · 엔코더로 본 펜 끝이 명령에서 뒤처진 정도 (mm)
  1배속 평균 옆 오차 곡선과의 차이 RMS (5 mm 칸) = "양상이 1배속과 얼마나 다른가"
"""
import argparse, json, os, sys, threading, time, urllib.request
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                          # noqa: E402
import residual                                                  # noqa: E402
from so101_control.controller import ArmController              # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
from press_check import PenReader, touch_area, apply_cal, CAL_FILE   # noqa: E402
from dot_center import LinkedBackend                              # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--from", dest="a0", default="90,100")
ap.add_argument("--to", dest="a1", default="210,100")
ap.add_argument("--base", type=float, default=20.0, help="1배속 최고 속도 mm/s (line_check 기본)")
ap.add_argument("--mults", default="1,2,4,10")
ap.add_argument("--reps", type=int, default=2)
ap.add_argument("--press", type=float, default=1.0)
ap.add_argument("--lead", type=float, default=15.0)
ap.add_argument("--tol", type=float, default=2.0, help="가이드선 허용 오차 mm (시뮬레이터 비교 기본 2)")
ap.add_argument("--sim-tol", type=float, default=0.5, help="'1배속과 비슷함' 기준: 옆 오차 곡선 차이 RMS mm")
ap.add_argument("--use-cal", action="store_true", help="touch_cal.json 을 다시 재지 않고 씀")
ap.add_argument("--touch-top", type=float, default=15.0)
ap.add_argument("--no-res", action="store_true")
ap.add_argument("--watch", action="store_true", help="가짜 팔에서도 태블릿 창 신호(tablet_alive)를 감시 (실물은 항상)")
a = ap.parse_args()
mults = [float(v) for v in a.mults.split(",")]
p0, p1 = (np.array([float(v) for v in s.split(",")]) for s in (a.a0, a.a1))
L = float(np.linalg.norm(p1 - p0))
u = (p1 - p0) / L
n = np.array([-u[1], u[0]])
real = a.backend == "real"


class RecBackend(LinkedBackend):
    """명령 각도와 그 직후 엔코더 각도를 기록 (rec 가 켜져 있을 때만)"""
    rec = None

    def send_joints(self, q, t):
        super().send_joints(q, t)
        if self.rec is not None:
            self.rec.append((time.monotonic(), np.asarray(q[:5], float).copy(), np.asarray(self.inner.read_joints()[:5], float).copy()))


tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="speed_sweep").start()
if real and not link.ok:
    raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값이 안 옴) → 팔을 움직이지 않음")
inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
backend = RecBackend(inner, link)
backend.connect()


# 태블릿 감시: 화면이 죽으면 팔이 안 보고 계속 긋지 않게 (12-11 실물: 화면이 멈춘 채 네 줄을 더 그음). 이유가 차면 ctrl.interrupt 가 다음 관절 명령에서 멈춤
PEN_LOST_S = 0.5                                             # 긋는 동안 펜 값이 이보다 오래 안 오면 정지 (12-11 실측 정상 간격 최대 0.13 s)
lost = {"why": None, "stroke_t": None}                       # stroke_t: 긋기 시작 시각. None 이면 펜 값은 안 봄 (공중에서는 안 오는 게 정상)


def tablet_alive():
    """태블릿 창이 살아 있나. 서버가 대답 안 하면 None"""
    if not (real or a.watch):
        return True
    try:
        return bool(json.loads(urllib.request.urlopen("http://127.0.0.1:8770/api/robot/state", timeout=0.3).read().decode()).get("tablet_alive"))
    except Exception:
        return None


def need_tablet():
    """선 긋기 전 검사. 서버가 잠깐 늦을 수 있어 세 번까지 물어봄"""
    for _ in range(3):
        ok = tablet_alive()
        if ok:
            return
        if ok is False:
            break
        time.sleep(0.2)
    lost["why"] = lost["why"] or "태블릿 화면 신호가 끊김 (긋기 전 검사)"


def record(stop, rows):
    last, seen, next_alive = None, 0.0, 0.0
    while not stop.is_set():
        r = pen.read()
        now = time.monotonic()
        if r:
            seen = now - max(0.0, time.time() - r["ts"]) if "ts" in r else now      # 받은 때가 아니라 태블릿이 잰 때
        t0 = lost["stroke_t"]
        if t0 is not None and not lost["why"] and now - max(seen, t0) > PEN_LOST_S:
            lost["why"] = f"긋는 중 펜 값이 {PEN_LOST_S:g}초 넘게 안 옴"
        if now >= next_alive and not lost["why"]:
            next_alive = now + 0.5
            if tablet_alive() is False:
                lost["why"] = "태블릿 화면 신호가 끊김"
        if r and "bx" in r and r.get("state") != "out":
            key = (r.get("ts"), r["bx"], r["by"])
            if key != last:
                rows.append((time.monotonic(), r["bx"], r["by"], r.get("p", 0), r.get("state") == "down"))
                last = key
        time.sleep(0.01)


def tip_work(ctrl, q):
    return np.array(tablet.robot_to_work(ctrl.arm.fk_mm(q)[0])[:2])


def analyse(rows, rec, ctrl, plan_s):
    d = np.array([r for r in rows if r[4]], float)
    out = {"n_down": int(len(d))}
    if len(d) < 3:
        return out
    t, xy, p = d[:, 0], d[:, 1:3], d[:, 3]
    along_all = (xy - p0) @ u
    keep = along_all >= 0                                    # 시작점 앞 내려앉기 자국은 평가에서 뺌 (line_check 와 같음)
    t, xy, p, along = t[keep], xy[keep], p[keep], along_all[keep]
    if len(along) < 3:
        return out
    side = (xy - p0) @ n
    fit = np.polyfit(along, side, 1)
    wob = side - np.polyval(fit, along)
    hit = len({int(v // 10) for v in along if 0 <= v < L})
    bins = np.arange(0, L + 5, 5.0)
    prof = [float(np.mean(side[(along >= b0) & (along < b0 + 5)])) if np.any((along >= b0) & (along < b0 + 5)) else None for b0 in bins[:-1]]
    mid = p[(along > 0.1 * L) & (along < 0.9 * L)]
    out.update(side_mean=float(np.mean(np.abs(side))), side_max=float(np.abs(side).max()), in_tol=float(np.mean(np.abs(side) <= a.tol)),
               wobble_rms=float(np.sqrt(np.mean(wob ** 2))), tilt_deg=float(np.degrees(np.arctan(fit[0]))),
               start_gap=float(along.min()), end_gap=float(L - along.max()), cells=f"{hit}/{int(np.ceil(L / 10))}",
               p_mean=float(p.mean()), p_std_mid=float(mid.std()) if len(mid) else None,
               draw_s=float(t.max() - t.min()), plan_s=plan_s, profile=prof)
    if rec:
        lag = [float(np.linalg.norm(tip_work(ctrl, qa) - tip_work(ctrl, qc))) for _, qc, qa in rec]
        out.update(track_mean=float(np.mean(lag)), track_max=float(np.max(lag)))
    return out


runs = []
try:
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: lost["why"] or link.take_stop()
    ctrl.cfg.press_mm, ctrl.cfg.lead_mm = a.press, a.lead
    ctrl.home()
    link.push(calib={"t": time.time(), "grid": [p0.tolist(), p1.tolist()], "paths": [[p0.tolist(), p1.tolist()]], "phase": "배속 비교 (빨간 선)", "n": len(mults) * a.reps, "done": 0})
    mname = ("residual_touch" if os.path.exists(("residual_touch" if real else "residual_touch_fake") + ".json") else "residual") + ("" if real else "_fake")
    model = None if a.no_res else residual.load(mname + ".json")
    print(f"[잔차 보정] {mname}.json" + ("" if model else " 없음/끔"))
    cal_path = CAL_FILE if real else "touch_cal_fake.json"
    if a.use_cal and os.path.exists(cal_path):
        cal = json.load(open(cal_path, encoding="utf-8"))
        print(f"[높이·위치] {cal_path} ({cal['time']}) 사용")
    else:
        cal = touch_area(ctrl, pen, a.touch_top, path=cal_path)
        print(f"[높이·위치 다시 잼] 높이 " + " ".join(f"{q['h']:+.1f}" for q in cal['points']) + f" mm · 맞춤 오차 높이 {cal['h_res_max']} / 위치 {cal['xy_res_max']} mm")
    path = apply_cal(cal, residual.command_path([p0, p1], model, None), p0, p1)
    k = 0
    for rep in range(a.reps):
        for m in mults:
            if ctrl.halted:
                raise SystemExit(f"정지: {ctrl.halted}")
            need_tablet()
            if lost["why"]:
                ctrl.halt(lost["why"])
                raise SystemExit(f"정지: {ctrl.halted}")
            speed = a.base * m
            plan = ctrl.plan_strokes([path], speed=speed, t0=ctrl.t)
            stroke = [s for lab, _, s in plan.segments if lab.endswith(":stroke")][0]
            plan_s = stroke[-1][0] - stroke[0][0]
            calib = {"t": time.time(), "grid": [p0.tolist(), p1.tolist()], "paths": [[p0.tolist(), p1.tolist()]], "phase": f"배속 비교 {m:g}배 · {rep + 1}회차", "n": len(mults) * a.reps, "done": k}
            if link.ok:                     # 이전 선을 태블릿 화면에서 지움 (시뮬레이터 '지우기' 버튼과 같은 신호). 실패해도 긋기는 계속
                try:
                    link._post("/api/robot/tab_set", {"clear": int(time.time() * 1000)})
                    time.sleep(0.6)         # 태블릿 창이 0.25 s 마다 읽어 감
                except Exception as e:
                    print(f"  [화면 지우기 실패] {e}")
            link.push(calib=calib)
            time.sleep(0.15)                # 다음 관절 명령의 push 가 덮어쓰기 전에 보내지게
            rows, rec, stop = [], [], threading.Event()
            th = threading.Thread(target=record, args=(stop, rows), daemon=True); th.start()
            # 엔코더 기록은 stroke 구간만: 계획을 둘로 나눠 실행
            i = [j for j, (lab, _, _) in enumerate(plan.segments) if lab.endswith(":stroke")][0]
            head, mid_, tail = type(plan)(), type(plan)(), type(plan)()
            for j, sg in enumerate(plan.segments):
                (head if j < i else mid_ if j == i else tail).add(*sg)
            ok = ctrl.execute(head)
            backend.rec = rec
            lost["stroke_t"] = time.monotonic()
            ok = ok and ctrl.execute(mid_)
            lost["stroke_t"] = None
            backend.rec = None
            ok = ok and ctrl.execute(tail)
            time.sleep(0.2); stop.set(); th.join(1)
            r = {"rep": rep, "mult": m, "speed": speed, "ok": bool(ok), **analyse(rows, rec, ctrl, plan_s),
                 "pen": [[float(v) for v in x] for x in rows]}
            runs.append(r)
            k += 1
            link.push(calib={**calib, "t": time.time(), "done": k})
            if "side_max" in r:
                print(f"  {m:>4g}배 ({speed:.0f} mm/s) #{rep + 1}: 옆 평균 {r['side_mean']:.2f} 최대 {r['side_max']:.2f} mm · 허용 안 {r['in_tol'] * 100:.0f}% · 흔들림 {r['wobble_rms']:.2f}"
                      f" · 시작/끝 모자람 {r['start_gap']:.1f}/{r['end_gap']:.1f} mm · 이어짐 {r['cells']} · 시간 {r['draw_s']:.2f}/{plan_s:.2f} s"
                      + (f" · 뒤처짐 평균 {r['track_mean']:.1f} 최대 {r['track_max']:.1f} mm" if "track_max" in r else ""))
            else:
                print(f"  {m:>4g}배 #{rep + 1}: 접촉 거의 없음 ({r.get('n_down', 0)}개)")
            if not ok:
                raise SystemExit(f"정지: {ctrl.halted}")
    ctrl.home()
finally:
    backend.disconnect()
    link.close()
    if runs:
        # 1배속 평균 곡선 대비 차이
        base = [r["profile"] for r in runs if r["mult"] == mults[0] and r["ok"] and "profile" in r]
        ref = [np.mean([b[i] for b in base if b[i] is not None]) if any(b[i] is not None for b in base) else None for i in range(len(base[0]))] if base else None
        for r in runs:
            if ref and "profile" in r:
                dd = [r["profile"][i] - ref[i] for i in range(len(ref)) if ref[i] is not None and r["profile"][i] is not None]
                r["vs_1x_rms"] = float(np.sqrt(np.mean(np.square(dd)))) if dd else None
        print(f"\n배속   속도    옆최대  허용안   흔들림  시작/끝모자람  1배와차이  뒤처짐최대  (허용 {a.tol} mm, 비슷함 {a.sim_tol} mm)")
        best = None
        for m in mults:
            g = [r for r in runs if r["mult"] == m and r["ok"] and "side_max" in r]      # 중간에 멈춘 선은 뺌
            if not g:
                print(f"{m:>4g}배  접촉 없음"); continue
            f = lambda key: np.mean([r[key] for r in g if r.get(key) is not None]) if any(r.get(key) is not None for r in g) else float("nan")
            smax = max(r["side_max"] for r in g)
            good = smax <= a.tol and (m == mults[0] or f("vs_1x_rms") <= a.sim_tol) and all(r["cells"].split("/")[0] == r["cells"].split("/")[1] for r in g)
            best = m if good and (best is None or m > best) else best
            print(f"{m:>4g}배 {a.base * m:>5.0f}  {smax:6.2f}  {min(r['in_tol'] for r in g) * 100:5.0f}%  {f('wobble_rms'):6.2f}   {f('start_gap'):5.1f}/{f('end_gap'):4.1f}"
                  f"     {f('vs_1x_rms'):6.2f}     {f('track_max'):6.1f}   {'OK' if good else '-'}")
        print(f"\n→ 조건을 모두 만족한 가장 빠른 배속: {best:g}배 ({a.base * best:.0f} mm/s)" if best else "\n→ 조건을 만족한 배속 없음")
        os.makedirs("runs_real" if real else "runs", exist_ok=True)
        out = os.path.join("runs_real" if real else "runs", time.strftime("speed_%m%d_%H%M%S.json"))
        json.dump({"backend": a.backend, "from": p0.tolist(), "to": p1.tolist(), "base": a.base, "mults": mults, "press": a.press, "lead": a.lead,
                   "tol": a.tol, "sim_tol": a.sim_tol, "best": best, "runs": runs}, open(out, "w"), ensure_ascii=False)
        print("저장:", out)
