"""실물 SO-101 연결: 예전 real_run.py (archive/llm_graph) 와 같은 드라이버·보정·정지를 수퍼바이저 컨트롤 노드에 붙인다.

real_run.py 가 실물에서 켜는 것 (하나라도 빠지면 정확도가 '보정 없음' 수준(약 1.2 mm)으로 떨어지거나 선이 끊김):
  ① 서보 드라이버 sts (robot_link.StsBackend: 추종 오차 적분 보정 STS_KI, 처짐 보정 sag.json). LeRobotBackend 아님
  ② tablet_pose.json 의 높이 격자(z)·실측 펜 방향(pen)·누름 깊이(press_mm)
  ③ 잔차 모델을 배운 접근 조건 (15 mm 앞에서 1 mm 높이로 수평 접근: lead_mm 15, land_h 1.0)
  ④ 3점 맞추기(reg.json) + 잔차 모델(residual_p20.json) → 모든 획(ctrl.correct), 공구 칸 누르기(ctrl.aim)
  ⑤ 시뮬레이터 서버(8770) 비상 정지·정지 요청, 윈도우 F4 → 다음 관절 명령(20 ms 안)에서 정지 → 펜 들고 기본 자세로 → 힘 풀기
     (복귀 중 다시 누르면 그 자리에서 힘을 유지한 채 멈춤. SO101Arm.park)

보정 파일이 없거나 꺼져 있으면 실행을 거부한다 (모르고 보정 없이 실물을 돌리지 않게). 일부러 끌 때만 residual='none'.
robot_link·residual 이 sag.json·tablet_pose.json 을 작업 폴더 기준으로 읽기 때문에, 연결하는 동안만 보정 데이터 폴더(control/calib_data)로 옮겨 간다.
"""
import json
import os
import sys
from contextlib import contextmanager
from pathlib import Path

CALIB = Path(__file__).resolve().parent / 'calib_data'   # 보정 파일 (joint_map · tablet_pose · reg · residual_* · sag)
ROBOT = Path(__file__).resolve().parent / 'robot'   # 로봇 구동 코드 (control 노드 안). 보정 파일은 SIM_TO_REAL 에
DEFAULT_RESIDUAL = 'residual_p20.json'          # real_run.py --residual 기본값과 같게
DEFAULT_SIM_URL = 'http://localhost:8770'


@contextmanager
def _in_sim_to_real():
    old = os.getcwd()
    os.chdir(CALIB)
    try:
        yield
    finally:
        os.chdir(old)


