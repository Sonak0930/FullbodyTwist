r"""도장 판정기 임계값 기준선 (3단계) — 학습 없는 고전 영상처리.

입력: 같은 위치에서 찍은 작업 전/후 사진 두 장 (정답 마스크·CAD·UV 는 보지 않는다).
처리: SIFT 특징점 매칭 + RANSAC 호모그래피로 전 사진을 후 사진에 정합 → Lab 색 차이(ΔE) → 가우시안 평활 → 임계값 → 모폴로지.
평가: 정답 마스크(흰=칠함, 검=안 칠함, 회=판정 제외)와 비교. 회색(대상 아닌 구조물)은 점수에서 뺀다.
임계값은 학습 분할(train)에서 조건별로 IoU 가 최대인 값을 고르고, test 분할로 평가한다 (스칼라 1개 보정, 신경망 학습 아님).

사용: ..\.venv_yolo\Scripts\python.exe paint_judge.py [paint_dataset] [--out paint_results]
"""
import argparse, json, os, sys
import cv2
import numpy as np

THRS = [0.5, 1, 1.5] + list(range(2, 41, 1))        # ΔE 후보
FIXED_THR = 8.0                     # 보정 없이 쓰는 고정 기준값


def register(before, after, min_inliers=12, max_shift=80):
    """before 를 after 시점으로 정합. 실패하면 항등. 반환: (정합된 before, 유효 영역 마스크, 사용한 H, 인라이어 수)."""
    h, w = after.shape[:2]
    g1, g2 = cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), cv2.cvtColor(after, cv2.COLOR_BGR2GRAY)
    sift = cv2.SIFT_create(3000)
    k1, d1 = sift.detectAndCompute(g1, None); k2, d2 = sift.detectAndCompute(g2, None)
    ident = (before, np.full((h, w), 255, np.uint8), np.eye(3), 0)
    if d1 is None or d2 is None or len(k1) < min_inliers or len(k2) < min_inliers: return ident
    m = cv2.BFMatcher().knnMatch(d1, d2, k=2)
    good = [a for a, b in (x for x in m if len(x) == 2) if a.distance < 0.75 * b.distance]
    if len(good) < min_inliers: return ident
    p1 = np.float32([k1[g.queryIdx].pt for g in good]); p2 = np.float32([k2[g.trainIdx].pt for g in good])
    H, inl = cv2.findHomography(p1, p2, cv2.RANSAC, 3.0)
    if H is None or inl.sum() < min_inliers: return ident
    corners = np.float32([[0, 0], [w, 0], [w, h], [0, h]]).reshape(-1, 1, 2)
    if np.abs(cv2.perspectiveTransform(corners, H) - corners).max() > max_shift: return ident   # 비정상 변환은 버린다
    warped = cv2.warpPerspective(before, H, (w, h), flags=cv2.INTER_LINEAR)
    valid = cv2.warpPerspective(np.full((h, w), 255, np.uint8), H, (w, h))
    return warped, cv2.erode(valid, np.ones((5, 5), np.uint8)), H, int(inl.sum())


def delta_map(before, after):
    """정합 후 Lab 색 차이 맵(ΔE76, 평활) 과 유효 영역."""
    wb, valid, H, ninl = register(before, after)
    lab1 = cv2.cvtColor(cv2.GaussianBlur(wb, (0, 0), 2.0), cv2.COLOR_BGR2LAB).astype(np.float32)
    lab2 = cv2.cvtColor(cv2.GaussianBlur(after, (0, 0), 2.0), cv2.COLOR_BGR2LAB).astype(np.float32)
    lab1[..., 0] *= 100 / 255; lab2[..., 0] *= 100 / 255; lab1[..., 1:] -= 128; lab2[..., 1:] -= 128
    return np.linalg.norm(lab1 - lab2, axis=2), valid, ninl


