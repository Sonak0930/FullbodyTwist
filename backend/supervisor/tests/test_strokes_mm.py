"""paths.json strokes_mm(대시보드 경로) = 팔이 긋는 획 (같은 work_strokes 결과). 좌현은 좌우 반전."""
from backend.supervisor.nodes.control import AREA, is_mirrored, to_screen, work_box, work_strokes

WPS = [(0.9, 0.5, False), (0.9, 0.5, True), (1.0, 0.5, True), (1.0, 0.5, False), (0.1, 0.2, True)]


def test_mirror_and_split():
    assert is_mirrored('P-c24-r03') and not is_mirrored('S-c76-r07')
    plain, mir = work_strokes(WPS), work_strokes(WPS, True)
    assert [len(s) for s in plain] == [2, 1]                       # 선 1획 + 점 1개
    assert plain[0][0] == (270.0, 100.0) and mir[0][0] == (30.0, 100.0)
    assert [[y for _, y in s] for s in plain] == [[y for _, y in s] for s in mir]


def test_screen_is_only_area_scaling():
    x0, y0, w, h = AREA
    (sx, sy), = to_screen([[(0.0, 0.0)]])[0]
    assert (sx, sy) == (x0, y0)
    (sx, sy), = to_screen([[(300.0, 200.0)]])[0]
    assert (round(sx, 6), round(sy, 6)) == (x0 + w, y0 + h)


def test_line_progress_per_stroke():
    """선 작업도 획 하나 끝날 때마다 progress(끝난 획 수): 대시보드가 strokes_mm 앞에서 그만큼 지운다"""
    from backend.supervisor.nodes.control import SO101Arm
    from backend.supervisor.schema import PlannedTask, Task
    arm = SO101Arm('sim')
    seen = []
    arm.progress = seen.append
    wps = [(0.4, 0.4, True), (0.5, 0.4, True), (0.5, 0.4, False), (0.4, 0.5, True), (0.5, 0.5, True)]
    t = Task(id=0, stage='B5_primer_rust', action='brush_prep', tool='power_brush', path_type='line', targets=[])
    r = arm.execute(PlannedTask(t, wps))
    assert r.ok, r
    assert seen == [1, 2], seen
    assert arm.ctrl.on_segment is None


def test_box_mm_matches_strokes():
    """라벨 상자(box_mm)와 경로(strokes_mm)는 같은 좌표·같은 반전: 상자 가운데를 지나는 획은 상자 안에 있어야 한다"""
    box = (0.9, 0.5, 0.1, 0.2)                                     # 오른쪽 끝 결함
    for mirror in (False, True):
        x0, y0, x1, y1 = work_box(box, mirror)
        (sx, sy), = work_strokes([(0.9, 0.5, True)], mirror)[0]
        assert x0 <= sx <= x1 and y0 <= sy <= y1, (mirror, (x0, y0, x1, y1), (sx, sy))
    assert work_box(box, True) == [0.0 + 15.0, 80.0, 45.0, 120.0]  # 좌현: 300 - 285 .. 300 - 255


if __name__ == "__main__":       # python -m 으로 돌리면 아무것도 안 하고 통과하던 것: test_ 함수를 모두 부른다
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("획 mm 통과")
