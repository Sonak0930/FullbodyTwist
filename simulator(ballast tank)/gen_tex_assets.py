"""Bundle the mapping textures (tex_dataset/images + draft labels) into tex_assets.js for index.html.

Each image covers 1000 x 562 mm of steel. For mapping, the script finds the weld line of each image from its
damaged_primer band (the scorched band always runs along the weld): the band's principal axis gives the
line point and direction, in metres of the image (x right, y down). Deck images have the weld on an image
edge, so their line is that edge and the band lies on one side of it.

Usage: python gen_tex_assets.py            (reads tex_dataset/, writes tex_assets.js)
Output: window.TEXSET = [{kind, name, img, labels:[[cls, x0,y0,x1,y1,...] normalised], axis:{cx,cy,dx,dy,ratio,edge}}]
        window.PRIMER = {img, rgb, size}   seamless bare-plate texture (size m square) built from clean primer windows
"""
import base64, io, json
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
DS = HERE / 'tex_dataset'
OUT = HERE / 'tex_assets.js'
W, H = 1376, 768                 # bundled size (0.73 mm/px)
MW, MH = 1.0, 0.562              # image size on the steel, m
PS = 180                         # clean primer window, px of the bundled image (~0.13 m)
PLATE_M, PN = 1.2, 1600          # bare-plate texture: metres covered, px (0.75 mm/px, close to the images)


def data_url(im, q=85):
    buf = io.BytesIO(); im.save(buf, 'JPEG', quality=q)
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()


def read_labels(p):
    rows = []
    for line in p.read_text(encoding='utf-8').splitlines():
        v = line.split()
        if len(v) >= 7:
            rows.append([int(v[0])] + [round(float(x), 4) for x in v[1:]])
    return rows


def weld_axis(kind, labels):
    band = np.zeros((H, W), np.uint8)
    for r in labels:
        if r[0] == 3:
            pts = (np.array(r[1:]).reshape(-1, 2) * [W, H]).astype(np.int32)
            cv2.fillPoly(band, [pts], 1)
    n, lab, st, cen = cv2.connectedComponentsWithStats(band)
    if n <= 1:
        return None
    # the weld band: for web images the one holding the slag / excess-weld boxes (the other is a burn-through)
    score = st[1:, cv2.CC_STAT_AREA].astype(float)
    if kind == 'web':
        for r in labels:
            if r[0] in (0, 1):
                xs, ys = r[1::2], r[2::2]
                cx, cy = int(np.mean(xs) * W), int(np.mean(ys) * H)
                k = lab[min(cy, H - 1), min(cx, W - 1)]
                if k: score[k - 1] += 1e6
    k = 1 + int(np.argmax(score))
    ys, xs = np.nonzero(lab == k)
    P = np.stack([xs / W * MW, ys / H * MH], 1)
    if kind == 'deck':                          # weld on the image edge the band touches most
        near = {'top': (ys < H * 0.03).sum(), 'bottom': (ys > H * 0.97).sum(),
                'left': (xs < W * 0.03).sum(), 'right': (xs > W * 0.97).sum()}
        e = max(near, key=near.get)
        c = P.mean(0)
        line = {'top': (c[0], 0, 1, 0), 'bottom': (c[0], MH, -1, 0), 'left': (0, c[1], 0, -1), 'right': (MW, c[1], 0, 1)}[e]
        return {'cx': round(line[0], 4), 'cy': round(line[1], 4), 'dx': line[2], 'dy': line[3], 'ratio': 99, 'edge': e}
    c = P.mean(0); C = np.cov((P - c).T); w, v = np.linalg.eigh(C)
    d = v[:, 1]
    if d[0] < -1e-6 or (abs(d[0]) < 1e-6 and d[1] < 0): d = -d
    return {'cx': round(float(c[0]), 4), 'cy': round(float(c[1]), 4), 'dx': round(float(d[0]), 4), 'dy': round(float(d[1]), 4),
            'ratio': round(float(np.sqrt(w[1] / max(w[0], 1e-9))), 2), 'edge': None}


