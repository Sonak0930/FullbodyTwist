import base64, sys
from pathlib import Path
S2R = Path(sys.argv[1]); FIG = S2R/'학습기록/report/figs'; OUT = Path(sys.argv[2])
def img(p, alt, w='100%'):
    b = base64.b64encode(Path(p).read_bytes()).decode()
    return f'<img src="data:image/png;base64,{b}" alt="{alt}" style="max-width:{w}">'
T = Path(S2R/'학습기록/report/template.html').read_text(encoding='utf-8')
rep = {
 '{{F_CURVE}}': img(FIG/'f_curve.png', '학습 곡선'),
 '{{F_W01}}': img(FIG/'f_w01.png', 'W01 보정 전후'),
 '{{F_AB}}': img(FIG/'f_ab.png', '단계별 A/B'),
 '{{F_PRESS}}': img(FIG/'f_press.png', '누름 깊이별 이어짐', '560px'),
 '{{F_DIR}}': img(FIG/'f_dir.png', '범용 vs 4방향'),
 '{{F_HEIGHT}}': img(FIG/'f_height.png','높이 격자'),
 '{{F_EFFECTS}}': img(FIG/'f_effects.png','효과 있던 실험'),
 '{{R01}}': img(S2R/'학습기록_p20/01_1213_1743.png', 'p20 1회차'),
 '{{R22}}': img(S2R/'학습기록_p20/22_1214_2104.png', 'p20 22회차'),
}
for k, v in rep.items():
    T = T.replace(k, v)
OUT.write_text(T, encoding='utf-8'); print(OUT, len(T))
