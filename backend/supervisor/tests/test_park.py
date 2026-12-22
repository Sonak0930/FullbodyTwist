"""정지하면 펜을 들고 기본 자세로 돌아간 뒤 끝나는지 (가상 팔).

    python -m backend.supervisor.tests.test_park
"""
import json
from types import SimpleNamespace

import numpy as np

from ..nodes.control import SO101Arm, CALIB_DATA
from ..schema import PlannedTask, Task


def make(stop_at, again_at=None):
    """stop_at 번째 관절 명령에서 정지. again_at = 복귀 시작 뒤 몇 번째 명령에서 또 정지"""
    arm = SO101Arm('sim', log=lambda *_: None)                # control/robot 을 import 길에 넣음
    from so101_control.frames import Tablet
    c = arm.ctrl
    pose = CALIB_DATA / "tablet_pose.json"
    if pose.exists():                                         # 이 PC 의 실측 태블릿 기울기·높이로
        p = json.loads(pose.read_text(encoding='utf-8'))
        c.tablet = Tablet(**{k: p[k] for k in ('tilt', 'dist', 'side', 'z', 'pen') if k in p})
    seen, n = [], [0]

    def stop():
        n[0] += 1
        return '정지' if n[0] == stop_at else None
    c.interrupt = stop

    def guard():
        k = [0]

        def check():
            k[0] += 1
            return '또 정지' if k[0] == again_at else None
        return check
    arm.park_guard = guard
    send = c.backend.send_joints

    def rec(q, t):
        seen.append((arm.parked, np.asarray(q)[:5].copy()))
        return send(q, t)
    c.backend.send_joints = rec
    return arm, seen


def run(arm):
    way = [(0.3, 0.5, False), (0.3, 0.5, True), (0.6, 0.5, True), (0.6, 0.5, False)]
    return arm.execute(PlannedTask(Task(0, 'B3_bead', 'grind_bead', 'disc_grinder', 'line', []), way))


def main():
    arm, seen = make(10 ** 9)
    from so101_control.kinematics import HOME
    assert run(arm).ok and not arm.parked
    total, tab, fk = len(seen), arm.ctrl.tablet, arm.ctrl.arm.fk_mm
    pressed = 0
    for k in np.linspace(5, total - 3, 14).astype(int):      # 이동·내리기·긋기·들기 곳곳에서 정지
        arm, seen = make(int(k))
        r = run(arm)
        assert not r.ok and arm.ctrl.halted == '정지' and arm.parked
        back = [np.array(tab.robot_to_work(fk(q)[0])) for p, q in seen if p]
        assert np.abs(arm.ctrl.q[:5] - HOME).max() < 0.02, '기본 자세로 안 돌아옴'
        assert min(b[2] for b in back) >= min(back[0][2], 70) - 0.5, '복귀하며 더 내려감'   # 기본 자세 높이 약 75 mm
        low = [b for b in back if b[2] < back[0][2] + 5]     # 처음 5 mm 는 옆으로 끌지 않음
        if back[0][2] < 2:
            pressed += 1
            assert max(np.hypot(*(b[:2] - back[0][:2])) for b in low) < 1.5, '펜을 끌며 들어 올림'
    assert pressed >= 2, '누른 채 정지한 경우를 못 시험함'

    arm, seen = make(int(total * 0.7), again_at=20)
    arm.ctrl.backend.keep_torque = False
    run(arm)
    assert arm.ctrl.backend.keep_torque and sum(p for p, _ in seen) == 19, '두 번째 정지에서 안 멈춤'
    print(f'정지 복귀 통과 (누른 채 정지 {pressed}번 포함) · 복귀 중 재정지 통과')


if __name__ == '__main__':
    main()
