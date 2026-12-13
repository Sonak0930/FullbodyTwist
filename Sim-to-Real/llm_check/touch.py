"""선 하나 긋기 전에 시작점에서 실제로 닿는 높이를 재서 그 선의 높이(곡면 상수항)를 맞춤.
전역 높이 곡면은 잴 때마다 1~2 mm 흔들리고 가장자리에서 5 mm 넘게 틀려서 (꼬리·안 닿음의 원인), 선마다 시작점에서 보정함.

    dz = touch.probe(ctrl, pen, bx, by)         # 시작점 위에서 천천히 내려 닿는 높이 (지금 곡면 대비 mm)
    ctrl.tablet = touch.shifted(base_tablet, dz)  # 이 선만 그 높이로
"""
import time
from dataclasses import replace

from press_check import move
from so101_control.controller import Plan


def probe(ctrl, pen, bx, by, top=14.0, bottom=-8.0, step=0.5, wait=0.12, speed=6.0):
    """(bx, by) 에서 지금 곡면 기준 top → bottom 으로 step 씩 내려 필압이 처음 생기는 높이. 못 찾으면 None. 끝나면 위로 올림"""
    fly = ctrl.cfg.lift_mm + 12.0
    pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, fly, ctrl.q), ctrl.t)); ctrl.execute(pl)
    move(ctrl, [(bx, by, fly), (bx, by, top)], 20.0)
    h, found = top, None
    while h >= bottom:
        if ctrl.halted:
            raise SystemExit(f"정지: {ctrl.halted}")
        time.sleep(wait)
        r = pen.read() or {}
        if r.get("state") == "down" and r.get("p", 0) > 0:
            found = h
            break
        move(ctrl, [(bx, by, h), (bx, by, h - step)], speed)
        h -= step
    move(ctrl, [(bx, by, h), (bx, by, fly)], 20.0)
    return found


def shifted(tablet, dz):
    """곡면 높이를 dz 만큼 올린 태블릿 (dz=None 이면 그대로)"""
    if dz is None:
        return tablet
    z = list(tablet.z) if len(tablet.z) else [0.0] * 5
    z[0] += dz
    return replace(tablet, z=tuple(z))
