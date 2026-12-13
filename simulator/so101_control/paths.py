"""3단계: 작업 경로 생성 (모두 작업 영역 mm, 2D).

경로 = 스트로크 목록. 스트로크 하나 = 펜을 내린 채 이어서 그리는 점 목록 [(bx, by), ...].
스트로크 사이는 컨트롤러가 펜을 들어서 이동합니다.
"""
from __future__ import annotations
import numpy as np

Stroke = list  # list[tuple[float, float]]


def zigzag(x0, y0, x1, y1, spacing=4.0, margin=0.0, along="x"):
    """사각 영역을 지그재그 한 붓으로 덮는 스트로크 1개.
    spacing: 줄 간격 (mm). 펜 지우개 브러시 지름보다 조금 작게 (겹치게) 잡습니다.
    along: 'x' 면 좌우로 긋고 by 방향으로 내려감, 'y' 면 반대."""
    x0, x1 = sorted((x0 + margin, x1 - margin))
    y0, y1 = sorted((y0 + margin, y1 - margin))
    if along == "y":
        return [[(y, x) for x, y in s] for s in zigzag(y0, x0, y1, x1, spacing, 0, "x")]
    n = max(1, int(np.ceil((y1 - y0) / spacing)))
    pts = []
    for i, y in enumerate(np.linspace(y0, y1, n + 1)):
        a, b = (x0, x1) if i % 2 == 0 else (x1, x0)
        pts += [(a, y), (b, y)]
    return [pts]


def classify(rect, width):
    """영역 rect=(x0,y0,x1,y1) 과 도구 폭 → 'POINT' | 'LINE' | 'AREA'. (sim_local/motion_prim.js classify 와 같은 규칙)
    두 변 모두 ≤ 폭: 점, 한 변만 ≤ 폭: 선, 둘 다 폭보다 큼: 면(ㄹ자)."""
    x0, y0, x1, y1 = rect
    W, H = abs(x1 - x0), abs(y1 - y0)
    if W <= width and H <= width:
        return "POINT"
    return "LINE" if min(W, H) <= width else "AREA"


def point_hits(points, n=1):
    """점 작업(치핑 해머 등): 점마다 스트로크 1개(제자리), 같은 점을 n 번 반복."""
    return [[(float(x), float(y))] for x, y in points for _ in range(max(1, int(n)))]


def line_pass(p0, p1, passes=1):
    """선 작업(와이핑 등): p0→p1 직선, passes>1 이면 같은 선을 왕복."""
    pts = [tuple(p0)]
    for k in range(max(1, int(passes))):
        pts.append(tuple(p1) if k % 2 == 0 else tuple(p0))
    return [pts]


def area_fill(rect, width, overlap=0.2):
    """면 작업: 도구 폭 width 로 사각 rect 를 ㄹ자로 채움. 줄 간격 = width×(1-overlap),
    도구 가장자리가 영역 밖으로 안 나가게 width/2 안쪽 여백. 긴 변 방향으로 왕복."""
    x0, y0, x1, y1 = rect
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    along = "x" if (x1 - x0) >= (y1 - y0) else "y"
    return zigzag(x0, y0, x1, y1, spacing=width * (1 - overlap), margin=width / 2, along=along)


def outline(x0, y0, x1, y1):
    """사각 테두리 한 바퀴 (지운 뒤 가장자리 정리용)."""
    return [[(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]]


def circle(cx, cy, r, step_mm=2.0):
    n = max(12, int(2 * np.pi * r / step_mm))
    t = np.linspace(0, 2 * np.pi, n + 1)
    return [list(zip(cx + r * np.cos(t), cy + r * np.sin(t)))]


def spiral_fill(cx, cy, r, spacing=4.0, step_mm=2.0):
    """원형 얼룩(녹 점)을 안쪽부터 바깥으로 덮는 나선 1개."""
    pts, a = [], 0.0
    while True:
        rr = spacing * a / (2 * np.pi)
        if rr > r:
            break
        pts.append((cx + rr * np.cos(a), cy + rr * np.sin(a)))
        a += step_mm / max(rr, spacing / 2)
    return [pts]


def resample(stroke, step_mm=1.0):
    """일정 간격으로 점을 다시 찍음 (IK 를 촘촘히 풀어 직선이 휘지 않게)."""
    P = np.asarray(stroke, float)
    if len(P) < 2:
        return [tuple(p) for p in P]
    out = [P[0]]
    for a, b in zip(P[:-1], P[1:]):
        n = max(1, int(np.ceil(np.linalg.norm(b - a) / step_mm)))
        out += [a + (b - a) * k / n for k in range(1, n + 1)]
    return [tuple(p) for p in out]


def length(strokes):
    return float(sum(np.linalg.norm(np.diff(np.asarray(s, float), axis=0), axis=1).sum() for s in strokes if len(s) > 1))


def clip_to_work(strokes, w=300.0, h=200.0):
    """작업 영역 밖 점은 경계로 붙임."""
    return [[(min(max(x, 0), w), min(max(y, 0), h)) for x, y in s] for s in strokes]
