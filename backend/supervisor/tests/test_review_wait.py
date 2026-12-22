"""관리자 답(재작업·통과·중단)에 따라 작업이 이어지는지 (백엔드·팔 없이).

    python -m backend.supervisor.tests.test_review_wait
"""
import tempfile
from pathlib import Path

from .. import supervisor as S
from ..nodes.control import ControlNode, StubArm
from ..nodes.detection import DetectionNode, TILES_DIR
from ..nodes.gate.node import GateNode, StubSensor

TILE = 'P-c25-r03'


class Desk:
    """백엔드 대신: 요청마다 정해 둔 답을 준다."""
    run_id = 1

    def __init__(self, answers):
        self.answers, self.asked, self.status, self.resumed = list(answers), [], None, []

    def review(self, req):
        self.asked.append((req['stage'], req['rounds']))
        return len(self.asked)

    def review_answer(self, rid):
        return self.answers.pop(0)

    def review_done(self, rid, stage, attempt, text, resume):
        self.resumed.append((text, resume))

    def finish(self, status, stages):
        self.status = status

    def __getattr__(self, name):
        return lambda *a, **k: None


class BadSlag(StubArm):
    """슬래그 작업만 처음 n 번 실패"""
    def __init__(self, n):
        super().__init__()
        self.n = n

    def execute(self, p, on_state=None):
        r = super().execute(p, on_state)
        if p.task.stage == 'B1_slag' and self.n > 0:
            self.n, r.ok = self.n - 1, False
        return r


def go(answers, fails=10 ** 6, wait=True):
    desk = Desk(answers)
    sv = S.Supervisor(detector=DetectionNode('labels'), control=ControlNode(BadSlag(fails)), backend=desk, wait_review=wait,
                      gate=GateNode(StubSensor()),   # 날씨 가짜 센서는 시각 따라 값이 달라 시험이 흔들림 (E6)
                      max_attempts=2, log=lambda *_: None)
    run, _ = sv.run(TILES_DIR / 'P' / f'{TILE}_tab.jpg', tile_id=TILE)
    return desk, {s['stage']: s['result'] for s in run.stages}


def main():
    keep = S.OUT
    with tempfile.TemporaryDirectory() as d:
        S.OUT = Path(d)
        try:
            desk, r = go([{'answer': 'accept', 'note': '관리자가 직접 처리'}])
            assert r['B1_slag'].startswith('done (관리자 통과 처리') and desk.status == 'done' and len(r) == 10, r
            desk, r = go([{'answer': 'retry', 'retry_count': 3}], fails=3 * 2)      # 슬래그 작업 3건 × 2회 실패 뒤 성공
            assert r['B1_slag'] == 'done' and desk.status == 'done' and desk.resumed == [('관리자 답: 재작업 3회', True)], (r, desk.resumed)
            desk, r = go([{'answer': 'retry', 'retry_count': 1}, {'answer': 'abort'}])
            assert desk.asked == [('B1_slag', 2), ('B1_slag', 3)] and desk.status == 'stopped' and len(r) == 1, (desk.asked, r)
            desk, r = go([], wait=False)                                             # 예전 동작: 묻고 끝냄
            assert desk.status == 'paused' and r['B1_slag'].startswith('paused'), r
        finally:
            S.OUT = keep
    print('관리자 답 통과: 통과 처리 · 재작업 · 재작업 뒤 중단 · 기다리지 않기')


if __name__ == '__main__':
    main()
