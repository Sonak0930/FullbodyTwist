"""BAM WID615 L6 용접 스캔(.nc)에서 비드 단면을 뽑아 시뮬레이터 수식(detectWeldBeads)의 상수를 맞춘다.
사용: python scripts/fit_bead_profile.py <WID615_L6_T1_scan_post.nc>
데이터: Chaurasia et al., Tandem-GMAW experimental data, Zenodo 21824586 (CC-BY 4.0)
"""
import sys, json
import h5py, numpy as np
from scipy.ndimage import median_filter

f = h5py.File(sys.argv[1], "r")
xyz = f["coordinates"][:]                      # (프로파일 1453, 점 2048, xyz)
X, Y, Z = xyz[..., 0], xyz[..., 1], xyz[..., 2]
ok = np.isfinite(Z)
print("shape", xyz.shape, "valid", ok.sum())
for n, a in zip("XYZ", (X, Y, Z)):
    v = a[ok]; print(n, "min %.2f p1 %.2f med %.2f p99 %.2f max %.2f" % (v.min(), *np.percentile(v, [1, 50, 99]), v.max()))
# 프로파일마다 X, Y가 거의 일정한지 (격자형인지)
print("X per profile std (mean over profiles):", np.nanmean(np.nanstd(X, axis=1)))
print("Y per point std (over profiles):", np.nanmean(np.nanstd(Y, axis=0)))
print("X step mean:", np.nanmean(np.diff(np.nanmean(X, axis=1))), "Y step mean:", np.nanmean(np.diff(np.nanmean(Y, axis=0))))

# ---- 프로파일마다 공통 Y 격자에 올리고(스파이크는 중앙값 필터로 제거) 모재 평면을 빼 비드 높이를 구한다
yg = np.arange(127.0, 223.0, 0.1)
H = np.full((xyz.shape[0], yg.size), np.nan)
for i in range(xyz.shape[0]):
    m = ok[i]
    if m.sum() < 500: continue
    y, z = Y[i][m], Z[i][m]
    o = np.argsort(y); y, z = y[o], z[o]
    z = median_filter(z, size=9, mode="nearest")
    zi = np.interp(yg, y, z, left=np.nan, right=np.nan)
    side = ((yg < 152) | (yg > 198)) & np.isfinite(zi)       # 비드 밖(모재)
    if side.sum() < 300: continue
    c = np.polyfit(yg[side], zi[side], 1)
    r = zi[side] - np.polyval(c, yg[side])
    keep = np.abs(r) < 3 * np.std(r) + 0.05                     # 모재의 튀는 점 한 번 더 제거
    c = np.polyfit(yg[side][keep], zi[side][keep], 1)
    H[i] = zi - np.polyval(c, yg)
xs = np.nanmean(X, axis=1)


res = []
for i in range(H.shape[0]):
    h = H[i]
    if not np.isfinite(h).any(): continue
    core = (yg > 150) & (yg < 200)
    hh = np.where(np.isfinite(h) & core, h, 0)
    pk = np.nanmax(hh)
    if pk < 0.6: continue
    above = np.where(hh > 0.15 * pk)[0]
    half = np.where(hh > 0.5 * pk)[0]
    w_base = (above[-1] - above[0]) * 0.1; w_half = (half[-1] - half[0]) * 0.1
    cen = (yg[above[0]] + yg[above[-1]]) / 2
    res.append((xs[i], pk, w_base, w_half, cen, np.trapezoid(hh, yg)))
R = np.array(res)
print("profiles with bead:", len(R))
for lo, hi in [(0, 30), (30, 60), (60, 120), (120, 180), (180, 230), (230, 290)]:
    s = (R[:, 0] >= lo) & (R[:, 0] < hi)
    if s.sum(): print("X %3d-%3d: n=%4d  peak %.2f  w15%% %.1f  FWHM %.1f  center %.1f" % (lo, hi, s.sum(), *np.nanmean(R[s, 1:5], axis=0)))

# ---- 깨끗한 구간만: 시작/크레이터(X<35, X>230)와 가로지르는 사선 물체(피크 >4mm)는 뺀다
cl = (R[:, 0] > 35) & (R[:, 0] < 230) & (R[:, 1] < 4.0)
C = R[cl]
print("\nclean profiles:", len(C))
q = lambda a: "p10 %.2f  med %.2f  p90 %.2f  std %.2f" % (*np.percentile(a, [10, 50, 90]), np.std(a))
print("peak h (mm):", q(C[:, 1]))
print("base width (mm, >15%% peak):", q(C[:, 2]))
print("FWHM (mm):", q(C[:, 3]))
print("center (mm):", q(C[:, 4]))
# 길이 방향 흔들림: 폭·높이의 평균 대비 변동계수, 중심의 표준편차
print("CV peak %.3f  CV width %.3f  center std %.3f mm" % (np.std(C[:, 1]) / np.mean(C[:, 1]), np.std(C[:, 2]) / np.mean(C[:, 2]), np.std(C[:, 4])))

