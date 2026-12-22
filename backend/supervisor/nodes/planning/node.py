"""작업 경로 설정 노드: 작업마다 공구가 지나갈 경로점을 만든다. 경로 모양은 웹 시연 규칙과 같다
(frontend/src/features/surface/application/pipeline/planning.ts, 2026-12-14 결정: 시연에서 검증된 웹 규칙을 기준으로).

경로점은 (x, y, tool_on). 좌표는 이미지 정규화 좌표(0~1)로 내보내지만, 모양과 간격은 태블릿 작업 영역
mm(300 × 200, 외판 1:10) 기준으로 계산한다. tool_on=True로 이어진 점들 = 획 하나, False = 공구를 든 이동.
점 하나는 (든 채 이동 → 누름 → 듦), 선은 (첫 점까지 든 채 → 누른 채 끝까지 → 듦).

작업별 경로 (웹 단계):
  chip_slag      B1  슬래그 상자를 니들 반지름 r(2 mm)로 빠짐없이 덮는 줄: 긴 축 방향, 1.5r 간격 지그재그. 상자가 공구 안이면 점
  remove_spatter B2  스패터 가운데를 5 mm 안끼리 묶어 묶음마다 점 한 번 (이동이 짧은 순). 그라인더가 닿는 반지름(웹 6 mm) 안이어야 묶음이 다 떨어진다
  grind_bead     B3  상자 긴 축 가운데 선을 한 번 왕복 (양 끝 2 mm 안쪽). 긴 변 7.5 mm 이하면 점
  brush_prep / sand_rust  B5  녹 상자(+2 mm)를 가로줄 6 mm 간격 지그재그 (웹은 붙은 녹끼리 합쳐 덩어리마다 훑음: 여기선 상자마다)
  blast          B6  이음부 띠·땜질 사각형을 6 mm 간격 래스터 (긴 축 방향, 첫 줄·끝 줄이 가장자리)
  vacuum_blow    C1  같은 사각형을 12 mm 간격 래스터
  water_wash     C2  같은 사각형을 12 mm 간격 래스터
  solvent_wipe   B0  기름 상자를 긴 축 방향 12 mm 간격 줄로 밀어 닦기 (양 끝 8 mm 더)
  stripe_coat    D1  용접부 긴 축 가운데 선을 갔다가 반대로 한 번 더
  spray_coat     D1  이음부 사각형에서 테두리(2 mm)를 뺀 안쪽을 10 mm 간격 래스터 2층 (둘째 층은 반 칸 엇갈림)
  touch_up       E4  대상 상자를 터치업 붓 반지름으로 덮기 (점 작업이면 점)
이음부 사각형(joints)은 수퍼바이저가 판 사진에서 찾아 넣는다 (joints.py). 없으면 작업 영역 전체를 사각형 하나로 본다.

최소 직선 길이 규칙(예전 min_seg 10 mm)은 뺐다: 웹 규칙대로 해 보고 실물 펜에서 안 되면 control 쪽에 넣는다.
같은 단계 안의 작업 순서: 가장 가까운 작업부터 놓은 뒤 공중 이동 거리가 줄어들게 최적화 (2-opt · or-opt, 웹도 같은 규칙).
"""
import math

from ...schema import PlannedTask
from ..joints import inset_rect, rect_raster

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

# 공구가 면에 닿는 반지름: 태블릿 mm (웹 TOOL_CONTACT_R_PLATE_MM 과 같음). 덮는 줄 간격에 쓴다
TOOL_R_MM = {
    'chipping_hammer': 2.0,
    'power_brush': 4.5,
    'disc_sander': 4.5,
    'touch_up_brush': 1.5,
}

DEFAULTS = dict(
    spatter_cluster=5.0,   # 스패터 묶는 거리 mm (2026-12-14: 11.5 → 5. 그라인더 띠 반지름 6 mm보다 멀면 안 떨어짐)
    bead_point=7.5,        # 비드 긴 변이 이 이하면 점 mm
    rust_pitch=6.0,        # 녹 브러시 줄 간격 mm
    blast_pitch=10.0,      # 블라스트 래스터 간격 mm (분사 자국 지름 12 mm, 2026-12-21: 6 → 10 속도)
    vacuum_pitch=10.0,     # 진공·세척 래스터 간격 mm (흡입구 지름 15 mm, 2026-12-21: 12 → 10 빈틈 없이)
    spray_pitch=20.0,      # 스프레이 줄 간격 mm (2층). 띠를 가로질러 긋고 분무 반폭(20 mm, 웹 SPRAY_FAN)만큼 옮김 = 50 % 겹침
                           # (2026-12-21: 띠를 따라 10 mm 간격으로 그으면 40 mm 분무 폭이 흰 띠·도막까지 넘쳤음)
    spray_min_len=24.0,    # 스프레이 줄 최소 길이 mm (움직여야 뿌려짐)
    tool_r=2.0,            # 목록에 없는 공구 반지름 mm
)


