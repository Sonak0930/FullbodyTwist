"""로봇암 제어 노드 (Control): 작업 경로 설정 노드(planning.py)가 짠 경로를 로봇 동작으로 바꿔 실행한다.

경로는 여기서 새로 짜지 않는다. 하는 일은 좌표 변환 → 획 나누기 → 공구 교체 → 실행뿐이다.

  waypoints [(x, y, tool_on), ...]  이미지 정규화 좌표 (0~1)
    ① x × 300, y × 200 → 태블릿 작업 영역 mm (헤드 카메라 화면을 1:10으로 깐 영역, 외판 3.0 × 2.0 m)
    ② tool_on=True 로 이어진 점들 = 획 하나 (공구를 누르고 긋기), tool_on=False = 공구를 든 이동
    ③ 단계 공구 → 태블릿 공구 칸 T1~T8 (contract.json rack, 대시보드 태블릿 화면과 같은 칸)을 펜으로 눌러 교체
    ④ so101_control.ArmController.draw(획들) → IK → 관절 궤적 → 백엔드 실행

팔: StubArm(기록만) | SO101Arm(backend='sim' 가상 팔 / 'real' 실물 SO-101, LeRobot)
제어 코드는 control/robot/so101_control (원래 팀원의 Sim-to-Real 코드)을 쓰고, 보정 파일은 control/calib_data/ 에 있다.
"""
import json
import math
import sys
import time
import urllib.request
from pathlib import Path

from ...schema import RobotResult

DEV_SIM = Path(__file__).resolve().parents[4] / 'frontend' / 'dev_simulator'   # 태블릿 화면 데이터 (tool_buttons.json)
CALIB_DATA = Path(__file__).resolve().parent / 'calib_data'          # 보정 파일 (tablet_pose.json …)
ROBOT = Path(__file__).resolve().parent / 'robot'                   # 로봇 구동·연결 코드 (이 노드 폴더 안: so101_control …)
WORK_MM = (300.0, 200.0)          # 태블릿 작업 영역 (so101_control ControlConfig.work_w, work_h)

TOOL_BUTTONS_JSON = DEV_SIM / 'sim_local' / 'tool_buttons.json'


PARK_DPS = 35.0                      # 정지 뒤 기본 자세로 돌아가는 관절 속도 (°/s). 평소 60

# 공구별 빠른 설정 (run.py --fast). 넓게 덮는 공구(블라스트·진공·스프레이)는 빠르게, 용접선을 따라가는 공구는 속도 그대로.
# speed: 누른 채 긋는 최고 속도 mm/s (기본 20) · cruise: 획을 등속으로 (기본은 획 전체 최소 저크라 평균이 최고 속도의 0.53배)
# hop: 같은 작업의 획 사이를 lift 20 mm 대신 이 높이로 떠서 옮김 · approach: 펜 내리기·들기 속도 (기본 10)
FAST_ALL = dict(ik_every_mm=1.0, probe_min_s=0.25)        # 모든 작업: IK 1 mm 마다 + 사이 보간, 점 작업 찾기 1 mm 내리기 0.6 → 0.25 s
FAST_TOOLS = {
    'blast_nozzle':   dict(speed=40.0, cruise=True, hop_mm=8.0, approach_speed=20.0),
    'vacuum_nozzle':  dict(speed=40.0, cruise=True, hop_mm=8.0, approach_speed=20.0),
    'airless_spray':  dict(speed=40.0, cruise=True, hop_mm=8.0, approach_speed=20.0),
    'power_brush':    dict(speed=30.0, cruise=True, hop_mm=8.0, approach_speed=20.0),
    'disc_sander':    dict(speed=30.0, cruise=True, hop_mm=8.0, approach_speed=20.0),
    'stripe_brush':   dict(speed=20.0, cruise=True, hop_mm=8.0),
    'touch_up_brush': dict(hop_mm=8.0),
}
AREA = (22.5, 0.0, 255.0, 170.0)    # 화면에서 그림이 놓이는 자리 (작업 mm: x, y, 폭, 높이). frontend TabletApp.tsx AREA 와 같아야 함


def is_mirrored(tile_id):
    """좌현(P) 칸: 화면이 판 사진을 좌우 반전해 보여 준다 (frontend retouchTile.isMirroredTile 과 같은 규칙)"""
    return str(tile_id or '').startswith('P-')


