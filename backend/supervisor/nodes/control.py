"""로봇암 제어 노드 (Control): 작업 경로 설정 노드(planning.py)가 짠 경로를 로봇 동작으로 바꿔 실행한다.

경로는 여기서 새로 짜지 않는다. 하는 일은 좌표 변환 → 획 나누기 → 공구 교체 → 실행뿐이다.

  waypoints [(x, y, tool_on), ...]  이미지 정규화 좌표 (0~1)
    ① x × 300, y × 200 → 태블릿 작업 영역 mm (헤드 카메라 화면을 1:10으로 깐 영역, 외판 3.0 × 2.0 m)
    ② tool_on=True 로 이어진 점들 = 획 하나 (공구를 누르고 긋기), tool_on=False = 공구를 든 이동
    ③ 단계 공구 → 태블릿 공구 칸 T1~T8 (contract.json rack, 대시보드 태블릿 화면과 같은 칸)을 펜으로 눌러 교체
    ④ so101_control.ArmController.draw(획들) → IK → 관절 궤적 → 백엔드 실행

팔: StubArm(기록만) | SO101Arm(backend='sim' 가상 팔 / 'real' 실물 SO-101, LeRobot)
제어 코드는 팀원의 Sim-to-Real/so101_control 을 그대로 쓴다.
"""
import json
import sys
import time
from pathlib import Path

from ..schema import RobotResult

SIM_TO_REAL = Path(__file__).resolve().parents[3] / 'Sim-to-Real'
WORK_MM = (300.0, 200.0)          # 태블릿 작업 영역 (so101_control ControlConfig.work_w, work_h)

TOOL_BUTTONS_JSON = SIM_TO_REAL / 'sim_local' / 'tool_buttons.json'
TOOL_TAP_S = 0.3                  # 공구 칸을 누르고 있는 시간 (so101_control.weld_tools 와 같음)


def rack_table():
    """수퍼바이저 공구 → (칸 번호, 칸 자리 mm). 칸 번호는 contract.json rack (대시보드 태블릿 T1~T8과 같은 순서),
    칸 자리는 tool_buttons.json 의 같은 id 칸. 공구 칸이 없는 공구(water_jet)는 빠진다."""
    from ..contract import load, rack_slot, _items
    c = load()
    rects = {s['id']: tuple(map(float, s['rect'])) for s in json.loads(TOOL_BUTTONS_JSON.read_text(encoding='utf-8'))['slots']}
    out = {}
    for tool in _items(c['tools']):
        n = rack_slot(c, tool)
        if n is not None and n in rects:
            out[tool] = (n, rects[n])
    return out


class StubArm:
    """실제 동작 없이 기록만 한다."""
    def __init__(self, sec_per_point=0.0, fail_ids=()):
        self.sec_per_point, self.fail_ids = sec_per_point, set(fail_ids)

    def execute(self, planned, on_state=None):
        t0 = time.time()
        for i, p in enumerate(planned.waypoints):
            if on_state:
                on_state(dict(task_id=planned.task.id, point=i, of=len(planned.waypoints), pos=p))
            if self.sec_per_point:
                time.sleep(self.sec_per_point)
        ok = planned.task.id not in self.fail_ids
        return RobotResult(planned.task.id, ok, round(time.time() - t0, 3), '' if ok else 'stub failure')


def to_strokes(waypoints, work_mm=WORK_MM):
    """경로점 → 획 목록(mm). tool_on=False 점에서 획을 끊는다."""
    W, H = work_mm
    strokes, cur = [], []
    for x, y, on in waypoints:
        if on:
            cur.append((x * W, y * H))
        elif cur:
            strokes.append(cur)
            cur = []
    if cur:
        strokes.append(cur)
    return [s for s in strokes if s]          # 점 1개짜리 획 = 콕 누르기 (so101_control이 누르고 뗌)