def _mm_box(box):
    """정규화 (cx, cy, w, h) → 작업 영역 mm (x0, y0, x1, y1)."""
    W, H = WORK_MM
    cx, cy, w, h = box[0] * W, box[1] * H, box[2] * W, box[3] * H
    return cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2


# ── 경로 묶음: ('point', [(x, y), ...]) | ('line', [(x, y), ...]) mm ──

def box_cover(b, r):
    """상자를 반지름 r 공구로 빠짐없이 덮는 줄 (웹 boxCoverSegments)."""
    x0, y0, x1, y1 = b
    w, h = max(0.5, x1 - x0), max(0.5, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if math.hypot(w, h) <= 2 * r:
        return [('point', [(cx, cy)])]
    horiz = w >= h
    across = h if horiz else w
    n = max(1, math.ceil((across - r) / (1.5 * r)) + 1)
    step = (across - r) / (n - 1) if n > 1 else 0
    a0 = (y0 if horiz else x0) + (r / 2 if n > 1 else across / 2)
    long_ = w if horiz else h
    s0 = (x0 if horiz else y0) + min(r / 2, long_ / 2)
    s1 = (x1 if horiz else y1) - min(r / 2, long_ / 2)
    out = []
    for i in range(n):
        a = a0 + i * step
        p, q = (s0, s1) if i % 2 == 0 else (s1, s0)
        out.append(('line', [(p, a), (q, a)] if horiz else [(a, p), (a, q)]))
    return out


def line_or_point(b, point_max):
    """긴 축 가운데 선 한 번 왕복 (양 끝 2 mm 안쪽), 작으면 점 (웹 boxToLineOrPoint)."""
    x0, y0, x1, y1 = b
    w, h = max(0.5, x1 - x0), max(0.5, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    if max(w, h) <= point_max:
        return [('point', [(cx, cy)])]
    if w >= h:
        a, z = (min(x0 + 2, cx), cy), (max(x1 - 2, cx), cy)
    else:
        a, z = (cx, min(y0 + 2, cy)), (cx, max(y1 - 2, cy))
    return [('line', [a, z, a])]


def cluster_points(pts, radius, start):
    """radius 안끼리 묶은 가운데들을 start 에서 이동이 짧은 순으로 (웹 clusterPoints)."""
    used, cl = [False] * len(pts), []
    for i, p in enumerate(pts):
        if used[i]:
            continue
        used[i] = True
        sx, sy, cnt = p[0], p[1], 1
        for j in range(i + 1, len(pts)):
            if not used[j] and math.hypot(pts[j][0] - p[0], pts[j][1] - p[1]) <= radius:
                used[j] = True
                sx, sy, cnt = sx + pts[j][0], sy + pts[j][1], cnt + 1
        cl.append((sx / cnt, sy / cnt))
    return _best_order(cl, lambda q: q, start)


def degrease(b):
    """기름 상자를 긴 축 방향 12 mm 간격 줄로 (양 끝 8 mm 더, 판 안으로) (웹 buildDegreaseSegments)."""
    x0, y0, x1, y1 = b
    w, h = x1 - x0, y1 - y0
    def cl(v, hi):
        return max(2, min(hi - 2, v))
    out = []
    if w >= h:
        for r in range(max(1, math.ceil(h / 12))):
            y = cl(y0 + (r + 0.5) * h / max(1, math.ceil(h / 12)), 200)
            out.append(('line', [(cl(x0 - 8, 300), y), (cl(x1 + 8, 300), y)]))
    else:
        for c in range(max(1, math.ceil(w / 12))):
            x = cl(x0 + (c + 0.5) * w / max(1, math.ceil(w / 12)), 300)
            out.append(('line', [(x, cl(y0 - 8, 200)), (x, cl(y1 + 8, 200))]))
    return out


def rust_zigzag(b, pitch, pad=2.0):
    """녹 상자(+pad)를 가로줄 pitch 간격 지그재그."""
    x0, y0, x1, y1 = max(0, b[0] - pad), max(0, b[1] - pad), min(WORK_MM[0], b[2] + pad), min(WORK_MM[1], b[3] + pad)
    h = y1 - y0
    y, i, out = y0 + min(pitch / 2, h / 2), 0, []
    while y <= y1 + 1e-9:
        out.append(('line', [(x0, y), (x1, y)] if i % 2 == 0 else [(x1, y), (x0, y)]))
        y, i = y + pitch, i + 1
    return out


def raster(rects, pitch, offset_frac=0.0, min_len=0.0, across=False, serp=False):
    """serp=True: 사각형마다 줄을 끝에서 이어 한 획(지그재그)으로. 줄마다 들었다 내려가는 시간(실물 약 9초)을 없앤다"""
    if not serp:
        return [('line', [p, q]) for r in rects for p, q in rect_raster(r, pitch, offset_frac, min_len, across)]
    out = []
    for r in rects:
        pts = [pt for p, q in rect_raster(r, pitch, offset_frac, min_len, across) for pt in (p, q)]
        if pts:
            out.append(('line', pts))
    return out


DUST_SPREAD_MM = 14.0  # 블라스트 먼지가 경로 밖으로 퍼지는 폭 (웹 applyDustLayerStroke: 블라스트 반지름 6 mm × 1.1). 실물 4·5차: 7·10 mm면 아래 띠 가장자리에 먼지가 남음


def grow(rects, d):
    return [(max(0.0, r[0] - d), max(0.0, r[1] - d), min(WORK_MM[0], r[2] + d), min(WORK_MM[1], r[3] + d)) for r in rects]


def _to_wps(segs):
    """경로 묶음 → (x, y, on) mm (웹 segmentToWaypoints 와 같은 순서)."""
    out = []
    for kind, pts in segs:
        if not pts:
            continue
        if kind == 'point':
            for x, y in pts:
                out += [(x, y, False), (x, y, True), (x, y, False)]
        else:
            out += [(*pts[0], False)] + [(x, y, True) for x, y in pts] + [(*pts[-1], False)]
    return out


MAX_PASSES = 50   # 순서 개선 반복 상한. 시간으로 끊으면 PC마다 순서가 달라져 웹과 어긋난다


def _gap(a, b):
    return math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]))


