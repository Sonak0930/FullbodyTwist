"""그래프 + LLM 으로 팔 한 번 돌리기 (시뮬레이션 또는 실물 SO-101).

시뮬레이터 '그래프 실험'과 같은 그래프·도구·시나리오를 쓰고, 팔만 바꿉니다.

    # 1) 실물 없이 같은 코드 확인 (기본 --backend sim)
    python llm_check/real_run.py --scenario W01 --model mock
    python llm_check/real_run.py --scenario W01 --model qwen3.5:9b --graph 흐름도

    # 2) 시뮬레이터에서 확인한 결과 파일의 호출을 실물에서 그대로 다시 하기 (LLM 안 부름, 가장 안전한 첫 실물 시험)
    python llm_check/real_run.py --replay runs_playground/결과.json --backend real --port COM5

    # 3) 실물에서 LLM 이 직접 판단 (움직이는 호출마다 Enter 로 허락, --no-confirm 으로 끔)
    python llm_check/real_run.py --scenario W01 --model qwen3.5:9b --backend real --port COM5

    # 팔 없이 실물 흐름 확인: 가짜 실물(숨은 0점 오차가 있는 팔)을 실시간으로 움직임
    python llm_check/real_run.py --scenario W01 --model mock --backend fake

시뮬레이터 서버(sim_server.py)가 켜져 있으면 실물 상태(각도·부하·온도·추종 오차)를 30 Hz 로 보내고,
시뮬레이터 '실물 로봇' 패널의 비상 정지를 받으면 다음 명령 전에 멈춥니다 (--sim-url, 없으면 조용히 건너뜀).

결과: runs_real/<시각>_<시나리오>.json (시뮬레이터 '궤적 JSON 열기' 로 재생),
      실물이면 같은 이름 .actual.json (시뮬레이터 '예상 vs 실제 → 실제 기록 열기')
      카메라 재검사 기록: runs_real/<시각>_<시나리오>_inspect/ (찍은 사진, 편 그림, 잰 값, 판정 inspect.jsonl)

재검사 (2026-12-07): 실물(real·fake)에서는 reinspect 가 카메라로 태블릿을 찍어 남은 결함을 잽니다 (--camera).
   태블릿은 '실제 접촉 반영' 모드로 바뀌어 펜이 실제로 닿은 곳만 지워지고, 시나리오 계산값은 쓰지 않습니다.
   --camera oakd(실물 기본) | cv2:0 | file:사진.jpg | fake(--backend fake 기본) | none(예전처럼 시나리오 값)
정지 (2026-12-07): 팔이 움직이는 중에도 끊습니다. 다음 관절 명령(20 ms 안)에서 그 자리에 서고 토크는 유지.
   - 시뮬레이터 '실물 로봇' 패널의 '정지 (그 자리 유지)' 버튼
   - 이 터미널에서 스페이스나 S 키 (윈도우), 리눅스는 s 입력 후 Enter
   멈춘 뒤에는 움직이는 명령을 받지 않고 기록을 저장한 뒤 home 으로 갈지 묻습니다.
   비상 정지(Shift+Esc)는 예전처럼 토크를 끄고 바로 끝냅니다.
주의: 실물 단계는 SO-101 도착 전에 작성해서 아직 실물로 돌려 보지 않았습니다 (가짜 팔·가짜 카메라로만 확인).
"""
from __future__ import annotations
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from langchain_core.messages import HumanMessage
from so101_control.controller import ArmController, ControlConfig
from so101_control.backends import SimBackend, LeRobotBackend, JointMap
from so101_control.frames import Tablet
from actual_path import save_actual
from arm_tools_lc import make_arm_tools
import toolsets
import robot_link as rl


class Halted(BaseException):      # 정지 뒤 다시 움직이려 하면 실행을 끝냄 (도구 안 except Exception 에 안 삼켜짐)
    pass


