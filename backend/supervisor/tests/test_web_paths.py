"""웹 시연 경로와 수퍼바이저 경로가 같은지 보는 기준 시험 (golden test).

기준 파일 fixtures/web_paths_P-c25-r03.json 은 웹(frontend)이 P-c25-r03 판으로 만든 PlannedTask 목록이다
(features/supervisor stagesToPlannedTasks, 이음부는 판 사진에서 찾음). 같은 작업·대상을 수퍼바이저 PlanningNode 에 넣어
경로점이 같은지 본다. 웹 경로 규칙을 바꾸면 기준 파일을 다시 뽑는다 (README '웹과의 계약').

    python -m backend.supervisor.tests.test_web_paths
"""
import json
from pathlib import Path

from ..schema import Detection, Task
from ..nodes.planning import PlanningNode
from ..nodes.joints import detect_joints
from ..supervisor import imread

ROOT = Path(__file__).resolve().parents[3]
FIX = Path(__file__).parent / 'fixtures' / 'web_paths_P-c25-r03.json'
# 두 쪽 규칙이 같은 작업 (나머지는 아래 KNOWN_DIFF)
SAME = ('solvent_wipe', 'chip_slag', 'remove_spatter', 'grind_bead')
KNOWN_DIFF = {
    'brush_prep': '웹은 붙은 녹 상자를 합쳐 덩어리마다 훑음, 수퍼바이저는 상자마다',
    'stripe_coat': '웹은 사진에서 찾은 용접선 + 이음부 테두리, 수퍼바이저는 용접부 상자 가운데 선',
    'round_edge': '수퍼바이저에 없는 단계 (B4 모서리 라운딩)',
    'water_wash': '웹은 경로 없음 (염분 세척 시연 안 함)',
    'touch_up': '웹은 경로 없음',
    'blast': '웹은 이음부 사각형을 6 mm 간격 줄마다 따로, 수퍼바이저는 흰 띠 안쪽 맨 강판을 10 mm 지그재그 한 획 (실물 속도, 2026-12-21)',
    'vacuum_blow': '웹은 블라스팅과 같은 사각형, 수퍼바이저는 먼지가 퍼지는 7 mm 만큼 넓혀 10 mm 지그재그 한 획 (2026-12-21)',
    'spray_coat': '웹은 흰 테두리 2 mm만 빼고 띠를 따라 10 mm 래스터(clipRects로 넘침을 자름), '
                  '수퍼바이저는 흰 띠 안쪽 맨 강판만 띠를 가로질러 20 mm 간격 (실물 태블릿은 자르지 않아서, 2026-12-21)',
}
TOL = 2e-5   # 정규화 좌표 반올림(1e-5) 차이


def _same(a, b):
    return len(a) == len(b) and all(abs(p[0] - q[0]) <= TOL and abs(p[1] - q[1]) <= TOL and p[2] == q[2]
                                    for p, q in zip(a, b))


def _order_same(fx):
    """작업 순서 최적화도 웹과 같은지: 대상마다 작업인 단계를 거꾸로 섞어 넣고 웹이 정한 순서가 나오는지 본다."""
    ok, pos = True, (0.5, 0.5)
    for action in ('chip_slag', 'remove_spatter', 'grind_bead'):
        items = [i for i in fx['planned'] if i['task']['action'] == action]
        want = [i['task']['targets'][0]['id'] for i in items]
        if action != 'remove_spatter':                       # 스패터는 작업 하나 (묶음 순서는 경로점으로 비교)
            tasks = [Task(0, i['task']['stage'], action, i['task']['tool'], i['task']['path_type'],
                          [Detection(d['id'], d['cls'], d['conf'], tuple(d['box'])) for d in i['task']['targets']])
                     for i in sorted(items, key=lambda i: -i['task']['targets'][0]['id'])]
            got = [p.task.targets[0].id for p in PlanningNode(start=pos)(tasks)]
            if got != want:
                ok = False
                print(f'순서 다름 {action}: 웹 {want} / 수퍼바이저 {got}')
        pos = tuple(items[-1]['waypoints'][-1][:2])
    return ok


def run():
    fx = json.loads(FIX.read_text(encoding='utf-8'))
    joints = detect_joints(imread(ROOT / fx['image']))
    pl = PlanningNode(joints=joints)
    ok = bad = 0
    prev_end, prev_stage = (0.5, 0.5), None
    for item in fx['planned']:
        t = item['task']
        web = [tuple(w) for w in item['waypoints']]
        if t['action'] in SAME:
            task = Task(0, t['stage'], t['action'], t['tool'], t['path_type'],
                        [Detection(d['id'], d['cls'], d['conf'], tuple(d['box'])) for d in t['targets']])
            # 웹: B0·B1 은 판 가운데에서 시작, 그다음 단계는 앞 작업이 끝난 자리에서 (스패터 묶음 순서에 씀)
            fresh = t['action'] in ('solvent_wipe', 'chip_slag') and t['stage'] != prev_stage
            pl.pos = (0.5, 0.5) if fresh else prev_end
            sup = pl.plan_task(task).waypoints
            if _same(web, sup) and task.path_type == t['path_type']:
                ok += 1
            else:
                bad += 1
                print(f'다름 {t["stage"]} {t["action"]} 대상 {[d["id"] for d in t["targets"]]}: '
                      f'웹 {len(web)}점 {t["path_type"]} / 수퍼바이저 {len(sup)}점 {task.path_type}')
                for i, (p, q) in enumerate(zip(web, sup)):
                    if not _same([p], [q]):
                        print(f'   {i}번째 점 웹 {p} / 수퍼바이저 {q}')
                        break
        if web:
            prev_end = web[-1][:2]
        prev_stage = t['stage']
    print(f'같음 {ok} · 다름 {bad} · 규칙이 아직 다른 작업(비교 안 함): ' +
          ', '.join(sorted({i["task"]["action"] for i in fx["planned"] if i["task"]["action"] not in SAME})))
    order = _order_same(fx)
    print('작업 순서 ' + ('같음' if order else '다름'))
    return bad == 0 and order


if __name__ == '__main__':
    raise SystemExit(0 if run() else 1)
