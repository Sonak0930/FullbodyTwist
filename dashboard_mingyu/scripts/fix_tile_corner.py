"""Remove the white quarter-disc that the hull_render batch bakes into the top-left corner of every
cell image (r ~= 50 px on the 1196x846 tab image, ~124 mm; not a labelled defect, same in every cell).
Pixels inside the quarter disc that are whitish are replaced with paint copied from just right of the
disc (same girth band), with a soft edge. Usage: python scripts/fix_tile_corner.py [files or dirs]"""
from __future__ import annotations
import sys
from pathlib import Path
import numpy as np
from PIL import Image



def fix(arr: np.ndarray) -> tuple[np.ndarray, int]:
    h, w, _ = arr.shape
    lum = arr.mean(2)
    c0 = arr[0, 0]
    if lum[0, 0] <= 140 or (c0.max() - c0.min()) >= 45:
        return arr, 0
    # disc radius varies per cell (~50-65 px): walk along both edges while it stays whitish
    lim = int(w * 0.1)
    ex = next((k for k in range(lim) if lum[0, k] <= 140), lim)
    ey = next((k for k in range(lim) if lum[k, 0] <= 140), lim)
    if ex >= lim or ey >= lim or abs(ex - ey) > 12:  # not a round corner disc (e.g. a band running off the edge)
        return arr, 0
    r = max(ex, ey) + 3
    n = r + 5
    yy, xx = np.mgrid[0:n, 0:n]
    d = np.sqrt(xx * xx + yy * yy)
    # whole disc incl. its bright rim, soft 3 px edge
    a = np.clip((r + 1.0 - d) / 3.0, 0.0, 1.0)[..., None].astype(np.float32)
    src = arr[:n, n + 4: 2 * n + 4]  # same rows, just right of the disc (mirrored so it joins seamlessly)
    if src.shape[1] < n:
        return arr, 0
    out = arr.copy()
    out[:n, :n] = arr[:n, :n] * (1 - a) + src[:, ::-1] * a
    return out, int((d <= r).sum())


def main(paths: list[str]) -> None:
    files: list[Path] = []
    for p in paths:
        q = Path(p)
        files += sorted(q.rglob("*_tab.jpg")) if q.is_dir() else [q]
    n = 0
    for f in files:
        arr = np.asarray(Image.open(f).convert("RGB"), np.float32)
        out, k = fix(arr)
        if k:
            Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(f, quality=90)
            n += 1
    print(f"fixed {n} of {len(files)}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["public/assets/rendered_tiles"])