# ---- 단면 모양: 폭·중심으로 정규화(t=-1..1)해 평균 후 h/H = (cos(pi/2 t))^p 와 슈퍼가우스 (1-|t|^a)^b 를 맞춘다
from scipy.optimize import least_squares
ts = np.linspace(-1, 1, 81); prof = []
for i in range(H.shape[0]):
    if not (35 < xs[i] < 230) or not np.isfinite(H[i]).any(): continue
    h = np.where(np.isfinite(H[i]), H[i], 0); core = (yg > 150) & (yg < 200)
    hc = np.where(core, h, 0); pk = hc.max()
    if pk < 0.6 or pk > 4.0: continue
    ab = np.where(hc > 0.15 * pk)[0]; a0, a1 = yg[ab[0]], yg[ab[-1]]
    t = (yg - (a0 + a1) / 2) / ((a1 - a0) / 2)
    prof.append(np.interp(ts, t, h / pk, left=0, right=0))
P = np.mean(prof, axis=0)
print("profiles used for shape:", len(prof))
cos_p = lambda p, t: np.clip(np.cos(np.pi / 2 * t), 0, None) ** p[0]
sg = lambda p, t: np.clip(1 - np.abs(t) ** p[0], 0, None) ** p[1]
r1 = least_squares(lambda p: cos_p(p, ts) - P, [1.4]); r2 = least_squares(lambda p: sg(p, ts) - P, [3.0, 1.0])
print("cos^p   p=%.2f  rmse=%.3f" % (r1.x[0], np.sqrt(np.mean(r1.fun ** 2))))
print("(1-|t|^a)^b  a=%.2f b=%.2f  rmse=%.3f" % (*r2.x, np.sqrt(np.mean(r2.fun ** 2))))
print("current sim (cos^1.4) rmse vs data: %.3f" % np.sqrt(np.mean((cos_p([1.4], ts) - P) ** 2)))
print("mean normalized profile at t=0,.25,.5,.75,.9:", [round(float(np.interp(v, ts, P)), 2) for v in (0, .25, .5, .75, .9)])
json.dump(dict(peak_med=float(np.median(C[:, 1])), width_med=float(np.median(C[:, 2])), cv_peak=float(np.std(C[:, 1]) / np.mean(C[:, 1])),
    cv_width=float(np.std(C[:, 2]) / np.mean(C[:, 2])), center_std=float(np.std(C[:, 4])), sg_a=float(r2.x[0]), sg_b=float(r2.x[1]), cos_p=float(r1.x[0])),
    open("scripts/.bead_fit.json", "w"), indent=1)

# ---- 진폭까지 같이 맞춘 단면: h/pkmed = A (1-|t|^a)^b
sga = lambda p, t: p[2] * np.clip(1 - np.abs(t) ** p[0], 0, None) ** p[1]
r3 = least_squares(lambda p: sga(p, ts) - P, [0.6, 0.3, 0.9])
print("amplitude fit: a=%.2f b=%.2f A=%.2f rmse=%.3f  -> center height ~ %.2f mm" % (*r3.x, np.sqrt(np.mean(r3.fun ** 2)), r3.x[2] * np.median(C[:, 1])))

# ---- 길이 방향 요철: 가운데(|t|<.5) 높이를 X 방향으로 보고 주기를 본다 (사선 물체가 없는 X 125~230)
sel = [(i) for i in range(H.shape[0]) if 125 < xs[i] < 230 and np.isfinite(H[i]).any()]
cen = np.array([np.nanmean(H[i][(yg > 170) & (yg < 181)]) for i in sel]); xx = xs[sel]
d = cen - np.polyval(np.polyfit(xx, cen, 2), xx)
F = np.abs(np.fft.rfft(d * np.hanning(d.size))); fr = np.fft.rfftfreq(d.size, d=0.2)
top = np.argsort(F[1:])[::-1][:5] + 1
print("centerline height std %.3f mm  (detrended, X125-230)" % d.std())
print("dominant wavelengths (mm):", [round(1 / fr[k], 1) for k in top], " amps:", [round(float(F[k] * 2 / np.hanning(d.size).sum()), 3) for k in top])
hf = d - np.convolve(d, np.ones(15) / 15, mode="same")
print("fine ripple (<3mm) std %.3f mm" % hf[10:-10].std())
