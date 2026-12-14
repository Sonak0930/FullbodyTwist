"""로봇암 제어 노드 (Control): 작업 경로 설정 노드(planning.py)가 짠 경로를 로봇 동작으로 바꿔 실행한다.

경로는 여기서 새로 짜지 않는다. 하는 일은 좌표 변환 → 획 나누기 → 공구 교체 → 실행뿐이다.

  waypoints [(x, y, tool_on), ...]  이미지 정규화 좌표 (0~1)
    ① x × 300, y × 200 → 태블릿 작업 영역 mm (헤드 카메라 화면을 1:10으로 깐 영역, 외판 3.0 × 2.0 m)
    ② tool_on=True 로 이어진 점들 = 획 하나 (공구를 누르고 긋기), tool_on=False = 공구를 든 이동
    ③ 단계 공구 → SO-101 목업 툴 칸 (select_tool: 태블릿 화면의 툴 칸을 펜으로 눌러 교체)
    ④ so101_control.ArmController.draw(획들) → IK → 관절 궤적 → 백엔드 실행

팔: StubArm(기록만) | SO101Arm(backend='sim' 가상 팔 / 'real' 실물 SO-101, LeRobot)
제어 코드는 팀원의 Sim-to-Real/so101_control 을 그대로 쓴다.
"""
import json
import queue
import sys
import threading
import time
from pathlib import Path

from ..backend_link import now_iso
from ..schema import RobotResult

SIM_TO_REAL = Path(__file__).resolve().parents[2] / 'Sim-to-Real'
WORK_MM = (300.0, 200.0)          # 태블릿 작업 영역 (so101_control ControlConfig.work_w, work_h)

# 우리 공구 → SO-101 목업 툴 칸 (so101_control.weld_tools.TOOLS). None = 목업에 해당 툴 없음 → 실행 생략
TOOL_MAP = {
    'chipping_hammer': 'needle_scaler',   # 슬래그 치핑 (흐름도는 치핑 해머, 목업은 니들 스케일러)
    'scraper_grinder': 'scraper',         # 스패터 긁기
    'disc_grinder': 'disc_grinder',       # 비드 연삭
    'power_brush': 'disc_grinder',        # 목업에 파워 브러시 칸 없음 → 디스크 그라인더로 대신
    'disc_sander': 'disc_grinder',        # 목업에 디스크 샌더 칸 없음 → 디스크 그라인더로 대신
    'blast_nozzle': None,                 # 블라스팅은 SO-101 목업 범위 밖
    'vacuum_nozzle': None,                # ② 청소·③ 도장·④ 터치업 공구도 아직 목업 칸이 없음 → 실행 생략
    'water_jet': None,
    'solvent_wiper': None,
    'stripe_brush': None,
    'airless_spray': None,
    'touch_up_brush': None,
}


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
        from so101_control.weld_tools import WeldArmTools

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
        self.tools = WeldArmTools(self.ctrl, start_tool=None)   # 툴 교체(select_tool)만 빌려 쓴다
        self.history = []                                       # 작업별 실행 결과 (result.json 기록용)
        self.link = None                                        # 백엔드 보내기 (backend_link.BackendLink). attach_link 로 붙인다
        self._q = queue.Queue(maxsize=50)                       # 로봇 상태 보낼 줄 (가득 차면 오래된 것부터 버림)
        self._last_push = 0.0
        if backend == 'real':
            self._hook_state_push(be)

    # ---- 로봇 상태(robot_state) 백엔드로 보내기 (실물 로봇일 때만) ----------------
    # 움직이는 동안은 이 프로그램이 USB 를 쥐고 있어서, 다른 프로그램(robot_link)은 각도를 못 읽는다.
    # 그래서 팔에 목표 각도를 보낼 때마다(최대 0.1초에 한 번) 실제 각도를 같이 읽어 /ingest/robot_state 로 보낸다.
    PUSH_SEC = 0.1

    def attach_link(self, link):
        """슈퍼바이저가 백엔드 링크를 붙여 준다. 링크가 없거나 NullLink 면 아무것도 안 보낸다."""
        self.link = link

    def _hook_state_push(self, be):
        orig = be.send_joints

        def send_joints(q, t):
            orig(q, t)
            self._maybe_push(be, q)

        be.send_joints = send_joints
        threading.Thread(target=self._push_loop, daemon=True, name='robot-state-push').start()

    def _maybe_push(self, be, goal):
        link = self.link
        if link is None or getattr(link, 'run_id', None) is None:
            return
        now = time.monotonic()
        if now - self._last_push < self.PUSH_SEC:
            return
        self._last_push = now
        try:                                                    # 읽기 실패가 로봇 제어를 멈추면 안 된다
            actual = [float(v) for v in be.read_joints()]
            goal = [float(v) for v in goal]
        except Exception:  # noqa: BLE001
            return
        item = dict(run_id=link.run_id, actual_joint=actual, goal_joint=goal, moving=True, link_status='connected', t=now_iso())
        try:
            self._q.put_nowait(item)
        except queue.Full:                                      # 백엔드가 느리면 오래된 것부터 버린다
            try:
                self._q.get_nowait()
                self._q.put_nowait(item)
            except (queue.Empty, queue.Full):
                pass

    def _push_loop(self):
        """별도 스레드: 보내기가 느려도(최대 2초 기다림) 로봇 제어는 안 기다린다."""
        while True:
            item = self._q.get()
            try:
                if self.link is not None:
                    self.link.post('robot_state', item)
            except Exception:  # noqa: BLE001 — 보내기 실패는 무시
                pass

    def execute(self, planned, on_state=None):
        t, tool = planned.task, TOOL_MAP.get(planned.task.tool)
        rec = dict(task=t.id, stage=t.stage, tool=t.tool, arm_tool=tool)
        if tool is None:
            rec.update(ok=True, skipped=True, note=f'{t.tool}: SO-101 목업에 해당 툴 없음 → 실행 생략')
            self.history.append(rec)
            return RobotResult(t.id, True, 0.0, rec['note'])
        strokes = to_strokes(planned.waypoints)
        sec = 0.0
        if self.tools.tool != tool:                              # 단계가 바뀌면 공구 교체
            r = self.tools.call('select_tool', {'tool': tool})
            sec += float(r.get('duration_s') or 0)
            if not r.get('ok'):
                rec.update(ok=False, error=f"공구 교체 실패: {r.get('error')}")
                self.history.append(rec)
                return RobotResult(t.id, False, round(sec, 2), rec['error'])
        if on_state:
            on_state(dict(task_id=t.id, strokes=len(strokes), tool=tool))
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