def _improve_order(items, key, start):
    """순서 최적화: 이동 거리가 줄어드는 동안 구간 뒤집기(2-opt)와 1~3개 옮기기(or-opt)를 되풀이한다.
    웹 planning.ts improveOrder 와 같은 순서로 계산해야 결과가 같다 (한쪽을 고치면 같이 고친다).
    ponytail: 지역 탐색이라 최단은 보장 안 됨. 더 줄여야 하면 TSP 풀이기(OR-Tools)로."""
    s = [(start, None)] + [(key(t), t) for t in items]      # s[0] = 지금 공구 위치 (움직이지 않음)
    n = len(s)

    def d(i, j):                                            # 마지막 작업 뒤로는 갈 곳이 없으므로 0
        return _gap(s[i][0], s[j][0]) if j < n else 0.0

    for _ in range(MAX_PASSES):
        better = False
        for i in range(1, n - 1):
            for j in range(i + 1, n):
                if d(i - 1, j) + d(i, j + 1) < d(i - 1, i) + d(j, j + 1) - 1e-6:
                    s[i:j + 1] = s[i:j + 1][::-1]
                    better = True
        for size in (1, 2, 3):
            for i in range(1, n - size + 1):
                e = i + size - 1
                gain = d(i - 1, i) + d(e, e + 1) - (d(i - 1, e + 1))
                for k in range(n):                          # k 와 k+1 사이로 옮긴다
                    if i - 1 <= k <= e:
                        continue
                    if d(k, i) + d(e, k + 1) - d(k, k + 1) < gain - 1e-6:
                        seg = s[i:e + 1]
                        del s[i:e + 1]
                        at = k + 1 if k < i else k + 1 - size
                        s[at:at] = seg
                        better = True
                        break
        if not better:
            break
    return [t for _, t in s[1:]]


def _best_order(items, key, start):
    """작업 순서: 최근접 순서로 시작해 이동 거리를 줄인다 (웹 orderTargets)."""
    return _improve_order(_nn_order(items, key, start), key, start)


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
    """공구를 누른 채 이동한 길이 (정규화 좌표 기준)."""
    return sum(math.dist(a[:2], b[:2]) for a, b in zip(wps, wps[1:]) if a[2] and b[2])


