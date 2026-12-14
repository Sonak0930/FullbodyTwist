"""작업 경로 설정 노드: 작업의 path_type(점 / 선 / 면)에 맞춰 경로점을 만든다.

경로점은 (x, y, tool_on). 좌표는 이미지 정규화 좌표(0~1)로 내보내지만, 모양과 간격은 태블릿 작업 영역
mm(300 × 200, 외판 1:10) 기준으로 계산한다 (가로·세로 1의 길이가 달라 원·간격이 찌그러지지 않게).
tool_on=True로 이어진 점들 = 획 하나(공구를 누른 채 긋기), tool_on=False = 공구를 든 이동.

  point  점  스패터                       점마다 공구를 콕 눌렀다 떼기를 2번 (점 사이는 가까운 순)
  line   선  용접선 근처 프라이머·녹         상자 긴 축 가운데 선을 같은 방향으로 2번 긋기 (끝에서 들고 처음으로 돌아가 다시)
  area   면  슬래그, 비드, 평판부 녹, 블라스팅,  상자를 ㄹ자 지그재그로 한 번 덮기. 줄은 상자의 긴 축 방향,
           분진 제거·세척·유분·스프레이·터치업  줄 간격 = 공구 폭 × (1 − 겹침). 대상이 없는 작업(블라스팅·분진·세척·스프레이)은
                                          작업 영역 전체를 상자 하나로 본다. 줄은 위에서 아래로 쌓인다 (분진 제거: 상부→하부)
  (line은 스트라이프 코팅도 씀: 용접부 박스의 긴 축 가운데 선)

최소 직선 길이 (펜이 그을 수 있는 해상도): 경로의 모든 직선(ㄹ자의 각 변, 선)은 min_seg(10 mm) 이상.
  면: 줄 길이가 min_seg 이상이고 줄을 2개 이상 둘 수 있으면 ㄹ자. 줄 간격은 min_seg 이상으로 늘린다
      줄을 2개 둘 수 없으면 → 선 (긴 축 가운데),  긴 축도 min_seg보다 짧으면 → 점 (가운데 콕콕)
  선: 긴 축이 min_seg보다 짧으면 → 점
  바뀐 경우 작업의 path_type도 실제 모양(line / point)으로 바꾼다.

같은 단계 안의 작업 순서도 여기서 정한다: 현재 위치에서 가장 가까운 작업부터.
"""
import math

from ..schema import PlannedTask

WORK_MM = (300.0, 200.0)    # 태블릿 작업 영역 mm (control.py WORK_MM과 같음)

# 공구 폭: 태블릿 mm (실제 공구 폭 ÷ 10, 추정값). 면 경로의 줄 간격에 쓴다
TOOL_W_MM = {
    'chipping_hammer': 3.0,    # 니들 스케일러 약 30 mm
    'scraper_grinder': 2.5,
    'disc_grinder': 10.0,      # 디스크 100 mm
    'power_brush': 7.5,        # 컵 브러시 75 mm
    'disc_sander': 12.5,       # 샌딩 디스크 125 mm
    'blast_nozzle': 10.0,      # 분사 폭 약 100 mm
    'vacuum_nozzle': 10.0,     # 진공 흡입 노즐 약 100 mm
    'water_jet': 10.0,         # 담수 세척 분사 폭 약 100 mm
    'solvent_wiper': 5.0,      # 용제 와이핑 천 약 50 mm
    'stripe_brush': 5.0,       # 스트라이프 코팅 붓 약 50 mm
    'airless_spray': 20.0,     # 에어리스 스프레이 분사 폭 약 200 mm
    'touch_up_brush': 3.0,     # 터치업 붓 약 30 mm
}

DEFAULTS = dict(
    taps=2,               # point: 콕 누르는 횟수
    line_passes=2,        # line: 같은 방향으로 긋는 횟수
    overlap=0.2,          # area: 줄끼리 겹치는 비율
    margin=0.1,           # 상자 바깥 여유(비율)
    tool_w=4.0,           # 목록에 없는 공구의 폭 mm
    min_seg=10.0,         # 직선 하나의 최소 길이 mm (태블릿)
)


def _mm_box(box, margin):
    """정규화 (cx, cy, w, h) → 작업 영역 mm (x0, y0, x1, y1), 여유 포함·영역 안으로 자름."""
    W, H = WORK_MM
    cx, cy, w, h = box[0] * W, box[1] * H, box[2] * W * (1 + margin), box[3] * H * (1 + margin)
    return max(0.0, cx - w / 2), max(0.0, cy - h / 2), min(W, cx + w / 2), min(H, cy + h / 2)


def _taps(x, y, c):
    """한 자리를 콕콕 taps번."""
    out = []
    for _ in range(c['taps']):
        out += [(x, y, False), (x, y, True)]
    return out + [(x, y, False)]


def point(center, c):
    """점: 정규화 중심 → 같은 자리를 콕콕. [(x, y, on)] mm"""
    return _taps(center[0] * WORK_MM[0], center[1] * WORK_MM[1], c)


