"""ambientCG CC0 PBR (erection_weld_images/pbr_textures) -> 선체 작업면 합성용 1K JPG (hullsurf.js 가 읽음).
usage: python make_hull.py   (결과: 이 폴더의 hull_*.jpg)
steel = Metal055A (블라스트 강판 바탕), rust = Rust004 (녹), flash = Metal053B (옅은 플래시 러스트)"""
import os
from PIL import Image
SRC = os.path.join(os.path.dirname(__file__), '..', '..', '..', '..', 'erection_weld_images', 'pbr_textures')
OUT = os.path.dirname(__file__)
def ld(s, kind, mode):
    return Image.open(os.path.join(SRC, s, f'{s}_1K-JPG_{kind}.jpg')).convert(mode)
for tag, s in (('steel', 'Metal055A'), ('rust', 'Rust004'), ('flash', 'Metal053B')):
    ld(s, 'Color', 'RGB').save(os.path.join(OUT, f'hull_{tag}_color.jpg'), quality=90)
    ld(s, 'Displacement', 'L').save(os.path.join(OUT, f'hull_{tag}_height.jpg'), quality=90)
    ld(s, 'Roughness', 'L').save(os.path.join(OUT, f'hull_{tag}_rough.jpg'), quality=90)
print('ok', sorted(f for f in os.listdir(OUT) if f.startswith('hull_')))
