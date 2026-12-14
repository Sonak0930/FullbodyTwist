"""Build 4096x4096 WebGL texture atlases for batch-rendered hull plate tiles.

Usage:
    python scripts/build_hull_atlas.py
    python scripts/build_hull_atlas.py --sync-from "C:/Users/samsung/Desktop/hull_render/hull_plates/batch/out"
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from pathlib import Path
import numpy as np
from PIL import Image

ATLAS_SIZE = 4096
PAD_PX = 2
TARGET_ASPECT = 1.414  # 2970 / 2100 = 1.4142857

WRAP_W = 8192
WRAP_H = 2048
LX0 = -6.0
LX1 = 238.5
LSM = 31.5


def pick_grid(count: int) -> tuple[int, int]:
    best = (1, count)
    best_err = float("inf")
    approx_cols = max(1, round(math.sqrt(count / TARGET_ASPECT)))
    for cols in range(max(1, approx_cols - 3), approx_cols + 5):
        rows = math.ceil(count / cols)
        cell_w = ATLAS_SIZE / cols
        cell_h = ATLAS_SIZE / rows
        aspect = cell_w / cell_h
        err = abs(aspect - TARGET_ASPECT) + (cols * rows - count) * 0.002
        if err < best_err:
            best_err = err
            best = (cols, rows)
    return best


def sync_from_source(src_root: Path, tiles_root: Path) -> int:
    copied = 0
    (tiles_root / ".normalized").unlink(missing_ok=True)  # fresh raw renders: normalise again
    for side in ("P", "S"):
        src_dir = src_root / side if (src_root / side).is_dir() else None
        if src_dir is None and src_root.name == side:
            src_dir = src_root
        if src_dir is None or not src_dir.is_dir():
            continue
        dst_dir = tiles_root / side
        dst_dir.mkdir(parents=True, exist_ok=True)
        for pattern in ("*_tab.jpg", "*_labels.json"):
            for f in src_dir.glob(pattern):
                shutil.copy2(f, dst_dir / f.name)
                copied += 1
    return copied


def paste_with_extruded_border(
    atlas: Image.Image, tile_img: Image.Image, x0: int, y0: int, inner_w: int, inner_h: int
) -> None:
    resized = tile_img.convert("RGB").resize((inner_w, inner_h), Image.Resampling.LANCZOS)
    atlas.paste(resized, (x0, y0))

    # Extrude 1px edge strips into 2px pad gutter to prevent mipmap bleeding
    top_row = resized.crop((0, 0, inner_w, 1)).resize((inner_w, PAD_PX))
    bot_row = resized.crop((0, inner_h - 1, inner_w, inner_h)).resize((inner_w, PAD_PX))
    left_col = resized.crop((0, 0, 1, inner_h)).resize((PAD_PX, inner_h))
    right_col = resized.crop((inner_w - 1, 0, inner_w, inner_h)).resize((PAD_PX, inner_h))

    atlas.paste(top_row, (x0, y0 - PAD_PX))
    atlas.paste(bot_row, (x0, y0 + inner_h))
    atlas.paste(left_col, (x0 - PAD_PX, y0))
    atlas.paste(right_col, (x0 + inner_w, y0))


def build_side_atlas(side_dir: Path, out_dir: Path, side: str) -> dict | None:
    img_files = sorted(side_dir.glob("*_tab.jpg"))
    if not img_files:
        return None

    cols, rows = pick_grid(len(img_files))
    cell_w = ATLAS_SIZE // cols
    cell_h = ATLAS_SIZE // rows
    inner_w = max(8, cell_w - PAD_PX * 2)
    inner_h = max(8, cell_h - PAD_PX * 2)

    atlas = Image.new("RGB", (ATLAS_SIZE, ATLAS_SIZE), (22, 30, 42))
    uv_map: dict[str, list[float]] = {}

    for idx, img_path in enumerate(img_files):
        tile_id = img_path.name.replace("_tab.jpg", "")
        c = idx % cols
        r = idx // cols
        px0 = c * cell_w + PAD_PX
        py0 = r * cell_h + PAD_PX
        px1 = px0 + inner_w
        py1 = py0 + inner_h

        with Image.open(img_path) as im:
            paste_with_extruded_border(atlas, im, px0, py0, inner_w, inner_h)

        # Half-pixel inset UV bounds for Three.js flipY=true (vTop > vBot)
        u0 = round((px0 + 0.5) / ATLAS_SIZE, 6)
        u1 = round((px1 - 0.5) / ATLAS_SIZE, 6)
        v_top = round(1.0 - (py0 + 0.5) / ATLAS_SIZE, 6)
        v_bot = round(1.0 - (py1 - 0.5) / ATLAS_SIZE, 6)
        uv_map[tile_id] = [u0, v_top, u1, v_bot]

    atlas_name = f"atlas_{side}.jpg"
    atlas_path = out_dir / atlas_name
    atlas.save(atlas_path, format="JPEG", quality=88, optimize=True)

    return {
        "url": f"/assets/rendered_tiles/{atlas_name}",
        "size": ATLAS_SIZE,
        "count": len(img_files),
        "cols": cols,
        "rows": rows,
        "cellPx": [inner_w, inner_h],
        "fileKB": round(atlas_path.stat().st_size / 1024, 1),
        "tiles": uv_map,
    }


def deglare_tile(tile_arr: np.ndarray, layout_arr: np.ndarray) -> np.ndarray:
    """Remove Blender per-tile camera specular glare luminance AC terms (zero DC or RGB shift)."""
    h, w, _ = tile_arr.shape
    if h < 4 or w < 4:
        return tile_arr
    yy, xx = np.mgrid[0:h, 0:w]
    xn = (xx / max(1, w - 1) - 0.5) * 2.0
    yn = (yy / max(1, h - 1) - 0.5) * 2.0
    basis = np.stack([np.ones_like(xn), xn, yn, yn * yn, xn * yn], axis=-1).reshape(-1, 5)
    lum_t = (0.299 * tile_arr[:, :, 0] + 0.587 * tile_arr[:, :, 1] + 0.114 * tile_arr[:, :, 2]).reshape(-1)
    lum_l = (0.299 * layout_arr[:, :, 0] + 0.587 * layout_arr[:, :, 1] + 0.114 * layout_arr[:, :, 2]).reshape(-1)
    diff = lum_t - lum_l

    weights = np.ones(len(diff), dtype=np.float32)
    coef = np.zeros(5, dtype=np.float32)
    for _ in range(3):
        aw = basis * weights[:, None]
        coef, *_ = np.linalg.lstsq(aw, diff * weights, rcond=None)
        pred = basis @ coef
        res = np.abs(diff - pred)
        weights = 1.0 / np.maximum(8.0, res)

    ac_bias = (basis[:, 1:] @ coef[1:]).reshape(h, w)
    ac_bias = np.clip(ac_bias - float(ac_bias.mean()), -28.0, 28.0)
    return np.clip(tile_arr - ac_bias[:, :, None], 0.0, 255.0)


def flatten_tile_lighting(tile_arr: np.ndarray, layout_arr: np.ndarray) -> np.ndarray:
    """Per-cell Blender renders carry their own camera lighting (bright haze at the bottom,
    dark blotches at the top) and a white corner registration disc. On the 3D hull those
    repeat cell by cell and read as a patchwork. Keep only the cell's fine detail (defects,
    drips, weld, scratches) and take the large-scale tone from the continuous base paint."""
    h, w, _ = tile_arr.shape
    if h < 6 or w < 6:
        return tile_arr
    # white corner disc (top-left, ~4.5% of width) -> base paint
    rr = max(2, int(round(w * 0.06)))
    yy, xx = np.mgrid[0:rr, 0:rr]
    disc = (xx * xx + yy * yy) <= rr * rr
    tile_arr = tile_arr.copy()
    tile_arr[:rr, :rr][disc] = layout_arr[:rr, :rr][disc]
    r = max(2, min(h, w) // 5)
    low_t = np.stack([_box_blur(tile_arr[:, :, c], r) for c in range(3)], axis=-1)
    low_l = np.stack([_box_blur(layout_arr[:, :, c], r) for c in range(3)], axis=-1)
    out = tile_arr - low_t + low_l
    # crisp base-layout markings (draft marks, boot-top line) stay sharp instead of blurred
    hi_l = layout_arr - low_l
    mk = np.clip((np.abs(hi_l).max(axis=2) - 30.0) / 40.0, 0.0, 1.0)
    mk = _box_blur(mk, 1)[:, :, None]
    out = out * (1.0 - mk) + layout_arr * mk
    return np.clip(out, 0.0, 255.0)


def _box_blur(m: np.ndarray, r: int) -> np.ndarray:
    if r <= 0:
        return m
    k = 2 * r + 1
    pad = np.pad(m, r, mode="edge")
    c = pad.cumsum(0)
    c = np.vstack([np.zeros((1, c.shape[1])), c])
    v = (c[k:] - c[:-k]) / k
    c = v.cumsum(1)
    c = np.hstack([np.zeros((c.shape[0], 1)), c])
    return (c[:, k:] - c[:, :-k]) / k


def add_continuous_paint_detail(base_arr: np.ndarray, pbr_dir: Path) -> np.ndarray:
    """Give the whole wrap the same fine paint/steel grain the rendered cells carry (CC0 PBR,
    tiled continuously over the developed hull), so rendered and unrendered areas read as one
    plate. ~33 px per metre on the wrap; one texture repeat = 6 m."""
    src = pbr_dir / "painted_steel" / "color_1k.jpg"
    rust = pbr_dir / "rust" / "color_1k.jpg"
    if not src.is_file():
        return base_arr
    h, w, _ = base_arr.shape
    rep = 200

    def tiled_lum(path: Path, size: int) -> np.ndarray:
        with Image.open(path) as im:
            g = np.array(im.convert("L").resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)
        g = g - _box_blur(g, max(2, size // 24))
        g /= max(1e-3, float(g.std()))
        return np.tile(g, (h // size + 1, w // size + 1))[:h, :w]

    fine = tiled_lum(src, rep)
    if rust.is_file():
        fine = 0.65 * fine + 0.35 * tiled_lum(rust, 330)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mott = (np.sin(xx * 0.0131 + np.sin(yy * 0.021) * 2.0) + np.sin(yy * 0.0173 + np.sin(xx * 0.0047) * 3.0)) * 0.5
    lum = base_arr.mean(axis=2, keepdims=True)
    amp = 0.035 * fine[:, :, None] + 0.018 * mott[:, :, None]
    return np.clip(base_arr + amp * np.maximum(lum, 40.0), 0.0, 255.0)


def match_tile_tone(tile_arr: np.ndarray, layout_arr: np.ndarray) -> np.ndarray:
    """Colour-match a rendered cell to the continuous base paint so cells do not read as tiles.

    For each paint class of the base layout inside the cell (antifouling red, topside blue,
    primer band, ...), only the rendered pixels that look like that cell's own paint are
    re-graded onto the base colour. Contaminants (rust, spatter, weld, marking, salt) differ
    from the paint colour and keep their rendered colour, so camera-relevant detail is untouched.
    """
    h, w, _ = tile_arr.shape
    if h < 4 or w < 4:
        return tile_arr
    q = (layout_arr // 24).astype(np.int32)
    key = q[:, :, 0] * 4096 + q[:, :, 1] * 64 + q[:, :, 2]
    vals, counts = np.unique(key, return_counts=True)
    out = tile_arr.copy()
    for v, n in zip(vals, counts):
        if n < 0.06 * h * w:
            continue
        m = key == v
        med_t = np.median(tile_arr[m], axis=0)
        med_l = np.median(layout_arr[m], axis=0)
        mb = _box_blur(m.astype(np.float32), 2)
        d = np.linalg.norm(tile_arr - med_t[None, None, :], axis=2)
        wgt = mb * np.exp(-((d / 38.0) ** 2))
        graded = tile_arr - med_t[None, None, :] + med_l[None, None, :]
        out += wgt[:, :, None] * (graded - tile_arr)
    return np.clip(out, 0.0, 255.0)


def make_base_arr(layout_ps_path: Path) -> np.ndarray:
    with Image.open(layout_ps_path) as lay_im:
        base_img = lay_im.convert("RGB").resize((WRAP_W, WRAP_H), Image.Resampling.LANCZOS)
    base_arr = np.clip(np.array(base_img, dtype=np.float32) * 1.14 + 12.0, 0.0, 255.0)
    return add_continuous_paint_detail(base_arr, layout_ps_path.parent / "pbr")


def regrade_base_paint(base_arr: np.ndarray) -> np.ndarray:
    """Areas no render covers (bulb, stem, stern) show the base layout paint. Move its red and
    blue to the same hull-wide paint colours the normalised renders use, so they read as one."""
    from normalize_tiles import PAINT
    out = base_arr.copy()
    r, g, b = base_arr[..., 0], base_arr[..., 1], base_arr[..., 2]
    for name, m in (("red", (r > b + 40) & (r > g + 40)), ("blue", (b > r + 25) & (b > g + 10))):
        if m.sum() < 1000:
            continue
        med = np.median(base_arr[m][:: max(1, int(m.sum() // 200000))], axis=0)
        d = np.linalg.norm(base_arr - med, axis=-1)
        w = np.exp(-((d / 60.0) ** 2))[..., None]
        out += w * (PAINT[name] - med)
    return np.clip(out, 0.0, 255.0)


def cell_rect(meta: dict, side: str) -> tuple[int, int, int, int] | None:
    wm = meta.get("window_m")
    if not wm or "x" not in wm or "s" not in wm:
        return None
    half_h = WRAP_H // 2
    y_off = 0 if side == "P" else half_h
    x0, x1 = float(wm["x"][0]), float(wm["x"][1])
    s0, s1 = float(wm["s"][0]), float(wm["s"][1])
    ix0 = max(0, min(WRAP_W, int(round((x0 - LX0) / (LX1 - LX0) * WRAP_W))))
    ix1 = max(0, min(WRAP_W, int(round((x1 - LX0) / (LX1 - LX0) * WRAP_W))))
    iy0 = max(y_off, min(y_off + half_h, y_off + int(round((s0 / LSM) * half_h))))
    iy1 = max(y_off, min(y_off + half_h, y_off + int(round((s1 / LSM) * half_h))))
    return ix0, iy0, ix1, iy1


def build_seamless_hull_wrap(tiles_root: Path, layout_ps_path: Path) -> dict | None:
    if not layout_ps_path.is_file():
        return None

    base_arr = make_base_arr(layout_ps_path)
    # cells already normalised at full resolution (normalize_tiles.py): paste them as they are,
    # so the 3D hull and the tablet show exactly the same picture
    pre_normalized = (tiles_root / ".normalized").is_file()
    if pre_normalized:
        base_arr = regrade_base_paint(base_arr)
    out_arr = base_arr.copy()
    cov = np.zeros((WRAP_H, WRAP_W), dtype=bool)
    half_h = WRAP_H // 2

    horiz_edges: list[tuple[int, int, int]] = []
    vert_edges: list[tuple[int, int, int]] = []
    placed_count = 0

    for side in ("P", "S"):
        side_dir = tiles_root / side
        if not side_dir.is_dir():
            continue
        y_off = 0 if side == "P" else half_h
        for lbl_path in sorted(side_dir.glob("*_labels.json")):
            tid = lbl_path.name.replace("_labels.json", "")
            img_path = side_dir / f"{tid}_tab.jpg"
            if not img_path.is_file():
                continue
            meta = json.loads(lbl_path.read_text(encoding="utf-8"))
            wm = meta.get("window_m")
            if not wm or "x" not in wm or "s" not in wm:
                continue
            x0, x1 = float(wm["x"][0]), float(wm["x"][1])
            s0, s1 = float(wm["s"][0]), float(wm["s"][1])

            ix0 = max(0, min(WRAP_W, int(round((x0 - LX0) / (LX1 - LX0) * WRAP_W))))
            ix1 = max(0, min(WRAP_W, int(round((x1 - LX0) / (LX1 - LX0) * WRAP_W))))
            iy0 = max(y_off, min(y_off + half_h, y_off + int(round((s0 / LSM) * half_h))))
            iy1 = max(y_off, min(y_off + half_h, y_off + int(round((s1 / LSM) * half_h))))
            tw = ix1 - ix0
            th = iy1 - iy0
            if tw < 2 or th < 2:
                continue

            with Image.open(img_path) as tim:
                resized = tim.convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
            tile_arr = np.array(resized, dtype=np.float32)
            if pre_normalized:
                # render background outside the hull (flat dark grey wedges at the bow/stern cells)
                # -> keep the base paint there
                bg = ((tile_arr.max(-1) - tile_arr.min(-1)) < 10) & (tile_arr.mean(-1) < 80)
                bg = _box_blur(bg.astype(np.float32), 2)[..., None] > 0.3
                out_arr[iy0:iy1, ix0:ix1] = np.where(bg, base_arr[iy0:iy1, ix0:ix1], tile_arr)
            else:
                deglared = deglare_tile(tile_arr, base_arr[iy0:iy1, ix0:ix1])
                toned = match_tile_tone(deglared, base_arr[iy0:iy1, ix0:ix1])
                out_arr[iy0:iy1, ix0:ix1] = flatten_tile_lighting(toned, base_arr[iy0:iy1, ix0:ix1])
            cov[iy0:iy1, ix0:ix1] = True
            placed_count += 1

            horiz_edges.append((iy0, ix0, ix1))
            horiz_edges.append((iy1, ix0, ix1))
            vert_edges.append((ix0, iy0, iy1))
            vert_edges.append((ix1, iy0, iy1))

    if placed_count == 0:
        return None

    # 1. Feather inward at unrendered layout_PS.png borders with smooth cosine ramp
    steps = 10
    dist = np.full((WRAP_H, WRAP_W), steps + 1, dtype=np.int16)
    dist[~cov] = 0
    for _ in range(steps):
        nb = dist.copy()
        nb[1:, :] = np.minimum(nb[1:, :], dist[:-1, :] + 1)
        nb[:-1, :] = np.minimum(nb[:-1, :], dist[1:, :] + 1)
        nb[:, 1:] = np.minimum(nb[:, 1:], dist[:, :-1] + 1)
        nb[:, :-1] = np.minimum(nb[:, :-1], dist[:, 1:] + 1)
        dist = nb

    feather_mask = cov & (dist <= steps)
    if np.any(feather_mask):
        alpha = 0.5 * (1.0 - np.cos(np.pi * dist[feather_mask].astype(np.float32) / steps))
        out_arr[feather_mask] = (
            base_arr[feather_mask] * (1.0 - alpha[:, None])
            + out_arr[feather_mask] * alpha[:, None]
        )

    # 2. Narrow 2 px cross-seam leveling where both sides are rendered tiles
    pre_seam = out_arr.copy()
    for y, xa, xb in horiz_edges:
        if y < 2 or y >= WRAP_H - 1 or y == half_h:
            continue
        both = cov[y - 2, xa:xb] & cov[y - 1, xa:xb] & cov[y, xa:xb] & cov[y + 1, xa:xb]
        if not np.any(both):
            continue
        mid = 0.5 * (pre_seam[y - 1, xa:xb] + pre_seam[y, xa:xb])
        out_arr[y - 1, xa:xb][both] = pre_seam[y - 1, xa:xb][both] * 0.55 + mid[both] * 0.45
        out_arr[y, xa:xb][both] = pre_seam[y, xa:xb][both] * 0.55 + mid[both] * 0.45
        out_arr[y - 2, xa:xb][both] = pre_seam[y - 2, xa:xb][both] * 0.78 + mid[both] * 0.22
        out_arr[y + 1, xa:xb][both] = pre_seam[y + 1, xa:xb][both] * 0.78 + mid[both] * 0.22

    for x, ya, yb in vert_edges:
        if x < 2 or x >= WRAP_W - 1:
            continue
        both = cov[ya:yb, x - 2] & cov[ya:yb, x - 1] & cov[ya:yb, x] & cov[ya:yb, x + 1]
        if not np.any(both):
            continue
        mid = 0.5 * (pre_seam[ya:yb, x - 1] + pre_seam[ya:yb, x])
        out_arr[ya:yb, x - 1][both] = pre_seam[ya:yb, x - 1][both] * 0.55 + mid[both] * 0.45
        out_arr[ya:yb, x][both] = pre_seam[ya:yb, x][both] * 0.55 + mid[both] * 0.45
        out_arr[ya:yb, x - 2][both] = pre_seam[ya:yb, x - 2][both] * 0.78 + mid[both] * 0.22
        out_arr[ya:yb, x + 1][both] = pre_seam[ya:yb, x + 1][both] * 0.78 + mid[both] * 0.22

    wrap_name = "hull_rendered_PS.jpg"
    wrap_path = tiles_root / wrap_name
    Image.fromarray(np.clip(out_arr, 0, 255).astype(np.uint8)).save(
        wrap_path, format="JPEG", quality=90, optimize=True
    )

    return {
        "url": f"/assets/rendered_tiles/{wrap_name}",
        "width": WRAP_W,
        "height": WRAP_H,
        "count": placed_count,
        "fileKB": round(wrap_path.stat().st_size / 1024, 1),
    }


def rebuild_manifest(tiles_root: Path) -> None:
    reach_path = tiles_root.parent.parent / "kcs_sim" / "robot" / "reach.json"
    reach = json.loads(reach_path.read_text(encoding="utf-8")) if reach_path.is_file() else {}

    manifest_tiles: dict[str, dict] = {}
    for side in ("P", "S"):
        side_dir = tiles_root / side
        if not side_dir.is_dir():
            continue
        for img_path in sorted(side_dir.glob("*_tab.jpg")):
            tid = img_path.name.replace("_tab.jpg", "")
            lbl_path = side_dir / f"{tid}_labels.json"
            weld_m = 0.0
            label_count = 0
            if lbl_path.is_file():
                meta = json.loads(lbl_path.read_text(encoding="utf-8"))
                weld_m = float(meta.get("weld_m", 0.0) or 0.0)
                label_count = len(meta.get("labels", []) or [])
            manifest_tiles[tid] = {
                "id": tid,
                "weld_m": round(weld_m, 2),
                "label_count": label_count,
                "reachable": isinstance(reach.get(tid), list),
                "imgUrl": f"/assets/rendered_tiles/{side}/{img_path.name}",
                "labelsUrl": f"/assets/rendered_tiles/{side}/{tid}_labels.json",
            }

    ordered = sorted(
        manifest_tiles.keys(),
        key=lambda tid: (
            0 if manifest_tiles[tid]["reachable"] else 1,
            0 if manifest_tiles[tid]["weld_m"] > 0 else 1,
            -manifest_tiles[tid]["weld_m"],
            tid,
        ),
    )
    default_tile = "P-c25-r03" if "P-c25-r03" in manifest_tiles else (ordered[0] if ordered else "P-c25-r03")
    manifest = {
        "defaultTile": default_tile,
        "orderedReachable": ordered,
        "tiles": manifest_tiles,
    }
    (tiles_root / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 4K WebGL hull tile texture atlases.")
    parser.add_argument("--sync-from", type=str, default="", help="Optional external rendered out/ folder")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent.parent
    tiles_root = project_root / "public" / "assets" / "rendered_tiles"

    if args.sync_from:
        copied = sync_from_source(Path(args.sync_from), tiles_root)
        print(f"Synced {copied} files from {args.sync_from}")
        # the batch renders bake a white quarter-disc into every cell's top-left corner: remove it
        from fix_tile_corner import main as fix_corners
        fix_corners([str(tiles_root)])
        # make the renders the single source: normalise each cell at full res (tone/lighting from
        # the continuous hull paint, all detail incl. weld bands from the render)
        from normalize_tiles import normalize_all
        normalize_all(tiles_root)
        # then even out what is left right at the cell edges, neighbour against neighbour
        (tiles_root / ".seamed").unlink(missing_ok=True)
        from match_seams import match_all
        match_all(tiles_root)
        rebuild_manifest(tiles_root)

    sides: dict[str, dict] = {}
    total = 0
    for side in ("P", "S"):
        side_dir = tiles_root / side
        if not side_dir.is_dir():
            continue
        info = build_side_atlas(side_dir, tiles_root, side)
        if info:
            sides[side] = info
            total += info["count"]
            print(
                f"Side {side}: packed {info['count']} tiles into {info['cols']}x{info['rows']} "
                f"({info['cellPx'][0]}x{info['cellPx'][1]} px/tile) -> {info['url']} ({info['fileKB']} KB)"
            )

    layout_ps_path = project_root / "public" / "kcs_sim" / "tex" / "layout_PS.png"
    wrap_info = build_seamless_hull_wrap(tiles_root, layout_ps_path)
    if wrap_info:
        print(
            f"Hull wrap: {wrap_info['count']} tiles merged at {wrap_info['width']}x{wrap_info['height']} "
            f"-> {wrap_info['url']} ({wrap_info['fileKB']} KB)"
        )

    atlas_meta = {"version": 2, "totalTiles": total, "sides": sides, "hullWrap": wrap_info}
    (tiles_root / "atlas.json").write_text(json.dumps(atlas_meta, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote atlas.json ({total} total tiles)")


if __name__ == "__main__":
    main()
