"""직선 '계단' 현상 조사용 실험: 같은 직선을 조건 A·B 로 반복해 그리며 명령·엔코더·태블릿을 같은 시계로 기록.

    python backend/supervisor/nodes/control/calibration/step_probe.py --backend fake                         # 모의 검증 (StsBackend + 가짜 시리얼 + 가짜 태블릿 기록)
    python backend/supervisor/nodes/control/calibration/step_probe.py --backend real --port COM4 --press 2.5 # 실물 (pen_hid.py --log 를 먼저 켜 둘 것)

조건: A = 계획 명령 주기 rate-a Hz (기본 50 = 20 ms, 지금 코드 그대로), B = rate-b Hz (기본 100 = 10 ms). 나머지 전부 동일.
  ※ 지금 controller 는 ControlConfig.step_mm 을 쓰지 않음. 계획 명령 간격 = 1/rate_hz 이고 경로 꼭짓점(command_path 의 step, 기본 3 mm)에서도 명령이 하나씩 더 나감.
시계: time.perf_counter_ns() — 이 PC 의 모든 프로세스가 공유 (pen_hid.py 도 같은 시계로 기록).
결과: runs_real/<run_id>_ctrl.jsonl  (meta · 명령 cmd · 엔코더 enc · rep_start/rep_end)
      태블릿은 pen_hid.py --log 파일, 모의 검증이면 <run_id>_pen.jsonl 을 이 스크립트가 만듦.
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
from trace_log import Trace                                      # noqa: E402
from so101_control.controller import ArmController              # noqa: E402
from so101_control.frames import Tablet                          # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
from dot_center import LinkedBackend                             # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--from", dest="a0", default="90,100")
ap.add_argument("--to", dest="a1", default="210,100")
ap.add_argument("--press", type=float, default=2.5, help="누름 깊이 mm. A·B 같게. 실물은 지금 보정에서 정상 접촉하는 값으로")
ap.add_argument("--lead", type=float, default=15.0)
ap.add_argument("--speed", type=float, default=20.0)
ap.add_argument("--reps", type=int, default=3)
ap.add_argument("--rate-a", type=float, default=50.0, help="A 의 계획 명령 주기 Hz (50 = 20 ms)")
ap.add_argument("--rate-b", type=float, default=100.0, help="B 의 계획 명령 주기 Hz (100 = 10 ms)")
ap.add_argument("--cond", default="AB", help="A / B / AB (AB 는 A 를 reps 번, 이어서 B 를 reps 번)")
ap.add_argument("--interleave", action="store_true", help="A B A B A B 순서로 (시간 흐름에 따른 변화를 섞음)")
ap.add_argument("--step", type=float, default=3.0, help="command_path 의 꼭짓점 간격 mm (A·B 같게)")
ap.add_argument("--no-reg", action="store_true")
ap.add_argument("--no-res", action="store_true")
ap.add_argument("--model", default="residual.json", help="실물 잔차 모델 파일 (residual_p10.json 등)")
ap.add_argument("--tag", default="runs_real/trace_tag.json", help="pen_hid.py --tag 와 같은 파일")
ap.add_argument("--out", default="runs_real")
a = ap.parse_args()
p0, p1 = (np.array([float(v) for v in s.split(",")]) for s in (a.a0, a.a1))
real = a.backend == "real"
os.makedirs(a.out, exist_ok=True)
run_id = time.strftime("step_%m%d_%H%M%S")
RATE = {"A": a.rate_a, "B": a.rate_b}
order = ([c for c in a.cond for _ in range(a.reps)] if not a.interleave else [c for _ in range(a.reps) for c in a.cond])


def set_tag(**kw):                                              # pen_hid.py 가 이 파일을 읽어 태블릿 기록 줄마다 붙임 (임시 파일 → 교체라 반쪽 파일을 안 읽음)
    tmp = a.tag + ".tmp"
    json.dump({"run_id": run_id, **kw}, open(tmp, "w", encoding="utf-8"))
    os.replace(tmp, a.tag)


class FakePenLog(threading.Thread):
    """모의 검증용 태블릿: 가짜 팔의 펜 끝을 100 Hz 로 읽어 pen_hid --log 와 같은 형식으로 기록"""

    def __init__(self, fake, path, tr):
        super().__init__(daemon=True)
        self.fake, self.f, self.tr, self.seq, self.stop_ = fake, open(path, "w", encoding="utf-8"), tr, 0, threading.Event()

    def run(self):
        nxt = time.perf_counter()
        while not self.stop_.is_set():
            r = self.fake.pen_reading()
            t = time.perf_counter_ns()
            if r:
                self.seq += 1
                self.f.write(json.dumps({"t": t, "t_dev": None, "seq": self.seq, "st": r["state"], "raw": None, "bx": round(r["bx"], 2), "by": round(r["by"], 2),
                                         "p": round(r["p"], 4), "tx": 0, "ty": 0, "run_id": run_id, "rep": self.tr.rep, "cond": self.tr.cond, "src": "fake"}) + "\n")
            nxt += 0.01
            time.sleep(max(0.0, nxt - time.perf_counter()))
        self.f.close()


tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="step_probe").start()
if real:
    inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json"))
else:
    inner = rl.StsBackend("FAKE", "so101_pen", JointMap(), ser=rl.FakeSerial(rl.FakeArm()))     # 진짜 StsBackend 코드로 가짜 시리얼을 움직임
    inner.sag = None                                                # 처짐 보정(sag.json)은 실물 팔 값이라 가짜 팔에는 안 맞음
backend = LinkedBackend(inner, link)
backend.connect()
tr = Trace(run_id)
inner.trace = tr
pen_log = None
if not real:
    pen_log = FakePenLog(inner.ser.arm, os.path.join(a.out, run_id + "_pen.jsonl"), tr)
    pen_log.start()


def servo_regs():                                               # P·I·D(21~23), 가속도(41) 를 그대로 읽어 기록 (실물만)
    out = {}
    for i in inner.ids:
        pid, acc = inner.bus.read(i, 21, 3), inner.bus.read(i, 41, 1)
        out[i] = {"P": pid[0], "D": pid[1], "I": pid[2], "acc": acc[0]} if pid and acc else None
    return out


try:
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: link.take_stop()
    ctrl.cfg.press_mm, ctrl.cfg.lead_mm = a.press, a.lead
    ctrl.cfg.land_h = float(os.environ.get('LAND_H', '0'))
    reg = None if a.no_reg else register3.load("reg.json" if real else "reg_fake.json")
    model = None if a.no_res else residual.load(a.model if real else "residual_fake.json")
    tr.meta = {"from": p0.tolist(), "to": p1.tolist(), "press_mm": a.press, "lead_mm": a.lead, "speed": a.speed, "rates_hz": RATE, "order": order,
               "step_mm_path": a.step, "cfg_step_mm_unused": ctrl.cfg.step_mm, "joint_order_deg": list(rl.JOINT_NAMES), "servo_ids": inner.ids,
               "backend": a.backend, "reg": bool(reg), "residual": bool(model), "servo_regs": servo_regs() if real else None,
               "sag": inner.sag is not None, "max_step_deg": inner.max_step_deg, "accel": inner.accel,
               "tablet_pose_mtime": os.path.getmtime("tablet_pose.json") if os.path.exists("tablet_pose.json") else None,
               "reg_mtime": os.path.getmtime("reg.json") if os.path.exists("reg.json") else None, "reps": []}
    tr.rep, tr.cond = 0, ""
    set_tag(rep=0, cond="", phase="home")
    ctrl.home()
    path = residual.command_path([p0, p1], model, reg, step=a.step, speed=a.speed)
    count = {"A": 0, "B": 0}
    for cond in order:
        count[cond] += 1
        ctrl.cfg.rate_hz = RATE[cond]
        plan = ctrl.plan_strokes([path], speed=a.speed, t0=ctrl.t)
        segs, k = [], 0
        for label, pen, samples in plan.segments:                  # 명령 번호 ↔ 구간 이름 (stroke 만 분석)
            segs.append({"label": label, "pen": bool(pen), "first": inner._n + 1 + k, "n": len(samples)}); k += len(samples)
        st = next(s for s in segs if s["label"].endswith(":stroke"))
        seg = next(sm for lb, _, sm in plan.segments if lb.endswith(":stroke"))
        wk = []                                                    # 명령한 펜 끝의 작업 영역 좌표 (IK 해를 다시 FK 로, 보정 전)
        for _, q in seg:
            pm, _d = ctrl.arm.fk_mm(q)
            bx, by, h = tablet.robot_to_work(pm)
            wk.append([round(float(bx), 2), round(float(by), 2)])
        tr.rep, tr.cond = count[cond], cond
        set_tag(rep=tr.rep, cond=cond, phase="run")
        tr.add("rep_start")
        ok = ctrl.execute(plan)
        tr.add("rep_end", ok=bool(ok))
        set_tag(rep=tr.rep, cond=cond, phase="idle")
        tr.meta["reps"].append({"rep": tr.rep, "cond": cond, "rate_hz": RATE[cond], "ok": bool(ok), "segments": segs, "stroke_first": st["first"],
                                "stroke_n": st["n"], "stroke_work_mm": wk})
        print(f"{cond}{tr.rep}: 명령 {sum(s['n'] for s in segs)}개 · 선 구간 {st['n']}개 · {'끝' if ok else '중단'}")
        if not ok:
            break
        time.sleep(0.3)
    tr.rep, tr.cond = 0, ""
    ctrl.home()
finally:
    tr.meta.setdefault("reps", [])
    if pen_log:
        pen_log.stop_.set(); pen_log.join(1)
    set_tag(rep=0, cond="", phase="done")
    backend.disconnect()
    link.close()
    out = os.path.join(a.out, run_id + "_ctrl.jsonl")
    tr.dump(out)
    print("저장:", out, f"({len(tr.ev)}줄)")
    print("태블릿 기록:", os.path.join(a.out, run_id + "_pen.jsonl") if pen_log else "pen_hid.py --log 로 켜 둔 파일")
    print("확인:  python backend/supervisor/nodes/control/calibration/step_analyze.py --ctrl", out, "--pen <태블릿 기록> --check")
