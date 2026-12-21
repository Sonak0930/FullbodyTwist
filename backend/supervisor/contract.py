"""수퍼바이저 ↔ 웹(frontend) 계약 (contract.json) 읽기·점검.

형식은 schema.py(Task, PlannedTask)가 기준이고, contract.json 은 두 쪽 이름(공구·단계·작업·결함 종류)을 잇는 표다.
웹은 같은 파일을 읽어 자기 경로를 PlannedTask 형식으로 내보낸다 (frontend/src/features/supervisor).

점검 (저장소 루트에서):
    python -m backend.supervisor.contract
수퍼바이저 코드의 목록(단계·공구·클래스)과 계약 표가 어긋나면 그 항목을 출력하고 종료 코드 1.
"""
import json
from pathlib import Path

CONTRACT_PATH = Path(__file__).with_name('contract.json')


def load(path=CONTRACT_PATH):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def _items(table):
    """'_about' 같은 설명 키를 뺀 항목."""
    return {k: v for k, v in table.items() if not k.startswith('_')}


def web_tool(contract, tool):
    """수퍼바이저 공구 이름 → 웹 공구 id (없으면 None)."""
    return _items(contract['tools']).get(tool)


def rack_slot(contract, tool):
    """수퍼바이저 공구 이름 → 태블릿 공구 칸 번호 1~8 (칸이 없으면 None)."""
    web = web_tool(contract, tool)
    for n, t in _items(contract.get('rack', {})).items():
        if t == web:
            return int(n)
    return None


def tool_label(contract, tool):
    """수퍼바이저 공구 이름 → 어디서나 쓰는 공구 이름 'T2 니들 스케일러' (칸이 없으면 None). R4"""
    n = rack_slot(contract, tool)
    return f"T{n} {contract['tool_names'][str(n)]}" if n else None


def tool_labels(contract=None):
    """칸 순서대로 공구 이름 전부 ('T1 탈지 와이퍼' …). DB 공구 목록(db.TOOLS)이 이것을 쓴다"""
    c = contract or load()
    return tuple(f'T{n} {name}' for n, name in sorted(_items(c['tool_names']).items(), key=lambda kv: int(kv[0])))


def web_stages(contract, stage):
    """수퍼바이저 단계 id → 웹 단계 key 목록."""
    s = _items(contract['stages']).get(stage)
    return list(s['web']) if s else []


def check(contract=None):
    """수퍼바이저 코드와 계약 표가 맞는지. 어긋난 항목 설명 목록 (비면 통과)."""
    from .schema import CLASSES
    from .nodes.decision import STAGES
    from .nodes.planning import TOOL_W_MM

    c = contract or load()
    tools, stages, actions, classes = (_items(c[k]) for k in ('tools', 'stages', 'actions', 'classes'))
    bad = []
    for sid, flow, _, _ in STAGES:
        if sid not in stages:
            bad.append(f'단계 {sid}({flow})가 contract.json stages 에 없음')
        elif stages[sid]['flow'] != flow:
            bad.append(f'단계 {sid}: 흐름도 노드 {flow} ≠ 계약 {stages[sid]["flow"]}')
    for t in TOOL_W_MM:
        if t not in tools:
            bad.append(f'공구 {t}가 contract.json tools 에 없음')
    for k in CLASSES:
        if k not in classes:
            bad.append(f'클래스 {k}가 contract.json classes 에 없음')
        elif classes[k].get('supervisor') is not True:
            bad.append(f'클래스 {k}: 수퍼바이저 모델 클래스인데 supervisor 가 true 가 아님')
    from .schema import TILE_CLASSES
    for k in TILE_CLASSES:
        if k not in classes:
            bad.append(f'셀 라벨 모델 클래스 {k}가 contract.json classes 에 없음')
        elif k not in CLASSES and classes[k].get('supervisor') not in ('tile_model', 'measure'):
            bad.append(f'클래스 {k}: 셀 라벨 모델 클래스인데 supervisor 가 "tile_model"(기름은 "measure")이 아님')
    for a, v in actions.items():
        if v['tool'] not in tools:
            bad.append(f'작업 {a}의 공구 {v["tool"]}가 tools 에 없음')
        if v['path_type'] not in c['path_types']:
            bad.append(f'작업 {a}의 경로 모양 {v["path_type"]}가 path_types 에 없음')
    known = {s[0] for s in STAGES}
    for sid, v in stages.items():
        if sid not in known and v.get('supervisor', True):
            bad.append(f'계약 단계 {sid}가 수퍼바이저 STAGES 에 없음 (웹 전용이면 "supervisor": false)')
    return bad


if __name__ == '__main__':
    import sys
    problems = check()
    for p in problems:
        print('✗', p)
    print('계약 점검:', '통과' if not problems else f'{len(problems)}건 어긋남')
    sys.exit(1 if problems else 0)
