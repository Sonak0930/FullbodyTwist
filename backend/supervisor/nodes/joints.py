"""탑재 이음부(블록 조인트) 띠 찾기 — 웹 frontend/src/features/surface/domain/JointBands.ts 를 옮긴 것.

블라스팅·분진 제거·스프레이처럼 대상 결함이 없는 작업은 판 전체가 아니라 이음부(도장이 벗겨진 용접 띠)만 한다.
판 사진을 2 mm 칸으로 나눠 색으로 칸 종류를 정하고(도막 / 흰 경계 / 맨 강판), 판을 가로지르는 곧은 띠 사각형과
띠 밖의 작은 땜질 사각형을 만든다. 결과는 작업 영역 mm (300 × 200).

주의: 색 기준은 렌더한 판 그림(빨강·남색 도막, 흰 마스킹 경계, 회색 강판)에 맞춘 값이다.
실제 카메라 사진에서는 맞지 않을 수 있어서, 나중에 CV(또는 칸 목록의 butt·seam 위치)로 바꿀 예정.
"""
import numpy as np

PLATE_W, PLATE_H = 300.0, 200.0
CELL_MM = 2
SNAP_MM = 4          # 띠 끝이 판 끝에서 이만큼 안이면 판 끝까지 이어진 이음으로 본다
JOINT_RIM_MM = 2     # 밝은 테두리 폭. 회색 도막은 띠 사각형에서 이만큼 안쪽까지만 칠한다


def classify(img_bgr):
    """칸 종류 지도 (rows, cols): 0 = 도막, 1 = 흰 경계, 2 = 맨 강판. 웹 classify 와 같은 색 기준."""
    h, w = img_bgr.shape[:2]
    cp = max(1, round(CELL_MM * w / PLATE_W))
    cols, rows = w // cp, h // cp
    rgb = img_bgr[: rows * cp, : cols * cp, ::-1].astype(np.int32)
    off = np.arange(0, cp, 2)                          # 웹처럼 칸마다 칸 시작부터 2 픽셀 간격으로 본다
    k = len(off)
    iy = (np.arange(rows)[:, None] * cp + off[None, :]).ravel()
    ix = (np.arange(cols)[:, None] * cp + off[None, :]).ravel()
    s = rgb[np.ix_(iy, ix)]
    r, g, b = s[..., 0], s[..., 1], s[..., 2]
    white = (r > 188) & (g > 182) & (b > 172)
    bare = ~white & ~((b - r > 16) | ((r - b > 24) & (r - g > 12)))
    def per_cell(m):
        return m.reshape(rows, k, cols, k).sum(axis=(1, 3))
    n = k * k
    wc, bc = per_cell(white), per_cell(bare)
    cell = np.where(bc > n * 0.5, 2, np.where(wc + bc > n * 0.5, 1, 0)).astype(np.uint8)
    return cell


BEAD_GAP = 3   # 한 이음부 띠 안의 비드 줄 틈 (칸 수). 웹 JointBands.ts BEAD_GAP 과 같아야 한다


def _runs(on, n, gap):
    out, start = [], -1
    for i in range(n + 1):
        v = i < n and on(i)
        if v and start < 0:
            start = i
        if not v and start >= 0:
            if out and start - out[-1][1] <= gap:
                out[-1][1] = i
            else:
                out.append([start, i])
            start = -1
    return out


def _snap(a, b, mx):
    return (0.0 if a <= SNAP_MM else float(a), mx if b >= mx - SNAP_MM else float(b))


