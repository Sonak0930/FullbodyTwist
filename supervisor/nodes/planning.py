"""작업 경로 설정 노드: 작업의 path_type에 맞춰 경로점을 만든다.

경로점은 (x, y, tool_on). 좌표는 이미지 정규화 좌표이며, 깊이·카메라-로봇 보정이 생기면
여기서 로봇 좌표로 바꾼다. tool_on=False 구간은 공구를 띄운 이동이다.

  area_repeat  면형 반복   박스를 지그재그로 덮고, 방향을 바꿔 passes번 반복 (슬래그, 평판부 녹)
  point_local  점형 국소   점마다 공구를 내려 작은 원을 그림, 점 사이 순서는 최근접 순회 (스패터)
  line_follow  선형 추종   박스의 긴 축(용접선 방향)을 따라 왕복 (비드, 열영향부 프라이머·녹)
  area_raster  면형 래스터 작업 영역 전체를 일정 간격으로 덮음 (블라스팅)

같은 단계 안의 작업 순서도 여기서 정한다: 현재 위치에서 가장 가까운 작업부터.
"""
import math

from ..schema import PlannedTask

DEFAULTS = dict(
    repeat_step=0.25,     # area_repeat: 박스 높이 대비 줄 간격
    repeat_passes=2,
    margin=0.1,           # 박스 바깥 여유(비율)
    spot_radius=0.006,    # point_local: 원 반경(정규화)
    spot_pts=8,
    line_passes=2,        # line_follow: 왕복 횟수
    raster_step=0.05,     # area_raster: 줄 간격(정규화)
    workspace=(0.0, 0.0, 1.0, 1.0),   # area_raster 영역 x0, y0, x1, y1
)


def _zigzag(x0, y0, x1, y1, n, vertical=False):
    pts = []
    for i in range(n + 1):
        if vertical:
            x = x0 + (x1 - x0) * i / n
            pts += [(x, y0), (x, y1)] if i % 2 == 0 else [(x, y1), (x, y0)]
        else:
            y = y0 + (y1 - y0) * i / n
            pts += [(x0, y), (x1, y)] if i % 2 == 0 else [(x1, y), (x0, y)]
    return pts


def _bounds(box, margin):
    cx, cy, w, h = box
    w, h = w * (1 + margin), h * (1 + margin)
    return max(0, cx - w / 2), max(0, cy - h / 2), min(1, cx + w / 2), min(1, cy + h / 2)


def area_repeat(box, c):
    x0, y0, x1, y1 = _bounds(box, c['margin'])
    n = max(1, round(1 / c['repeat_step']))
    pts = []
    for p in range(c['repeat_passes']):          # 짝수 회차 가로, 홀수 회차 세로
        pts += _zigzag(x0, y0, x1, y1, n, vertical=bool(p % 2))
    return pts


def point_local(center, c):
    r, k = c['spot_radius'], c['spot_pts']
    return [(center[0] + r * math.cos(2 * math.pi * i / k), center[1] + r * math.sin(2 * math.pi * i / k)) for i in range(k + 1)]


def line_follow(box, c):
    cx, cy, w, h = box
    m = 1 + c['margin']
    if w >= h:   # 가로로 긴 비드
        a, b = (max(0, cx - w * m / 2), cy), (min(1, cx + w * m / 2), cy)
    else:
        a, b = (cx, max(0, cy - h * m / 2)), (cx, min(1, cy + h * m / 2))
    pts = []
    for i in range(c['line_passes']):
        pts += [a, b] if i % 2 == 0 else [b, a]
    return pts


def area_raster(c):
    x0, y0, x1, y1 = c['workspace']
    return _zigzag(x0, y0, x1, y1, max(1, round((y1 - y0) / c['raster_step'])))


def _nn_order(items, key, start):
    """최근접 순회 순서."""
    left, pos, out = list(items), start, []
    while left:
        it = min(left, key=lambda t: (key(t)[0] - pos[0]) ** 2 + (key(t)[1] - pos[1]) ** 2)
        left.remove(it)
        out.append(it)
        pos = key(it)
    return out


def _length(wps):
    return sum(math.dist(a[:2], b[:2]) for a, b in zip(wps, wps[1:]))


class PlanningNode:
    def __init__(self, start=(0.5, 0.5), **cfg):
        self.pos = start
        self.c = {**DEFAULTS, **cfg}

    def plan_task(self, t):
        c = self.c
        if t.path_type == 'area_repeat':
            work = [area_repeat(d.box, c) for d in t.targets]
        elif t.path_type == 'line_follow':
            work = [line_follow(d.box, c) for d in t.targets]
        elif t.path_type == 'point_local':
            centers = _nn_order([d.box[:2] for d in t.targets], lambda p: p, self.pos)
            work = [point_local(p, c) for p in centers]
        elif t.path_type == 'area_raster':
            work = [area_raster(c)]
        else:
            raise ValueError(t.path_type)
        wps = []
        for seg in work:           # 구간 사이 이동은 공구를 띄운다
            if not seg:
                continue
            wps.append((round(seg[0][0], 4), round(seg[0][1], 4), False))
            wps += [(round(x, 4), round(y, 4), True) for x, y in seg]
        if wps:
            self.pos = wps[-1][:2]
        return PlannedTask(t, wps, round(_length(wps), 4))

    def __call__(self, tasks):
        """한 단계의 작업들을 최근접 순서로 정렬해 경로를 만든다."""
        def center(t):
            return t.targets[0].box[:2] if t.targets else (0.0, 0.0)
        return [self.plan_task(t) for t in _nn_order(tasks, center, self.pos)]
