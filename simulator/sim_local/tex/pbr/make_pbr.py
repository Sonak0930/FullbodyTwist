"""ambientCG CC0 PBR (erection_weld_images/pbr_textures) -> 소형 JPG. G1 탈지 시뮬레이터용.
usage: python make_pbr.py   (결과: 이 폴더의 *.jpg)"""
import os, numpy as np
from PIL import Image, ImageFilter
SRC = os.path.join(os.path.dirname(__file__), '..', '..', '..', '..', 'erection_weld_images', 'pbr_textures')
OUT = os.path.dirname(__file__)
def ld(s, kind, size=512):
    n = s
    im = Image.open(os.path.join(SRC, n, f'{n}_1K-JPG_{kind}.jpg')).convert('RGB' if kind in ('Color', 'NormalGL') else 'L')
    return im.resize((size, size), Image.LANCZOS)
def sv(im, name, q=88): im.save(os.path.join(OUT, name), quality=q)
# 도구 재질 (칼날 = Metal059B, 디스크 = Metal062C)
for tag, s in (('blade', 'Metal059B'), ('disc', 'Metal062C')):
    sv(ld(s, 'Color'), f'{tag}_color.jpg'); sv(ld(s, 'Roughness'), f'{tag}_rough.jpg'); sv(ld(s, 'NormalGL'), f'{tag}_normal.jpg'); sv(ld(s, 'Metalness'), f'{tag}_metal.jpg')
# 작업면 바탕: 블라스트 강판 색 (밀스케일 대신 실제 PBR)
sv(ld('Metal055A', 'Color', 1024), 'steel_color.jpg', 90)
sv(ld('Metal055A', 'Roughness', 512), 'steel_rough.jpg')
# 그리스 오염층: 녹 PBR 의 요철/명암 위에 짙은 갈색 윤활유 색을 곱함 (+ 번들거리는 하이라이트 얼룩)
col = np.asarray(ld('Rust004', 'Color', 1024)).astype(np.float32) / 255
lum = col.mean(2, keepdims=True); lum = (lum - lum.min()) / (np.ptp(lum) + 1e-6)
base = np.array([0.30, 0.21, 0.09], np.float32); hi = np.array([0.62, 0.48, 0.22], np.float32)
g = base * (1 - lum) + hi * lum
rng = np.random.default_rng(7); n = rng.random((64, 64)).astype(np.float32)
n = np.asarray(Image.fromarray((n * 255).astype(np.uint8)).resize((1024, 1024), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6))).astype(np.float32) / 255
g = g * (0.75 + 0.5 * n[..., None]); g += np.clip((n[..., None] - 0.62) * 1.6, 0, 1) * np.array([0.25, 0.2, 0.1])
sv(Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8)), 'grease.jpg', 90)
print('ok', sorted(os.listdir(OUT)))
