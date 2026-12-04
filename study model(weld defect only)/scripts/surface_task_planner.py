"""표면처리 작업 흐름(../surface_prep_flowchart.md)을 YOLO 탐지 결과로 실행하는 작업 계획기.

흐름:
  작업 시작 → 환경 인식 및 작업량 산출(YOLO)
  → 슬래그 존재?   Yes: 치핑·박리 (치핑 해머/니들 스케일러, 면형 반복 경로) → 재인식 → 다시 판단
  → 스패터 존재?   Yes: 긁기·국소 연삭 (스크레이퍼/그라인더, 점형 국소 경로) → 재인식 → 다시 판단
  → 비드 정리 필요? Yes: 돌출부 연삭 (디스크 그라인더, 선형 추종 경로) → 재인식 → 다시 판단
  → 작업 완료

재인식 방식:
  --after <이미지> 를 주면 작업 후 이미지를 다시 탐지한다(실제 재인식).
  주지 않으면 시뮬레이션: 방금 처리한 결함은 제거된 것으로 간주한다.

사용 예:
  python scripts/surface_task_planner.py data/raw/표면처리_0023_before.png
  python scripts/surface_task_planner.py data/raw/표면처리_0001_before.png --after <작업 후 이미지>

결과: outputs/plan/<날짜시간>_<이미지이름>/  plan.json(작업 계획), plan.png(경로 그림), log.txt(흐름 로그)
"""
import argparse, json, math, time
from pathlib import Path
import cv2, numpy as np
from ultralytics import YOLO

BASE = Path(__file__).resolve().parent.parent
CLASSES = ['excess_weld', 'slag', 'spatter']
COLORS = {'slag': (255, 80, 80), 'spatter': (0, 255, 0), 'excess_weld': (0, 165, 255)}

# 흐름도 단계 정의: (판단 질문, 클래스, 작업 이름, 도구, 경로 유형)
STAGES = [
    ('슬래그 존재?', 'slag', '슬래그 치핑 및 박리', '치핑 해머 · 니들 스케일러', '면형 반복'),
    ('스패터 존재?', 'spatter', '스패터 긁기 및 국소 연삭', '스크레이퍼 · 그라인더', '점형 국소'),
    ('비드 정리 필요?', 'excess_weld', '용접 비드 돌출부 연삭', '디스크 그라인더', '선형 추종'),
]


# ---------- 인식 ----------
def perceive(model, img, imgsz, conf):
    r = model.predict(img, imgsz=imgsz, conf=conf, verbose=False)[0]
    dets = []
    for (x1, y1, x2, y2), c, s in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist(), r.boxes.conf.tolist()):
        dets.append(dict(cls=CLASSES[int(c)], conf=round(s, 3), box=[round(v, 1) for v in (x1, y1, x2, y2)]))
    return dets


def workload(dets, mm_per_px):
    """작업량: 클래스별 개수, 박스 면적 합, 비드 길이 합 (mm_per_px 주면 mm 단위도)."""
    out = {}
    for c in CLASSES:
        bs = [d['box'] for d in dets if d['cls'] == c]
        area = sum((b[2] - b[0]) * (b[3] - b[1]) for b in bs)
        length = sum(max(b[2] - b[0], b[3] - b[1]) for b in bs)
        out[c] = dict(count=len(bs), area_px2=round(area), length_px=round(length))
        if mm_per_px:
            out[c].update(area_mm2=round(area * mm_per_px ** 2, 1), length_mm=round(length * mm_per_px, 1))
    return out


# ---------- 경로 생성 ----------
def order_nearest(items, start, key):
    """가까운 순서대로 방문 순서 정하기 (최근접 이웃)."""
    rest, pos, seq = list(items), start, []
    while rest:
        i = min(range(len(rest)), key=lambda k: math.dist(pos, key(rest[k])))
        it = rest.pop(i); seq.append(it); pos = key(it)
    return seq


def center(b):
    return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)


def path_area(box, step, margin):
    """면형 반복: 박스(여유 포함) 안을 긴 축 방향으로 지그재그."""
    w, h = box[2] - box[0], box[3] - box[1]
    x1, y1, x2, y2 = box[0] - w * margin, box[1] - h * margin, box[2] + w * margin, box[3] + h * margin
    pts, flip = [], False
    if (x2 - x1) >= (y2 - y1):  # 가로로 긴 면: 가로 스윕, 세로로 이동
        for y in np.arange(y1, y2 + 1e-6, step):
            row = [(x1, y), (x2, y)]; pts += row[::-1] if flip else row; flip = not flip
    else:
        for x in np.arange(x1, x2 + 1e-6, step):
            col = [(x, y1), (x, y2)]; pts += col[::-1] if flip else col; flip = not flip
    return [(round(a, 1), round(b, 1)) for a, b in pts]


def path_point(box):
    """점형 국소: 박스 중심 1점."""
    return [tuple(round(v, 1) for v in center(box))]


def path_line(box):
    """선형 추종: 박스 긴 축을 따라가는 직선 (시작점, 끝점)."""
    cx, cy = center(box)
    if box[2] - box[0] >= box[3] - box[1]:
        return [(round(box[0], 1), round(cy, 1)), (round(box[2], 1), round(cy, 1))]
    return [(round(cx, 1), round(box[1], 1)), (round(cx, 1), round(box[3], 1))]


