"""시나리오 테스트: 수퍼바이저(가짜 팔) → 진짜 backend(임시 DB) → 대시보드가 읽는 API 까지 한 흐름으로.

    python -m backend.tests.test_scenario        (저장소 루트에서, cv2·numpy 있는 파이썬. backend 는 .venv 로 따로 뜬다)

시나리오
  1. 정상 작업: 칸확인 → 검출 → … → 종료, 결과 '통과', 진행률 100 %
  2. 습도 95 %: 환경 게이트에서 멈춤 → '환경대기' 로 열려 있음, 대시보드 /status 에 보임
  3. 슬래그 작업이 계속 실패 → 관리자 확인 요청 → (대시보드 대신) POST /reviews 로 '통과 처리' → 수퍼바이저가 이어서 끝냄
실물 팔·태블릿·로봇 서버(8770)는 쓰지 않는다. 수퍼바이저 결과 폴더는 임시 폴더로 (대시보드 실행 목록에 안 섞임).
가상 SO-101(--arm sim)은 실시간이라 한 판 9분: 여기서는 StubArm, 팔 동작은 supervisor/tests/test_park 가 본다.
"""
import tempfile
import threading
import time
from pathlib import Path

from backend.supervisor import supervisor as S
from backend.supervisor.backend_link import BackendLink
from backend.supervisor.nodes.control import ControlNode, StubArm
from backend.supervisor.nodes.detection import DetectionNode, TILES_DIR
from backend.supervisor.nodes.gate.node import GateNode, StubSensor
from backend.tests.test_api import call, server

TILE = 'P-c25-r03'
IMG = TILES_DIR / 'P' / f'{TILE}_tab.jpg'


class BadSlag(StubArm):
    """슬래그(B1_slag) 작업은 늘 실패 → 최대 회차를 넘겨 관리자 확인 요청이 나게"""
    def execute(self, p, on_state=None):
        r = super().execute(p, on_state)
        if p.task.stage == 'B1_slag':
            r.ok = False
        return r


def supervise(base, humidity=55.0, arm=None, wait_review=False):
    link = BackendLink(base, send_images=False, source='fake', log=lambda *_: None)
    sv = S.Supervisor(detector=DetectionNode('labels'), gate=GateNode(StubSensor(22.0, humidity)),
                      control=ControlNode(arm or StubArm()), backend=link, wait_review=wait_review,
                      max_attempts=2, log=lambda *_: None)
    run, _ = sv.run(IMG, tile_id=TILE)
    assert link.failed == 0, f'backend 로 보내기 실패 {link.failed}건'
    rid = max(r['run_id'] for r in call(base, 'GET', '/progress')[1]['runs'])   # 닫으면 link.run_id 는 None 이 된다
    return rid, {s['stage']: s['result'] for s in run.stages}


def nodes(base, rid):
    return [s['node'] for s in call(base, 'GET', f'/steps?run_id={rid}')[1]['items']]


def normal(base):
    rid, stages = supervise(base)
    assert all(r.startswith(('done', 'skip')) for r in stages.values()), stages
    seq = nodes(base, rid)
    assert seq[:2] == ['칸확인', '검출'] and seq[-1] == '종료' and '작업' in seq and '검사' in seq, seq
    pr = call(base, 'GET', f'/progress?run_id={rid}')[1]['runs'][0]
    assert pr['result'] == '통과' and pr['ended_at'] and pr['stages_passed'] == pr['stages_total'] > 0, pr
    res = call(base, 'GET', f'/results?run_id={rid}')[1]
    assert res['count'] >= pr['stages_total'], res['count']
    # 흐름도의 모든 검사 노드(E1 표면·E2 도막 두께·E3 도장 결함·E4 판정)에 기록이 있어야 함 (R4: E1~E3 이 늘 비어 있었음)
    insp = {i['stage'] for i in res['items']}
    assert {'E1_surface', 'E2_dft', 'E3_defect', 'E4_judge'} <= insp, sorted(insp)
    assert call(base, 'GET', '/status')[1]['run'] is None            # 끝난 작업은 '지금 작업'에 안 남음
    print(f'  1 정상: 단계 {pr["stages_total"]}개 통과, 기록 {len(seq)}건, 검사 {res["count"]}건')


def humid(base):
    rid, stages = supervise(base, humidity=95.0)
    assert any(r.startswith('blocked') for r in stages.values()), stages
    st = call(base, 'GET', '/status')[1]
    assert st['run'] and st['run']['run_id'] == rid and st['run']['result'] == '환경대기', st['run']
    assert st['env'] and st['env']['humidity'] == 95.0 and not st['env']['ok'], st['env']
    call(base, 'POST', '/ingest/run_end', {'run_id': rid, 'result': '중단'})   # 다음 시나리오를 위해 닫음
    print(f'  2 습도 95 %: {next(k for k, v in stages.items() if v.startswith("blocked"))} 에서 환경대기')


def review(base):
    answered = []

    def manager():                                   # 대시보드 '확인 필요' 카드에서 관리자가 '통과 처리'를 누르는 것
        for _ in range(300):
            items = call(base, 'GET', '/reviews?status=waiting')[1]['items']
            if items:
                rv = items[0]
                answered.append(rv)
                assert call(base, 'POST', f'/reviews/{rv["review_id"]}', {'answer': 'accept', 'answered_by': '테스트'})[0] == 200
                return
            time.sleep(0.1)

    th = threading.Thread(target=manager, daemon=True)
    th.start()
    rid, stages = supervise(base, arm=BadSlag(), wait_review=True)
    th.join(5)
    assert answered and answered[0]['run_id'] == rid and answered[0]['stage'] == 'B1_slag', answered
    assert stages['B1_slag'].startswith('done (관리자 통과 처리'), stages
    pr = call(base, 'GET', f'/progress?run_id={rid}')[1]['runs'][0]
    assert pr['result'] == '통과', pr
    done = call(base, 'GET', f'/reviews?status=done&run_id={rid}')[1]['items']
    assert len(done) == 1, done                       # 수퍼바이저가 답을 반영했다고 표시
    seq = nodes(base, rid)
    assert '관리자확인' in seq, seq
    print('  3 관리자 확인: 슬래그 2회 실패 → 확인 요청 → 통과 처리 → 이어서 끝까지')


def main():
    keep = S.OUT
    with tempfile.TemporaryDirectory() as d, server() as base:
        S.OUT = Path(d)
        try:
            normal(base)
            humid(base)
            review(base)
        finally:
            S.OUT = keep
    print('시나리오 통과')


if __name__ == '__main__':
    main()
