"""시뮬레이션 깊이 지도: 실제 카메라(OAK-D)가 없을 때 칸 목록(kcs_tiles.json)의 3D 정보로 깊이를 만든다.

작업 환경 시뮬레이터의 태블릿 사진은 칸 카메라(cam, 면에서 2.2 m 앞)가 칸 중심(c)을 보고 찍은 화면이다
(세로 화각 = 외판 2.0 m가 꽉 차는 각, 가로:세로 = 300:200, 위쪽 = cam_up). 같은 카메라로 칸 곡면(grid, 3×3 점)을
화면에 투영해 픽셀마다 카메라에서 외판까지의 깊이(카메라 축 방향 거리, mm, 실제 외판 크기)를 구한다.

결함(슬래그·비드 등)은 시뮬레이터에서 표면에 그린 그림이라 높이가 없다. 깊이에 담기는 것은 외판 곡면뿐이다.
"""
import json
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from scipy.interpolate import griddata

VIEW_H_M, CAM_DIST_M, ASPECT = 2.0, 2.2, 300 / 200   # 화면 세로 2.0 m (태블릿 200 mm × 10), 카메라 거리, 화면 비


@lru_cache(maxsize=4)
def _tiles3d(path):
    rows = json.loads(Path(path).read_text(encoding='utf-8'))
    return {t['id']: {k: np.asarray(t[k], float) for k in ('grid', 'cam', 'cam_up', 'c')} for t in rows if 'grid' in t}


def _grid_pt(G, u, v):
    """칸 곡면 3×3 점을 조각별 쌍선형으로 잇는다. u(가로)·v(세로)가 0~1 밖이면 끝 조각을 늘려 바깥도 채운다."""
    j = np.clip(np.floor(u * 2), 0, 1).astype(int)
    i = np.clip(np.floor(v * 2), 0, 1).astype(int)
    fu, fv = (u * 2 - j)[..., None], (v * 2 - i)[..., None]
    P = lambda k, jj: G[k * 3 + jj]
    a = P(i, j) * (1 - fu) + P(i, j + 1) * fu
    b = P(i + 1, j) * (1 - fu) + P(i + 1, j + 1) * fu
    return a * (1 - fv) + b * fv


def tile_depth(tile_id, size, tiles_path, n=81, pad=0.3):
    """칸 ID의 깊이 지도 (H, W) float32 mm. size = (W, H) 이미지 크기. 칸 목록에 3D 정보가 없으면 None."""
    t = _tiles3d(str(tiles_path)).get(tile_id)
    if t is None:
        return None
    W, H = size
    cam, f = t['cam'], t['c'] - t['cam']
    f /= np.linalg.norm(f)
    r = np.cross(f, t['cam_up'])
    r /= np.linalg.norm(r)
    up = np.cross(r, f)
    tan_v = (VIEW_H_M / 2) / CAM_DIST_M
    s = np.linspace(-pad, 1 + pad, n)
    u, v = np.meshgrid(s, s)
    d = _grid_pt(t['grid'], u.ravel(), v.ravel()) - cam
    zc = d @ f
    px = ((d @ r) / (zc * tan_v * ASPECT) + 1) / 2 * W
    py = (1 - (d @ up) / (zc * tan_v)) / 2 * H
    ok = zc > 0
    gx, gy = np.meshgrid(np.arange(W) + 0.5, np.arange(H) + 0.5)
    pts, val = np.c_[px[ok], py[ok]], zc[ok] * 1000
    z = griddata(pts, val, (gx, gy), method='linear')
    if np.isnan(z).any():                                      # 곡면 바깥 가장자리: 가까운 값으로 채움
        z[np.isnan(z)] = griddata(pts, val, (gx[np.isnan(z)], gy[np.isnan(z)]), method='nearest')
    return z.astype(np.float32)


def save_depth(out_dir, depth):
    """depth.png (16비트, mm 그대로)와 보기용 depth_view.jpg (가까움 = 밝음)를 저장한다."""
    out_dir = Path(out_dir)
    cv2.imencode('.png', np.clip(np.rint(depth), 0, 65535).astype(np.uint16))[1].tofile(str(out_dir / 'depth.png'))
    lo, hi = float(depth.min()), float(depth.max())
    g = np.full(depth.shape, 128, np.uint8) if hi - lo < 1 else ((hi - depth) / (hi - lo) * 255).astype(np.uint8)
    view = cv2.applyColorMap(g, cv2.COLORMAP_VIRIDIS)
    cv2.putText(view, f'depth {lo:.0f}-{hi:.0f} mm', (12, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
    cv2.imencode('.jpg', view)[1].tofile(str(out_dir / 'depth_view.jpg'))
