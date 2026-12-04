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
주의: 실물 단계는 SO-101 도착 전에 작성해서 아직 실물로 돌려 보지 않았습니다.
"""
from __future__ import annotations
import argparse, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from langchain_core.messages import HumanMessage
from so101_control.controller import ArmController
from so101_control.backends import SimBackend, LeRobotBackend, JointMap
from so101_control.frames import Tablet
from actual_path import save_actual
from arm_tools_lc import make_arm_tools
import toolsets
import robot_link as rl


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


def make_backend(a, link=None):
    if a.backend == "sim":
        return SimBackend()
    jm = JointMap.load(a.map) if os.path.exists(a.map) else None
    if jm is None:
        print(f"[주의] {a.map} 가 없어서 기본 JointMap(부호 +1, 0점 0)을 씁니다. hw_check.py·calibrate.py 로 먼저 맞추세요.")
    if a.backend == "fake":
        return RealBackend(rl.FakeBackend(joint_map=jm), link)
    return RealBackend(LeRobotBackend(a.port, a.id, jm), link)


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


def gate(arm, no_move):
    """실물: 팔이 움직이는 호출 앞에서 멈추고 Enter 를 기다림 (내 도구 안의 기본 도구 호출도 포함)"""
    orig = arm.call

    def call(name, args=None):
        if name not in no_move:
            input(f"\n[실물] {name} {json.dumps(args or {}, ensure_ascii=False)}  → Enter = 실행, Ctrl+C = 중단 ")
        return orig(name, args)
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
    ap.add_argument("--id", default="so101_pen", help="lerobot-calibrate 때 쓴 id")
    ap.add_argument("--map", default="joint_map.json")
    ap.add_argument("--tablet-side", type=float, default=0.0, help="태블릿 좌우 위치 보정 (mm)")
    ap.add_argument("--tablet-dist", type=float, default=1.0, help="받침에서 띄운 거리 (mm)")
    ap.add_argument("--tablet-tilt", type=float, default=0.0, help="태블릿 경사 (°)")
    ap.add_argument("--no-confirm", action="store_true", help="실물에서 호출마다 묻지 않음")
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
    link = rl.SimLink(a.sim_url, who="real_run").start() if a.backend != "sim" else None
    backend = make_backend(a, link)
    backend.connect()
    try:
        ctrl = ArmController(backend=backend, tablet=Tablet(tilt=a.tablet_tilt, dist=a.tablet_dist, side=a.tablet_side))
        arm, ts = make_arm(a, ctrl, scn)
        if a.backend == "real" and not a.no_confirm:
            gate(arm, ts["no_move"])
        tools, rec = make_arm_tools(arm, meta={"graph": "replay" if replay else (a.graph or ts["graph"]), "model": "replay" if replay else a.model,
                                               "scenario": scn["id"], "title": scn.get("title", ""), "input": scn.get("input", ""),
                                               "toolset": a.toolset, "start_tool": scn.get("start_tool"), "world_start": scn.get("world"),
                                               "backend": a.backend})
        if a.backend == "real":
            print(f"\n실물 SO-101 ({a.port}) · 시나리오 {scn['id']} · 지금 관절(°): "
                  + ", ".join(f"{v:.1f}" for v in __import__('numpy').degrees(ctrl.q)))
            input("주변을 비우고 전원 차단(서보 전원 플러그)에 손을 두세요. Enter = 시작, Ctrl+C = 취소 ")
        t0 = time.time()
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
        os.makedirs(a.out, exist_ok=True)
        path = os.path.join(a.out, f"{time.strftime('%m%d_%H%M%S', time.localtime(t0))}_{scn['id']}.json")
        rec.save(path)
        print(f"\n결과: {path}  (시뮬레이터 '궤적 JSON 열기')")
        if isinstance(backend, RealBackend):
            ap_path = path.replace(".json", ".actual.json")
            save_actual(backend, ap_path, planned=json.load(open(path, encoding='utf-8'))['frames'])
            print(f"실제 관절 기록: {ap_path}  → python llm_check/actual_path.py compare {path} {ap_path} --tol 2")
    finally:
        backend.disconnect()
        if link:
            link.close()


if __name__ == "__main__":
    main()