def work_strokes(waypoints, mirror=False, work_mm=WORK_MM):
    """경로점 → 화면 그림 좌표 획 (작업 mm 300×200, 좌현이면 좌우 반전).
    팔(to_screen)과 대시보드(paths.json strokes_mm)가 이 결과 하나를 같이 쓴다: 변환이 두 벌이면 팔과 화면 경로가 어긋난다"""
    W = work_mm[0]
    return [[(W - x if mirror else x, y) for x, y in s] for s in to_strokes(waypoints, work_mm)]


def work_box(box, mirror=False, work_mm=WORK_MM):
    """탐지 상자 (cx, cy, w, h) 정규화 → 화면 그림 좌표 [x0, y0, x1, y1] mm (work_strokes 와 같은 좌표·반전).
    대시보드는 detections.json box_mm 을 변환 없이 라벨로 그린다"""
    W, H = work_mm
    cx, cy, w, h = box
    x0, x1 = (cx - w / 2) * W, (cx + w / 2) * W
    if mirror:
        x0, x1 = W - x1, W - x0
    return [round(x0, 2), round((cy - h / 2) * H, 2), round(x1, 2), round((cy + h / 2) * H, 2)]


# 작업 구역 (frontend shared/domain/workCell.ts QUADRANT_META 와 같은 값): 그림 좌표 300×200 안의 (ox, oy, w, h).
# 태블릿은 구역 하나를 화면 전체에 2배로 띄우므로, 팔도 그 구역만 화면 전체로 늘려 긋는다
QUADRANTS = {'full': (0, 0, 300, 200), 'q1': (0, 0, 150, 100), 'q2': (150, 0, 150, 100),
             'q3': (0, 100, 150, 100), 'q4': (150, 100, 150, 100)}


def _clip_seg(p, q, x0, y0, x1, y1):
    """선분 p→q 를 사각형 안으로 자른 (p', q'). 안에 없으면 None (Liang–Barsky)."""
    dx, dy = q[0] - p[0], q[1] - p[1]
    t0, t1 = 0.0, 1.0
    for d, a in ((-dx, p[0] - x0), (dx, x1 - p[0]), (-dy, p[1] - y0), (dy, y1 - p[1])):
        if d == 0:
            if a < 0:
                return None
            continue
        t = a / d
        if d < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    return (p[0] + t0 * dx, p[1] + t0 * dy), (p[0] + t1 * dx, p[1] + t1 * dy)


def work_cell_id(tile_id, quadrant='full'):
    """작업 단위 이름 (frontend shared/domain/workCell.ts workCellId 와 같은 규칙, twins.check.ts 가 비교).
    P-c25-r03 + q3 → P-U051-07: 단위 열 = 칸 열 × 2 + (선체 기준 오른쪽 반 1), 단위 줄 = 칸 줄 × 2 + (아래 반 1).
    구역 q1~q4 는 판 그림 기준(밖에서 본 모습)이라 좌현(P)은 좌우를 바꿔 선체 기준으로 센다. 칸 전체(full)면 칸 id 그대로"""
    import re
    m = re.match(r'^([PS])-c(\d+)-r(\d+)$', str(tile_id or ''))
    if not m or (quadrant or 'full') == 'full':
        return tile_id
    q = {'q1': 'q2', 'q2': 'q1', 'q3': 'q4', 'q4': 'q3'}[quadrant] if m[1] == 'P' else quadrant
    ucol = int(m[2]) * 2 + (1 if q in ('q2', 'q4') else 0)
    urow = int(m[3]) * 2 + (1 if q in ('q3', 'q4') else 0)
    return f'{m[1]}-U{ucol:03d}-{urow:02d}'


