"""자동 캘리브레이션: 팔이 기준면 위 정해진 점을 찍고, 기준면이 알려 준 '실제 위치'와
서보 각도로 계산한 위치(FK)를 비교해서 관절별 0점 보정값과 기준면(태블릿) 위치·기울기를 맞춥니다.

    # 팔 없이 흐름 확인 (가짜 팔에 숨은 0점 오차·태블릿 위치 오차가 들어 있음)
    python backend/supervisor/nodes/control/calibration/calibrate.py --backend fake
    # 실물 (시뮬레이터 서버를 켜 두고, 태블릿에 tablet_weld.html 을 띄워 펜 좌표를 서버로 보냄)
    python backend/supervisor/nodes/control/calibration/calibrate.py --backend real --port COM5 --grid 4

순서
  1) 점 고르기: 작업 영역 300×200 mm 에 grid×grid 점 (닿지 않는 점은 뺌)
  2) 찍기: 점 위 15 mm → 0.5 mm 씩 내려가다 기준면이 '접촉'을 알려 주면 멈춤
           → 그때의 서보 각도(엔코더)와 기준면이 잰 위치(태블릿 펜 좌표)를 기록 → 들기
  3) 맞추기: 관절 0점 5개 + 태블릿 좌우·거리·기울기 3개를 최소제곱(LM)으로 찾음.
           잔차 = FK(엔코더 각도 + 0점 보정) 을 태블릿 좌표로 본 (x, y, 높이) − (잰 x, 잰 y, 0)
  4) 저장: joint_map.json (offset_deg 고침, 원본은 .bak), tablet_pose.json, runs_real/calib_시각.json
  5) 확인: 보정값으로 같은 점을 다시 찍어 '목표 대비 오차'가 얼마나 줄었는지 보여 줌

기준면은 바꿔 끼울 수 있게 RefSurface 로 나눴습니다 (지금은 태블릿, 현장은 강판 위 ArUco 기준점·터치 프로브 등).
실물 미확인: 접촉 판정(필압 문턱), 내려가는 속도, 서보 처짐은 SO-101 도착 후 조정해야 합니다.
"""
from __future__ import annotations
import argparse, json, os, shutil, sys, time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
from so101_control.kinematics import Arm, JOINT_NAMES, HOME    # noqa: E402
from so101_control.frames import Tablet                        # noqa: E402
from so101_control.backends import JointMap, LeRobotBackend    # noqa: E402
import robot_link as rl                                        # noqa: E402


# ================================================================ 기준면 (바꿔 끼우는 부분)
class RefSurface:
    """팔 끝이 닿은 곳의 '진짜' 위치를 알려 주는 것. 작업 좌표(mm, 태블릿 작업 영역과 같은 정의)로 답함."""
    name = "기준면"

    def contact(self) -> dict | None:
        """지금 닿아 있으면 {'bx','by'} (mm), 아니면 None"""
        raise NotImplementedError

    def measure(self, dur=0.3) -> dict | None:
        """닿은 상태에서 dur 초 동안 평균낸 위치"""
        xs, t_end = [], time.monotonic() + dur
        while time.monotonic() < t_end:
            c = self.contact()
            if c:
                xs.append((c["bx"], c["by"]))
            time.sleep(0.02)
        if len(xs) < 3:
            return None
        a = np.array(xs)
        return {"bx": float(a[:, 0].mean()), "by": float(a[:, 1].mean()), "std": float(a.std(0).max()), "n": len(xs)}


class TabletRef(RefSurface):
    """Kamvas 태블릿: tablet_weld.html 이 펜 좌표·필압을 시뮬레이터 서버로 보내고(/api/robot/pen), 여기서 읽음.
    정확도: 디지타이저 약 ±0.5 mm (제조사 표기 확인 필요), 필압 문턱 th 이상이면 접촉."""
    name = "태블릿 (펜 좌표)"

    def __init__(self, url="http://localhost:8770", th=0.05):
        self.url, self.th = url.rstrip("/"), th

    def contact(self):
        import urllib.request
        try:
            s = json.loads(urllib.request.urlopen(self.url + "/api/robot/state", timeout=0.3).read().decode())
        except Exception:
            return None
        p = s.get("pen") or {}
        self.last_seen = dict(p, age=round(time.time() - p.get("ts", 0), 2)) if p else None   # 진단용
        if p.get("state") == "down" and p.get("p", 0) >= self.th and time.time() - p.get("ts", 0) < 0.3 and "bx" in p:
            return {"bx": p["bx"], "by": p["by"]}
        return None