def detect_joints(img_bgr, lug_boxes=()):
    """판 사진(BGR) → dict(bands, patches, all) 사각형 목록 (x0, y0, x1, y1) mm. 못 찾으면 None.
    lug_boxes: 러그 자국 상자 mm (띠 밖이면 땜질 사각형으로 넣음)."""
    if img_bgr is None:
        return None
    # 웹처럼 판 크기(300×200 mm, 4 px/mm = 1200×800)로 늘려서 본다. 칸 사진은 비율이 판과 다를 수 있다
    # (2026-12-14 다시 렌더한 칸 사진 1196×846: 늘리지 않으면 이음부 띠가 세로로 어긋남)
    import cv2
    if img_bgr.shape[:2] != (int(PLATE_H * 4), int(PLATE_W * 4)):
        img_bgr = cv2.resize(img_bgr, (int(PLATE_W * 4), int(PLATE_H * 4)), interpolation=cv2.INTER_LINEAR)
    cell = classify(img_bgr)
    rows, cols = cell.shape
    joint = cell > 0
    bands = []
    in_h = np.zeros(rows, bool)

    # 1) 가로 띠: 판 너비 대부분이 이음부인 줄
    row_frac = joint.mean(axis=1)
    # 틈 BEAD_GAP 칸(6 mm)까지 잇는다: 띠 가운데 용접 비드 줄이 띠를 둘로 가르지 않게 (웹 JointBands.ts 와 같음)
    for r0, r1 in _runs(lambda gy: row_frac[gy] > 0.6, rows, BEAD_GAP):
        if (r1 - r0) * CELL_MM < 8:
            continue
        if (cell[r0:r1] == 2).sum() < (r1 - r0) * cols * 0.12:    # 맨 강판이 있어야 이음부
            continue
        col_on = joint[r0:r1].sum(axis=0) > (r1 - r0) * 0.5
        for c0, c1 in _runs(lambda gx: col_on[gx], cols, 6):
            if (c1 - c0) * CELL_MM < 40:
                continue
            x0, x1 = _snap(c0 * CELL_MM, c1 * CELL_MM, PLATE_W)
            y0, y1 = _snap(r0 * CELL_MM, min(PLATE_H, r1 * CELL_MM), PLATE_H)
            bands.append((x0, y0, x1, y1))
        in_h[r0:r1] = True

    # 2) 세로 띠: 가로 띠 밖의 줄에서 대부분 이음부인 열
    free = np.where(~in_h)[0]
    if len(free) > 4:
        col_frac = joint[free].mean(axis=0)
        for c0, c1 in _runs(lambda gx: col_frac[gx] > 0.6, cols, BEAD_GAP):
            if (c1 - c0) * CELL_MM < 8:
                continue
            if (cell[free][:, c0:c1] == 2).sum() < (c1 - c0) * len(free) * 0.12:
                continue
            row_on = joint[:, c0:c1].sum(axis=1) > (c1 - c0) * 0.5
            for r0, r1 in _runs(lambda gy: row_on[gy], rows, 6):
                if (r1 - r0) * CELL_MM < 30:
                    continue
                x0, x1 = _snap(c0 * CELL_MM, c1 * CELL_MM, PLATE_W)
                y0, y1 = _snap(r0 * CELL_MM, min(PLATE_H, r1 * CELL_MM), PLATE_H)
                for b in list(bands):                     # 가로 띠와 만나면 이어 붙인다 (T·十자)
                    if b[2] - b[0] < 60:
                        continue
                    if abs(y1 - b[1]) <= 8:
                        y1 = max(y1, b[1] + 6)
                    if abs(y0 - b[3]) <= 8:
                        y0 = min(y0, b[3] - 6)
                bands.append((x0, y0, x1, y1))

    def inside(x, y, rects, pad=0.0):
        return any(r[0] - pad <= x <= r[2] + pad and r[1] - pad <= y <= r[3] + pad for r in rects)

    # 3) 띠 밖에 남은 맨 강판 덩어리 → 작은 사각 땜질
    left = np.zeros_like(cell, bool)
    for gy, gx in zip(*np.where(cell == 2)):
        if not inside((gx + 0.5) * CELL_MM, (gy + 0.5) * CELL_MM, bands, CELL_MM):
            left[gy, gx] = True
    seen = np.zeros_like(cell, bool)
    patches = []
    for gy0, gx0 in zip(*np.where(left)):
        if seen[gy0, gx0]:
            continue
        seen[gy0, gx0] = True
        stack, n = [(gy0, gx0)], 0
        x0 = y0 = 10 ** 9
        x1 = y1 = -1
        while stack:
            ky, kx = stack.pop()
            n += 1
            x0, x1, y0, y1 = min(x0, kx), max(x1, kx), min(y0, ky), max(y1, ky)
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    ny, nx = ky + dy, kx + dx
                    if not (0 <= nx < cols and 0 <= ny < rows) or seen[ny, nx]:
                        continue
                    white_near = (cell[ny, nx] == 1 and abs(dx) <= 1 and abs(dy) <= 1 and
                                  not inside((nx + 0.5) * CELL_MM, (ny + 0.5) * CELL_MM, bands, CELL_MM))
                    if left[ny, nx] or white_near:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        if n < 4:
            continue                                      # 잡티
        pad = 2
        px0, px1 = _snap(max(0, x0 * CELL_MM - pad), min(PLATE_W, (x1 + 1) * CELL_MM + pad), PLATE_W)
        py0, py1 = _snap(max(0, y0 * CELL_MM - pad), min(PLATE_H, (y1 + 1) * CELL_MM + pad), PLATE_H)
        patches.append((px0, py0, px1, py1))
    for a, b, c, d in lug_boxes:                          # 러그 자국: 띠 밖이면 땜질
        if inside((a + c) / 2, (b + d) / 2, bands):
            continue
        patches.append((max(0, a - 3), max(0, b - 3), min(PLATE_W, c + 3), min(PLATE_H, d + 3)))
    alls = bands + patches
    return dict(bands=bands, patches=patches, all=alls, grey=[grey_rect(cell, r, alls) for r in alls])