class PlanningNode:
    def __init__(self, start=(0.5, 0.5), joints=None, **cfg):
        self.pos = start
        self.joints = joints          # 이음부 사각형 dict(bands, patches, all) mm. 수퍼바이저가 판 사진에서 찾아 넣는다
        self.c = {**DEFAULTS, **cfg}

    def _zone(self):
        """대상 없는 작업 범위: 이음부 사각형, 없으면 작업 영역 전체."""
        j = self.joints
        return list(j['all']) if j and j.get('all') else [(0.0, 0.0, *WORK_MM)]

    def grey_zone(self):
        """회색 프라이머 범위: 흰 테두리 띠 안쪽 맨 강판 (joints['grey']). 없으면 테두리 2 mm만 뺀 이음부, 그것도 없으면 작업 영역."""
        j, zone = self.joints, self._zone()
        if j and j.get('grey'):
            return list(j['grey'])
        return [inset_rect(r, zone) for r in zone] if j else zone

    def segments(self, t):
        """작업 하나의 경로 묶음 (mm)."""
        c = self.c
        boxes = [_mm_box(d.box) for d in t.targets]
        pos_mm = (self.pos[0] * WORK_MM[0], self.pos[1] * WORK_MM[1])
        a = t.action
        if a == 'chip_slag':
            return [s for b in boxes for s in box_cover(b, TOOL_R_MM.get(t.tool, c['tool_r']))]
        if a == 'remove_spatter':
            pts = [((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) for b in boxes]
            return [('point', [p]) for p in cluster_points(pts, c['spatter_cluster'], pos_mm)]
        if a == 'grind_bead':
            return [s for b in boxes for s in line_or_point(b, c['bead_point'])]
        if a in ('brush_prep', 'sand_rust'):
            return [s for b in boxes for s in rust_zigzag(b, c['rust_pitch'])]
        if a == 'blast':
            # 흰 띠(도장된 곳)는 블라스트하지 않음: 띠 안쪽 맨 강판만, 첫·끝 줄을 간격 절반 안쪽에 (블라스트 반지름 6 mm, 2026-12-21 실물 3차)
            return raster(self.grey_zone(), c['blast_pitch'], 0.5, serp=True)
        if a == 'vacuum_blow':                        # 블라스트 먼지는 블라스트 범위보다 넓게 쌓인다 (2026-12-21 실물)
            return raster(grow(self.grey_zone(), DUST_SPREAD_MM), c['vacuum_pitch'], serp=True)
        if a == 'water_wash':
            return raster(self._zone(), c['vacuum_pitch'])
        if a == 'solvent_wipe':
            return [s for b in boxes for s in degrease(b)]
        if a == 'stripe_coat' and not boxes:
            out = []                                  # 이음부마다 긴 축 가운데 선(용접선)을 갔다가 돌아옴
            for r in self.grey_zone():
                x0, y0, x1, y1 = r
                if x1 - x0 >= y1 - y0:
                    a_, z = (x0, (y0 + y1) / 2), (x1, (y0 + y1) / 2)
                else:
                    a_, z = ((x0 + x1) / 2, y0), ((x0 + x1) / 2, y1)
                out += [('line', [a_, z]), ('line', [z, a_])]
            return out
        if a == 'stripe_coat':
            out = []
            for b in boxes:
                for kind, pts in line_or_point(b, 0):
                    a_, z = pts[0], pts[1]
                    out += [('line', [a_, z]), ('line', [z, a_])]
            return out
        if a == 'spray_coat':
            zone = self._zone()
            grey = self.grey_zone()
            # 띠를 가로질러 긋는다: 분무 부채가 진행 방향에 직각이라 부채가 띠를 따라 눕고 흰 띠로 덜 넘친다
            return (raster(grey, c['spray_pitch'], 0.0, c['spray_min_len'], across=True) +
                    raster(grey, c['spray_pitch'], 0.5, c['spray_min_len'], across=True))
        if a == 'touch_up':
            if t.path_type == 'point':
                return [('point', [((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)]) for b in boxes]
            return [s for b in boxes for s in box_cover(b, TOOL_R_MM.get(t.tool, c['tool_r']))]
        raise ValueError(f'경로 규칙 없음: {a}')

    def plan_task(self, t):
        segs = self.segments(t)
        kinds = {k for k, _ in segs}
        if len(kinds) == 1:
            t.path_type = kinds.pop()                 # 실제 모양 (예: 작은 슬래그 → point)
        W, H = WORK_MM
        wps = [(round(x / W, 5), round(y / H, 5), on) for x, y, on in _to_wps(segs)]
        if wps:
            self.pos = wps[-1][:2]
        return PlannedTask(t, wps, round(_length(wps), 4))

    def __call__(self, tasks):
        """한 단계의 작업들을 이동 거리가 짧은 순서로 놓고 경로를 만든다."""
        W, H = WORK_MM                                # 거리는 mm 로 잰다 (정규화 좌표는 가로·세로 비율이 다름)

        def mm(p):
            return p[0] * W, p[1] * H

        def center(t):
            return mm(t.targets[0].box if t.targets else self.pos)
        # 스프레이는 단계의 마지막: 스트라이프 코팅(용접선·모서리 먼저 칠함) 위를 덮어야 한다 (2026-12-21: 스프레이 뒤에 흰 줄이 남았음)
        last = [t for t in tasks if t.action == 'spray_coat']
        rest = [t for t in tasks if t.action != 'spray_coat']
        return [self.plan_task(t) for t in _best_order(rest, center, mm(self.pos)) + last]