class FakeTabletRef(RefSurface):
    """가짜 팔의 물리 펜 끝을 '진짜' 태블릿 위치로 본 값 (FakeArm.pen_reading)."""
    name = "가짜 태블릿"

    def __init__(self, fake: rl.FakeArm, th=0.05):
        self.fake, self.th = fake, th

    def contact(self):
        r = self.fake.pen_reading()
        return r if r and r["state"] == "down" and r["p"] >= self.th else None


class ArucoPlateRef(RefSurface):
    """(현장용 설계안, 아직 없음) 강판 위에 ArUco/기준 구멍을 붙이고, 카메라(OAK-D)가 마커와 툴 끝을 같이 봄.
    contact = 툴 끝이 마커 중심에 닿았는지(로드 급증) · 위치 = 카메라가 본 마커 좌표.
    카메라↔기준면 변환은 tutorial_robot/aruco_h.py 와 같은 방식."""
    name = "강판 ArUco 기준점 (설계안)"

    def contact(self):
        raise NotImplementedError("현장용 기준면은 아직 설계안이에요")


class TouchProbeRef(RefSurface):
    """(현장용 설계안, 아직 없음) 지그 위 위치를 아는 기준 핀 3~4개를 툴 끝으로 살짝 누름.
    접촉 = 서보 부하(Present_Load) 급증, 위치 = 지그 도면 좌표. 태블릿 없이 강판 작업대에서 쓸 수 있음."""
    name = "터치 프로브 (설계안)"

    def contact(self):
        raise NotImplementedError("현장용 기준면은 아직 설계안이에요")


# ================================================================ 움직이기
class Mover:
    def __init__(self, backend, link: rl.SimLink | None, deg_s=25.0, hz=50):   # 25°/s: 5 V 근처 전원에서도 서보가 따라오는 속도
        self.b, self.link, self.deg_s, self.dt = backend, link, deg_s, 1.0 / hz
        self.t = 0.0
        self.b.start_clock(0.0)

    def go(self, q1, deg_s=None):
        q0 = np.asarray(self.b.read_joints(), float)
        q1 = np.asarray(q1, float)
        n = max(2, int(np.degrees(np.abs(q1 - q0)).max() / (deg_s or self.deg_s) / self.dt))
        for k in range(1, n + 1):
            if self.link:
                self.link.check()
            q = q0 + (q1 - q0) * (0.5 - 0.5 * np.cos(np.pi * k / n))
            self.t += self.dt
            self.b.send_joints(q, self.t)
            self.push(q)
        self.settle(0.15)

    def settle(self, s):
        end = time.monotonic() + s
        while time.monotonic() < end:
            self.push(None)
            time.sleep(0.03)
        self.t += s
        self.b.start_clock(self.t)

    def push(self, target, **extra):
        if not self.link:
            return
        q = [float(v) for v in self.b.read_joints()]
        ex = self.b.extras() if hasattr(self.b, "extras") else (rl.lerobot_extras(self.b.robot) if getattr(self.b, "robot", None) and int(self.t * 5) % 2 == 0 else [])
        body = {"q": q, "target": None if target is None else [float(v) for v in target], "servos": ex, "t": self.t, **extra}
        if isinstance(self.b, rl.FakeBackend):
            pr = self.b.fake.pen_reading()
            body["pen_fake"] = pr or {"state": "out", "fake": True}
        self.link.push(**body)


