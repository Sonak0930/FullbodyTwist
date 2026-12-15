"""Match neighbouring cell images along their shared edges (in place on *_tab.jpg), so the hull
reads as one surface with no faint cell borders.

After normalize_tiles.py each cell's paint is close to the hull-wide colour, but small differences
remain right at the cell edges. For every shared edge the paint colour profile along the edge is
measured on both sides and each side is moved half-way toward the other. The per-edge offsets are
spread over the cell with a smooth (Coons) blend, applied to paint pixels only, so weld bands,
patches and defects stay untouched. Neighbours: c+1 = right, r+1 = below (files unmirrored).
"""
from __future__ import annotations

import json
import re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from normalize_tiles import PAINT, _blur, paint_mask

DEPTH = 24  # px strip depth along each edge
SMOOTH = 90  # px half-width of smoothing along the edge (the haze is broad; keeps offsets from streaking)
ID = re.compile(r"([PS])-c(\d+)-r(\d+)_tab\.jpg$")


def _load(p: str) -> np.ndarray:
    with Image.open(p) as im:
        return np.array(im.convert("RGB"), dtype=np.float32)


def _dev(a: np.ndarray) -> np.ndarray:
    """Deviation from the hull paint colour on paint pixels, NaN elsewhere."""
    tgt = paint_mask(a)
    return a - tgt


def _profile(strip: np.ndarray, axis: int) -> np.ndarray:
    """nan-aware mean across the strip depth, then nan-aware smoothing along the edge -> (L, 3)."""
    m = ~np.isnan(strip[..., 0])
    s = np.where(m[..., None], strip, 0.0).sum(axis)
    n = m.sum(axis).astype(np.float32)
    k = 2 * SMOOTH + 1
    ker = np.ones(k, np.float32)
    ss = np.stack([np.convolve(s[:, c], ker, "same") for c in range(3)], -1)
    nn = np.convolve(n, ker, "same")
    out = ss / np.maximum(nn, 1)[:, None]
    out[nn < DEPTH * 40] = np.nan  # need enough paint along the edge to trust the profile
    return out


def _edges(p: str) -> tuple[str, dict]:
    d = _dev(_load(p))
    return p, {
        "L": _profile(d[:, :DEPTH], 1),
        "R": _profile(d[:, -DEPTH:], 1),
        "T": _profile(d[:DEPTH], 0),
        "B": _profile(d[-DEPTH:], 0),
    }


def _apply(args: tuple[str, dict]) -> None:
    p, off = args
    a = _load(p)
    h, w, _ = a.shape
    z = lambda n: np.zeros((n, 3), np.float32)  # noqa: E731
    L, R = off.get("L", z(h)), off.get("R", z(h))
    T, B = off.get("T", z(w)), off.get("B", z(w))
    u = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
    v = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    c00, c10 = 0.5 * (L[0] + T[0]), 0.5 * (R[0] + T[-1])
    c01, c11 = 0.5 * (L[-1] + B[0]), 0.5 * (R[-1] + B[-1])
    F = ((1 - u) * L[:, None] + u * R[:, None] + (1 - v) * T[None] + v * B[None]
         - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11))
    pm = (~np.isnan(paint_mask(a)[..., 0])).astype(np.float32)
    pm = np.clip(_blur(pm, 2) * 1.3, 0, 1)[..., None]
    Image.fromarray(np.clip(a + F * pm, 0, 255).astype(np.uint8)).save(p, quality=90)


def _half(own: np.ndarray, nbr: np.ndarray) -> np.ndarray:
    o = 0.5 * (nbr - own)
    o[np.isnan(o)] = 0.0
    o = np.clip(o, -14.0, 14.0)
    # fill gaps (bands) smoothly instead of hard zeros: light blur along the edge
    return np.stack([_blur(o[:, c][:, None], 40)[:, 0] for c in range(3)], -1).astype(np.float32)


def match_all(tiles_root: Path) -> None:
    marker = tiles_root / ".seamed"
    if marker.is_file():
        print("seams already matched")
        return
    files = {}
    for side in ("P", "S"):
        for f in (tiles_root / side).glob("*_tab.jpg"):
            m = ID.search(f.name)
            if m:
                files[(m[1], int(m[2]), int(m[3]))] = str(f)
    with ProcessPoolExecutor(max_workers=12) as ex:
        prof = dict(ex.map(_edges, files.values(), chunksize=8))
        jobs = []
        for (s, c, r), p in files.items():
            e, off = prof[p], {}
            for side, key, opp in (("R", (s, c + 1, r), "L"), ("L", (s, c - 1, r), "R"),
                                   ("B", (s, c, r + 1), "T"), ("T", (s, c, r - 1), "B")):
                q = files.get(key)
                if q and len(prof[q][opp]) == len(e[side]):
                    off[side] = _half(e[side], prof[q][opp])
            jobs.append((p, off))
        list(ex.map(_apply, jobs, chunksize=8))
    marker.write_text(json.dumps({"cells": len(files)}))
    print(f"matched seams on {len(files)} cells")


if __name__ == "__main__":
    match_all(Path(__file__).resolve().parent.parent / "public" / "assets" / "rendered_tiles")