def _strokes(a, b, c):
    """a→b를 같은 방향으로 line_passes번."""
    out = []
    for _ in range(c['line_passes']):
        out += [(*a, False), (*a, True), (*b, True)]
    return out + [(*b, False)]


def line_mm(bounds, c):
    """선: (x0, y0, x1, y1) mm의 긴 축 가운데 선. 긴 축이 min_seg보다 짧으면 점. (경로, 실제 모양)"""
    x0, y0, x1, y1 = bounds
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if max(x1 - x0, y1 - y0) < c['min_seg']:
        return _taps(cx, cy, c), 'point'
    if x1 - x0 >= y1 - y0:
        return _strokes((x0, cy), (x1, cy), c), 'line'
    return _strokes((cx, y0), (cx, y1), c), 'line'


def area(bounds, tool_w, c):
    """면: (x0, y0, x1, y1) mm를 ㄹ자 지그재그 한 번. 줄은 긴 축 방향. (경로, 실제 모양)

    줄 길이(긴 축)와 줄 사이 이동(짧은 축 방향 간격)이 모두 min_seg 이상이어야 ㄹ자.
    줄 간격 = 공구 폭 × (1 − 겹침), 단 min_seg보다 좁으면 min_seg로 넓힌다.
    """
    x0, y0, x1, y1 = bounds
    m = c['min_seg']
    horiz = x1 - x0 >= y1 - y0                     # 줄 방향 = 긴 축
    a0, a1, b0, b1 = (x0, x1, y0, y1) if horiz else (y0, y1, x0, x1)   # a: 줄 방향, b: 줄을 쌓는 방향
    if a1 - a0 < m:
        return line_mm(bounds, c)                  # 줄 하나도 못 그음 → 점
    step = max(tool_w * (1 - c['overlap']), m)
    lo, hi = b0 + tool_w / 2, b1 - tool_w / 2      # 바깥 줄은 공구 반 폭 안쪽
    if hi - lo < m:                                # 줄 2개를 m 간격으로 못 두면: 가운데 m 간격 2줄이 상자 안에 들어가는지
        mid = (b0 + b1) / 2
        lo, hi = mid - m / 2, mid + m / 2
        if lo < b0 or hi > b1:
            return line_mm(bounds, c)              # 안 들어감 → 선
    n = max(1, min(math.ceil((hi - lo) / step), math.floor((hi - lo) / m)))   # 줄 사이 칸 수 (간격 ≥ m)
    bs = [lo + (hi - lo) * i / n for i in range(n + 1)]
    P = (lambda a, b: (a, b)) if horiz else (lambda a, b: (b, a))
    out = [(*P(a0, bs[0]), False)]
    for i, b in enumerate(bs):
        seg = [P(a0, b), P(a1, b)] if i % 2 == 0 else [P(a1, b), P(a0, b)]
        out += [(*p, True) for p in seg]
    return out + [(out[-1][0], out[-1][1], False)], 'area'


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
    """공구를 누른 채 이동한 길이 (정규화 좌표 기준, 이전과 같은 단위)."""
    return sum(math.dist(a[:2], b[:2]) for a, b in zip(wps, wps[1:]) if a[2] and b[2])


class PlanningNode:
    def __init__(self, start=(0.5, 0.5), **cfg):
        self.pos = start
        self.c = {**DEFAULTS, **cfg}

    def plan_task(self, t):
        c = self.c
        tool_w = TOOL_W_MM.get(t.tool, c['tool_w'])
        shapes = set()
        if t.path_type == 'point':
            centers = _nn_order([d.box[:2] for d in t.targets], lambda p: p, self.pos)
            mm = [p for ctr in centers for p in point(ctr, c)]
            shapes.add('point')
        elif t.path_type in ('line', 'area'):
            regions = [_mm_box(d.box, c['margin']) for d in t.targets] or [(0.0, 0.0, *WORK_MM)]   # 대상 없음 = 작업 영역 전체 (블라스팅)
            mm = []
            for r in regions:
                seg, shape = line_mm(r, c) if t.path_type == 'line' else area(r, tool_w, c)
                mm += seg
                shapes.add(shape)
        else:
            raise ValueError(t.path_type)
        if len(shapes) == 1 and shapes != {t.path_type}:
            t.path_type = shapes.pop()                # 너무 작아 더 단순한 모양으로 바뀜
        W, H = WORK_MM
        wps = [(round(x / W, 5), round(y / H, 5), on) for x, y, on in mm]
        if wps:
            self.pos = wps[-1][:2]
        return PlannedTask(t, wps, round(_length(wps), 4))

    def __call__(self, tasks):
        """한 단계의 작업들을 최근접 순서로 정렬해 경로를 만든다."""
        def center(t):
            return t.targets[0].box[:2] if t.targets else (0.0, 0.0)
        return [self.plan_task(t) for t in _nn_order(tasks, center, self.pos)]