class SO101Arm:
    """planning.py 경로를 SO-101로 실행한다 (팀원 so101_control 사용).

    backend='sim'  가상 팔. 기다리지 않고 궤적만 계산 (duration_s 는 팔이 실제로 걸릴 시간)
    backend='real' 실물 SO-101. port 필요 (예: COM5). 관절 0점·태블릿 위치는 Sim-to-Real 의
                   joint_map.json, tablet_pose.json (calibrate.py 결과)을 읽는다. 실물 미확인.
    """

    def __init__(self, backend='sim', port=None, speed=None, joint_map=None, tablet_pose=None, log=print):
        if str(SIM_TO_REAL) not in sys.path:
            sys.path.insert(0, str(SIM_TO_REAL))
        from so101_control.controller import ArmController, ControlConfig
        from so101_control.backends import SimBackend, LeRobotBackend, JointMap
        from so101_control.frames import Tablet
        from so101_control.controller import Plan
        from so101_control.kinematics import HOME
        self._Plan, self._HOME = Plan, HOME

        cfg, tablet = ControlConfig(), Tablet()
        if backend == 'sim':
            be = SimBackend()
        elif backend == 'real':
            if not port:
                raise ValueError("실물 팔은 port 가 필요해요 (예: --port COM5)")
            jm = Path(joint_map or SIM_TO_REAL / 'joint_map.json')
            tp = Path(tablet_pose or SIM_TO_REAL / 'tablet_pose.json')
            be = LeRobotBackend(port, joint_map=JointMap.load(str(jm)) if jm.exists() else None)
            if tp.exists():
                p = json.loads(tp.read_text(encoding='utf-8'))
                tablet = Tablet(tilt=p.get('tilt', 0.0), dist=p.get('dist', 1.0), side=p.get('side', 0.0))
                if p.get('press_mm') is not None:
                    cfg.press_mm = float(p['press_mm'])
            else:
                log(f'[robot] {tp.name} 없음: 태블릿 위치 기본값 사용 (calibrate.py 먼저 권장)')
            be.connect()
        else:
            raise ValueError(f'backend 는 sim 또는 real: {backend}')
        self.backend_name, self.speed, self.log = backend, speed, log
        self.ctrl = ArmController(backend=be, tablet=tablet, config=cfg)
        self.rack = rack_table()                                 # 공구 → (칸 번호, 칸 자리)
        self.slot = None                                         # 지금 고른 칸 번호
        self.history = []                                       # 작업별 실행 결과 (result.json 기록용)

    def tap_slot(self, n):
        """공구 칸 n 위로 가서 펜으로 눌렀다 떼고 기본 자세로 (so101_control.weld_tools.select_tool 과 같은 동작)"""
        c, Plan, HOME = self.ctrl, self._Plan, self._HOME
        x0, y0, x1, y1 = self.rack_rects[n]

        def mk():
            p = Plan()
            bx, by, lift = (x0 + x1) / 2, (y0 + y1) / 2, c.cfg.lift_mm
            if getattr(c, 'aim', None):          # 실물: 3점 맞추기(reg)로 태블릿 밀림 고침
                bx, by = c.aim((bx, by))
            q_up = c.solve(bx, by, lift, c.q, outside=True)
            seg = c._joint_move(c.q, q_up, c.t); p.add(f'tool_change:T{n}', False, seg); t, q = seg[-1]
            seg = c._line([(bx, by, lift), (bx, by, c.cfg.hover_mm)], c.cfg.descend_speed, q, t, outside=True); p.add(f'tool_tap:T{n}', False, seg); t, q = seg[-1]
            seg = c._line([(bx, by, c.cfg.hover_mm), (bx, by, -c.cfg.press_mm)], c.cfg.approach_speed * 2, q, t, outside=True); p.add(f'tool_tap:T{n}', True, seg); t, q = seg[-1]
            k = max(1, int(TOOL_TAP_S * c.cfg.rate_hz))
            p.add(f'tool_tap:T{n}', True, [(t + (i + 1) / c.cfg.rate_hz, q.copy()) for i in range(k)]); t = t + k / c.cfg.rate_hz
            seg = c._line([(bx, by, -c.cfg.press_mm), (bx, by, lift)], c.cfg.descend_speed, q, t, outside=True); p.add(f'tool:T{n}', False, seg); t, q = seg[-1]
            seg = c._joint_move(q, HOME, t); p.add(f'tool:T{n}', False, seg)
            return p
        return c._run(mk, f'select_tool T{n}')

    @property
    def rack_rects(self):
        return {n: r for n, r in self.rack.values()}

    def execute(self, planned, on_state=None):
        t = planned.task
        slot = self.rack.get(t.tool)
        rec = dict(task=t.id, stage=t.stage, tool=t.tool, slot=slot and slot[0])
        if slot is None:
            rec.update(ok=True, skipped=True, note=f'{t.tool}: 태블릿 공구 칸 없음 → 실행 생략')
            self.history.append(rec)
            return RobotResult(t.id, True, 0.0, rec['note'])
        n = slot[0]
        strokes = to_strokes(planned.waypoints)
        sec = 0.0
        if self.slot != n:                                       # 공구가 바뀌면 그 칸을 눌러 교체
            r = self.tap_slot(n)
            sec += float(r.get('duration_s') or 0)
            if not r.get('ok'):
                rec.update(ok=False, error=f"공구 교체(T{n}) 실패: {r.get('error')}")
                self.history.append(rec)
                return RobotResult(t.id, False, round(sec, 2), rec['error'])
            self.slot = n
        if on_state:
            on_state(dict(task_id=t.id, strokes=len(strokes), tool=t.tool, slot=n))
        r = self.ctrl.draw(strokes, self.speed)                  # 경로 그대로 실행 (전체 IK 계획 후, 문제없을 때만 움직임)
        sec += float(r.get('duration_s') or 0)
        rec.update(ok=bool(r.get('ok')), strokes=len(strokes), draw_mm=float(r.get('draw_mm') or 0),
                   duration_s=round(sec, 2), moved=bool(r.get('moved')), error=r.get('error'))
        self.history.append(rec)
        return RobotResult(t.id, rec['ok'], round(sec, 2), r.get('error') or '')

    def close(self):
        if self.backend_name == 'real':
            try:
                self.ctrl.backend.disconnect()
            except Exception as e:  # noqa: BLE001 — 끊기 실패는 기록만
                self.log(f'[robot] 연결 해제 실패: {e}')


class ControlNode:
    def __init__(self, arm=None, on_state=None):
        self.arm = arm or StubArm()
        self.on_state = on_state

    def __call__(self, planned):
        planned.task.attempts += 1
        return self.arm.execute(planned, self.on_state)