def grey_rect(cell, r, others=(), min_frac=0.5):
    """회색 도막 범위: 사각형 안에서 맨 강판(칸 종류 2)이 있는 줄·열까지만. 흰 테두리 띠를 뺀 안쪽.
    판 끝이거나 다른 띠로 이어지는 변은 그대로 둔다 (inset_rect 와 같은 규칙). 맨 강판을 못 찾으면 inset_rect.
    (2026-12-21: 렌더한 칸의 흰 띠가 12 mm 안팎이라 2 mm 테두리만 빼면 스프레이가 흰 띠를 다 덮었음)
    min_frac 0.25 → 0.5: 띠 가장자리 흐린 열(맨 강판 25~50 %)까지 넣어 세로 띠를 8 mm 더 칠했음 (실물 3차)"""
    x0, y0, x1, y1 = r
    c0, c1 = int(x0 // CELL_MM), int(np.ceil(x1 / CELL_MM))
    r0, r1 = int(y0 // CELL_MM), int(np.ceil(y1 / CELL_MM))
    sub = cell[r0:r1, c0:c1] == 2
    if sub.size == 0 or not sub.any():
        return inset_rect(r, others)
    rows = np.where(sub.mean(axis=1) > min_frac * sub.mean(axis=1).max())[0]
    cols = np.where(sub.mean(axis=0) > min_frac * sub.mean(axis=0).max())[0]
    gx0, gx1 = (c0 + cols[0]) * CELL_MM, (c0 + cols[-1] + 1) * CELL_MM
    gy0, gy1 = (r0 + rows[0]) * CELL_MM, (r0 + rows[-1] + 1) * CELL_MM
    lock = [_at_edge(x0, PLATE_W) or _in_other(r, others, x0, (y0 + y1) / 2),
            _at_edge(y0, PLATE_H) or _in_other(r, others, (x0 + x1) / 2, y0),
            _at_edge(x1, PLATE_W) or _in_other(r, others, x1, (y0 + y1) / 2),
            _at_edge(y1, PLATE_H) or _in_other(r, others, (x0 + x1) / 2, y1)]
    return (float(x0 if lock[0] else max(x0, gx0)), float(y0 if lock[1] else max(y0, gy0)),
            float(x1 if lock[2] else min(x1, gx1)), float(y1 if lock[3] else min(y1, gy1)))


def _in_other(r, others, x, y):
    return any(o != r and o[0] < x < o[2] and o[1] < y < o[3] for o in others)


def _at_edge(v, mx):
    return v <= 0.01 or v >= mx - 0.01


def inset_rect(r, others=(), rim=JOINT_RIM_MM):
    """회색 도막 범위: 판 끝이 아니고 다른 띠로 이어지지 않는 변만 rim 만큼 안으로."""
    x0, y0, x1, y1 = r
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    def in_other(x, y):
        return any(o is not r and o != r and o[0] < x < o[2] and o[1] < y < o[3] for o in others)
    return (x0 if _at_edge(x0, PLATE_W) or in_other(x0, my) else x0 + rim,
            y0 if _at_edge(y0, PLATE_H) or in_other(mx, y0) else y0 + rim,
            x1 if _at_edge(x1, PLATE_W) or in_other(x1, my) else x1 - rim,
            y1 if _at_edge(y1, PLATE_H) or in_other(mx, y1) else y1 - rim)


def rect_raster(r, pitch, offset_frac=0.0, min_len=0.0, across=False):
    """사각형을 긴 쪽 방향 줄로 빠짐없이 훑는 래스터. 첫 줄·끝 줄이 가장자리에 온다. [((x, y), (x, y)), ...] mm
    across=True: 짧은 쪽 방향 줄 (띠를 가로질러 긋고 띠를 따라 옮겨 감)"""
    x0, y0, x1, y1 = r
    w, h = x1 - x0, y1 - y0
    if w <= 0 or h <= 0:
        return []
    horiz = (w >= h) != across
    fit = lambda c, size: max(min_len / 2, min(size - min_len / 2, c))   # 늘린 줄이 판 밖으로 안 나가게 (웹과 같음)
    if horiz and w < min_len:
        c = fit((x0 + x1) / 2, PLATE_W); x0, x1 = c - min_len / 2, c + min_len / 2
    if not horiz and h < min_len:
        c = fit((y0 + y1) / 2, PLATE_H); y0, y1 = c - min_len / 2, c + min_len / 2
    a0, a1 = (r[1], r[3]) if horiz else (r[0], r[2])
    n = max(1, int(np.ceil((a1 - a0) / pitch)))
    step = (a1 - a0) / n
    off = offset_frac * step
    out = []
    for i in range(n if off > 0 else n + 1):
        a = a0 + off + i * step
        rev = i % 2 == 1
        p = ((x1 if rev else x0), a) if horiz else (a, (y1 if rev else y0))
        q = ((x0 if rev else x1), a) if horiz else (a, (y0 if rev else y1))
        out.append((p, q))
    return out


def rim_lines(r, others=()):
    """판 끝이 아닌 변 (밝은 테두리용 롤러 경로)."""
    x0, y0, x1, y1 = r
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    def in_other(x, y):
        return any(o != r and o[0] < x < o[2] and o[1] < y < o[3] for o in others)
    out = []
    if not _at_edge(y0, PLATE_H) and not in_other(mx, y0): out.append(((x0, y0), (x1, y0)))
    if not _at_edge(x1, PLATE_W) and not in_other(x1, my): out.append(((x1, y0), (x1, y1)))
    if not _at_edge(y1, PLATE_H) and not in_other(mx, y1): out.append(((x1, y1), (x0, y1)))
    if not _at_edge(x0, PLATE_W) and not in_other(x0, my): out.append(((x0, y1), (x0, y0)))
    return out