def zoom_strokes(strokes, quadrant='full', work_mm=WORK_MM):
    """그림 좌표 획(칸 전체 300×200) → 구역을 화면 전체로 늘린 그림 좌표 획. 구역 밖은 버리고 그 자리에서 획을 끊는다
    (태블릿 화면 밖이라 팔이 갈 수 없음). 구역 경계를 지나는 선분은 경계에서 잘라 선으로 남긴다
    (2026-12-21: 끝점만 보던 때는 칸을 가로지르는 블라스트·진공 줄이 구역 안 끝점 하나로 줄어 점만 찍혔음)"""
    ox, oy, w, h = QUADRANTS[quadrant or 'full']
    if (ox, oy, w, h) == (0, 0, *work_mm):
        return strokes
    W, H = work_mm
    z = lambda pt: ((pt[0] - ox) * W / w, (pt[1] - oy) * H / h)
    inside = lambda pt: ox <= pt[0] <= ox + w and oy <= pt[1] <= oy + h
    out = []
    for s in strokes:
        if len(s) == 1:
            if inside(s[0]):
                out.append([z(s[0])])
            continue
        cur = []
        for p, q in zip(s, s[1:]):
            c = _clip_seg(p, q, ox, oy, ox + w, oy + h)
            if c is None:
                if cur:
                    out.append(cur)
                    cur = []
                continue
            a, b = c
            if cur and (abs(cur[-1][0] - z(a)[0]) > 1e-6 or abs(cur[-1][1] - z(a)[1]) > 1e-6):
                out.append(cur)
                cur = []
            if not cur:
                cur = [z(a)]
            cur.append(z(b))
            if b != q:                                   # 구역 밖으로 나감: 여기서 끊는다
                out.append(cur)
                cur = []
        if cur:
            out.append(cur)
    return [[pt for i, pt in enumerate(st) if i == 0 or pt != st[i - 1]] for st in out]


def quadrant_region(quadrant='full', mirror=False, work_mm=WORK_MM):
    """구역 → 칸 사진의 정규화 영역 (x0, y0, x1, y1). 좌현은 화면이 좌우 반전이라 사진에서는 반대쪽. 전체면 None"""
    ox, oy, w, h = QUADRANTS[quadrant or 'full']
    W, H = work_mm
    if (ox, oy, w, h) == (0, 0, W, H):
        return None
    x0, x1 = ox / W, (ox + w) / W
    if mirror:
        x0, x1 = 1 - x1, 1 - x0
    return (x0, oy / H, x1, (oy + h) / H)


def arm_strokes(waypoints, mirror=False, quadrant='full'):
    """경로점 → 펜이 갈 화면 자리: 화면 그림 좌표(work_strokes) → 구역 확대(zoom_strokes) → 화면 영역(to_screen)"""
    return to_screen(zoom_strokes(work_strokes(waypoints, mirror), quadrant))


def to_screen(strokes, work_mm=WORK_MM):
    """그림 좌표 획(work_strokes, 300×200) → 화면에서 펜이 갈 자리 (AREA 안). 팔이 구석까지 닿게 85% 로 줄인 것"""
    x0, y0, w, h = AREA
    W, H = work_mm
    return [[(x0 + x * w / W, y0 + y * h / H) for x, y in s] for s in strokes]


