"""Normalise every rendered cell image (*_tab.jpg, in place) at full resolution so the per-cell
renders become the single source for both the tablet and the 3D hull, joined as one surface.

The renders already line up with each other (weld bands, patches and the paint boundary run on
across cells). What breaks the hull into a grid is each render's own camera lighting: a greyish
haze / dark blotch at the same place in every cell. Per cell, on the paint pixels only (topside
blue, antifouling red), the deviation from one hull-wide paint colour is measured, blurred to a
large scale and removed. Small detail (defects, rust, spatter, drips, scratches) and everything that
is not paint (weld bands, patches) stay the render's own pixels at full resolution.
Run after syncing raw renders (build_hull_atlas --sync-from does this); the .normalized marker
keeps a second run from processing the same files twice.
"""
from __future__ import annotations

import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

# hull-wide paint colours (measured median of the renders' paint)
PAINT = {"blue": np.array([50.0, 68.0, 99.0]), "red": np.array([139.0, 79.0, 72.0])}
WORK = 4  # correction field is computed at 1/WORK resolution (it is smooth)
RADIUS = 18  # box-blur radius at work resolution (~ 1/16 of the cell width), applied twice


def _blur(m: np.ndarray, r: int) -> np.ndarray:
    k = 2 * r + 1
    pad = np.pad(m, r, mode="edge")
    c = np.vstack([np.zeros((1, pad.shape[1])), pad.cumsum(0)])
    v = (c[k:] - c[:-k]) / k
    c = np.hstack([np.zeros((v.shape[0], 1)), v.cumsum(1)])
    return (c[:, k:] - c[:, :-k]) / k


def paint_mask(a: np.ndarray) -> np.ndarray:
    """(H, W, 3) target colour per paint pixel, NaN elsewhere."""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    tgt = np.full(a.shape, np.nan, np.float32)
    # loose enough to catch hazy (greyed, lifted) paint, tight enough to leave grey/white bands and rust alone
    blue = (b > r + 8) & (b > g + 3) & (np.linalg.norm(a - PAINT["blue"], axis=-1) < 120)
    red = (r > b + 14) & (r > g + 12) & (b > 0.42 * r) & (np.linalg.norm(a - PAINT["red"], axis=-1) < 110)
    tgt[blue] = PAINT["blue"]
    tgt[red] = PAINT["red"]
    return tgt


def correction(a: np.ndarray) -> np.ndarray:
    h, w, _ = a.shape
    sw, sh = max(8, w // WORK), max(8, h // WORK)
    s = np.array(Image.fromarray(a.astype(np.uint8)).resize((sw, sh), Image.Resampling.BOX), dtype=np.float32)
    tgt = paint_mask(s)
    m = ~np.isnan(tgt[..., 0])
    diff = np.where(m[..., None], np.nan_to_num(tgt) - s, 0.0)
    mf = m.astype(np.float32)
    bm = _blur(_blur(mf, RADIUS), RADIUS)
    corr = np.stack([_blur(_blur(diff[..., k], RADIUS), RADIUS) for k in range(3)], -1) / (bm[..., None] + 0.02)
    corr *= np.clip(bm / 0.25, 0, 1)[..., None]  # fade out where there is little paint around
    up = [np.array(Image.fromarray(corr[..., k].astype(np.float32)).resize((w, h), Image.Resampling.BICUBIC)) for k in range(3)]
    return np.stack(up, -1)


def normalize(a: np.ndarray) -> np.ndarray:
    corr = correction(a)
    # correct only paint: pixels that become (close to) a hull paint colour once the haze is removed.
    # Catches the haze core that is too grey to look like paint, and leaves weld bands / patches
    # next to the paint (and rust, spatter, ...) untouched, so they do not pick up the paint tint.
    fixed = a + corr
    # the haze core shows up on the topside blue as a cool grey; weld-band steel is a warm grey
    d = np.linalg.norm(fixed - PAINT["blue"], axis=-1)
    paint = (~np.isnan(paint_mask(a)[..., 0])).astype(np.float32)
    grey = ((a.max(-1) - a.min(-1)) < 28) & (a[..., 2] >= a[..., 0])  # cool grey haze, not steel/rust
    hazed = np.clip((50.0 - d) / 20.0, 0, 1) * grey
    # rust stains inside a weld band look like red paint: only treat paint-coloured pixels as paint
    # where they sit in a mostly-paint neighbourhood
    paint *= np.clip((_blur(paint, 15) - 0.35) / 0.3, 0, 1)
    pm = np.maximum(paint, hazed).astype(np.float32)
    pm = np.clip(_blur(pm, 2) * 1.3, 0, 1)[..., None]
    return np.clip(a + corr * pm, 0, 255)


def _process(p: str) -> str:
    with Image.open(p) as im:
        a = np.array(im.convert("RGB"), dtype=np.float32)
    Image.fromarray(normalize(a).astype(np.uint8)).save(p, quality=90)
    return Path(p).name


def normalize_all(tiles_root: Path, _unused: Path | None = None) -> None:
    marker = tiles_root / ".normalized"
    done: set[str] = set(json.loads(marker.read_text())) if marker.is_file() else set()
    files = [str(f) for side in ("P", "S") for f in sorted((tiles_root / side).glob("*_tab.jpg"))]
    todo = [f for f in files if Path(f).name not in done]
    with ProcessPoolExecutor(max_workers=12) as ex:
        for name in ex.map(_process, todo, chunksize=8):
            done.add(name)
    marker.write_text(json.dumps(sorted(done)))
    print(f"normalised {len(todo)} cells")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    normalize_all(root / "public" / "assets" / "rendered_tiles")