def make_paths(cls, dets, start, step, margin):
    targets = order_nearest([d for d in dets if d['cls'] == cls], start, lambda d: center(d['box']))
    jobs = []
    for d in targets:
        p = path_area(d['box'], step, margin) if cls == 'slag' else path_point(d['box']) if cls == 'spatter' else path_line(d['box'])
        jobs.append(dict(target=d, path=p))
    return jobs


# ---------- 흐름 실행 ----------
def run(a):
    model = YOLO(a.weights)
    before = cv2.imdecode(np.fromfile(a.image, np.uint8), cv2.IMREAD_COLOR)
    after = cv2.imdecode(np.fromfile(a.after, np.uint8), cv2.IMREAD_COLOR) if a.after else None
    out = Path(a.out) / f"{time.strftime('%Y%m%d_%H%M%S')}_{Path(a.image).stem}"
    out.mkdir(parents=True)
    log = []
    say = lambda s: (print(s), log.append(s))

    say('[작업 시작]')
    dets = perceive(model, before, a.imgsz, a.conf)
    wl = workload(dets, a.mm_per_px)
    say('[환경 인식 및 작업량 산출] ' + ', '.join(f"{c} {v['count']}개" for c, v in wl.items()))

    plan, tool_pos = [], (0.0, 0.0)
    for question, cls, task, tool, ptype in STAGES:
        for it in range(1, a.max_iter + 1):
            n = sum(d['cls'] == cls for d in dets)
            say(f'[{question}] {"Yes" if n else "No"} ({cls} {n}개)')
            if not n:
                break
            jobs = make_paths(cls, dets, tool_pos, a.step, a.margin)
            tool_pos = jobs[-1]['path'][-1]
            plan.append(dict(stage=task, tool=tool, path_type=ptype, iteration=it, n_targets=len(jobs), jobs=jobs))
            say(f'  → {task} | 도구: {tool} | 경로: {ptype} | 대상 {len(jobs)}개')
            # 재인식 및 검사
            if after is not None:
                dets = perceive(model, after, a.imgsz, a.conf)
                say(f'  → 재인식 및 검사 (after 이미지): {cls} {sum(d["cls"] == cls for d in dets)}개 남음')
            else:
                dets = [d for d in dets if d['cls'] != cls]
                say('  → 재인식 및 검사 (시뮬레이션): 처리 완료로 간주')
        else:
            say(f'  ! {cls}: {a.max_iter}회 반복 후에도 남아 있음 → 작업자 확인 필요')
    say('[작업 완료]')

    # 저장
    (out / 'plan.json').write_text(json.dumps(dict(image=str(a.image), after=a.after, workload=wl, plan=plan),
                                              ensure_ascii=False, indent=2), encoding='utf-8')
    (out / 'log.txt').write_text('\n'.join(log), encoding='utf-8')
    draw(before, plan, out / 'plan.png')
    print('저장 위치:', out)


def draw(img, plan, path):
    vis = img.copy(); order = 0; prev = None
    for stage in plan:
        if stage['iteration'] != 1:
            continue
        for job in stage['jobs']:
            cls = job['target']['cls']; col = COLORS[cls]; b = [int(v) for v in job['target']['box']]
            cv2.rectangle(vis, b[:2], b[2:], col, 1)
            pts = np.array(job['path'], np.int32)
            if prev is not None:  # 이동 경로(점선 대신 얇은 회색)
                cv2.line(vis, prev, tuple(pts[0]), (180, 180, 180), 1, cv2.LINE_AA)
            if cls == 'spatter':
                cv2.circle(vis, tuple(pts[0]), 6, col, 2)
            else:
                cv2.polylines(vis, [pts], False, col, 2, cv2.LINE_AA)
            order += 1
            cv2.putText(vis, str(order), (int(pts[0][0]) + 6, int(pts[0][1]) - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2)
            cv2.putText(vis, str(order), (int(pts[0][0]) + 6, int(pts[0][1]) - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1)
            prev = tuple(pts[-1])
    legend = [('1) slag: area raster', COLORS['slag']), ('2) spatter: point', COLORS['spatter']),
              ('3) excess_weld: line follow', COLORS['excess_weld'])]
    for i, (t, c) in enumerate(legend):
        cv2.putText(vis, t, (12, 26 + 24 * i), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 0, 0), 3)
        cv2.putText(vis, t, (12, 26 + 24 * i), cv2.FONT_HERSHEY_SIMPLEX, 0.65, c, 2)
    cv2.imencode('.png', vis)[1].tofile(str(path))


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('image')
    p.add_argument('--after', default=None, help='작업 후 이미지 (재인식용, 선택)')
    p.add_argument('--weights', default=str(BASE / 'weights' / 'roboflow_v3.pt'))
    p.add_argument('--imgsz', type=int, default=640)
    p.add_argument('--conf', type=float, default=0.25)
    p.add_argument('--step', type=float, default=12, help='면형 경로 간격(px) = 공구 폭')
    p.add_argument('--margin', type=float, default=0.1, help='면형 경로 여유 비율')
    p.add_argument('--mm-per-px', type=float, default=None, help='작업량 mm 환산 (선택)')
    p.add_argument('--max-iter', type=int, default=3, help='단계별 재인식 최대 반복')
    p.add_argument('--out', default=str(BASE / 'outputs' / 'plan'))
    run(p.parse_args())
