/**
 * 판 이미지(*_tab.jpg)에 구워져 있는 지그·러그 연삭 자국 손보기.
 *
 * 원본 렌더(hull_render)는 연삭 자국을 경계가 또렷한 원(타원)으로 찍어 놓아 도장처럼 보인다.
 * 실제 자국은 그라인더를 여러 번 훑어 가장자리가 들쭉날쭉하고 주변과 흐릿하게 섞이므로,
 * 라벨(*_labels.json)의 jig_grind_arcs 위치마다 가장자리를 불규칙하게 다시 섞는다.
 * (원본 렌더가 고쳐지면 이 파일과 호출부 두 곳만 지우면 된다.)
 * 좌현 판은 3D(바깥에서 본 모습)와 같은 방향이 되게 좌우 반전한다.
 */

interface JigGrindArc {
  x: number; // 중심 (타일 mm)
  y: number;
  ax_mm: number; // 반축 (mm)
  ay_mm: number;
}

interface TileLabels {
  tile_mm?: [number, number];
  jig_grind_arcs?: JigGrindArc[];
}

/**
 * 좌현(P) 칸 판 이미지는 좌우 반전해서 보여 준다.
 * 렌더 이미지는 양현 모두 선수가 오른쪽인데, 좌현을 바깥(로봇 쪽)에서 보면 선수가 왼쪽이라 3D와 거울상이 되기 때문.
 * 결함 위치(box mm)도 같은 규칙으로 뒤집어야 판 그림과 맞는다: mirrorBoxMm 사용.
 */
export function isMirroredTile(tileId: string | undefined | null): boolean {
  return !!tileId && /^P-c\d+-r\d+$/.test(tileId);
}
/** 판 폭 plateW(mm) 기준 x 좌우 반전 */
export function mirrorBoxMm(
  box: [number, number, number, number],
  plateW = 300
): [number, number, number, number] {
  return [plateW - box[2], box[1], plateW - box[0], box[3]];
}

const cache = new Map<string, Promise<string>>();

/** 판 이미지 주소를 받아, 연삭 자국 경계를 손본 이미지 주소(blob:)를 돌려준다. 손볼 게 없거나 실패하면 원래 주소 그대로 */
export function retouchedTileUrl(url: string): Promise<string> {
  if (!/_tab\.jpg(\?.*)?$/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) {
    return Promise.resolve(url);
  }
  let p = cache.get(url);
  if (!p) {
    p = retouch(url).catch(() => url);
    cache.set(url, p);
  }
  return p;
}

