"""테스트: 태블릿 화면 가운데에 펜으로 점 하나 찍기.

    # 팔 없이 흐름 확인 (가짜 SO-101, 숨은 0점·태블릿 오차가 들어 있음)
    python llm_check/dot_center.py
    # 실물 (calibrate.py / press_check.py 다음에. 서버 켜 두고 태블릿에 tablet_weld.html 전체 화면)
    python llm_check/dot_center.py --backend real --port COM5

    --at screen  : 화면 픽셀 정중앙 (960, 540) px  ← 기본
    --at work    : 작업 영역 300×200 mm 의 가운데 (150, 100) mm
    --at 120,80  : 작업 영역 mm 로 직접 지정
    --repeat 5   : 같은 점을 여러 번 찍어서 반복 정밀도 확인

하는 일: home → 점 위 20 mm 로 이동 → 천천히 내려 찍기(누름 깊이 = tablet_pose.json 의 press_mm, 없으면 1.5)
→ 0.5 초 머무는 동안 태블릿이 읽은 펜 좌표 평균 → 목표와의 오차(mm, px) 출력 → 들고 home.
시뮬레이터 서버가 켜져 있으면 3D 화면 '실물 로봇' 에 팔이 움직이는 게 보이고, 정지 버튼도 먹습니다.
결과: runs_real/dot_MMDD_HHMMSS.json
"""
from __future__ import annotations
import argparse, json, os, sys, time, urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
from so101_control.controller import ArmController, Plan        # noqa: E402
from so101_control.frames import Tablet, SCREEN_PX              # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
import robot_link as rl                                          # noqa: E402
import register3                                                 # noqa: E402
from press_check import PenReader, move                          # noqa: E402


class LinkedBackend:
    """보낸 관절 명령마다 시뮬레이터 서버에 현재 각도를 알려 줌 (3D 화면에 실물 자세 표시용)"""

    def __init__(self, inner, link):
        self.inner, self.link = inner, link

    def __getattr__(self, k):
        return getattr(self.inner, k)

    def send_joints(self, q, t):
        self.inner.send_joints(q, t)        # (inner._phase 는 이 안에서 post_write 로 끝남 → 아래 읽기가 '보낸 뒤 값'으로 기록됨)
        body = {"q": [float(v) for v in self.inner.read_joints()[:5]], "target": [float(v) for v in q[:5]], "t": float(t)}
        fake = getattr(self.inner, "fake", None)
        if fake is not None:
            body["pen_fake"] = fake.pen_reading()
        self.link.push(**body)


