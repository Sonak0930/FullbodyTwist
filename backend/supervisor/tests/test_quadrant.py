"""작업 구역(q1~q4): 팔 좌표가 태블릿 경로 표시(TabletApp X/Y)와 같은 자리인지, 탐지가 구역 안만 남는지.

    python -m backend.supervisor.tests.test_quadrant
"""
from ..nodes.control.node import AREA, QUADRANTS, arm_strokes, quadrant_region, work_cell_id, work_strokes, zoom_strokes
from ..schema import Detection


def main():
    wp = [(0.9229, 0.84488, True), (0.2, 0.9, True), (0.5, 0.2, True)]   # 좌현 칸: 화면 x = 300 - 0.9229×300 = 23.1
    full = work_strokes(wp, mirror=True)
    ox, oy, w, h = QUADRANTS['q3']
    # 태블릿은 그림 좌표 (x, y) 를 화면 (x-ox)/w, (y-oy)/h 비율 자리에 그린다. 팔도 같은 비율 자리 (AREA 안) 여야 한다
    pen = arm_strokes(wp, mirror=True, quadrant='q3')
    x, y = full[0][0]
    first = (AREA[0] + (x - ox) / w * AREA[2], AREA[1] + (y - oy) / h * AREA[3])
    assert all(abs(a - b) < 1e-6 for a, b in zip(pen[0][0], first)), (pen, first)
    assert len(pen[0]) == 2 and abs(pen[0][1][0] - (AREA[0] + AREA[2])) < 1e-6, pen   # 구역 경계(화면 오른쪽 끝)까지 선으로 남음
    # 구역 밖 부분(오른쪽 반)은 빠지고, 경계를 지나는 선분은 경계에서 잘려 선으로 남는다
    z = zoom_strokes([[(10, 150), (200, 150), (20, 160)]], 'q3')
    assert len(z) == 2 and z[0] == [(20.0, 100.0), (300.0, 100.0)], z
    assert abs(z[1][0][0] - 300) < 1e-6 and abs(z[1][0][1] - (150 + 50 / 180 * 10 - 100) * 2) < 1e-6 and z[1][1] == (40.0, 120.0), z
    assert zoom_strokes([[(10, 50)], [(10, 150)]], 'q3') == [[(20.0, 100.0)]]
    assert arm_strokes(wp, True, 'full') == arm_strokes(wp, True)
    # 탐지 구역: 좌현 q3(화면 왼쪽 아래) = 사진 오른쪽 아래
    r = quadrant_region('q3', mirror=True)
    assert r == (0.5, 0.5, 1.0, 1.0), r
    assert quadrant_region('q3', mirror=False) == (0.0, 0.5, 0.5, 1.0) and quadrant_region('full') is None
    from ..nodes.detection import DetectionNode
    det = DetectionNode('labels')
    det._detect = lambda *a, **k: [Detection(0, 'slag', 1, (0.9, 0.8, .01, .01)), Detection(1, 'slag', 1, (0.2, 0.8, .01, .01))]
    det.region = r
    assert [d.id for d in det(None)] == [0]
    # 기록에 남는 작업 단위 이름 = 대시보드 VESSEL LOCATOR 이름 (R2. 웹 workCellId 와 같은지는 frontend/twins.check.ts 가 더 넓게 비교)
    assert work_cell_id('P-c25-r03', 'q3') == 'P-U051-07' and work_cell_id('S-c25-r03', 'q4') == 'S-U051-07'
    assert work_cell_id('P-c25-r03', 'q1') == 'P-U051-06' and work_cell_id('P-c25-r03', 'full') == 'P-c25-r03'
    print('작업 구역 통과: 팔 좌표 = 태블릿 경로 자리 · 구역 밖 점 제외 · 좌현 반전 · 탐지 구역 필터 · 작업 단위 이름')


if __name__ == '__main__':
    main()