def refine_beads(kind, axis, labels, im):
    """Move the line onto the weld bead itself: the excess-weld / slag boxes sit on the bead.
    wall: two fillet beads either side of the T web -> line through their middle, beads = [-g, +g]
    web: one fillet bead (+ a burn-through band from a weld on the far side) -> line on the bead, burn = side of the band
    deck: the fillet bead runs a few cm in from the image edge (the edge strip is the wall) -> bead = its distance from the edge"""
    if not axis:
        return axis
    c = np.array([axis['cx'], axis['cy']]); d = np.array([axis['dx'], axis['dy']]); n = np.array([-d[1], d[0]])
    pts = []
    for r in labels:
        if r[0] in (0, 1):
            q = np.array([np.mean(r[1::2]) * MW, np.mean(r[2::2]) * MH]) - c
            pts.append((q @ d, q @ n))
    pts = np.array(pts) if pts else np.zeros((0, 2))
    if kind == 'wall':
        pts = pts[np.abs(pts[:, 1]) < 0.07]
        lo, hi = pts[pts[:, 1] < 0], pts[pts[:, 1] >= 0]
        slopes = [np.polyfit(g[:, 0], g[:, 1], 1)[0] for g in (lo, hi) if len(g) >= 4 and np.ptp(g[:, 0]) > 0.3]
        if slopes:                                   # straighten a tilted line using both bead rows
            a = np.arctan(np.mean(slopes)); ca, sa = np.cos(a), np.sin(a)
            d = ca * d + sa * n; n = np.array([-d[1], d[0]])
            pts = np.array([[*(np.array([u, v]) @ np.array([[ca, -sa], [sa, ca]]))] for u, v in pts])
        ta = float(np.median(pts[pts[:, 1] < 0][:, 1])) if (pts[:, 1] < 0).sum() else -0.02
        tb = float(np.median(pts[pts[:, 1] >= 0][:, 1])) if (pts[:, 1] >= 0).sum() else 0.02
        c = c + n * (ta + tb) / 2
        axis.update(beads=[round((ta - tb) / 2, 4), round((tb - ta) / 2, 4)])
    elif kind == 'web':
        tm = float(np.median(pts[np.abs(pts[:, 1]) < 0.06][:, 1])) if len(pts) else 0.0
        c = c + n * tm
        band = np.zeros((H, W), np.uint8)              # burn-through: the biggest damaged-primer region away from the bead
        for r in labels:
            if r[0] == 3:
                cv2.fillPoly(band, [(np.array(r[1:]).reshape(-1, 2) * [W, H]).astype(np.int32)], 1)
        ys, xs = np.nonzero(band)
        t = (np.stack([xs / W * MW, ys / H * MH], 1) - c) @ n
        far = t[np.abs(t) > 0.12]
        axis.update(burn=int(np.sign(np.median(far))) if len(far) > 500 else 0)
    elif kind == 'deck':
        g = np.asarray(im.convert('L')).astype(np.float32)        # boxes scatter below the bead; use the bead's ripple texture
        g = {'top': g, 'bottom': g[::-1], 'left': np.rot90(g, -1), 'right': np.rot90(g, 1)}[axis['edge']]
        top = g[:int(0.12 * H / MH)]
        prof = np.abs(cv2.Sobel(top, cv2.CV_32F, 1, 0, ksize=3)).mean(1) * np.percentile(top, 90, axis=1) / 255
        prof = cv2.GaussianBlur(prof[:, None], (1, 0), 3).ravel()
        axis.update(bead=round(float(np.argmax(prof)) * MH / H, 4))
    elif kind == 'erection' and len(pts):
        c = c + n * float(np.median(pts[np.abs(pts[:, 1]) < 0.05][:, 1])) if (np.abs(pts[:, 1]) < 0.05).sum() else c
    if kind == 'wall' and (d[0] < -1e-6 or (abs(d[0]) < 1e-6 and d[1] < 0)): d = -d
    axis.update(cx=round(float(c[0]), 4), cy=round(float(c[1]), 4), dx=round(float(d[0]), 4), dy=round(float(d[1]), 4))
    return axis


sets, clean = [], []
for p in sorted((DS / 'images').glob('*.png')):
    kind = p.stem.split('_')[0]
    labels = read_labels(DS / 'labels' / (p.stem + '.txt'))
    im = Image.open(p).convert('RGB').resize((W, H), Image.LANCZOS)
    axis = refine_beads(kind, weld_axis(kind, labels), labels, im)
    sets.append({'kind': kind, 'name': p.stem, 'img': data_url(im), 'labels': labels, 'axis': axis})
    if kind in ('wall', 'deck', 'erection'):    # clean primer windows: no label within 24 px, no strong structure
        occ = np.zeros((H, W), np.uint8)
        for r in labels:
            pts = (np.array(r[1:]).reshape(-1, 2) * [W, H]).astype(np.int32); cv2.fillPoly(occ, [pts], 1)
        occ = cv2.dilate(occ, np.ones((49, 49), np.uint8))
        a = np.asarray(im); g = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY).astype(np.float32)
        ii = cv2.integral(occ)
        for y0 in range(0, H - PS, 40):
            for x0 in range(0, W - PS, 40):
                if ii[y0 + PS, x0 + PS] - ii[y0, x0 + PS] - ii[y0 + PS, x0] + ii[y0, x0]:
                    continue
                w = g[y0:y0 + PS, x0:x0 + PS]
                if w.std() < 14 and abs(np.median(w) - np.median(g)) < 18:
                    clean.append(a[y0:y0 + PS, x0:x0 + PS].astype(np.float32))
    print(p.stem, axis, len(labels), 'labels')

# seamless 1.2 m plate texture: clean windows splatted at random spots on a torus, colour-matched, feathered edges
rng = np.random.default_rng(3)
ref = np.median(np.concatenate([c.reshape(-1, 3) for c in clean]), 0)
canvas = np.zeros((PN, PN, 3), np.float32); canvas[:] = ref
yy, xx = np.mgrid[0:PS, 0:PS]
r = np.hypot(xx - PS / 2, yy - PS / 2) / (PS / 2)
alpha = (np.clip((1 - r) / 0.5, 0, 1) ** 1.5)[..., None]       # round, soft: no square patch edges
for k in range(int(PN * PN / (PS * PS) * 6)):
    c = clean[rng.integers(len(clean))]
    c = c + (ref - c.reshape(-1, 3).mean(0)) * 0.85             # pull each window to the common primer colour
    if rng.random() < 0.5: c = c[:, ::-1]
    if rng.random() < 0.5: c = c[::-1]
    x0, y0 = rng.integers(PN), rng.integers(PN)
    ys, xs = (np.arange(PS) + y0) % PN, (np.arange(PS) + x0) % PN
    sub = canvas[np.ix_(ys, xs)]
    canvas[np.ix_(ys, xs)] = sub * (1 - alpha) + c * alpha
plate = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8))
primer = {'img': data_url(plate, 80), 'rgb': [int(v) for v in ref], 'size': PLATE_M}
print('primer from', len(clean), 'clean windows')

with open(OUT, 'w', encoding='utf-8') as f:
    f.write('// generated by gen_tex_assets.py from tex_dataset (Gemini textures, draft labels)\n')
    f.write('window.TEXSET = ' + json.dumps(sets, separators=(',', ':')) + ';\n')
    f.write('window.PRIMER = ' + json.dumps(primer) + ';\n')
print(OUT.name, OUT.stat().st_size // 1024, 'KB')