class KeyStop:
    """터미널 키로 정지: 윈도우는 스페이스/S 즉시, 그 밖은 's' + Enter. 움직이는 중에만 확인 (input() 과 안 부딪힘)"""

    def __init__(self):
        try:
            import msvcrt
            self.m = msvcrt
        except ImportError:
            self.m = None

    def poll(self):
        if self.m is not None:
            hit = None
            while self.m.kbhit():
                ch = self.m.getwch()
                if ch in (" ", "s", "S", "ㄴ"):
                    hit = "터미널에서 정지 키"
            return hit
        try:
            import select
            if sys.stdin.isatty() and select.select([sys.stdin], [], [], 0)[0]:
                line = sys.stdin.readline().strip().lower()
                if line in ("s", "stop", "ㄴ", "멈춰"):
                    return "터미널에서 정지 입력"
        except Exception:
            pass
        return None


def find_scenario(sid, toolset):
    files = [toolsets.get(toolset)["file"], os.path.join(HERE, "scenarios_tablet.json")]
    for f in files:
        if os.path.exists(f):
            for s in json.load(open(f, encoding="utf-8"))["scenarios"]:
                if s["id"] == sid:
                    return s
    raise SystemExit(f"시나리오 {sid} 를 못 찾았어요 ({', '.join(os.path.basename(f) for f in files)})")


class RealBackend(SimBackend):
    """실물 backend 를 감싸서 ① 보낸 목표를 SimBackend 처럼 log 에 남기고 (시뮬레이터 재생 파일·호출 구간용)
    ② 보낼 때마다 실제 각도를 읽어 actual 에 남김 (예상 vs 실제). CallRecorder 가 backend.log 를 쓰기 때문에 필요."""

    def __init__(self, inner, link: "rl.SimLink | None" = None):
        super().__init__()
        self.inner, self.actual, self.link = inner, [], link
        self._ex_t = 0.0
        self.wear, self.tool_of = None, None      # fake: 가짜 팔의 '진짜' 펜 접촉 → 가짜 태블릿 (fake_tablet.Wear)

    def hold(self):
        q = self.inner.hold() if hasattr(self.inner, "hold") else None
        return q

    def connect(self): self.inner.connect()
    def disconnect(self): self.inner.disconnect()
    def read_joints(self): return self.inner.read_joints()
    def start_clock(self, t_now): self.inner.start_clock(t_now)
    def wait(self, dt): self.inner.wait(dt)

    def send_joints(self, q, t):
        if self.link:
            self.link.check()                     # 시뮬레이터 비상 정지 → EStop
        super().send_joints(q, t)
        self.inner.send_joints(q, t)
        try:
            qa = [float(v) for v in self.inner.read_joints()[:5]]
            self.actual.append((float(t), qa))
        except Exception:
            return
        if self.wear is not None and isinstance(self.inner, rl.FakeBackend):
            pr = self.inner.fake.pen_reading()
            down = bool(pr) and pr.get("state") == "down"
            self.wear.add(pr["bx"] if pr else 0, pr["by"] if pr else 0, down, self.tool_of() if self.tool_of else None)
        if self.link and self.link.ok:
            ex = None
            if time.monotonic() - self._ex_t > 0.2:     # 부하·온도는 5 Hz 만 (제어 루프 느려지지 않게)
                self._ex_t = time.monotonic()
                ex = self.inner.extras() if hasattr(self.inner, "extras") else rl.lerobot_extras(getattr(self.inner, "robot", None))
            body = {"q": qa, "target": [float(v) for v in q[:5]], "t": float(t)}
            if ex:
                body["servos"] = ex
            if isinstance(self.inner, rl.FakeBackend):
                body["pen_fake"] = self.inner.fake.pen_reading() or {"state": "out", "fake": True}
            self.link.push(**body)


