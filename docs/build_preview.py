"""report.html 을 이미지 내장 미리보기 파일(report_preview.html)로 만든다.

Claude 앱 사이드창 같은 격리된 iframe(about:srcdoc)에서는 img/ 상대경로를 찾지 못해 이미지가 깨진다.
이 스크립트는 docs/img 의 이미지를 줄여(폭 최대 1600px, WebP) base64 로 HTML 에 넣고,
페이지가 <img src="img/..."> 를 만들 때마다 내장 데이터로 바꿔 끼우는 작은 스크립트를 <head> 맨 앞에 넣는다.
스크립트가 경로를 조합해 만드는 이미지(img/04_fly_T1.webp 등)도 같은 방식으로 처리된다.

사용: python docs/build_preview.py   →  docs/report_preview.html (git 에는 올리지 않음)
글꼴(fonts/NotoSansKR.ttf, 10MB)은 넣지 않으므로 미리보기에서는 시스템 한글 글꼴로 보인다.
"""
import base64
import io
import json
import re
import sys
from pathlib import Path

from PIL import Image

DOCS = Path(__file__).resolve().parent
SRC = DOCS / "report.html"
OUT = DOCS / "report_preview.html"
IMG = DOCS / "img"
MAX_W = 1600
RASTER = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

html = SRC.read_text(encoding="utf-8")

# report.html 에 이름이 나오는 파일 + 스크립트가 접두어로 조합하는 파일만 넣는다.
prefixes = set(re.findall(r"img/([\w가-힣\-]+_)'\s*\+", html))
files = [p for p in sorted(IMG.iterdir()) if p.is_file() and (
    p.name in html or p.stem in html or any(p.name.startswith(x) for x in prefixes))]


def data_uri(p: Path) -> str:
    ext = p.suffix.lower()
    if ext == ".svg":
        return "data:image/svg+xml;base64," + base64.b64encode(p.read_bytes()).decode()
    if ext not in RASTER:
        raise ValueError(ext)
    im = Image.open(p)
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "transparency" in im.info or im.mode in ("LA", "PA") else "RGB")
    if im.width > MAX_W:
        im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=82, method=6)
    return "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()


imgmap = {}
for p in files:
    try:
        imgmap[p.name] = data_uri(p)
    except Exception as e:  # 읽을 수 없는 파일은 건너뛰고 원래 경로를 둔다
        print(f"skip {p.name}: {e}", file=sys.stderr)

shim = """<script>
(() => {
  const M = %s;
  const fix = (el) => {
    const s = el.getAttribute && el.getAttribute('src');
    if (!s || s.startsWith('data:')) return;
    let k = s.split(/[?#]/)[0].replace(/^\\.\\//, '');
    try { k = decodeURIComponent(k); } catch (_) {}
    if (!k.startsWith('img/')) return;
    const d = M[k.slice(4)];
    if (d) el.setAttribute('src', d);
  };
  const scan = (n) => { if (n.nodeType !== 1) return; if (n.tagName === 'IMG') fix(n); n.querySelectorAll && n.querySelectorAll('img[src]').forEach(fix); };
  new MutationObserver((ms) => ms.forEach((m) => {
    if (m.type === 'attributes') fix(m.target); else m.addedNodes.forEach(scan);
  })).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
})();
</script>
""" % json.dumps(imgmap)  # 한글 키는 \\uXXXX 로: 페이지가 자기 HTML 을 다시 읽어 한글이 깨져도 키는 유지됨

m = re.search(r"<head[^>]*>", html, re.I)
if not m:
    sys.exit("report.html 에서 <head> 를 찾지 못함")
out = html[: m.end()] + "\n" + shim + html[m.end():]
OUT.write_text(out, encoding="utf-8")
print(f"{OUT.name}: 이미지 {len(imgmap)}개 내장, {OUT.stat().st_size / 1048576:.1f} MB")