# ================================================================ 찍기
def grid_points(n, arm, tab, margin=35):
    xs, ys = np.linspace(margin, 300 - margin, n), np.linspace(margin, 200 - margin, n)
    pts, q = [], np.array(HOME, float)
    for by in ys:
        for bx in (xs if len(pts) // n % 2 == 0 else xs[::-1]):       # 지그재그 순서
            r = arm.ik(tab.work_to_robot(bx, by, 0), -tab.normal, q)
            if r.ok:
                pts.append((float(bx), float(by))); q = r.q
    return pts


def tap(mv, arm, tab, ref, bx, by, link=None, above=15.0, step=0.5, max_down=10.0, status=None):
    """(bx,by) 위에서 내려가다 접촉하면 멈추고 (엔코더 각도, 잰 위치) 를 돌려줌"""
    q = np.asarray(mv.b.read_joints(), float)
    q = arm.ik(tab.work_to_robot(bx, by, above), -tab.normal, q).q
    mv.go(q)
    hit = None
    dz = above
    while dz > -max_down:
        dz -= 2.0 if dz > 4 else step
        if status:
            status(dz)                                                  # 태블릿 화면에 '내려가는 중 dz mm' 표시
        q = arm.ik(tab.work_to_robot(bx, by, dz), -tab.normal, q).q
        mv.go(q, deg_s=8)
        if ref.contact():
            hit = dz
            break
    m = ref.measure(0.3) if hit is not None else None
    q_meas = [float(v) for v in mv.b.read_joints()]
    if hit is None:
        tip_dz = tab.robot_to_work(arm.fk_mm(np.asarray(q_meas, float))[0])[2]
        print(f"       [진단] 명령 높이 {dz:.1f} mm 까지 내려감 · 엔코더로 계산한 실제 펜 끝 높이 {tip_dz:.1f} mm")
    q_up = arm.ik(tab.work_to_robot(bx, by, above), -tab.normal, q).q
    mv.go(q_up)
    if m is None:
        return None
    return {"target": [bx, by], "q": q_meas, "meas": [m["bx"], m["by"]], "std": m["std"], "dz_cmd": hit}


# ================================================================ 맞추기
PARAMS = [f"{n}_0점(°)" for n in JOINT_NAMES] + ["태블릿 좌우(mm)", "태블릿 거리(mm)", "태블릿 기울기(°)"]


def residuals(theta, samples, arm, z_w=0.5):
    d = np.radians(theta[:5])
    tab = Tablet(side=theta[5], dist=theta[6], tilt=theta[7])
    r = []
    for s in samples:
        p, _ = arm.fk_mm(np.asarray(s["q"]) + d)
        bx, by, dz = tab.robot_to_work(p)
        r += [bx - s["meas"][0], by - s["meas"][1], z_w * dz]
    return np.array(r)


def fit(samples, arm, theta0, prior_w=(0.05,) * 5 + (0.02, 0.02, 0.2), iters=60):
    """Levenberg–Marquardt. prior_w: 0 에서 크게 벗어나지 않게 하는 약한 끌림 (점이 적을 때 안정)"""
    th = np.array(theta0, float)
    w = np.array(prior_w)
    lam = 1e-2

    def cost(t):
        rr = np.concatenate([residuals(t, samples, arm), w * (t - theta0)])
        return rr, float(rr @ rr)
    r, c = cost(th)
    for _ in range(iters):
        J = np.empty((len(r), len(th)))
        for k in range(len(th)):
            t2 = th.copy(); t2[k] += 1e-4
            J[:, k] = (cost(t2)[0] - r) / 1e-4
        A, g = J.T @ J, J.T @ r
        while True:
            step = -np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-9), g)
            r2, c2 = cost(th + step)
            if c2 < c:
                th, r, c, lam = th + step, r2, c2, max(lam / 3, 1e-6)
                break
            lam *= 4
            if lam > 1e6:
                return th
        if np.abs(step).max() < 1e-5:
            break
    return th


def xy_err(samples, theta, arm):
    r = residuals(theta, samples, arm).reshape(-1, 3)
    e = np.hypot(r[:, 0], r[:, 1])
    return float(e.mean()), float(e.max())