def predict(dmap, valid, thr):
    p = (dmap > thr).astype(np.uint8) * 255
    p = cv2.morphologyEx(p, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    p = cv2.morphologyEx(p, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    return (p > 0) & (valid > 0)


def counts(pred, gt):
    """gt: 0 안 칠함 / 128 제외 / 255 칠함.  반환: 칠함 클래스 TP,FP,FN,TN (제외 영역은 뺀다)."""
    ok = gt != 128; g = gt == 255
    return np.array([(pred & g & ok).sum(), (pred & ~g & ok).sum(), (~pred & g & ok).sum(), (~pred & ~g & ok).sum()], np.int64)


def metrics(c):
    tp, fp, fn, tn = [float(x) for x in c]
    d = lambda a, b: a / b if b > 0 else float('nan')
    return {  # 칠함 클래스 / 안 칠함 클래스 (안 칠함 재현율 = 누락 재현율: 안 칠한 곳을 찾아낸 비율)
        'IoU_painted': d(tp, tp + fp + fn), 'Dice_painted': d(2 * tp, 2 * tp + fp + fn), 'Prec_painted': d(tp, tp + fp), 'Rec_painted': d(tp, tp + fn),
        'IoU_unpainted': d(tn, tn + fp + fn), 'Dice_unpainted': d(2 * tn, 2 * tn + fp + fn), 'Prec_unpainted': d(tn, tn + fn), 'Rec_unpainted(누락재현율)': d(tn, tn + fp),
    }


def load(root, cond):
    meta = json.load(open(os.path.join(root, 'meta.json'), encoding='utf-8'))['views'][cond]
    out = []
    for v in meta:
        b = cv2.imread(os.path.join(root, cond, v['id'] + '_before.jpg')); a = cv2.imread(os.path.join(root, cond, v['id'] + '_after.jpg'))
        g = cv2.imread(os.path.join(root, cond, v['id'] + '_mask.png'), cv2.IMREAD_GRAYSCALE)
        out.append((v, *delta_map(b, a), g))
    return out


def evaluate(items, thr, splits):
    tot = np.zeros(4, np.int64); cov_err = []
    for v, dm, valid, ninl, gt in items:
        if v['split'] not in splits: continue
        pred = predict(dm, valid, thr); c = counts(pred, gt); tot += c
        ok = gt != 128
        if ok.sum(): cov_err.append(abs(100.0 * (pred & ok).sum() / ok.sum() - 100.0 * ((gt == 255) & ok).sum() / ok.sum()))
    m = metrics(tot); m['coverage_MAE(%p)'] = float(np.mean(cov_err)) if cov_err else float('nan')
    m['GT_painted_share'] = float((tot[0] + tot[2]) / tot.sum()) if tot.sum() else float('nan'); m['n_images'] = len(cov_err)
    return m


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('root', nargs='?', default='paint_dataset'); ap.add_argument('--out', default='paint_results')
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
    conds = [c for c in ('contrast', 'same') if os.path.isdir(os.path.join(a.root, c))]
    rows, sweep = [], {}
    for cond in conds:
        items = load(a.root, cond)
        sweep[cond] = {t: evaluate(items, t, {'train'})['IoU_painted'] for t in THRS}
        best = max(THRS, key=lambda t: (np.nan_to_num(sweep[cond][t], nan=-1), -t))
        ninl = np.mean([i[3] for i in items])
        for name, thr in (('보정(train 최적)', best), ('고정 ΔE=%g' % FIXED_THR, FIXED_THR)):
            for sp in ({'test'}, {'train', 'val', 'test'}):
                m = evaluate(items, thr, sp); rows.append({'조건': cond, '임계값': name, 'ΔE': thr, '평가분할': '+'.join(sorted(sp)) if len(sp) < 3 else '전체', **m, '평균 인라이어': float(ninl)})
    json.dump({'rows': rows, 'train_IoU_sweep': {c: {str(k): v for k, v in s.items()} for c, s in sweep.items()}}, open(os.path.join(a.out, 'baseline.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    keys = ['IoU_painted', 'Dice_painted', 'Prec_painted', 'Rec_painted', 'IoU_unpainted', 'Dice_unpainted', 'Prec_unpainted', 'Rec_unpainted(누락재현율)', 'coverage_MAE(%p)']
    lab = {'contrast': '대비 있음', 'same': '대비 없음'}
    lines = ['| 조건 | 임계값 | 평가 | n | ' + ' | '.join(keys) + ' |', '|' + '---|' * (4 + len(keys))]
    for r in rows:
        lines.append(f"| {lab[r['조건']]} | {r['임계값']} (ΔE {r['ΔE']:g}) | {r['평가분할']} | {r['n_images']} | " + ' | '.join(f'{r[k]:.3f}' for k in keys) + ' |')
    gt = {c: next(r['GT_painted_share'] for r in rows if r['조건'] == c and r['평가분할'] == '전체') for c in conds}
    lines += ['', '정답 중 칠함 비율(전체): ' + ', '.join(f'{lab[c]} {gt[c]:.3f}' for c in conds)]
    open(os.path.join(a.out, 'baseline_table.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n'); print('\n'.join(lines))


if __name__ == '__main__':
    main()
