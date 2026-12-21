"""슈퍼바이저 → 백엔드(FastAPI) 기록 보내기: POST /ingest/{kind}.

슈퍼바이저가 노드를 하나 지날 때마다(칸 확인 · 검출 · 작업 판단 · 환경 검사 · 작업 · 검사 · 관리자 확인 · 종료)
백엔드에 한 줄씩 보낸다. 백엔드가 꺼져 있거나 거절해도 슈퍼바이저는 멈추지 않는다 (경고만 찍고 계속).
  python -m backend.supervisor.run 사진.jpg --backend http://localhost:8010

이름 바꾸기는 전부 이 파일에만 둔다:
  단계  수퍼바이저도 흐름도 코드(B1_slag …, db.STAGES)를 그대로 씀. 검사·환경 단계만 따로 (Q1·BE·D0·E1~E3)
  공구  chipping_hammer …     → 'T2 니들 스케일러' (칸 번호 + 이름, contract.json tool_names = db.TOOLS)
  경로  point/line/area       → 점/선/면
"""
import base64
import json
import time
import urllib.error
import urllib.request
from datetime import datetime

import functools

import cv2

# 작업 단계: 슈퍼바이저 단계 → 백엔드 단계 ID
# 단계 이름은 수퍼바이저·DB·흐름도가 같은 흐름도 코드(B1_slag …)를 쓴다 (R4, 2026-12-21. 예전 수퍼바이저 1_slag …)
# 검사 단계가 작업 단계와 따로 있는 경우 (블라스팅 → Q1 청정도·조도 검사)
INSPECT_STAGE = {'B6_blast': 'Q1_blast_check'}
# 환경 게이트: 블라스팅 전 BE, 도장 전 D0
GATE_STAGE = {'B6_blast': 'BE_blast_env', 'D1_coat': 'D0_paint_env'}
# 최종 검사(E4)의 판정 이유 머리말 → 흐름도 검사 노드 E1~E3 (inspection.Gauge.check 가 'E1 표면: …' 처럼 적음)
QC_PARTS = {'E1': 'E1_surface', 'E2': 'E2_dft', 'E3': 'E3_defect'}
SCAN_STAGE = 'A_scan'
DEFECT = {'B1_slag': '슬래그', 'B2_spatter': '스패터', 'B3_bead': '비드 돌출', 'B5_primer_rust': '녹·도막 손상'}
# 공구: 'T2 니들 스케일러' (태블릿 칸 번호 + contract.json tool_names). 칸이 없는 공구(water_jet)는 빈칸
from .contract import load as _load_contract, tool_label as _tool_label
_C = _load_contract()
TOOL = {t: _tool_label(_C, t) for t in _C['tools'] if not t.startswith('_')}
PATH = {'point': '점', 'line': '선', 'area': '면'}


def now_iso():
    return datetime.now().isoformat(timespec='milliseconds')


def _safe(fn):
    """기록 보내기에서 무슨 일이 나도 슈퍼바이저 작업은 계속되게 한다 (경고만 남김)."""
    @functools.wraps(fn)
    def wrap(self, *a, **k):
        try:
            return fn(self, *a, **k)
        except Exception as e:                             # noqa: BLE001  기록은 부가 기능
            self._warn(f'{fn.__name__} 기록 중 오류: {type(e).__name__}: {e}')
            return None
    return wrap


class NullLink:
    """백엔드 주소가 없을 때: 아무것도 안 한다 (슈퍼바이저 코드가 매번 확인하지 않아도 되게)."""
    run_id = None

    def __getattr__(self, name):
        return lambda *a, **k: None