def seg_dist(p, line):
    """점 p 에서 꺾은선 line 까지 가장 짧은 거리 (mm)"""
    p, L = np.asarray(p, float), np.asarray(line, float)[:, :2]
    a, b = L[:-1], L[1:]
    ab = b - a
    w = np.clip(((p - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-9), 0, 1)
    return float(np.linalg.norm(a + w[:, None] * ab - p, axis=1).min())


class PenWatch:
    """실물·가짜: 태블릿이 읽은 펜 내림 자리를 20 ms 마다 모으고, 보정 전 목표 획(ctrl.correct 에 들어온 획)과의 거리를 냄.
    점(1점 획)은 빼고 선만 봄. 접근·이탈 구간에 닿은 점도 들어가므로 중앙값·p95 를 같이 봄."""

    def __init__(self, ctrl, inner):
        from press_check import PenReader
        import threading
        self.pen = PenReader(fake=inner.fake) if getattr(inner, "fake", None) is not None else PenReader("http://127.0.0.1:8770")
        self.strokes, self.pts, self._stop = [], [], threading.Event()
        corr = ctrl.correct

        def log(s, v):
            if len(s) >= 2 and not any(len(q) > 2 for q in s):
                self.strokes.append([[float(q[0]), float(q[1])] for q in s])
            return corr(s, v) if corr else s
        ctrl.correct = log
        self._th = threading.Thread(target=self._run, daemon=True)
        self._th.start()

    def _run(self):
        self.raw = []                            # [perf_counter_ns, state, bx, by, 필압, seq] 읽을 때마다 (끊김이 펜 뜸인지 조회 빠짐인지 가림)
        while not self._stop.is_set():
            r = self.pen.read()
            if r and r.get("state") == "down":
                self.pts.append([round(float(r["bx"]), 2), round(float(r["by"]), 2)])
            self.raw.append([time.perf_counter_ns(), (r or {}).get("state", "none"), (r or {}).get("bx"), (r or {}).get("by"),
                             (r or {}).get("p"), (r or {}).get("seq")])
            time.sleep(0.02)

    def stop(self):
        self._stop.set(); self._th.join(1)
        out = {"n_pen": len(self.pts), "n_strokes": len(self.strokes)}
        if self.pts and self.strokes:
            d = np.array([min(seg_dist(p, s) for s in self.strokes) for p in self.pts])
            out.update(mean_mm=round(float(d.mean()), 3), rms_mm=round(float(np.sqrt((d ** 2).mean())), 3),
                       median_mm=round(float(np.median(d)), 3), p95_mm=round(float(np.percentile(d, 95)), 3), over3mm=int((d > 3).sum()))
        if self.pts and self.strokes:
            from continuity import continuity
            out["continuity_poll"] = continuity(self.pts, self.strokes)      # 서버 조회(20 ms + 지연) 점: 빠르면 끊김을 더 셈
            log = os.environ.get("PEN_LOG")                                    # pen_hid --log 파일이 있으면 모든 보고서로 다시 (기본 지표)
            if log and os.path.exists(log) and self.raw:
                from line_quality import load_pen
                pen = load_pen(log)
                w = pen[(pen[:, 0] >= self.raw[0][0]) & (pen[:, 0] <= self.raw[-1][0]) & (pen[:, 1] == 1)]
                out["continuity"] = continuity(w[:, 2:4], self.strokes)
                if len(w):
                    out["pressure"] = {"mean": round(float(w[:, 4].mean()), 3), "std": round(float(w[:, 4].std()), 3),
                                       "low_frac": round(float((w[:, 4] < 0.05).mean()), 3), "src": "pen_hid --log"}
        ps = np.array([r[4] for r in getattr(self, "raw", []) if r[1] == "down" and r[4] is not None], float)
        if len(ps) and "pressure" not in out:
            out["pressure"] = {"mean": round(float(ps.mean()), 3), "std": round(float(ps.std()), 3), "low_frac": round(float((ps < 0.05).mean()), 3)}
        out["points"], out["strokes"], out["raw"] = self.pts, self.strokes, getattr(self, "raw", [])
        return out


def make_backend(a, link=None):
    if a.backend == "sim":
        return SimBackend()
    jm = JointMap.load(a.map) if os.path.exists(a.map) else None
    if jm is None:
        print(f"[주의] {a.map} 가 없어서 기본 JointMap(부호 +1, 0점 0)을 씁니다. hw_check.py·calibrate.py 로 먼저 맞추세요.")
    if a.backend == "fake":
        return RealBackend(rl.FakeBackend(joint_map=jm), link)
    return RealBackend(rl.make_real_backend(a.port, a.id, jm, a.driver), link)


def make_arm(a, ctrl, scn):
    ts = toolsets.get(a.toolset)
    start_tool, world = scn.get("start_tool", ts["start_tool"]), scn.get("world")
    if a.user_tools:
        import custom_tools
        arm = custom_tools.make_arm(start_tool=start_tool, world=world, toolset=a.toolset)
        arm.c = ctrl                      # make_arm 은 컨트롤러를 받지 않아서 만든 뒤 바꿔 끼움
    else:
        arm = ts["arm"](controller=ctrl, start_tool=start_tool, world=world)
    if a.detector and hasattr(arm, "detector"):
        from so101_control.detector import make_detector
        arm.detector = make_detector(a.detector)
    return arm, ts


def gate(arm, no_move, confirm=True, ctrl=None):
    """실물: 팔이 움직이는 호출 앞에서 멈추고 Enter 를 기다림 (내 도구 안의 기본 도구 호출도 포함).
    정지(움직이는 중 끊김) 뒤에 다시 움직이는 호출이 오면 Halted 로 실행을 끝냄."""
    orig = arm.call

    def call(name, args=None):
        if ctrl is not None and ctrl.halted and name not in no_move:
            raise Halted(ctrl.halted)
        if confirm and name not in no_move:
            input(f"\n[실물] {name} {json.dumps(args or {}, ensure_ascii=False)}  → Enter = 실행, Ctrl+C = 중단 (움직이는 중 정지: 스페이스) ")
        r = orig(name, args)
        if isinstance(r, dict) and r.get("halted"):
            print(f"\n[정지] {name} 도중에 멈췄어요: {r['halted']}. 팔은 그 자리에 서 있어요.")
        return r
    arm.call = call


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scenario", help="시나리오 id (W01…, 태블릿에서 그린 T01…)")
    ap.add_argument("--input", help="지시문 (없으면 시나리오 input)")
    ap.add_argument("--replay", help="결과 JSON 의 호출을 LLM 없이 그대로 다시 실행")
    ap.add_argument("--model", default="mock")
    ap.add_argument("--graph", default=None, help="흐름도(기본) / 자동툴 / 기본 / my_graphs 이름 / 이름=모듈:함수")
    ap.add_argument("--toolset", default="weld", choices=["weld", "process"])
    ap.add_argument("--user-tools", action="store_true", help="user_tools.py 의 내 도구도 씀")
    ap.add_argument("--detector", help="sim / sim_noisy / yolo:best.pt / 모듈:함수")
    ap.add_argument("--backend", default="sim", choices=["sim", "real", "fake"], help="fake = 팔 없이 실물 흐름 확인 (가짜 실물)")
    ap.add_argument("--sim-url", default="http://localhost:8770", help="시뮬레이터 서버 (실물 상태 보내기·비상 정지 받기)")
    ap.add_argument("--port", help="실물 서보 포트 (윈도우 COM5, 리눅스 /dev/ttyACM0). lerobot-find-port 로 확인")
    ap.add_argument("--id", default="so101_pen", help="캘리브레이션 파일 이름 (calibrate_range.py · lerobot-calibrate 의 id)")
    ap.add_argument("--driver", default="sts", choices=["sts", "lerobot"], help="sts = 서보 5개 직접(기본, 우리 팔) / lerobot = 그리퍼까지 6개")
    ap.add_argument("--map", default="joint_map.json")
    ap.add_argument("--tablet-side", type=float, default=0.0, help="태블릿 좌우 위치 보정 (mm)")
    ap.add_argument("--tablet-dist", type=float, default=1.0, help="받침에서 띄운 거리 (mm)")
    ap.add_argument("--tablet-tilt", type=float, default=0.0, help="태블릿 경사 (°)")
    ap.add_argument("--no-confirm", action="store_true", help="실물에서 호출마다 묻지 않음")
    ap.add_argument("--residual", default="residual_p20.json", help="실물 획 보정 잔차 모델 (none = 보정 끔, reg.json 도 같이 끔)")
    ap.add_argument("--camera", default=None, help="재검사 카메라: oakd(real 기본) / cv2:0 / file:사진.jpg / fake(fake 기본) / none(시나리오 값)")
    ap.add_argument("--no-tablet-mode", action="store_true", help="태블릿을 '실제 접촉 반영' 모드로 바꾸지 않음")
    ap.add_argument("--think", choices=["default", "on", "off"], default="off")
    ap.add_argument("--ollama-url", default="http://localhost:11434")
    ap.add_argument("--max-steps", type=int, default=80)
    ap.add_argument("--out", default="runs_real")
    a = ap.parse_args()
    if a.backend == "real" and not a.port:
        raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM5)")

    replay = json.load(open(a.replay, encoding="utf-8")) if a.replay else None
    if replay:
        meta = replay.get("meta", {})
        a.toolset = meta.get("toolset") or a.toolset
        scn = {"id": meta.get("scenario", "replay"), "title": meta.get("title", ""), "input": meta.get("input", ""),
               "start_tool": meta.get("start_tool"), "world": meta.get("world_start")}
        scn = {k: v for k, v in scn.items() if v is not None}
    elif a.scenario:
        scn = find_scenario(a.scenario, a.toolset)
    else:
        scn = {"id": "free", "title": "직접 지시", "input": a.input or ""}
    if a.input:
        scn["input"] = a.input
    if not replay and not scn.get("input"):
        raise SystemExit("--scenario 나 --input 을 주세요")

    tpose = os.path.join(os.path.dirname(os.path.abspath(a.map)), "tablet_pose.json")
    if a.backend != "sim" and os.path.exists(tpose) and (a.tablet_tilt, a.tablet_dist, a.tablet_side) == (0.0, 1.0, 0.0):
        tp = json.load(open(tpose, encoding="utf-8"))
        a.tablet_tilt, a.tablet_dist, a.tablet_side = tp.get("tilt", 0.0), tp.get("dist", 1.0), tp.get("side", 0.0)
        print(f"태블릿 위치: {tpose} (calibrate.py 결과) tilt={a.tablet_tilt} dist={a.tablet_dist} side={a.tablet_side}")
    cfg = ControlConfig()
    tab_extra = {}                                       # 높이 격자(z)·실측 펜 방향(pen): 빠지면 높이 최대 3.5 mm 어긋남 (12-12 리뷰)
    if a.backend != "sim" and os.path.exists(tpose):
        tp = json.load(open(tpose, encoding="utf-8"))
        tab_extra = {k: tp[k] for k in ("z", "pen") if k in tp}
        pm = os.environ.get("PRESS_MM") or tp.get("press_mm")          # PRESS_MM 로 덮어씀 (모델을 배운 누름과 같게)
        if pm is not None:
            cfg.press_mm = float(pm)
            print(f"펜 누르는 깊이: {cfg.press_mm} mm (tablet_pose.json)")
        cfg.lead_mm, cfg.land_h = 15.0, float(os.environ.get("LAND_H", "1.0"))              # 잔차 모델을 배운 조건과 같게 (15 mm 앞에서 1 mm 높이로 수평 접근)
    t0 = time.time()
    stamp = f"{time.strftime('%m%d_%H%M%S', time.localtime(t0))}_{scn['id']}"
    link = rl.SimLink(a.sim_url, who="real_run").start() if a.backend != "sim" else None
    backend = make_backend(a, link)
    backend.connect()
    inspector = None
    try:
        ctrl = ArmController(backend=backend, tablet=Tablet(tilt=a.tablet_tilt, dist=a.tablet_dist, side=a.tablet_side, **tab_extra), config=cfg)
        if a.backend == "real" and a.residual != "none":      # 3점 맞추기(reg.json) + 잔차 모델을 모든 획에 (weld/process 도구의 plan_strokes 경로)
            import register3, residual
            reg, model = register3.load("reg.json"), residual.load(a.residual)
            ctrl.correct = lambda s, v: residual.correct_stroke(s, model, reg, speed=v)
            if reg:
                ctrl.aim = lambda p: tuple(float(v) for v in register3.aim(reg, p))
            print(f"획 보정: reg.json {'있음' if reg else '없음'} · 잔차 {a.residual} {'켬' if model and model.get('on') else '없음/꺼짐'}")
        pen_watch = PenWatch(ctrl, backend.inner) if a.backend != "sim" else None
        if a.backend == "real":                               # 공구 칸은 펜이 닿을 때까지 내려가 누름
            from so101_control.controller import pen_contact, pen_position
            ctrl.contact = pen_contact(a.sim_url)
            ctrl.hover_pos = pen_position(a.sim_url)
        arm, ts = make_arm(a, ctrl, scn)
        if a.backend != "sim":
            keys = KeyStop()
            ctrl.interrupt = lambda: (link.take_stop() if link else None) or keys.poll()
            gate(arm, ts["no_move"], confirm=a.backend == "real" and not a.no_confirm, ctrl=ctrl)
        cam = a.camera or {"real": "oakd", "fake": "fake"}.get(a.backend, "none")
        if cam != "none" and a.backend != "sim" and hasattr(arm, "surface") and getattr(arm, "world", None):
            from so101_control.camera_inspect import CameraInspector
            surf0 = arm.surface()
            if cam == "fake":
                from fake_tablet import Wear, FakeTabletCamera
                backend.wear, backend.tool_of = Wear(), (lambda: arm.tool)
                cam = FakeTabletCamera(surf0, backend.wear)
            try:
                inspector = CameraInspector(cam, out_dir=os.path.join(a.out, stamp + "_inspect"))
                arm.inspector = inspector
                print(f"재검사: 카메라 {inspector.name} (기록 {inspector.out_dir})")
            except Exception as e:
                raise SystemExit(f"카메라를 열지 못했어요 ({cam}): {e}\n  OAK-D 가 USB3 에 꽂혀 있는지, pip install depthai 했는지 확인하세요. "
                                 "카메라 없이 하려면 --camera none (재검사가 시나리오 값을 씀)")
            if link and not a.no_tablet_mode:
                ok = link.tablet(run=stamp, scenario=scn["id"], surface=surf0)
                print("태블릿: '실제 접촉 반영' 모드 (펜이 닿은 곳만 지워짐)" if ok else "태블릿: 시뮬레이터 서버에 알리지 못했어요 (태블릿 HUD 에서 W 키로 직접 켜세요)")
        tools, rec = make_arm_tools(arm, meta={"graph": "replay" if replay else (a.graph or ts["graph"]), "model": "replay" if replay else a.model,
                                               "scenario": scn["id"], "title": scn.get("title", ""), "input": scn.get("input", ""),
                                               "toolset": a.toolset, "start_tool": scn.get("start_tool"), "world_start": scn.get("world"),
                                               "backend": a.backend})
        if a.backend == "real":
            print(f"\n실물 SO-101 ({a.port}) · 시나리오 {scn['id']} · 움직이는 중 정지 = 스페이스 · 지금 관절(°): "
                  + ", ".join(f"{v:.1f}" for v in __import__('numpy').degrees(ctrl.q)))
            input("주변을 비우고 전원 차단(서보 전원 플러그)에 손을 두세요. Enter = 시작, Ctrl+C = 취소 ")
        halted = None
        try:
            if replay:
                for c in replay.get("calls", []):
                    r = rec.call(c["name"], c.get("args") or {})
                    print(f"{c['name']:16s} {json.dumps(c.get('args') or {}, ensure_ascii=False)[:70]:70s} → ok={r.get('ok')} {r.get('error') or ''}")
            else:
                from bench import load_graphs, make_llm
                name, builder = next(iter(load_graphs([a.graph] if a.graph else None, default=ts["graph"]).items()))
                prompt = getattr(builder, "_prompt", None) or ts["prompt"]
                g = builder(make_llm(a.model, scn, a), tools, prompt)
                g.invoke({"messages": [HumanMessage(scn["input"])]}, {"recursion_limit": a.max_steps})
                for c in rec.calls:
                    print(f"{c['name']:16s} {json.dumps(c['args'], ensure_ascii=False)[:70]:70s} → ok={c['ok']}")
        except Halted as e:
            halted = str(e)
            print(f"\n정지 뒤 다음 동작({e})은 하지 않고 실행을 끝냈어요. 지금까지 기록은 저장합니다.")
        except rl.EStop as e:
            print(f"\n비상 정지 ({e}). 팔을 멈췄어요. 지금까지 기록은 저장합니다. 종료하면 토크가 꺼져 팔이 내려앉으니 손으로 받치세요.")
        except KeyboardInterrupt:
            print("\n중단했어요 (Ctrl+C). 지금까지 기록은 저장합니다.")
            if a.backend == "real":
                try:
                    input("Enter = home 자세로 천천히 이동 후 종료 / Ctrl+C = 바로 종료 (토크가 꺼져 팔이 내려앉으니 손으로 받치세요) ")
                    ctrl.home()
                except KeyboardInterrupt:
                    pass
        if pen_watch:
            rec.meta["pen_check"] = pen_watch.stop()
            print("펜 기록 (그린 점 ↔ 보정 전 목표 획):", json.dumps({k: v for k, v in rec.meta["pen_check"].items() if k not in ("points", "strokes", "raw")}, ensure_ascii=False))
        halted = halted or ctrl.halted
        if halted and a.backend != "sim":
            try:
                ans = input("팔이 멈춰 서 있어요. Enter = 그대로 두고 종료(토크 꺼지면 내려앉으니 받치세요) / h + Enter = 천천히 home 후 종료 ")
                if ans.strip().lower() in ("h", "ㅗ", "home"):
                    ctrl.resume(); print(ctrl.home())
            except (KeyboardInterrupt, EOFError):
                pass
        os.makedirs(a.out, exist_ok=True)
        path = os.path.join(a.out, f"{stamp}.json")
        rec.meta.update(halted=halted, camera=inspector.name if inspector else None,
                        inspect_dir=os.path.basename(inspector.out_dir) if inspector and inspector.out_dir else None)
        rec.save(path)
        if inspector:
            print(f"카메라 재검사 {max(0, len(inspector.records) - 1)}번 · 사진·잰 값: {inspector.out_dir}")
        print(f"\n결과: {path}  (시뮬레이터 '궤적 JSON 열기')")
        if isinstance(backend, RealBackend):
            ap_path = path.replace(".json", ".actual.json")
            save_actual(backend, ap_path, planned=json.load(open(path, encoding='utf-8'))['frames'])
            print(f"실제 관절 기록: {ap_path}  → python llm_check/actual_path.py compare {path} {ap_path} --tol 2")
    finally:
        if inspector:
            inspector.close()
        if link:
            link.tablet(off=True)
        backend.disconnect()
        if link:
            link.close()


if __name__ == "__main__":
    main()
