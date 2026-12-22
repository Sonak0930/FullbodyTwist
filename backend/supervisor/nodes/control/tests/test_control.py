"""python -m pytest tests  (또는 python tests/test_control.py)"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from so101_control.frames import Tablet, ScreenMapper, FILM_Z, PAN_X, WORK_NEAR
from so101_control.kinematics import Arm, HOME
from so101_control.controller import ArmController, ControlConfig
from so101_control.tools import ArmTools


def test_screen_roundtrip():
    s = ScreenMapper()
    for px, py in [(0, 0), (960, 540), (1919, 1079)]:
        assert np.allclose(s.work_to_px(*s.px_to_work(px, py)), (px, py))
    # 작업 영역 중앙 (150, 100) mm 는 화면 가운데 근처
    px, py = s.work_to_px(150, 100)
    assert abs(px - 960) < 1 and 500 < py < 700


def test_tablet_matches_simulator_scRoot():
    t = Tablet()
    # 시뮬레이터 scRoot(0,0): x = SC.cx - 100 = 어깨 회전축 + (NEAR + BEZEL + WORK_OY), y = -150, z = 19.2
    # 12-15 작업 영역을 화면 세로 가운데로 옮겨 158.8 → 141.9
    assert np.allclose(t.work_to_robot(0, 0), [PAN_X + WORK_NEAR, -150, FILM_Z])
    assert abs(PAN_X + WORK_NEAR - 141.9) < 0.1
    for tilt in (0, 30):
        t = Tablet(tilt=tilt, dist=20, side=-10)
        p = t.work_to_robot(120, 70, 5)
        assert np.allclose(t.robot_to_work(p), (120, 70, 5))


def test_ik_whole_work_area_flat():
    a, t, q = Arm(), Tablet(), HOME
    for by in range(0, 201, 40):
        for bx in range(0, 301, 50):
            r = a.ik(t.work_to_robot(bx, by), -t.normal, q)
            assert r.ok, (bx, by, r)
            p, d = a.fk_mm(r.q)
            assert np.linalg.norm(p - t.work_to_robot(bx, by)) < 1.0
            q = r.q


def test_erase_region_traces_box():
    c = ArmController()
    r = c.erase_region(40, 40, 100, 70)
    assert r["ok"], r
    touch = []
    for t, q, pen, label in c.backend.log:
        p, _ = c.arm.fk_mm(np.array(q))
        bx, by, h = c.tablet.robot_to_work(p)
        if "stroke" in label:
            touch.append((bx, by, h))
    touch = np.array(touch)
    assert touch[:, 0].min() > 39 and touch[:, 0].max() < 101
    assert touch[:, 1].min() > 39 and touch[:, 1].max() < 71
    assert np.allclose(touch[:, 2], -c.cfg.press_mm, atol=1.0)
    # 관절 속도 한계 (관절 사이 이웃 명령)
    qs = np.array([q for _, q, _, _ in c.backend.log]); ts = np.array([t for t, *_ in c.backend.log])
    v = np.degrees(np.abs(np.diff(qs, axis=0))).max(axis=1) / np.maximum(np.diff(ts), 1e-6)
    assert v.max() < 200


def test_out_of_area_fails_without_moving():
    c = ArmController()
    n = len(c.backend.log)
    r = c.move_to(500, 100)
    assert not r["ok"] and not r["moved"] and len(c.backend.log) == n


def test_tools_px_and_errors():
    tl = ArmTools()
    assert tl.call("home")["ok"]
    assert tl.call("erase_region", {"x0": 900, "y0": 450, "x1": 1000, "y1": 520, "units": "px"})["ok"]
    assert not tl.call("fly")["ok"]
    assert not tl.call("move_to", {"x": 1})["ok"]
    s = tl.call("get_status"); assert s["ok"] and "joints_deg" in s


def test_tilted_tablet():
    c = ArmController(tablet=Tablet(tilt=30, dist=20))
    r = c.check_reachable(50, 20, 250, 120, grid_mm=25)
    assert "n_bad" in r     # 경사 배치는 일부 영역이 안 닿을 수 있음 — 결과 형식만 확인


def test_lead_in_lands_moving():
    c = ArmController()
    c.cfg.lead_mm = 15.0
    plan = c.plan_strokes([[(100, 100), (160, 100)]])
    touch = [s for s in plan.segments if s[0].endswith(":touch")][0][2]
    tip = lambda q: c.tablet.robot_to_work(c.arm.frames(q)[-1][:3, 3] * 1000)
    end = c.solve(100, 100, -c.cfg.press_mm, touch[-1][1])
    assert np.allclose(touch[-1][1], end, atol=1e-3)                      # 시작점에서 다 내려옴
    start = c.solve(85, 100, c.cfg.hover_mm, touch[0][1])
    assert np.degrees(np.abs(touch[0][1] - start)).max() < 3              # 15 mm 앞에서 출발


def test_line_is_straight_and_smooth():
    """계단 회귀 방지: 직선 중간에서 같은 각도를 다시 보내지 않고, 펜촉이 직선·평면·수직 자세를 지키며, 최소 저크로 0 → 0."""
    c = ArmController()
    plan = c.plan_strokes([[(90, 100), (210, 100)]], speed=20)
    seg = [s for s in plan.segments if s[0].endswith(":stroke")][0][2]
    T, Q = np.array([t for t, _ in seg]), np.array([q for _, q in seg])
    P = np.array([c.tablet.robot_to_work(c.arm.fk_mm(q)[0]) for q in Q])
    D = np.array([c.arm.fk(q)[1] for q in Q])
    assert np.abs(P[:, 1] - 100).max() < 0.05                              # 직선에서 벗어남 (mm)
    assert np.abs(P[:, 2] + c.cfg.press_mm).max() < 0.05                  # 평면 높이 (mm)
    assert np.degrees(np.arccos(np.clip(D @ -c.tablet.normal, -1, 1))).max() < 0.2   # 수직 자세 (°)
    mid = slice(len(Q) // 10, len(Q) * 9 // 10)
    assert np.all(np.abs(np.diff(Q[mid], axis=0)).max(axis=1) > 0)        # 가운데 80% 에 멈춘 명령 없음
    v = np.diff(P[:, 0]) / np.diff(T)
    assert v[0] < 0.5 and v[-1] < 0.5 and abs(v.max() - 20) < 0.5         # 시작·끝 정지, 최고 속도 = speed


def test_overheat_stops_motion():
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "robot"))
    import robot_link as rl
    ser = rl.FakeSerial()
    b = rl.StsBackend("FAKE", ser=ser)
    b.connect()
    q = b.read_joints()
    for _ in range(20):
        b.send_joints(q, 0.0)                                            # 정상 온도: 계속 감
    ser.arm.temp[:] = 80
    try:
        for n in range(20):
            b.send_joints(b.read_joints(), 0.0)
    except RuntimeError as e:
        assert "과열" in str(e) and n == rl.RobotLink.LOAD_N - 1        # 12번 연속이면 멈춤
    else:
        raise AssertionError("과열인데 안 멈춤")
    finally:
        b.disconnect(); ser.close()
    assert len(b.peak) == 5 and max(t for t, _ in b.peak.values()) >= 79


def test_estop_reaches_interrupt():
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "robot"))
    import robot_link as rl
    link = rl.SimLink()
    assert link.take_stop() is None
    link.estop = True
    assert link.take_stop() and link.take_stop()          # 한 번 쓰고 사라지지 않음


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)


def test_fast_settings_keep_path():
    """--fast 설정: IK 1 mm 마다 + 관절 보간은 펜 끝 경로를 0.05 mm 넘게 바꾸지 않고,
    획 사이 낮게 뜨기(hop)는 다음 획까지 그 높이 아래로 내려가지 않으며 시간이 줄어듦"""
    strokes = [[(60, 80), (200, 80)], [(200, 100), (60, 100)], [(60, 120), (200, 120)]]
    res = {}
    for every in (0.0, 1.0):
        c = ArmController(); c.cfg.ik_every_mm = every
        plan = c.plan_strokes(strokes, 20.0)
        res[every] = [q for _, _, seg in plan.segments for _, q in seg]
    a = ArmController().arm
    err = max(np.linalg.norm(a.fk_mm(p)[0] - a.fk_mm(q)[0]) for p, q in zip(res[0.0], res[1.0]))
    assert len(res[0.0]) == len(res[1.0]) and err < 0.05, err
    slow = ArmController().plan_strokes(strokes, 20.0)
    c = ArmController(); c.cfg.hop_mm = 8.0
    fast = c.plan_strokes(strokes, 20.0)
    assert fast.t_end < slow.t_end - 1, (fast.t_end, slow.t_end)
    for label, pen, seg in fast.segments:
        if label.endswith(':travel') and not label.endswith('0:travel'):
            z = [c.tablet.robot_to_work(c.arm.fk_mm(q)[0])[2] for _, q in seg]
            assert min(z) > 7.5 and max(z) < 8.5, (label, min(z), max(z))
def test_button_map_taught_tap():
    """버튼 지도: 느린 누르기 때 저장한 자세로 다시 누르면 같은 칸을 누르고, 더 빠름"""
    from so101_control.frames import TOOL_SLOTS
    c = ArmController()
    s = TOOL_SLOTS[0]
    x0, y0, x1, y1 = s["rect"]
    slow = c.tap((x0 + x1) / 2, (y0 + y1) / 2, s["key"], home=False)
    assert slow["ok"] and "q_press" in slow and "q_lift" in slow, slow
    c.home()
    c.button_map = {s["key"]: {"q_lift": slow["q_lift"], "q_press": slow["q_press"], "rect": s["rect"]}}
    n0 = len(c.backend.log)
    r = c.tap_button(s["key"], 0.0, 0.0, s["key"])          # 좌표는 안 씀: 저장 자세로 바로
    assert r["ok"] and r.get("taught"), r
    assert r["duration_s"] < slow["duration_s"]
    q = [np.array(q) for _, q, pen, _ in c.backend.log[n0:] if pen]
    assert np.allclose(q[-1], slow["q_press"], atol=1e-6)
    p, _ = c.arm.fk_mm(np.array(slow["q_press"]))
    bx, by, h = c.tablet.robot_to_work(p)
    assert x0 <= bx <= x1 and y0 <= by <= y1 and h < 0


def test_button_map_load_skips_moved_slot(tmp_path):
    from so101_control import button_map
    from so101_control.frames import TOOL_SLOTS
    s = TOOL_SLOTS[0]
    q = [0.0] * 5
    f = tmp_path / "bm.json"
    button_map.save({s["key"]: {"rect": s["rect"], "q_lift": q, "q_press": q},
                     TOOL_SLOTS[1]["key"]: {"rect": [0, 0, 1, 1], "q_lift": q, "q_press": q}}, str(f))
    m = button_map.load(str(f))
    assert list(m) == [s["key"]]


def test_committed_button_map_matches_layout():
    """저장소의 실물 버튼 지도가 지금 칸 배치(tool_buttons.json)와 맞아 8칸 모두 쓰임. 칸을 옮기면 button_map_record.py 로 다시 재야 함"""
    from so101_control import button_map
    from so101_control.frames import TOOL_SLOTS
    assert len(button_map.load()) == len(TOOL_SLOTS)