def rack_table():
    """수퍼바이저 공구 → (칸 번호, 칸 자리 mm). 칸 번호는 contract.json rack (대시보드 태블릿 T1~T8과 같은 순서),
    칸 자리는 tool_buttons.json 의 같은 id 칸. 공구 칸이 없는 공구(water_jet)는 빠진다."""
    from ...contract import load, rack_slot, _items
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
    backend='real' 실물 SO-101. port 필요 (예: COM5). real_run.py 와 같은 보정을 붙인다 (real_arm.py):
                   joint_map·tablet_pose(높이 격자)·sag·reg.json·잔차 모델. 보정 파일이 없으면 실행 거부. 실물 미확인.
    """

    def __init__(self, backend='sim', port=None, speed=None, joint_map=None, tablet_pose=None, log=print,
                 residual='residual_p20.json', sim_url='http://localhost:8770'):
        if str(ROBOT) not in sys.path:
            sys.path.insert(0, str(ROBOT))
        from so101_control.controller import ArmController, ControlConfig
        from so101_control.backends import SimBackend, LeRobotBackend, JointMap
        from so101_control.frames import Tablet

        cfg, tablet = ControlConfig(), Tablet()
        if backend == 'sim':
            be = SimBackend()
        elif backend == 'real':
            # real_run.py 와 같은 드라이버(sts)·높이 격자·누름·접근 조건·3점 맞추기·잔차 보정·정지 (real_arm.py 설명)
            from .real_arm import connect_real
            be, tablet, attach = connect_real(cfg, port, joint_map=joint_map, tablet_pose=tablet_pose,
                                              residual=residual, sim_url=sim_url, log=log)
        else:
            raise ValueError(f'backend 는 sim 또는 real: {backend}')
        self.backend_name, self.speed, self.log = backend, speed, log
        self.ctrl = ArmController(backend=be, tablet=tablet, config=cfg)
        if backend == 'real':
            attach(self.ctrl)                                    # 획 보정(correct)·공구 칸 보정(aim)·정지(interrupt)
        self.rack = rack_table()                                 # 공구 → (칸 번호, 칸 자리)
        self.slot = None                                         # 지금 고른 칸 번호
        self.mirror = False                                      # 좌현(P) 칸: 화면이 판 사진을 좌우 반전해 보여 주므로 획도 반전 (run.py)
        self.quadrant = 'full'                                   # 태블릿이 보여 주는 구역 (q1~q4 = 2배 확대). 획을 그 구역 기준으로 늘린다 (run.py)
        self.history = []                                       # 작업별 실행 결과 (result.json 기록용)
        self.parked = self.failed = False                        # 정지 뒤 복귀했는지 · 오류로 끝났는지
        self.park_guard = getattr(self.ctrl, 'park_guard', None)  # 복귀 중 두 번째 정지를 듣는 함수를 만드는 함수 (real_arm.py)
        self.fast = False                                        # True: 공구별 빠른 설정 (FAST_TOOLS, run.py --fast)

    def tap_slot(self, n):
        """공구 칸 n 위로 가서 펜으로 눌렀다 떼고 기본 자세로 (so101_control.weld_tools.select_tool 과 같은 동작)"""
        c = self.ctrl
        x0, y0, x1, y1 = self.rack_rects[n]
        bx, by = center = (x0 + x1) / 2, (y0 + y1) / 2
        if getattr(c, 'aim', None):              # 실물: 3점 맞추기(reg)로 태블릿 밀림 고침
            bx, by = c.aim((bx, by))
        return c.tap(bx, by, f'T{n}', target=center)   # 실물은 가운데로 맞추고 닿을 때까지 내려감

    @property
    def rack_rects(self):
        return {n: r for n, r in self.rack.values()}

    def execute(self, planned, on_state=None):
        try:
            r = self._execute(planned, on_state)
        except Exception:
            self.failed = True                                   # 과부하·통신 오류: 복귀하지 않고 힘만 푼다
            raise
        if self.ctrl.halted and not self.parked:                 # 정지·비상 정지·F4: 펜을 누른 채 기다리지 않게 바로 복귀
            self.park()
        return r

    def park(self):
        """펜을 똑바로 들고 기본 자세(HOME)로 천천히 간다. 여기서는 힘을 풀어도 팔이 내려앉지 않는다.
        복귀 중 F4·비상 정지가 또 들어오면 그 자리에 서고, 힘을 유지한 채 끝낸다 (내려앉아 화면을 누르지 않게)."""
        from so101_control.controller import Plan
        from so101_control.frames import height_offset
        c, why = self.ctrl, self.ctrl.halted
        keep = c.interrupt, c.cfg.min_clearance_mm, c.cfg.joint_speed_dps
        self.parked = True
        c.resume()
        c.interrupt = self.park_guard() if self.park_guard else None
        c.cfg.min_clearance_mm, c.cfg.joint_speed_dps = 0.0, PARK_DPS
        ok = False
        try:
            bx, by, z = c.tablet.robot_to_work(c.arm.fk_mm(c.q)[0])
            h = z - height_offset(c.tablet.z, bx, by)            # 그 자리 면에서 잰 높이

            def up():
                p = Plan()
                p.add('park:lift', False, c._line([(bx, by, h), (bx, by, c.cfg.lift_mm)], c.cfg.approach_speed * 2, c.q, c.t, outside=True))
                return p
            r = c._run(up, 'park') if h < c.cfg.lift_mm else {'ok': True}
            if not r['ok'] and not c.halted:
                self.log(f"[robot] 똑바로 들지 못해 관절로 복귀: {r.get('error')}")
            if not c.halted:
                ok = c.home()['ok']
        except Exception as e:  # noqa: BLE001 — 복귀 실패해도 정지 처리는 끝까지
            self.log(f'[robot] 복귀 실패: {e}')
        again = c.halted
        c.interrupt, c.cfg.min_clearance_mm, c.cfg.joint_speed_dps = keep
        c.halted = why                                           # 작업은 계속 정지 상태 (자동으로 이어가지 않음)
        if again:
            self.hold_torque()
            self.log(f'[robot] 복귀 중 다시 정지 ({again}): 그 자리에서 힘을 유지함. 팔을 손으로 받치고 전원을 끄세요')
        else:
            self.log('[robot] 기본 자세로 복귀함' if ok else '[robot] 기본 자세로 복귀하지 못함')
        return ok

    def hold_torque(self):
        be = self.ctrl.backend
        while be is not None:
            if hasattr(be, 'keep_torque'):
                be.keep_torque = True
            be = getattr(be, 'inner', None)

    def _execute(self, planned, on_state=None):
        if not self.fast:
            return self._execute_one(planned, on_state)
        cfg, over = self.ctrl.cfg, dict(FAST_ALL, **FAST_TOOLS.get(planned.task.tool, {}))
        speed = over.pop('speed', None)
        keep, keep_speed = {k: getattr(cfg, k) for k in over}, self.speed
        try:
            for k, v in over.items():
                setattr(cfg, k, v)
            if speed and not keep_speed:                         # --arm-speed 로 정한 속도가 있으면 그것을 씀
                self.speed = speed
            return self._execute_one(planned, on_state)
        finally:
            for k, v in keep.items():
                setattr(cfg, k, v)
            self.speed = keep_speed

    def _execute_one(self, planned, on_state=None):
        t, w0 = planned.task, time.perf_counter()
        tm = getattr(self.ctrl, 'timing', None)
        if tm:
            tm['plan_s'] = tm['run_s'] = 0.0
        slot = self.rack.get(t.tool)
        rec = dict(task=t.id, stage=t.stage, tool=t.tool, slot=slot and slot[0])
        if slot is None:
            rec.update(ok=True, skipped=True, note=f'{t.tool}: 태블릿 공구 칸 없음 → 실행 생략')
            self.history.append(rec)
            return RobotResult(t.id, True, 0.0, rec['note'], skipped=True)
        n = slot[0]
        strokes = arm_strokes(planned.waypoints, self.mirror, self.quadrant)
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
        if getattr(self.ctrl, 'contact', None) and all(len(s) == 1 for s in strokes):
            r = self.dab([s[0] for s in strokes])                # 실물 점 작업: 높이 지도 대신 펜이 닿을 때까지 내려가 찍음
            rec['reached'] = r.pop('reached')                    # 점마다 목표 · 펜이 읽은 자리 · 닿은 높이 (빗나감 확인용)
        else:
            progress = getattr(self, 'progress', None)            # 획 하나 끝날 때마다 알림 (대시보드가 끝난 획의 경로를 지움)
            self.ctrl.on_segment = progress and (
                lambda label: label.startswith('draw') and label.endswith(':lift') and progress(int(label[4:label.index(':')]) + 1))
            try:
                r = self.ctrl.draw(strokes, self.speed)          # 경로 그대로 실행 (전체 IK 계획 후, 문제없을 때만 움직임)
            finally:
                self.ctrl.on_segment = None
        sec += float(r.get('duration_s') or 0)
        if tm:                                                   # 실제로 걸린 시간 나눔: 계획(IK) · 보내기 · 전체. 계획 시간 duration_s 와 비교
            rec.update(plan_s=round(tm['plan_s'], 2), run_s=round(tm['run_s'], 2), wall_s=round(time.perf_counter() - w0, 2))
        if r.get('tilt_deg'):
            rec['tilt_deg'] = r['tilt_deg']                      # 펜을 기울인 작업 (이 구간은 잔차 보정 정확도 확인 안 됨)
        rec.update(ok=bool(r.get('ok')), strokes=len(strokes), draw_mm=float(r.get('draw_mm') or 0),
                   duration_s=round(sec, 2), moved=bool(r.get('moved')), error=r.get('error'))
        self.history.append(rec)
        return RobotResult(t.id, rec['ok'], round(sec, 2), r.get('error') or '')

    def dab(self, points):
        """점들을 하나씩: 떠서 맞추고, 닿을 때까지 내려가 찍고, 든다. 하나라도 안 닿으면 ok=False"""
        c, reached, sec, error = self.ctrl, [], 0.0, None
        progress = getattr(self, 'progress', None)                # 점 하나 끝날 때마다 알림 (대시보드가 라벨을 하나씩 지움)
        for pt in points:
            cmd = pt
            if c.correct:
                cmd = c.correct([pt], c.cfg.draw_speed)[0][:2]   # 3점 맞추기·잔차 보정한 보낼 자리
            touch = []
            read = c.contact

            def seen():
                v = read()
                if v and not touch and c.hover_pos:
                    touch.append(c.hover_pos())
                return v
            c.contact = seen
            try:
                r = c.tap(float(cmd[0]), float(cmd[1]), 'dab', target=pt, home=False, probe_from=sys.modules[type(c).__module__].DAB_PROBE_FROM_MM)
            finally:
                c.contact = read
            sec += float(r.get('duration_s') or 0)
            reached.append(dict(target=[round(float(v), 1) for v in pt],
                                pen=touch and touch[0] and [round(float(v), 1) for v in touch[0]] or None,
                                contact_mm=r.get('contact_mm'), ok=bool(r.get('ok'))))
            error = error or r.get('error')
            if progress and r.get('ok'):
                progress(len(reached))
            if c.halted:
                break
        return dict(ok=error is None, action='dab', moved=bool(reached), duration_s=round(sec, 2), draw_mm=0.0,
                    error=error, reached=reached)

    def close(self):
        if self.backend_name == 'real':
            if not self.parked and not self.failed:
                self.park()                                      # 정상 종료: 힘이 풀리기 전에 기본 자세로
            try:
                self.ctrl.backend.disconnect()
            except Exception as e:  # noqa: BLE001 — 끊기 실패는 기록만
                self.log(f'[robot] 연결 해제 실패: {e}')


class TabletMirror:
    """팔 없이(stub·sim) 돌릴 때 컨트롤 노드의 공구 선택·획을 태블릿 화면에 그려 보인다.

    시뮬레이터 서버(frontend/dev_simulator/server/sim_server.py)의 /api/robot/pen 에 펜 값(src='supervisor')을 보내면
    frontend 태블릿 화면이 pen_hid.py 값과 똑같이 처리한다. 실물 팔은 펜이 화면에 직접 닿으므로 쓰지 않는다.
    """

    def __init__(self, arm, url='http://localhost:8770', speed=100.0, log=print):
        self.arm, self.url, self.speed, self.log = arm, url.rstrip('/'), float(speed), log
        self.rack, self.slot, self.seq, self.dead = rack_table(), None, 0, False

    def _send(self, pts, down):
        """pts(mm)를 50 ms 마다 묶어 보낸다. 서버가 없으면 한 번 알리고 그만둔다(작업은 계속)."""
        for i in range(0, len(pts), 5):
            if self.dead:
                return
            trail = []
            for x, y in pts[i:i + 5]:
                self.seq += 1
                trail.append([self.seq, round(x, 2), round(y, 2), 0.6 if down else 0.0, 0, 0])
            body = dict(src='supervisor', state='down' if down else 'hover', seq=self.seq, trail=trail,
                        bx=trail[-1][1], by=trail[-1][2], p=trail[-1][3])
            try:
                urllib.request.urlopen(urllib.request.Request(
                    self.url + '/api/robot/pen', json.dumps(body).encode(), {'Content-Type': 'application/json'}), timeout=2).close()
            except OSError as e:
                self.dead = True
                self.log(f'[tablet] 태블릿 서버 {self.url} 에 못 보냄: {e}')
                return
            time.sleep(0.05)

    def stroke(self, pts):
        """획 하나: 5묶음(50 ms)마다 speed mm/s 로 나아가게 점을 채우고, 끝에서 펜을 뗀다."""
        step = self.speed * 0.01                                  # 한 점 = 10 ms
        dense = [pts[0]]
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            k = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / step))
            dense += [(x0 + (x1 - x0) * j / k, y0 + (y1 - y0) * j / k) for j in range(1, k + 1)]
        if len(dense) == 1:
            dense *= 10                                           # 콕 누르기 = 0.1초
        self._send(dense[:1], False)
        self._send(dense, True)
        self._send(dense[-1:], False)

    def execute(self, planned, on_state=None):
        slot = self.rack.get(planned.task.tool)
        if slot:
            n, (x0, y0, x1, y1) = slot
            if self.slot != n:
                self.stroke([((x0 + x1) / 2, (y0 + y1) / 2)])
                self.slot = n
            for s in arm_strokes(planned.waypoints, getattr(self.arm, 'mirror', False), getattr(self.arm, 'quadrant', 'full')):
                self.stroke(s)
        return self.arm.execute(planned, on_state)

    def close(self):
        if hasattr(self.arm, 'close'):
            self.arm.close()


class ControlNode:
    def __init__(self, arm=None, on_state=None):
        self.arm = arm or StubArm()
        self.on_state = on_state

    def __call__(self, planned):
        planned.task.attempts += 1
        return self.arm.execute(planned, self.on_state)