# ================================================================ 실행
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--id", default="so101_pen")
    ap.add_argument("--driver", default="sts", choices=["sts", "lerobot"], help="sts = 서보 5개 직접(기본) / lerobot = 6개")
    ap.add_argument("--map", default="joint_map.json")
    ap.add_argument("--grid", type=int, default=3, help="grid×grid 점 (3 → 9점, 4 → 16점)")
    ap.add_argument("--ref", default="tablet", choices=["tablet"], help="기준면 (현장용 aruco·probe 는 설계안)")
    ap.add_argument("--sim-url", default="http://localhost:8770")
    ap.add_argument("--no-confirm", action="store_true")
    ap.add_argument("--no-verify", action="store_true")
    ap.add_argument("--speedup", type=float, default=1.0, help="fake 만: 시간 빠르게")
    ap.add_argument("--out", default="runs_real")
    a = ap.parse_args()

    jm = JointMap.load(a.map) if os.path.exists(a.map) else JointMap()
    tpath = os.path.join(os.path.dirname(os.path.abspath(a.map)), "tablet_pose.json")
    tp_old = json.load(open(tpath, encoding="utf-8")) if os.path.exists(tpath) else {}
    tab0 = Tablet(**{k: tp_old[k] for k in ("tilt", "dist", "side") if k in tp_old})
    if a.backend == "real":
        if not a.port:
            raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM5)")
        backend, ref = rl.make_real_backend(a.port, a.id, jm, a.driver), TabletRef(a.sim_url)
    else:
        backend = rl.FakeBackend(joint_map=jm, speedup=a.speedup)
        ref = FakeTabletRef(backend.fake)
    arm = Arm()
    link = rl.SimLink(a.sim_url, who="calibrate").start()
    pts = grid_points(a.grid, arm, tab0)
    print(f"기준면: {ref.name} · 점 {len(pts)}개 · 시작 태블릿 위치 side={tab0.side} dist={tab0.dist} tilt={tab0.tilt}")
    if a.backend == "real" and not a.no_confirm:
        input("팔에 펜을 끼우고, 태블릿에 tablet_weld.html 을 띄우고, 서보 전원 플러그에 손을 두세요. Enter = 시작 ")

    prog = {"phase": "찍기", "n": len(pts), "done": 0, "points": [], "before": None, "after": None, "params": None,
            "grid": [[round(float(x), 1), round(float(y), 1)] for x, y in pts], "cur": None, "dz": None, "skip": [], "verify": []}

    def show(**kw):
        prog.update(kw, t=time.time())                                 # t: 태블릿 화면이 오래된 진행(끝난 지 오래)을 숨기는 데 씀
        if link.ok:
            link.push(calib=dict(prog), **({"q": [float(v) for v in backend.read_joints()]} if backend_ok else {}))

    backend_ok = False
    backend.connect()
    try:
        backend_ok = True
        mv = Mover(backend, link)
        mv.go(np.array(HOME, float))
        samples = []
        for i, (bx, by) in enumerate(pts):
            show(cur=i, dz=None, phase=f"점 {i + 1}/{len(pts)}: 위로 이동")
            s = tap(mv, arm, tab0, ref, bx, by, link, status=lambda dz, i=i: show(dz=round(dz, 1), phase=f"점 {i + 1}/{len(pts)}: 내려가는 중"))
            if s is None:
                print(f"  {i + 1:2d}/{len(pts)} ({bx:5.1f},{by:5.1f}) 접촉 못 함 → 건너뜀")
                ls = getattr(ref, "last_seen", None)
                tip = arm.fk_mm(np.asarray(backend.read_joints(), float))[0]
                print(f"       [진단] 마지막 펜 값: { {k: v for k, v in ls.items() if k != 'trail'} if isinstance(ls, dict) else ls}")
                prog["skip"].append(i)
                show(done=i + 1, dz=None, phase=f"점 {i + 1} 접촉 못 함 (태블릿이 펜을 못 느낌)")
                continue
            samples.append(s)
            miss = np.hypot(s["meas"][0] - bx, s["meas"][1] - by)
            print(f"  {i + 1:2d}/{len(pts)} 목표 ({bx:5.1f},{by:5.1f}) → 잰 위치 ({s['meas'][0]:6.1f},{s['meas'][1]:6.1f})  빗나감 {miss:4.1f} mm")
            prog["points"].append({"target": [bx, by], "meas": s["meas"], "miss": round(float(miss), 2)})
            show(done=i + 1, dz=None, phase=f"점 {i + 1}/{len(pts)}: 닿음 · 빗나감 {miss:.1f} mm")
        show(cur=None)
        if len(samples) < 5:
            msg = f"실패: {len(pts)}점 중 {len(samples)}점만 닿아서 맞출 수 없어요 (보정 전후 수치 없음, 파일은 그대로)"
            show(phase=msg)
            raise SystemExit(msg)

        theta0 = np.array([0, 0, 0, 0, 0, tab0.side, tab0.dist, tab0.tilt], float)
        b_mean, b_max = xy_err(samples, theta0, arm)
        show(phase="맞추기")
        th = fit(samples, arm, theta0)
        a_mean, a_max = xy_err(samples, th, arm)
        miss0 = [p["miss"] for p in prog["points"]]
        print(f"\nFK↔기준면 차이: 보정 전 평균 {b_mean:.2f} mm (최대 {b_max:.2f}) → 보정 후 평균 {a_mean:.2f} mm (최대 {a_max:.2f})")
        for nm, v in zip(PARAMS, th):
            print(f"  {nm:22s} {v:+7.2f}")
        if isinstance(backend, rl.FakeBackend):
            tr = list(np.degrees(backend.fake.off)) + [backend.fake.tab_true.side, backend.fake.tab_true.dist, backend.fake.tab_true.tilt]
            print("  (가짜 팔의 숨은 정답: " + ", ".join(f"{v:+.2f}" for v in tr) + ")")

        # 저장: JointMap 0점은 lerobot_deg = sign*deg(urdf) + offset → 물리 = 엔코더 + δ 이면 offset' = offset − sign*δ
        new = JointMap({n: jm.sign[n] for n in JOINT_NAMES}, {n: jm.offset_deg[n] - jm.sign[n] * th[i] for i, n in enumerate(JOINT_NAMES)})
        if os.path.exists(a.map):
            shutil.copy(a.map, a.map + ".bak")
        jm_old = json.load(open(a.map, encoding="utf-8")) if os.path.exists(a.map) else {}
        json.dump({**jm_old, "sign": new.sign, "offset_deg": {k: round(v, 3) for k, v in new.offset_deg.items()},
                   "calibrated": time.strftime("%Y-%m-%d %H:%M")}, open(a.map, "w", encoding="utf-8"), ensure_ascii=False, indent=1)   # hw_check 의 checked 는 그대로
        tab1 = {"side": round(float(th[5]), 2), "dist": round(float(th[6]), 2), "tilt": round(float(th[7]), 3)}
        json.dump({**{k: v for k, v in tp_old.items() if k not in tab1}, **tab1}, open(tpath, "w"), indent=1)   # press_mm 등 다른 값은 그대로
        print(f"\n저장: {a.map} (이전 것은 .bak), {tpath}")
        if link.ok:
            try:
                link._post("/api/robot/reload", {})                 # 시뮬레이터 서버도 새 보정값으로 각도·펜 끝 계산
            except Exception:
                pass
        show(phase="확인" if not a.no_verify else "끝", before={"mean": round(b_mean, 2), "max": round(b_max, 2)},
             after={"mean": round(a_mean, 2), "max": round(a_max, 2)}, params=dict(zip(PARAMS, [round(float(v), 3) for v in th])))

        verify = []
        if not a.no_verify:
            backend.map = new                                           # 같은 backend 에 새 보정값 적용
            if hasattr(backend, "inner"):
                backend.inner.map = new
            tab = Tablet(**tab1)
            print("\n확인: 보정값으로 다시 찍기")
            for i, (bx, by) in enumerate(pts):
                show(cur=i, dz=None, phase=f"확인 {i + 1}/{len(pts)}: 새 보정값으로 다시 찍기")
                s = tap(mv, arm, tab, ref, bx, by, link, status=lambda dz, i=i: show(dz=round(dz, 1), phase=f"확인 {i + 1}/{len(pts)}: 내려가는 중"))
                if s:
                    m = float(np.hypot(s["meas"][0] - bx, s["meas"][1] - by))
                    verify.append(m)
                    prog["verify"].append({"target": [bx, by], "meas": s["meas"], "miss": round(m, 2)})
                    print(f"  목표 ({bx:5.1f},{by:5.1f}) → ({s['meas'][0]:6.1f},{s['meas'][1]:6.1f})  빗나감 {m:4.1f} mm")
            print(f"\n목표 대비 빗나감: 보정 전 평균 {np.mean(miss0):.1f} mm (최대 {np.max(miss0):.1f}) → 보정 후 평균 {np.mean(verify):.1f} mm (최대 {np.max(verify):.1f})")
        mv.go(np.array(HOME, float))
        os.makedirs(a.out, exist_ok=True)
        rep = {"format": "so101-calib-v1", "time": time.strftime("%Y-%m-%d %H:%M:%S"), "backend": a.backend, "ref": ref.name,
               "points": prog["points"], "samples": samples, "params": dict(zip(PARAMS, [float(v) for v in th])),
               "fk_gap_mm": {"before": [b_mean, b_max], "after": [a_mean, a_max]},
               "miss_mm": {"before": [float(np.mean(miss0)), float(np.max(miss0))], "after": [float(np.mean(verify)), float(np.max(verify))] if verify else None},
               "joint_map": {"sign": new.sign, "offset_deg": new.offset_deg}, "tablet_pose": tab1}
        path = os.path.join(a.out, time.strftime("calib_%m%d_%H%M%S.json"))
        json.dump(rep, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"보고서: {path}")
        show(phase="끝", cur=None, dz=None, miss_before=round(float(np.mean(miss0)), 2), miss_after=round(float(np.mean(verify)), 2) if verify else None)
        time.sleep(0.3)
    except rl.EStop as e:
        print(f"\n비상 정지: {e}. 아무것도 저장하지 않았어요.")
    except Exception as e:
        print(f"\n멈춤: {e}")
        show(phase=f"멈춤: {e}")                                # 시뮬레이터 패널에도 이유를 보여 줌
        time.sleep(0.5)
        raise
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐). 비상 정지면 link.check() 가 막아서 그 자리에 섬
            mv.go(np.array(HOME, float))
        except BaseException:
            pass
        backend.disconnect()
        link.close()


if __name__ == "__main__":
    main()
