"""실측 용접 스캔(WID615 L6)에서 비드 높이맵을 뽑아 bead_data.js 를 만든다.

사용: py -3.14 make_bead_data.py <weld simulator build 폴더>
(그 폴더의 reconstruct_weld.py, .nc 원본, pythonlib 를 사용. 전선은 remove_wires 로 제거)
"""
import base64
import sys
from pathlib import Path

build = Path(sys.argv[1]).resolve()
sys.path[:0] = [str(build), str(build / "pythonlib")]
sys.dont_write_bytecode = True

import h5py
import numpy as np
import reconstruct_weld as rw

X0, X1 = 30.0, 205.0      # 시작부·크레이터를 뺀 정상 구간 (mm)
PXMM = 3                  # 출력 해상도
FOOT = 3.0                # 비드 양옆에서 모재 기준선을 잡는 폭 (mm)

with h5py.File(rw.SOURCE, "r") as f:
    cube = f["coordinates"][:].reshape(rw.GRID_ROWS, rw.GRID_COLS, 3)
cube, _ = rw.remove_wires(cube)
row_x = np.nanmedian(cube[:, :, 0], axis=1)


def profile(x, ys):
    """위치 x 의 횡단면 높이를 ys 에서 읽는다 (인접 스캔 행 평균)."""
    i = int(np.searchsorted(row_x, x))
    out = []
    for row in cube[max(0, i - 1):i + 2]:
        p = row[np.isfinite(row).all(axis=1)]
        p = p[np.argsort(p[:, 1])]
        out.append(np.interp(ys, p[:, 1], p[:, 2]))
    return np.median(out, axis=0)


xs = np.arange(X0, X1, 1 / PXMM)

# 평균 단면에서 비드 중심과 반폭을 찾는다. 모재 기준선은 양옆 평지의 직선 맞춤.
ys = np.arange(135.0, 218.0, 0.25)
mean = np.mean([profile(x, ys) for x in xs[::10]], axis=0)
flat = (ys < 152) | (ys > 200)
mean = mean - np.polyval(np.polyfit(ys[flat], mean[flat], 1), ys)
peak = int(np.argmax(mean))
lo = hi = peak
while lo > 0 and mean[lo] > 0.1 * mean[peak]:
    lo -= 1
while hi < len(ys) - 1 and mean[hi] > 0.1 * mean[peak]:
    hi += 1
center = (ys[lo] + ys[hi]) / 2
hw = round(float((ys[hi] - ys[lo]) / 2) + 1.0, 1)

sd = np.arange(-hw, hw + 1e-9, 1 / PXMM)
wide = np.arange(-hw - FOOT, hw + FOOT + 1e-9, 1 / PXMM)
left, right = wide < -hw, wide > hw
raw = np.array([profile(x, center + wide) for x in xs])
zl, zr = np.median(raw[:, left], axis=1), np.median(raw[:, right], axis=1)
yl, yr = wide[left].mean(), wide[right].mean()
base = zl[:, None] + (zr - zl)[:, None] * (sd - yl)[None, :] / (yr - yl)
height = raw[:, (wide >= -hw - 1e-6) & (wide <= hw + 1e-6)][:, :len(sd)] - base
height = np.clip(height, 0, None) * np.clip((hw - np.abs(sd)) / 1.5, 0, 1)

data = np.round(height * 1000).astype("<u2")
peak_mm = round(float(np.percentile(height.max(axis=1), 50)), 2)
js = (
    "// 자동 생성 (make_bead_data.py) — BAM WID615 L6 용접 후 스캔의 실측 비드 높이 (µm, uint16)\n"
    f"window.BEAD_SCAN = {{ pxmm: {PXMM}, nx: {data.shape[0]}, ny: {data.shape[1]}, hw_mm: {hw}, "
    f"peak_mm: {peak_mm},\n  b64: '{base64.b64encode(data.tobytes()).decode()}' }};\n"
)
Path(__file__).with_name("bead_data.js").write_text(js, encoding="utf-8")
print(f"center y={center:.1f} half width={hw} mm, median peak={peak_mm} mm, size={data.shape}")