class BackendLink:
    def __init__(self, url='http://localhost:8010', timeout=2.0, send_images=True, log=print, source='real'):
        self.url, self.timeout, self.send_images, self.log = url.rstrip('/'), timeout, send_images, log
        self.source = source        # real = 실물 팔, fake = 팔 없음·가상 팔 (DB runs.source)
        self.run_id = None          # 백엔드가 매긴 작업 번호 (run_start 응답)
        self.cell_id = None
        self.failed = 0             # 실패한 보내기 수

    # ---- 보내기 ---------------------------------------------------------
    def post(self, kind, body):
        """POST /ingest/{kind}. 성공하면 응답 JSON, 실패하면 None (경고만)."""
        body = {k: v for k, v in body.items() if v is not None}
        req = urllib.request.Request(f'{self.url}/ingest/{kind}', method='POST',
                                     data=json.dumps(body, ensure_ascii=False, default=float).encode('utf-8'),
                                     headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return json.loads(r.read() or b'null')
        except urllib.error.HTTPError as e:
            detail = e.read().decode('utf-8', 'replace')[:300]
            self._warn(f'{kind} 거절 {e.code}: {detail}')
        except (urllib.error.URLError, OSError, ValueError) as e:
            self._warn(f'{kind} 못 보냄: {e}')
        return None

    def _warn(self, msg):
        self.failed += 1
        if self.failed <= 5 or self.failed % 50 == 0:     # 백엔드가 꺼져 있으면 경고가 쏟아지지 않게
            self.log(f'[backend] {msg}')

    def _run(self, ingest_kind, **body):                  # body 에 kind(사진 종류)가 들어갈 수 있어 이름을 달리 둔다
        if self.run_id is None:                            # 작업 시작이 안 됐으면 보낼 곳이 없다
            return None
        return self.post(ingest_kind, dict(run_id=self.run_id, **body))

    def step(self, node, stage=None, **kw):
        return self._run('step', node=node, t=now_iso(), cell_id=self.cell_id,
                         stage=stage if stage else None, **kw)

    # ---- 노드별 기록 -----------------------------------------------------
    @_safe
    def start(self, tile, detector=None, unit_id=None):
        """작업 시작 (칸 하나 = 작업 하나). 백엔드가 꺼져 있으면 이번 작업은 보내지 않는다.
        unit_id: 대시보드에서 고른 작업 단위(구역) 이름 (예: P-U051-07). 칸 전체면 칸 id"""
        self.cell_id = tile['id'] if tile else None
        self.unit_id = unit_id or self.cell_id
        r = self.post('run_start', dict(source=self.source, cell_id=self.cell_id, unit_id=self.unit_id, detector=detector,
                                        started_at=now_iso()))
        self.run_id = (r or {}).get('run_id')
        if self.run_id is None:
            self.log(f'[backend] 작업 시작을 못 보냄 → 이번 실행은 백엔드 기록 없이 진행 ({self.url})')
            return
        self.log(f'[backend] 작업 번호 {self.run_id} ({self.url})')
        self.step('칸확인', reason=(f"칸 {self.cell_id} · 작업 단위 {self.unit_id} (출처 {tile.get('source')})" if tile else '칸 ID 없음'))

    @_safe
    def detected(self, dets, found_counts, img=None):
        confs = [d.conf for d in dets if d.conf]
        by_cls = {}
        for d in dets:
            by_cls[d.cls] = by_cls.get(d.cls, 0) + 1
        self.step('검출', found_counts=dict(found_counts),
                  confidence=round(sum(confs) / len(confs), 3) if confs else None,
                  reason=f'탐지 {len(dets)}개 ' + json.dumps(by_cls, ensure_ascii=False))
        self.image(SCAN_STAGE, 'before', img)

    @_safe
    def judge(self, stage, attempt, tasks, why=None):
        """작업 판단: 대상이 있으면 예 (작업마다 한 줄), 없으면 아니오 한 줄."""
        if not tasks:
            return self.step('작업판단', stage, attempt=attempt, decision='아니오', reason=why or '대상 없음')
        for i, t in enumerate(tasks, 1):
            self.step('작업판단', stage, attempt=attempt, decision='예', order_in_stage=i,
                      tool=TOOL.get(t.tool), path_type=PATH.get(t.path_type),
                      reason=(why + ' · ' if why else '') + f'{t.action} 대상 {len(t.targets) or "작업 영역 전체"}')

    @_safe
    def env(self, stage, attempt, info):
        g = GATE_STAGE.get(stage, stage)
        self._run('env', t=now_iso(), stage=g, attempt=attempt, temp_c=info['temp_c'], humidity=info['humidity'],
                  surface_temp_c=info.get('surface_temp_c'), dew_point=info['dew_point'], ok=info['paint_ok'], reasons=info['reasons'] or None,
                  source='sensor' if info.get('source') == 'sensor' else 'stub')
        self.step('환경검사', g, attempt=attempt, decision='예' if info['paint_ok'] else '아니오',
                  reason='; '.join(info['reasons']) or '조건 충족')

    @_safe
    def env_wait(self):
        self._run('run_status', result='환경대기')

    @_safe
    def work(self, stage, attempt, order, plan, result):
        t = plan.task
        self.step('작업', stage, attempt=attempt, order_in_stage=order, tool=TOOL.get(t.tool),
                  path_type=PATH.get(t.path_type),
                  reason=f'{t.action} 경로점 {len(plan.waypoints)}개 · {result.duration_s}s · '
                         + ('건너뜀 (' + result.note + ')' if getattr(result, 'skipped', False) else '성공' if result.ok else f'실패 {result.note}'))

    @_safe
    def inspect(self, stage, attempt, passed, initial, left, pct, pass_pct, measure=None):
        st = INSPECT_STAGE.get(stage, stage)
        self._run('inspection', t=now_iso(), stage=st, attempt=attempt, passed=bool(passed),
                  defect_type=DEFECT.get(stage), found_count=None if measure else initial,
                  left_count=None if measure else left, left_pct=pct, pass_percentage=pass_pct, detail=measure)
        self.step('검사', st, attempt=attempt, decision='예' if passed else '아니오',
                  reason=('; '.join(measure['reasons']) or '기준 충족') if measure else f'남은 결함 {left}/{initial}'
                         + (f' ({pct}%)' if pct is not None else ''))
        if stage == 'E4_judge' and measure is not None:
            # 최종 검사는 흐름도에서 E1 표면 → E2 도막 두께 → E3 도장 결함 → E4 판정. E1~E3 도 각각 남긴다 (예전엔 늘 빈칸, R4)
            for code, sub in QC_PARTS.items():
                why = [r for r in measure['reasons'] if r.startswith(code + ' ')]
                self._run('inspection', t=now_iso(), stage=sub, attempt=attempt, passed=not why, detail=dict(reasons=why))
                self.step('검사', sub, attempt=attempt, decision='아니오' if why else '예', reason='; '.join(why) or '기준 충족')

    @_safe
    def image(self, stage, kind, img, attempt=None):
        if not self.send_images or img is None or self.run_id is None:
            return
        ok, buf = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if ok:
            self._run('image', stage=stage, kind=kind, attempt=attempt, mime='image/jpeg',
                      taken_at=now_iso(), data_base64=base64.b64encode(buf.tobytes()).decode('ascii'))

    @_safe
    def review(self, req):
        """관리자 확인 요청 (최대 회차를 해도 기준 미달). 작업은 '확인대기'로 둔다."""
        r = self._run('review', stage=req['stage'], attempt=req['rounds'],
                      reason=req['reason'], cell_id=self.cell_id, found_count=req.get('initial') or None,
                      left_count=req.get('remaining_count'), left_pct=req.get('remaining_pct'),
                      pass_percentage=req.get('pass_pct'), requested_at=now_iso())
        self._run('run_status', result='확인대기')
        self.step('관리자확인', req['stage'], attempt=req['rounds'], reason=req['reason'])
        return (r or {}).get('review_id')

    def review_answer(self, review_id):
        """관리자 답: {'answer': retry|accept|abort, 'retry_count': n, 'note': ...}. 아직 답이 없거나 못 읽으면 None."""
        try:
            with urllib.request.urlopen(f'{self.url}/reviews?status=answered&run_id={self.run_id}', timeout=self.timeout) as r:
                items = json.loads(r.read())['items']
        except (OSError, ValueError, KeyError) as e:
            self._warn(f'관리자 답을 못 읽음: {e}')
            return None
        return next((x for x in items if x['review_id'] == review_id), None)

    @_safe
    def review_done(self, review_id, stage, attempt, text, resume):
        """답을 반영함. resume 이면 작업을 다시 '진행중'으로."""
        self.post('review_done', dict(review_id=review_id))
        if resume:
            self._run('run_status', result='진행중')
        self.step('관리자확인', stage, attempt=attempt, reason=text)

    @_safe
    def finish(self, status, stages):
        """끝: done 은 '통과', stopped(정지·비상 정지·오류)는 '중단'으로 닫는다. paused(확인대기)·blocked(환경대기)는 기다리는 중이라 열어 둔다."""
        worked = [s for s in stages if s.get('rounds')]
        self.step('종료', reason=f'{status}: ' + ', '.join(f"{s['stage']}={s['result']}"
                                                          for s in stages))
        if status in ('done', 'stopped'):
            self._run('run_end', result='통과' if status == 'done' else '중단', ended_at=now_iso(), conditions_total=len(worked),
                      conditions_passed=sum(s['result'].startswith('done') for s in worked))
        self.run_id = None                                 # 닫은 뒤 오류가 나도 결과를 덮어쓰지 않게