def parse_target(s, tablet):
    if s == "screen":
        px, py = SCREEN_PX[0] / 2, SCREEN_PX[1] / 2
        bx, by = tablet.screen.px_to_work(px, py)
        return bx, by, f"화면 가운데 ({px:.0f}, {py:.0f}) px"
    if s == "work":
        return 150.0, 100.0, "작업 영역 가운데 (150, 100) mm"
    bx, by = (float(v) for v in s.split(","))
    return bx, by, f"지정 점 ({bx:.1f}, {by:.1f}) mm"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--id", default="so101_pen")
    ap.add_argument("--driver", default="sts", choices=["sts", "lerobot"])
    ap.add_argument("--map", help="관절 0점 파일 (기본: real 이면 joint_map.json, fake 면 안 씀 — 가짜 팔은 실물 보정값과 안 맞음)")
    ap.add_argument("--sim-url", default="http://localhost:8770")
    ap.add_argument("--at", default="screen", help="screen / work / bx,by(mm)")
    ap.add_argument("--press", type=float, help="누름 깊이 mm (기본: tablet_pose.json 의 press_mm, 없으면 1.5)")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--probe", type=float, help="닿을 때까지 이 깊이(mm)까지 0.5 mm 씩 내려감")
    ap.add_argument("--dwell", type=float, default=0.5, help="찍은 채 머무는 시간 s")
    ap.add_argument("--no-confirm", action="store_true")
    ap.add_argument("--out", default="runs_real")
    a = ap.parse_args()

    fake = a.backend == "fake"
    mpath = a.map or ("" if fake else "joint_map.json")
    jm = JointMap.load(mpath) if mpath and os.path.exists(mpath) else None
    tpath = os.path.join(os.path.dirname(os.path.abspath(mpath or "joint_map.json")), "tablet_pose.json")
    tp = json.load(open(tpath, encoding="utf-8")) if os.path.exists(tpath) and not (fake and not a.map) else {}
    if fake and not a.map:
        print("[가짜 팔] 보정 파일 없이 찍습니다. 가짜 팔에는 숨은 0점·태블릿 오차가 있어서 몇 mm 빗나가는 게 정상이에요.")
    elif jm is None:
        print("[주의] joint_map.json 이 없어요 → 관절 0점 보정 없이 찍습니다.")
    if not tp and not fake:
        print("[주의] tablet_pose.json 이 없어요 → 태블릿 위치는 기본값(기울기 0, 거리 1, 좌우 0).")

    link = rl.SimLink(a.sim_url, who="dot_center").start()
    if a.backend == "real":
        if not a.port:
            raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM5)")
        inner, pen = rl.make_real_backend(a.port, a.id, jm, a.driver), PenReader(a.sim_url)
    else:
        inner = rl.FakeBackend(joint_map=jm)
        pen = PenReader(fake=inner.fake)
    backend = LinkedBackend(inner, link)
    try:
        backend.connect()
    except Exception as e:
        link.close()                          # 포트를 서버에 돌려줌
        ports = ", ".join(d for d, _ in (rl.candidate_ports() or []))
        raise SystemExit(f"\n팔 포트({a.port})를 못 열었어요: {e}\n보이는 포트: {ports or '없음'}  →  예: --port COM4")

    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: link.take_stop()
    press = a.press if a.press is not None else float(tp.get("press_mm", ctrl.cfg.press_mm))
    bx, by, label = parse_target(a.at, tablet)
    ox, oy = bx, by                               # 원래 목표 (오차는 이걸 기준으로)
    reg = register3.load("reg.json") if a.backend == "real" else None
    if reg:
        bx, by = register3.aim(reg, (ox, oy))
    mpp = tablet.screen.mm_per_px
    print(f"목표: {label} → 작업 영역 ({bx:.1f}, {by:.1f}) mm · 누름 {press:.1f} mm · {a.repeat}번")

    hits = []
    try:
        if a.backend == "real" and not a.no_confirm:
            input("펜 끼움·태블릿(tablet_weld.html 전체 화면) 확인. 서보 전원에 손을 두고 Enter ")
        ctrl.solve(bx, by, -press, ctrl.q)            # 움직이기 전에 닿는 점인지 먼저 확인 (안 되면 PlanError)
        print(ctrl.home())
        for i in range(a.repeat):
            link.check()
            q_air = ctrl.solve(bx, by, ctrl.cfg.lift_mm, ctrl.q)
            pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, q_air, ctrl.t)); ctrl.execute(pl)
            move(ctrl, [(bx, by, ctrl.cfg.lift_mm), (bx, by, ctrl.cfg.hover_mm)], ctrl.cfg.descend_speed)
            move(ctrl, [(bx, by, ctrl.cfg.hover_mm), (bx, by, -press)], ctrl.cfg.approach_speed)
            if ctrl.halted:
                raise rl.EStop(ctrl.halted)

            z = press                                       # --probe: 닿을 때까지 0.5 mm 씩 더 내림
            while a.probe:
                got, t_end = [], time.monotonic() + 0.6
                while time.monotonic() < t_end:
                    r = pen.read()
                    if r:
                        got.append(r.get("state"))
                    time.sleep(0.02)
                if got.count("down") > len(got) // 2:       # 한 번 스친 것은 접촉으로 안 침
                    print(f"       ↳ {z:.1f} mm 에서 닿음"); break
                if not got or z + 0.5 > a.probe:            # 펜 값이 안 오면 더 내리지 않음
                    print(f"       ↳ {z:.1f} mm 에서 멈춤: {'최대 깊이' if got else '펜 값이 안 와요'}"); break
                link.check()
                move(ctrl, [(bx, by, -z), (bx, by, -(z + 0.5))], ctrl.cfg.approach_speed)
                z += 0.5
                if ctrl.halted:
                    raise rl.EStop(ctrl.halted)

            rs,t_end = [], time.monotonic() + a.dwell
            kinds = set()
            while time.monotonic() < t_end:
                r = pen.read()
                if r and "bx" in r and r.get("state") != "out":     # 필압이 0 이어도(마우스로 들어와도) 위치는 기록
                    rs.append((r["bx"], r["by"], r.get("p", 0)))
                    kinds.add(f'{r.get("type", "?")}/{r.get("state", "?")}')
                time.sleep(0.02)
            try:                                            # 서보 각도로 계산한 실제 펜 끝 높이 (화면 위 +, mm)
                dz = link._post("/api/robot/push", {"who": link.who}) and json.load(
                    urllib.request.urlopen(a.sim_url + "/api/robot/state", timeout=1))["last"]["tip"]["dz"]
                print(f"       ↳ 높이: 명령 {-z:+.2f} mm · 서보 각도 기준 실제 {dz:+.2f} mm")
            except Exception as e:
                print(f"       ↳ 실제 높이를 못 읽었어요: {e}")
            move(ctrl, [(bx, by, -z), (bx, by, ctrl.cfg.lift_mm)], ctrl.cfg.approach_speed * 2)

            if rs:
                m = np.mean(rs, axis=0)
                ex, ey = m[0] - ox, m[1] - oy
                e = float(np.hypot(ex, ey))
                pmax = float(np.max(np.array(rs)[:, 2]))
                hits.append({"read_mm": [round(m[0], 2), round(m[1], 2)], "err_mm": [round(ex, 2), round(ey, 2)],
                             "err": round(e, 2), "pressure": round(float(m[2]), 3), "pressure_max": round(pmax, 3),
                             "input": sorted(kinds), "n": len(rs)})
                print(f"  [{i+1}] 찍힌 곳 ({m[0]:.2f}, {m[1]:.2f}) mm · 오차 x {ex:+.2f}, y {ey:+.2f} → {e:.2f} mm "
                      f"(≈ {e/mpp:.1f} px) · 필압 평균 {m[2]:.2f} / 최대 {pmax:.2f} · 입력 {', '.join(sorted(kinds))}")
                if pmax == 0 and "pen/hover" in kinds:
                    print(f"       ↳ 펜이 떠 있기만 하고 안 닿았어요. 누름을 늘려 보세요: --press {press+1:.1f} (위치는 뜬 상태 기준)")
                elif pmax == 0:
                    print("       ↳ 필압이 0 으로 와요: 태블릿 드라이버에서 'Windows Ink' 를 켜야 필압이 들어와요 (위치는 커서 기준)")
            else:
                hits.append({"read_mm": None, "err": None})
                print(f"  [{i+1}] 태블릿이 펜을 못 읽었어요 (안 닿았거나 서버/tablet_weld.html 이 꺼져 있음). 누름을 늘려 보세요: --press {press+0.5:.1f}")
            link.push(calib={"phase": "점 찍기", "at": [ox, oy], **(hits[-1] if hits[-1]["read_mm"] else {})})
        print(ctrl.home())
    except rl.EStop as e:
        print(f"\n정지: {e}")
    except Exception as e:
        print(f"\n실패 (팔은 이 점에 닿지 못해요): {e}")
    finally:
        backend.disconnect()
        link.close()

    ok = [h for h in hits if h.get("err") is not None]
    if ok:
        pts = np.array([h["read_mm"] for h in ok])
        errs = np.array([h["err"] for h in ok])
        print(f"\n평균 오차 {errs.mean():.2f} mm · 최대 {errs.max():.2f} mm", end="")
        if len(ok) > 1:
            spread = float(np.linalg.norm(pts - pts.mean(0), axis=1).max())
            print(f" · 반복 흩어짐 {spread:.2f} mm (작으면 '고정된 치우침' → 캘리브레이션 문제)", end="")
        print()
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, time.strftime("dot_%m%d_%H%M%S.json"))
    json.dump({"format": "so101-dot-v1", "time": time.strftime("%Y-%m-%d %H:%M:%S"), "backend": a.backend,
               "target": {"label": label, "mm": [ox, oy]}, "press_mm": press, "tablet": tp, "hits": hits},
              open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"보고서: {path}")


if __name__ == "__main__":
    main()