async function retouch(url: string): Promise<string> {
  const labelsUrl = url.replace(/_tab\.jpg(\?.*)?$/, "_labels.json");
  const res = await fetch(labelsUrl);
  if (!res.ok) return url;
  const labels = (await res.json()) as TileLabels;
  const arcs = labels.jig_grind_arcs ?? [];
  const tileW = labels.tile_mm?.[0];
  const tileId = (/([PS]-c\d+-r\d+)_tab\.jpg/.exec(url) ?? [])[1];

  const img = await loadImage(url);
  const W = img.naturalWidth, H = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return url;
  ctx.drawImage(img, 0, 0);
  if (arcs.length && tileW) {
    const pxPerMm = W / tileW;
    arcs.forEach((arc, idx) => softenArc(ctx, W, H, arc, pxPerMm, idx));
  }

  // 판 이미지(_tab.jpg)는 빌드 때 이미 선체 전체와 같은 색·조명으로 맞춰져 있고(scripts/normalize_tiles.py),
  // 3D 선체 텍스처도 같은 이미지로 만든다. 여기서는 연삭 자국 손질과 좌현 반전만 한다.

  let outCanvas = canvas;
  if (isMirroredTile(tileId)) {
    outCanvas = document.createElement("canvas");
    outCanvas.width = W;
    outCanvas.height = H;
    const m = outCanvas.getContext("2d");
    if (!m) return url;
    m.translate(W, 0);
    m.scale(-1, 1);
    m.drawImage(canvas, 0, 0);
  }

  const blob = await new Promise<Blob | null>((resolve) => outCanvas.toBlob(resolve, "image/jpeg", 0.93));
  return blob ? URL.createObjectURL(blob) : url;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function hash(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * 원 하나의 가장자리를 다시 섞는다.
 * nr = 타원 기준 정규화 반지름(1 = 원래 경계). 각도마다 다른 새 경계 e(θ)를 정하고,
 * "갈린 면" 표본(원 안쪽에서 가져옴)과 "안 갈린 면" 표본(원 바깥쪽에서 가져옴)을 넓은 폭으로 섞는다.
 * 두 표본 모두 원래 경계선에서 조금 떨어진 곳에서 가져오므로 또렷한 테두리 선이 사라진다.
 */
function softenArc(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  arc: JigGrindArc,
  pxPerMm: number,
  seed: number
): void {
  const cx = arc.x * pxPerMm, cy = arc.y * pxPerMm;
  const ax = Math.max(2, arc.ax_mm * pxPerMm), ay = Math.max(2, arc.ay_mm * pxPerMm);
  const OUT = 1.45; // 손보는 범위 (정규화 반지름)
  const x0 = Math.max(0, Math.floor(cx - ax * OUT)), x1 = Math.min(W - 1, Math.ceil(cx + ax * OUT));
  const y0 = Math.max(0, Math.floor(cy - ay * OUT)), y1 = Math.min(H - 1, Math.ceil(cy + ay * OUT));
  if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const src = ctx.getImageData(x0, y0, w, h);
  const dst = ctx.createImageData(w, h);
  dst.data.set(src.data);
  const s = src.data, d = dst.data;

  // 경계선에서 이만큼(정규화) 떨어진 곳에서만 표본을 가져온다 (테두리 선 ≈ 3px 피하기)
  const delta = Math.min(0.3, 4 / Math.min(ax, ay));
  // 각도별 새 경계: 느린 굴곡 몇 개 + 그라인더를 훑은 방향으로 길쭉한 돌출
  const ph = [hash(seed, 1) * 6.283, hash(seed, 2) * 6.283, hash(seed, 3) * 6.283, hash(seed, 4) * 6.283];
  const sweep = hash(seed, 5) * Math.PI; // 훑은 방향
  const edgeAt = (th: number) =>
    0.98 +
    0.11 * Math.sin(2 * th + ph[0]) +
    0.07 * Math.sin(3 * th + ph[1]) +
    0.05 * Math.sin(5 * th + ph[2]) +
    0.03 * Math.sin(9 * th + ph[3]) +
    0.1 * Math.pow(Math.abs(Math.cos(th - sweep)), 6);
  const cs = Math.cos(sweep), sn = Math.sin(sweep);

  const sample = (nx: number, ny: number, r: number, out: number[]) => {
    // (nx, ny) 방향 단위벡터, 정규화 반지름 r 위치의 원본 색 (가장 가까운 픽셀)
    const px = Math.max(0, Math.min(w - 1, Math.round(cx + nx * r * ax - x0)));
    const py = Math.max(0, Math.min(h - 1, Math.round(cy + ny * r * ay - y0)));
    const o = (py * w + px) * 4;
    out[0] = s[o]; out[1] = s[o + 1]; out[2] = s[o + 2];
  };
  const G = [0, 0, 0], B = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ex = (x + x0 - cx) / ax, ey = (y + y0 - cy) / ay;
      const nr = Math.hypot(ex, ey);
      if (nr >= OUT || nr < 0.45) continue; // 한가운데는 그대로
      const nx = ex / nr, ny = ey / nr;
      const th = Math.atan2(ey, ex);
      // 훑은 결: 훑은 방향에 수직으로 가는 줄무늬가 경계를 들쭉날쭉하게 만든다
      const across = (x + x0) * -sn + (y + y0) * cs;
      const streak = hash(Math.floor(across / 1.6), seed + 11) - 0.5;
      const grain = hash(x + x0, y + y0) - 0.5;
      const e = edgeAt(th) + streak * 0.16 + grain * 0.05;
      const g = smoothstep(e + 0.2, e - 0.2, nr); // 1 = 갈린 면, 0 = 안 갈린 면

      // 갈린 면 표본: 원 안쪽(경계에서 delta 이상), 안 갈린 면 표본: 원 바깥쪽
      const jitter = grain * 0.04;
      sample(nx, ny, Math.max(0.2, Math.min(nr, 2 - nr, 1 - delta) + jitter), G);
      sample(nx, ny, Math.min(OUT - 0.02, Math.max(nr, 2 - nr, 1 + delta) + jitter), B);
      // 바깥으로 갈수록 손본 결과를 원본과 다시 합쳐 범위 끝에서 이음매가 없게 한다
      const keep = smoothstep(OUT - 0.02, OUT - 0.2, nr);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = B[c] + (G[c] - B[c]) * g;
        d[o + c] = s[o + c] + (v - s[o + c]) * keep;
      }
    }
  }
  ctx.putImageData(dst, x0, y0);
}