def connect_real(cfg, port, joint_map=None, tablet_pose=None, residual=DEFAULT_RESIDUAL,
                 sim_url=DEFAULT_SIM_URL, driver='sts', robot_id='so101_pen', log=print):
    """실물 팔 연결. 돌려주는 것: (backend, Tablet, attach). ArmController 를 만든 뒤 attach(ctrl) 로 보정·정지를 꽂는다.
    cfg(ControlConfig)의 press_mm·lead_mm·land_h 는 여기서 실물 값으로 바꾼다."""
    if not port:
        raise ValueError("실물 팔은 port 가 필요해요 (예: --port COM5)")
    for p in (ROBOT,):
        if str(p) not in sys.path:
            sys.path.insert(0, str(p))

    with _in_sim_to_real():
        import robot_drive as rl                                    # SimLink · make_real_backend · LinkedBackend (robot/)
        from so101_control.backends import JointMap
        from so101_control.frames import Tablet

        jm = Path(joint_map or CALIB / 'joint_map.json')
        tp = Path(tablet_pose or CALIB / 'tablet_pose.json')
        if not tp.exists():
            raise RuntimeError(f'{tp} 없음: 태블릿 위치·높이 격자를 모름. control/calibration/calibrate.py 먼저')
        p = json.loads(tp.read_text(encoding='utf-8'))
        extra = {k: p[k] for k in ('z', 'pen') if k in p}             # 높이 격자·실측 펜 방향 (빠지면 높이 최대 3.5 mm 어긋남)
        tablet = Tablet(tilt=p.get('tilt', 0.0), dist=p.get('dist', 1.0), side=p.get('side', 0.0), **extra)
        pm = os.environ.get('PRESS_MM') or p.get('press_mm')
        if pm is not None:
            cfg.press_mm = float(pm)
        cfg.lead_mm, cfg.land_h = 15.0, float(os.environ.get('LAND_H', '1.0'))

        reg = model = None
        if residual != 'none':
            import register_apply as register3                  # 3점 맞추기 적용 쪽 (robot/)
            import residual_apply as res   # 적용 쪽만 (배우는 코드 residual.py 는 안 불러옴)
            reg = register3.load(str(CALIB / 'reg.json'))
            model = res.load(str(CALIB / residual))
            missing = [name for name, ok in (('reg.json', reg), (residual, model and model.get('on'))) if not ok]
            if missing:
                raise RuntimeError(f"실물 보정 파일이 없거나 꺼져 있음: {', '.join(missing)}. "
                                   "보정 없이 실물을 돌리지 않아요 (일부러 끄려면 --residual none)")
            res._arm()                  # 잔차 입력(관절 방향 부호)용 태블릿 자세를 지금(보정 데이터 폴더) 읽어 캐시
        else:
            log('[robot] --residual none: 3점 맞추기·잔차 보정 없이 실물 실행 (정확도 약 1.2 mm 수준)')

        link = rl.SimLink(sim_url, who='supervisor').start()          # 서버가 잡은 서보 포트를 놓게 하고, 비상 정지·F4 받기
        be = rl.make_real_backend(port, robot_id, JointMap.load(str(jm)) if jm.exists() else None, driver)
        if not jm.exists():
            log(f'[robot] {jm.name} 없음: 기본 관절 부호·0점 사용 (hw_check.py·calibrate.py 먼저 권장)')
        be.connect()
        from robot_drive import LinkedBackend                 # 보내는 관절 명령마다 실제 각도를 서버(8770)에 알림 → 대시보드 3D 팔이 따라감
        be = LinkedBackend(be, link)
        if driver == 'sts' and getattr(be, 'sag', None) is None:
            log('[robot] sag.json 없음: 처짐 보정 꺼짐')

    def attach(ctrl):
        if model:
            ctrl.correct = lambda s, v: res.correct_stroke(s, model, reg, speed=v)
        if reg:
            ctrl.aim = lambda q: tuple(float(v) for v in register3.aim(reg, q))
        ctrl.interrupt = link.take_stop

        def park_guard():
            """정지 뒤 복귀하는 동안 쓸 interrupt: F4 를 뗐다 다시 누르거나 비상 정지가 새로 오면 그 자리에 선다"""
            if link.estop_msg.startswith('F4'):
                link.estop, link.estop_msg = False, ''          # 첫 F4 는 복귀로 처리함. 손을 떼기 전에는 아래에서 무시
            first, up = link.estop, [os.name != 'nt']
            key = None
            if os.name == 'nt':
                import ctypes
                key = ctypes.windll.user32.GetAsyncKeyState

            def check():
                down = bool(key and key(0x73) & 0x8000)
                if not up[0]:
                    up[0] = not down
                    if link.estop_msg.startswith('F4'):         # 누르고 있는 동안 F4 감시가 다시 세운 표시
                        link.estop, link.estop_msg = first, ''
                    return None
                if down or (link.estop and not first):
                    return link.estop_msg or 'F4 다시 누름'
                return None
            return check
        ctrl.park_guard = park_guard
        from so101_control.controller import pen_contact, pen_position
        ctrl.contact = pen_contact(sim_url)                   # 공구 칸은 펜이 닿을 때까지 내려가 누름
        ctrl.hover_pos = pen_position(sim_url)
        if os.environ.get('BUTTON_MAP', '1') != '0':           # 공구 칸: 저장된 누름 자세가 있으면 바로 누름 (BUTTON_MAP=0 이면 늘 느린 찾기)
            from so101_control import button_map
            ctrl.button_map = button_map.load()
            log(f"[robot] 버튼 지도: {len(ctrl.button_map)}칸 저장됨" + ("" if ctrl.button_map else " → 칸마다 느린 찾기 (calibration/button_map_record.py 로 재기)"))
        log(f"[robot] 실물 보정: 드라이버 {driver} · 높이 격자 {'있음' if 'z' in extra else '없음'} · 누름 {cfg.press_mm} mm · "
            f"reg.json {'켬' if reg else '끔'} · 잔차 {residual if model else '끔'} · 정지(서버/F4) 켬")

    return be, tablet, attach
