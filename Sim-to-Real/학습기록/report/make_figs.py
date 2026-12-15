# 보고서 그림 생성: 기록 파일(residual_p20.json, runs_real/*.json)에서 직접 그림
import json, io, base64, sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
from pathlib import Path
plt.rcParams['font.family'] = 'Noto Sans CJK JP'
plt.rcParams['axes.unicode_minus'] = False
S2R = Path(sys.argv[1]); OUT = Path(sys.argv[2]); OUT.mkdir(exist_ok=True, parents=True)
C = dict(bad='#c8553d', good='#2a7f62', base='#8a8f98', acc='#2b5fa8')

def save(fig, name):
    fig.savefig(OUT/name, dpi=140, bbox_inches='tight', facecolor='white'); plt.close(fig)

# 1) 학습 곡선
h = json.load(open(S2R/'residual_p20.json'))['history']
pts = [(x['n'], x['cv']) for x in h if 'cv' in x and 'n' in x]
fig, ax = plt.subplots(figsize=(7.2, 3.6))
ax.plot([p[0] for p in pts], [p[1] for p in pts], 'o-', color=C['acc'])
ax.axhline(2.03, color=C['base'], ls='--'); ax.text(pts[-1][0], 2.06, '보정 없음 예상 2.03', ha='right', color=C['base'], fontsize=9)
for x,y in pts[::3]+[pts[-1]]:
    ax.annotate(f'{y:.2f}', (x,y), textcoords='offset points', xytext=(0,7), ha='center', fontsize=8)
ax.set_xlabel('누적 학습 표본 수'); ax.set_ylabel('처음 보는 도형 예상 오차 (mm, 교차검증)')
ax.set_title('최종 모델(residual_p20) 학습 곡선'); ax.set_ylim(0, 2.3); ax.grid(alpha=.25)
save(fig, 'f_curve.png')

# 2) W01 보정 전/후 (실제로 그린 점)
def w01(f):
    d = json.load(open(S2R/'runs_real'/f))['meta']['pen_check']
    return d
fig, axs = plt.subplots(1, 2, figsize=(10, 3.4), sharey=True)
for ax, f, t, col in [(axs[0], '1213_163202_W01.json', '보정 없음 (평균 오차 2.93 mm)', C['bad']),
                      (axs[1], '1214_211641_W01.json', '최종 모델 (평균 오차 0.83 mm)', C['good'])]:
    d = w01(f)
    st = np.array(d['strokes'][0]); p = np.array(d['points'])
    ax.plot(st[:,0], st[:,1], color='#222', lw=1, label='목표')
    ax.scatter(p[:,0], p[:,1], s=3, color=col, label='실제로 그려진 점', alpha=.6)
    ax.set_title(t, fontsize=10); ax.set_xlabel('x (mm)'); ax.grid(alpha=.2); ax.invert_yaxis()
    ax.legend(fontsize=8, loc='lower right'); ax.set_aspect('equal')
axs[0].set_ylabel('y (mm)')
save(fig, 'f_w01.png')

# 3) 도형 A/B 단계별
labels = ['12-09\n옛 고정대\n신경망', '12-12\n새 고정대\n옛 모델', '12-12 밤\np10 첫 학습', '12-13\np10 추가', '12-14\n최종 p20']
none = [2.01, 1.20, 1.35, 1.345, 1.23]; model = [0.74, 0.655, 0.83, 0.764, 0.82]
x = np.arange(5); fig, ax = plt.subplots(figsize=(8.4, 3.8))
ax.bar(x-.19, none, .38, color=C['base'], label='보정 없음'); ax.bar(x+.19, model, .38, color=C['acc'], label='잔차 모델 보정')
for i in range(5):
    ax.text(x[i]-.19, none[i]+.03, f'{none[i]:.2f}', ha='center', fontsize=8); ax.text(x[i]+.19, model[i]+.03, f'{model[i]:.2f}', ha='center', fontsize=8)
ax.set_xticks(x); ax.set_xticklabels(labels, fontsize=8); ax.set_ylabel('그려진 오차 RMS (mm)'); ax.legend(); ax.grid(axis='y', alpha=.25)
ax.set_title('같은 종류 무작위 ㄹ자 도형 A/B 오차 (날마다 도형 세트는 다름)')
save(fig, 'f_ab.png')

# 4) 누름 깊이 -> 이어짐
fig, ax = plt.subplots(figsize=(5.6, 3.4))
pr = ['1.0 mm', '1.5 mm', '2.0 mm']; cov = [np.mean([.95,.88,.85,.83]), np.mean([.90,1.0,.91,.93]), np.mean([1.0,1.0,.98,.98])]
b = ax.bar(pr, cov, color=[C['bad'], '#d9a441', C['good']])
for r, v in zip(b, cov): ax.text(r.get_x()+r.get_width()/2, v+.005, f'{v:.2f}', ha='center')
ax.set_ylim(.7, 1.03); ax.set_ylabel('선이 이어진 비율'); ax.set_xlabel('누름 깊이'); ax.set_title('누름 깊이별 선 이어짐 (가운데 가로선 4회 평균)'); ax.grid(axis='y', alpha=.25)
save(fig, 'f_press.png')

# 5) 범용 vs 4방향
fig, ax = plt.subplots(figsize=(7.4, 3.6))
cats = ['무작위 도형\n(A/B)', 'W01\n지그재그', 'W06\n전체 공정', 'P07\n왼쪽 녹', '+y 세로선']
gen = [0.76, .735, .885, .46, .625]; d4 = [0.656, 1.03, 1.26, .59, .935]
x = np.arange(5)
ax.bar(x-.19, gen, .38, color=C['acc'], label='범용 신경망 (채택)'); ax.bar(x+.19, d4, .38, color='#d9a441', label='4방향 분류')
for i in range(5):
    ax.text(x[i]-.19, gen[i]+.02, f'{gen[i]:.2f}', ha='center', fontsize=8); ax.text(x[i]+.19, d4[i]+.02, f'{d4[i]:.2f}', ha='center', fontsize=8)
ax.set_xticks(x); ax.set_xticklabels(cats, fontsize=8); ax.set_ylabel('오차 (mm)'); ax.legend(); ax.grid(axis='y', alpha=.25)
ax.set_title('범용 vs 4방향 (실물 A/B, 12-14)')
save(fig, 'f_dir.png')
print('ok', [p.name for p in OUT.iterdir()])
