"""Supervisor: 보호도장 작업 흐름도 ① 표면처리 → ② 청소 → ③ 도장 → ④ 검사를 판단 노드 순서대로 돈다.

각 판단 노드:  판단(대상 있음?) → 환경 게이트 → 경로 설정 → 로봇 → 재인식·검사 → 같은 노드 재판단
① B1~B5는 탐지 결과로 판단하고, 남은 비율이 pass_pct 이하면 done → 다음 단계.
B6 블라스팅(Q1)·② 청소·③ 도장·④ 검사는 작업 검사 노드의 모의 계측값(nodes/inspection.py Gauge)으로 판단하고, 기준을 맞추면 done.
max_attempts번(기본 5) 해도 기준을 넘으면 일시 중단(paused)하고 관리자 확인 요청(review_request.json)을 남긴다.
환경 조건 미달이면 해당 단계에서 대기(blocked) 상태로 멈춘다.

작업은 외판 작업 칸(구역)마다 독립적으로 돈다. 칸 ID 예: S-c40-r03 (현 S/P - 열 c - 행 r, 작업 환경 시뮬레이터 기준).
칸은 이미 나뉜 칸 목록 JSON(기본 frontend/dev_simulator/sim_local/hull/kcs_tiles.json)에서 확인하고 칸 정보를 가져온다.

결과: output/<칸ID>/<시각>/        (칸을 모르면 output/_no_tile/<시각>_<이미지이름>/)
  result.json, paths.json, before.jpg, after.jpg, annotated.jpg, path.jpg   전체 요약
  depth.png (16비트 mm), depth_view.jpg   깊이 지도 (실제 카메라가 없으면 칸 목록의 3D 정보로 만든 시뮬레이션 깊이)
  <순서>_<단계>_round<회차>/ (예: 01_B1_slag_round1)  before.jpg, path.jpg, paths.json, after.jpg, inspect.json  회차별 기록
  review_request.json   일시 중단 시 관리자 확인 요청
output/<칸ID>/runs.jsonl  그 칸의 실행 이력 (한 줄 = 한 번 실행)
"""
import json
import re
import time
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

from .schema import RunLog
from .nodes.detection import DetectionNode
from .nodes.decision import DecisionNode, STAGES, FLOW_ID, MEASURED, PHASE
from .nodes.gate import GateNode
from .nodes.planning import PlanningNode
from .nodes.joints import detect_joints
from .nodes.control import ControlNode, is_mirrored, work_box, work_cell_id, work_strokes
from .nodes.control.node import rack_table
from .nodes.inspection import InspectionNode, Gauge
from .depth import tile_depth, save_depth
from .backend_link import NullLink

STAGE_NO = {st: i for i, (st, *_) in enumerate(STAGES, 1)}   # B1_slag → 1 … E4_judge → 10

OUT = Path(__file__).resolve().parent / 'output'
COLORS = {'excess_weld': (0, 165, 255), 'slag': (255, 0, 255), 'spatter': (0, 255, 255),
          'damaged_primer': (255, 128, 0), 'rust': (0, 0, 255), 'weld': (0, 200, 0), 'oil': (0, 128, 128),
          'low_dft': (255, 255, 0), 'pinhole': (0, 0, 200)}
STAGE_COLORS = {'B1_slag': (255, 0, 255), 'B2_spatter': (0, 255, 255), 'B3_bead': (0, 165, 255),
                'B5_primer_rust': (0, 0, 255), 'B6_blast': (200, 200, 200), 'C1_dust': (180, 180, 120),
                'C2_oil_salt': (0, 128, 128), 'D1_coat': (0, 200, 0), 'E4_judge': (255, 255, 0)}


TILE_RE = re.compile(r'([PS])-c(\d+)-r(\d+)')
# 외판 칸 목록 (구획은 이미 나뉘어 있다고 가정). 칸 하나 = 태블릿 한 화면 = 외판 2.97 × 2.10 m
DEFAULT_TILES = Path(__file__).resolve().parents[2] / 'frontend' / 'dev_simulator' / 'sim_local' / 'hull' / 'kcs_tiles.json'
TILE_KEYS = {'id': 'id', 'side': 'side', 'col': 'col', 'row': 'row', 'block': 'block', 'x': 'x_m', 'girth': 'girth_m',
             'z': 'z_m', 'reach': 'reach', 'flat_dev_m': 'flat_dev_m', 'butt': 'butt', 'seam': 'seam'}
_catalogs = {}


def load_tiles(path=DEFAULT_TILES):
    """칸 목록 JSON을 {칸ID: 칸 정보}로 읽는다 (3D 격자 등 큰 필드는 뺀다). 파일이 없으면 None."""
    path = Path(path)
    if path not in _catalogs:
        if not path.exists():
            _catalogs[path] = None
        else:
            rows = json.loads(path.read_text(encoding='utf-8'))
            _catalogs[path] = {t['id']: {v: t[k] for k, v in TILE_KEYS.items() if k in t} for t in rows}
    return _catalogs[path]


def resolve_tile(image_path, tile_id=None, tiles=DEFAULT_TILES):
    """작업 칸 정보를 찾는다. 칸 ID 순서: 직접 지정 → 옆에 있는 태블릿 장면 JSON(hull-tile-v1) → 파일 이름.
    칸 목록(tiles)이 있으면 ID를 확인하고 칸 정보를 채운다. 칸 ID를 못 찾으면 None."""
    p = Path(image_path)
    scene = {}
    j = p.with_suffix('.json')
    if j.exists():
        try:
            d = json.loads(j.read_text(encoding='utf-8'))
            if d.get('format') == 'hull-tile-v1' and d.get('tile', {}).get('id'):
                scene = dict(d['tile'], stage=d.get('stage'), zones=d.get('zones'), source=j.name)
        except (ValueError, OSError):
            pass
    tid = tile_id or scene.get('id')
    if not tid:
        m = TILE_RE.search(p.stem)
        tid = m.group(0) if m else None
    if not tid:
        return None
    m = TILE_RE.fullmatch(tid)
    if not m:
        raise ValueError(f'칸 ID 형식이 아님: {tid} (예: S-c40-r03)')
    info = dict(id=tid, side=m.group(1), col=int(m.group(2)), row=int(m.group(3)))
    cat = load_tiles(tiles) if tiles else None
    if cat is not None:
        if tid not in cat:
            raise ValueError(f'칸 목록에 없는 칸 ID: {tid} ({Path(tiles).name}, {len(cat)}칸)')
        info.update(cat[tid], catalog=Path(tiles).name)
    else:
        info['catalog'] = None                                   # 칸 목록 없음: 확인 없이 ID만 쓴다
    info.update({k: v for k, v in scene.items() if k not in info or k in ('stage', 'zones')})
    info['source'] = 'arg' if tile_id else scene.get('source', 'filename')
    return info


def imread(p):
    return cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_COLOR)


def imwrite(p, img):
    cv2.imencode(Path(p).suffix, img)[1].tofile(str(p))


def simulate_work(img, boxes):
    """카메라가 없을 때 '작업 후 영상'을 흉내낸다: 작업한 결함 영역을 주변 색으로 메운다."""
    if not boxes:
        return img
    H, W = img.shape[:2]
    m = np.zeros((H, W), np.uint8)
    for cx, cy, w, h in boxes:
        cv2.rectangle(m, (int((cx - w / 2) * W) - 3, int((cy - h / 2) * H) - 3),
                      (int((cx + w / 2) * W) + 3, int((cy + h / 2) * H) + 3), 255, -1)
    return cv2.inpaint(img, m, 5, cv2.INPAINT_TELEA)


class Supervisor:
    def __init__(self, detector=None, decision=None, gate=None, planner=None, control=None, max_attempts=5,
                 pass_pct=10.0, tiles=DEFAULT_TILES, capture_after=None, on_review=None, sim_depth=True, gauge=None,
                 backend=None, wait_review=False, demo=None, quadrant='full', log=print):
        self.detect = detector or DetectionNode()
        self.decide = decision or DecisionNode()
        self.gate = gate or GateNode()
        self.plan = planner or PlanningNode()
        self.control = control or ControlNode()
        self.inspect = InspectionNode(self.detect, self.decide, gauge)
        self.measure = self.inspect.gauge    # Q1·②·③·④ 판정값 (작업 검사 노드의 모의 계측, 실측 장비 연동 자리)
        self.max_attempts = max_attempts
        self.tiles = tiles                   # 칸 목록 JSON 경로 (None이면 칸 ID 확인 안 함)
        self.pass_pct = pass_pct             # 남은 결함 비율(%)이 이 값 이하면 done
        self.on_review = on_review           # callable(request: dict) — 관리자 알림 연동 자리 (대시보드/API). 없으면 파일만 남긴다
        self.capture_after = capture_after   # callable(stage, planned, current_img) -> 작업 후 영상 (실기 연동용)
        self.sim_depth = sim_depth           # 깊이를 안 주면 칸 목록의 3D 곡면·카메라로 깊이 지도를 만든다 (실제 카메라 없을 때)
        self.log = log
        self.wait_review = wait_review       # 확인 요청을 낸 뒤 관리자 답을 기다렸다가 이어서 진행 (백엔드 필요). 끄면 예전처럼 멈추고 끝냄
        self.bk = backend or NullLink()      # 백엔드(FastAPI /ingest)로 노드 기록 보내기 (backend_link.BackendLink)
        self.quadrant = quadrant or 'full'   # 대시보드에서 고른 구역 (run.py --quadrant). 기록에 작업 단위 이름(unit_id)으로 남긴다
        self.demo = demo                     # 녹화용 시연: 단계마다 작업 1개·재작업 없이, 모두 합쳐 demo 개 하고 끝 (None = 끄기)

    def _ev(self, run, kind, **kw):
        e = dict(t=round(time.time() - self._t0, 3), kind=kind, **kw)
        run.events.append(e)
        self.log(f'[{e["t"]:7.2f}s] {kind:<9} ' + ' '.join(f'{k}={v}' for k, v in kw.items()))

    def _arm_stopped(self):
        ctrl = getattr(getattr(self.control, 'arm', None), 'ctrl', None)
        return bool(getattr(ctrl, 'halted', None))

    def _wait_answer(self, review_id):
        """관리자 답이 올 때까지 기다린다. 팔은 펜을 들고 기본 자세로 간다. 정지(F4·비상 정지)가 오면 None."""
        arm = getattr(self.control, 'arm', None)
        ctrl = getattr(arm, 'ctrl', None)
        if hasattr(arm, 'park'):
            arm.park()
            arm.parked = False                               # 이어서 작업하므로 끝날 때 다시 복귀해야 함
        while True:
            why = ctrl.interrupt() if getattr(ctrl, 'interrupt', None) else None
            if why:
                ctrl.halted = str(why)
                return None
            ans = self.bk.review_answer(review_id)
            if ans:
                return ans
            time.sleep(1.0)

    def run(self, image_path, depth=None, tile_id=None):
        self._t0 = time.time()
        tile = resolve_tile(image_path, tile_id, self.tiles)
        stamp = f"{datetime.now():%Y%m%d_%H%M%S}"
        base = OUT / tile['id'] if tile else OUT / '_no_tile'          # 칸마다 독립된 폴더
        name = stamp if tile else f'{stamp}_{Path(image_path).stem}'
        out, k = base / name, 2
        while out.exists():                                  # 같은 이름이면 덮어쓰지 않고 번호를 붙인다
            out, k = base / f'{name}_{k}', k + 1
        out.mkdir(parents=True)
        print(f'실행 폴더: {out}', flush=True)                # 대시보드가 실행 중에 이 폴더를 읽어 라벨·경로를 띄움
        run_id = f"{tile['id']}_{out.name}" if tile else out.name
        mirror = is_mirrored(tile['id'] if tile else Path(image_path).stem)   # paths.json 화면 획(strokes_mm)을 팔과 같은 방향으로
        img = imread(image_path)
        run = RunLog(run_id, str(image_path), tile=tile, quadrant=self.quadrant,
                     unit_id=work_cell_id(tile['id'], self.quadrant) if tile else None)
        self.measure.reset(tile)
        if hasattr(self.detect, 'set_tile'):
            self.detect.set_tile(tile['id'] if tile else None)  # 정답 모드는 이 칸의 라벨을 탐지 결과로 쓴다
        self.bk.start(tile, detector=getattr(self.detect, 'label', None), unit_id=run.unit_id)
        self._ev(run, 'detector', mode=getattr(self.detect, 'label', type(self.detect).__name__))
        self._ev(run, 'tile', id=tile['id'] if tile else '없음', unit=run.unit_id or '-', source=tile['source'] if tile else '-',
                 **({'block': tile.get('block'), 'reach': tile.get('reach')} if tile and tile.get('catalog') else {}))

        depth_src = 'arg' if depth is not None else None
        if depth is None and self.sim_depth and tile and tile.get('catalog') and self.tiles:
            depth = tile_depth(tile['id'], (img.shape[1], img.shape[0]), self.tiles)   # 시뮬레이션 깊이
            depth_src = 'kcs_tiles' if depth is not None else None
        if depth is not None:
            save_depth(out, depth)
            self._ev(run, 'depth', source=depth_src, min_mm=round(float(depth.min())), max_mm=round(float(depth.max())))
        dets = self.detect(img, depth)                       # 환경 인식 및 작업량 산출
        run.detections = [asdict(d) for d in dets]
        (out / 'detections.json').write_text(json.dumps(                  # box_mm: 팔·대시보드와 같은 화면 좌표 (control.work_box)
            [dict(d, box_mm=work_box(d['box'], mirror)) for d in run.detections], ensure_ascii=False), encoding='utf-8')
        self._ev(run, 'detected', n=len(dets), by_cls=_count(d.cls for d in dets))
        dets0 = dets                                          # 처음 인식 결과 (스트라이프 코팅할 용접부 위치)
        oil = [d for d in dets if d.cls == 'oil']              # 셀 라벨 모델이 찾은 기름 → 모의 측정 대신 이 위치를 C2 탈지 대상으로
        if oil:
            self.measure.state['oil'] = oil
        self.plan.joints = detect_joints(img)                  # 이음부 띠: 블라스팅·분진·스프레이 범위 (웹과 같은 색 규칙)
        if self.plan.joints:
            self._ev(run, 'joints', bands=len(self.plan.joints['bands']), patches=len(self.plan.joints['patches']))
            zone = self.plan.grey_zone()                       # 도막 두께 측정점·핀홀은 회색 칠할 곳 안에서만
            reg = getattr(self.detect, 'region', None)         # 구역(작업 단위 P-U…)만 작업하면 그 구역 안으로 (밖은 팔이 안 감)
            if reg:
                rx0, ry0, rx1, ry1 = reg[0] * 300, reg[1] * 200, reg[2] * 300, reg[3] * 200
                zone = [(max(r[0], rx0), max(r[1], ry0), min(r[2], rx1), min(r[3], ry1)) for r in zone]
            self.measure.set_zone(zone)
        self.bk.detected(dets, {st: (None if st in MEASURED else sum(len(t.targets) for t in self.decide(st, dets)))
                                for st, *_ in STAGES}, img)       # 단계별 결함 수 (아래 initial 과 같은 셈)

        current, all_tasks, all_plans, halted = img, [], [], False
        for stage, flow_id, name, _ in STAGES:
            measured = stage in MEASURED                            # 모의 측정값으로 판단하는 단계
            summary = dict(stage=stage, flow_id=flow_id, phase=PHASE[stage], name=name, rounds=0, result='skip',
                           initial=0, remaining=0, remaining_pct=None)
            tasks = self.decide(stage, dets0 if measured else dets, self.measure)
            initial = 0 if measured else sum(len(t.targets) for t in tasks)   # 이 단계 처음 결함 수 (비율의 분모)
            summary['initial'] = initial
            if not tasks:
                if measured:                                       # 측정값이 이미 기준 충족
                    _, info = self.measure.check(stage)
                    summary.update(result='done (기준 충족)', measure=info)
                    self._ev(run, 'judge', stage=stage, result='기준 충족', **{k: v for k, v in info.items() if k != 'reasons'})
                else:
                    self._ev(run, 'judge', stage=stage, result='대상 없음')
                self.bk.judge(stage, 1, [], why='기준 충족' if measured else '대상 없음')
                run.stages.append(summary)
                continue
            round_, limit = 0, self.max_attempts                    # limit: 관리자가 재작업을 고르면 늘어남
            while round_ < limit:
                round_ += 1
                for t in tasks:
                    t.id, t.attempts = len(all_tasks), round_
                    all_tasks.append(t)
                self._ev(run, 'judge', stage=stage, round=round_, tasks=len(tasks),
                         targets=sum(len(t.targets) for t in tasks), tools=sorted({t.tool for t in tasks}),
                         **({'why': '; '.join(self.measure.check(stage)[1]['reasons']) or '첫 회'} if measured else {}))
                self.bk.judge(stage, round_, tasks,
                              why=('; '.join(self.measure.check(stage)[1]['reasons']) or '첫 회') if measured else None)
                allowed, run.env = self.gate(tasks)
                if any(t.needs_env for t in tasks):                 # 환경 게이트를 탄 단계만 환경 기록
                    self.bk.env(stage, round_, run.env)
                if len(allowed) < len(tasks):
                    self._ev(run, 'env_wait', stage=stage, reasons=run.env['reasons'])
                    self.bk.env_wait()
                    summary.update(result='blocked', rounds=round_)
                    halted = True
                    break
                plans = self.plan(allowed)
                if self.demo is not None:                            # 시연: 직선 작업 1개, 대상 3개까지 (짧은 영상)
                    line = max((p for p in plans if p.task.path_type == 'line' and p.task.tool in rack_table()),   # 공구 칸 없는 공구(water_jet)는 팔이 안 함
                               key=lambda p: p.length, default=None)   # 화면에 잘 보이게 가장 긴 선
                    line = line and line.task
                    if line is None:
                        summary['result'] = 'skip (시연: 직선 없음)'
                        break
                    line.targets = line.targets[:3]
                    plans = [p for p in self.plan([line]) if p.task.path_type == 'line'][:1]
                    for p in plans:
                        p.waypoints = _first_strokes(p.waypoints, 3)     # 넓은 면(블라스팅 등)도 3줄만
                    if not plans:                                    # 대상을 줄였더니 점이 됨
                        summary['result'] = 'skip (시연: 직선 없음)'
                        break
                all_plans += plans
                # 회차별 기록. 앞 번호 = 단계 순서 (대시보드 vite /supervisor-runs 가 이 번호로 정렬)
                rd = out / f'{STAGE_NO[stage]:02d}_{stage}_round{round_}'
                rd.mkdir()
                imwrite(rd / 'before.jpg', current)
                imwrite(rd / 'path.jpg', draw_paths(current, plans, skip_blast=False))
                _dump(rd / 'paths.json', plans, mirror)
                self.bk.image(stage, 'before', current, round_)
                for i, p in enumerate(plans, 1):
                    arm = getattr(self.control, 'arm', None)
                    if arm is not None:
                        arm.progress = lambda k, f=rd / 'paths.json', j=i - 1: _mark(f, j, done_points=k)
                    r = self.control(p)
                    if getattr(r, 'skipped', False):                # 공구 칸 없음(물 세척): 완료가 아니라 건너뜀
                        summary.setdefault('skipped', []).append(p.task.action)
                    if r.ok and not getattr(r, 'skipped', False) and hasattr(self.detect, 'worked'):
                        self.detect.worked(p.task.targets)          # 정답 모드: 작업한 대상은 다음 재인식에서 빠짐
                    self.bk.work(stage, round_, i, p, r)
                    _mark(rd / 'paths.json', i - 1, done=bool(r.ok))   # 대시보드가 끝난 작업의 라벨을 하나씩 지움
                    self._ev(run, 'work', stage=stage, task=p.task.id, tool=p.task.tool, path=p.task.path_type,
                             points=len(p.waypoints), length=p.length, ok=r.ok, sec=r.duration_s,
                             **({'note': r.note} if r.note else {}),
                             **({'skipped': True} if getattr(r, 'skipped', False) else {}))
                    if self._arm_stopped():
                        break
                if self._arm_stopped():                              # 정지·비상 정지: 남은 단계를 헛돌지 않고 끝냄
                    summary.update(result='stopped', rounds=round_)
                    halted = True
                    break
                if measured:                                         # 작업 효과를 측정값에 반영 → 다시 측정
                    if self.capture_after:
                        current = self.capture_after(stage, plans, current)
                    self.measure.apply(plans)
                    passed, info = self.measure.check(stage)
                    left, pct = [], None
                    summary['measure'] = info
                else:
                    boxes = [d.box for p in plans for d in p.task.targets]
                    current = (self.capture_after(stage, plans, current) if self.capture_after
                               else simulate_work(current, boxes))
                    clean, left, dets = self.inspect(stage, current)
                    pct = _pct(len(left), initial)
                    passed = clean or (pct is not None and pct <= self.pass_pct)   # 비율 기준 판정
                    info = None
                imwrite(rd / 'after.jpg', current)
                self.bk.image(stage, 'after', current, round_)
                (rd / 'inspect.json').write_text(json.dumps(
                    dict(stage=stage, flow_id=flow_id, round=round_, passed=passed, initial=initial,
                         remaining_count=len(left), remaining_pct=pct, pass_pct=self.pass_pct,
                         remaining=[asdict(d) for d in left], **({'measure': info} if measured else {})),
                    ensure_ascii=False, indent=1), encoding='utf-8')
                self._ev(run, 'inspect', stage=stage, round=round_, passed=passed,
                         **({'measure': '; '.join(info['reasons']) or '기준 충족'} if measured else
                            {'remaining': f'{len(left)}/{initial}' + (f' ({pct}%)' if pct is not None else '')}))
                summary.update(rounds=round_, remaining=len(left), remaining_pct=pct)
                if self.demo is not None:                            # 시연: 결과와 상관없이 이 단계는 한 번만
                    self.demo -= len(plans)
                    summary['result'] = 'done (시연)'
                    halted = self.demo <= 0
                    break
                self.bk.inspect(stage, round_, passed, initial, len(left), pct, self.pass_pct, info if measured else None)
                if passed:
                    for t in tasks:
                        t.status = 'done'
                    summary['result'] = 'done' if not left else f'done ({len(left)}/{initial} 남음, {pct}%)'
                    if summary.get('skipped'):
                        summary['result'] += ' · 건너뜀: ' + ', '.join(sorted(set(summary['skipped'])))
                    break
                if stage == 'D1_coat':                              # 한 층 끝 → 경화 후 다음 층 (D1a 점선)
                    self._ev(run, 'cure', stage=stage, coats=self.measure.state['coats'], hours=self.measure.c['cure_h'])
                for t in tasks:
                    t.status = 'failed' if round_ == limit else 'done'
                if round_ == limit:                              # 일시 중단 → 관리자 확인 요청
                    why = (f'{round_}회 작업 후에도 기준 미달: ' + '; '.join(info['reasons']) if measured else
                           f'{round_}회 작업 후에도 남은 비율 {pct}% > 기준 {self.pass_pct}%')
                    summary['result'] = 'paused (' + ('; '.join(info['reasons']) if measured else f'{len(left)}/{initial} 남음, {pct}%') + ')'
                    req = dict(run_id=run_id, tile_id=tile['id'] if tile else None, image=str(image_path), stage=stage, flow_id=flow_id, name=name,
                               rounds=round_, initial=initial, remaining_count=len(left), remaining_pct=pct,
                               pass_pct=self.pass_pct, last_round_dir=rd.name,
                               reason=why,
                               options=['retry', 'accept', 'abort'],   # 재작업 / 통과 처리 후 다음 단계 / 작업 종료
                               requested_at=datetime.now().isoformat(timespec='seconds'), status='pending')
                    (out / 'review_request.json').write_text(json.dumps(req, ensure_ascii=False, indent=1), encoding='utf-8')
                    self._ev(run, 'review', stage=stage, reason=req['reason'])
                    req['backend_review_id'] = self.bk.review(req)   # 대시보드에서 답할 요청 번호 (백엔드 없으면 None)
                    if self.on_review:
                        self.on_review(req)
                    rid = req['backend_review_id']
                    if not self.wait_review or rid is None:
                        halted = True
                        break
                    ans = self._wait_answer(rid)
                    if ans is None:                              # 기다리는 중 정지
                        summary['result'] = 'stopped'
                        halted = True
                        break
                    act, note = ans['answer'], ans.get('note')
                    more = int(ans.get('retry_count') or 1)
                    text = {'retry': f'재작업 {more}회', 'accept': '통과 처리', 'abort': '이 칸 중단'}[act] + (f' · {note}' if note else '')
                    self._ev(run, 'answer', stage=stage, answer=act, text=text)
                    self.bk.review_done(rid, stage, round_, '관리자 답: ' + text, resume=act != 'abort')
                    if act == 'abort':
                        summary['result'] = 'stopped'
                        halted = True
                        break
                    if act == 'accept':
                        summary['result'] = f'done (관리자 {text})'
                        if not measured:                         # 남은 대상은 다음 단계로 넘기지 않는다
                            gone = {d.id for d in left}
                            dets = [d for d in dets if d.id not in gone]
                        break
                    limit += more
                tasks = self.decide(stage, dets0 if measured else dets, self.measure)   # 남은 대상만으로 재작업
            run.stages.append(summary)
            if halted:
                break

        run.tasks = [asdict(t) for t in all_tasks]
        arm = getattr(self.control, 'arm', None)
        run.robot = dict(arm=type(arm).__name__, backend=getattr(arm, 'backend_name', None),
                         total_sec=round(sum(h.get('duration_s', 0) for h in getattr(arm, 'history', [])), 1),
                         history=list(getattr(arm, 'history', [])))
        self._ev(run, 'finished', **{s['stage']: s['result'] for s in run.stages})
        imwrite(out / 'before.jpg', img)
        imwrite(out / 'after.jpg', current)
        imwrite(out / 'annotated.jpg', annotate(img, all_tasks))
        imwrite(out / 'path.jpg', draw_paths(img, all_plans))
        (out / 'result.json').write_text(json.dumps(run.to_dict(), ensure_ascii=False, indent=1), encoding='utf-8')
        _dump(out / 'paths.json', all_plans, mirror)
        status = ('paused' if any(s['result'].startswith('paused') for s in run.stages) else
                  'blocked' if any(s['result'] == 'blocked' for s in run.stages) else
                  'stopped' if any(s['result'] == 'stopped' for s in run.stages) else 'done')
        self.bk.finish(status, run.stages)
        with open(base / 'runs.jsonl', 'a', encoding='utf-8') as f:   # 칸별 실행 이력
            f.write(json.dumps(dict(run_id=run_id, dir=out.name, image=str(image_path), status=status,
                                    finished_at=datetime.now().isoformat(timespec='seconds'),
                                    stages={s['stage']: s['result'] for s in run.stages}), ensure_ascii=False) + '\n')
        return run, out


def _mark(path, index, **done):
    rows = json.loads(path.read_text(encoding='utf-8'))
    rows[index].update(done)
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding='utf-8')


def _first_strokes(waypoints, n):
    """경로에서 공구를 댄 획 n개까지만 남긴다 (waypoints = [(x, y, tool_on), ...])"""
    out, k = [], 0
    for w in waypoints:
        if w[2] and (not out or not out[-1][2]):
            k += 1
            if k > n:
                break
        out.append(w)
    return out


def _dump(path, plans, mirror=False):
    # strokes_mm: 팔이 긋는 것과 같은 화면 그림 좌표 획 (work_strokes). 대시보드는 이것을 변환 없이 그린다
    path.write_text(json.dumps(
        [dict(task=p.task.id, stage=p.task.stage, flow_id=FLOW_ID[p.task.stage], round=p.task.attempts,
              tool=p.task.tool, action=p.task.action, path_type=p.task.path_type, length=p.length,
              targets=[d.id for d in p.task.targets], waypoints=p.waypoints,
              strokes_mm=[[[round(x, 2), round(y, 2)] for x, y in s] for s in work_strokes(p.waypoints, mirror)])
         for p in plans], ensure_ascii=False), encoding='utf-8')


def _pct(left, initial):
    """처음 결함 수 대비 남은 비율(%). 처음이 0이면(블라스팅 등) None."""
    return round(100 * left / initial, 1) if initial else None


def _count(it):
    d = {}
    for x in it:
        d[x] = d.get(x, 0) + 1
    return d


def annotate(img, tasks):
    im = img.copy()
    H, W = im.shape[:2]
    for t in tasks:
        for d in t.targets:
            cx, cy, w, h = d.box
            c = COLORS.get(d.cls, (255, 255, 255))
            p0, p1 = (int((cx - w / 2) * W), int((cy - h / 2) * H)), (int((cx + w / 2) * W), int((cy + h / 2) * H))
            cv2.rectangle(im, p0, p1, c, 2 if t.status == 'done' else 5)
        if t.targets and t.path_type != 'point':
            d = t.targets[0]
            cv2.putText(im, f'{FLOW_ID[t.stage]}:{t.tool}', (int((d.box[0] - d.box[2] / 2) * W), max(20, int((d.box[1] - d.box[3] / 2) * H) - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 1.0, COLORS.get(d.cls, (255, 255, 255)), 2)
    return im


def draw_paths(img, plans, skip_blast=True):
    """단계별 색으로 경로를 그린다. 공구를 띄운 이동은 회색 가는 선."""
    im = (img * 0.55).astype(np.uint8)
    H, W = im.shape[:2]
    th = max(2, W // 800)
    prev = None   # (단계, 앞 작업의 마지막 점): 같은 단계의 작업끼리는 공구를 띄운 이동으로 잇는다
    for p in plans:
        if skip_blast and not p.task.targets:
            continue   # 전체 요약 그림에서는 작업 영역 전체 면(블라스팅·분진·세척·스프레이)이 다른 경로를 가린다
        c = STAGE_COLORS.get(p.task.stage, (255, 255, 255))
        if prev and prev[0] == p.task.stage and p.waypoints:
            a, b = prev[1], p.waypoints[0]
            cv2.line(im, (int(a[0] * W), int(a[1] * H)), (int(b[0] * W), int(b[1] * H)), (160, 160, 160), 1)
        if p.waypoints:
            prev = (p.task.stage, p.waypoints[-1])
        for a, b in zip(p.waypoints, p.waypoints[1:]):
            pa, pb = (int(a[0] * W), int(a[1] * H)), (int(b[0] * W), int(b[1] * H))
            if b[2] and a[2]:
                cv2.line(im, pa, pb, c, th)
            elif b[2]:                                   # 공구를 내리는 자리 (점 경로는 여기서 콕)
                cv2.line(im, pa, pb, (160, 160, 160), 1)
                cv2.circle(im, pb, th * 3, c, -1)
            else:
                cv2.line(im, pa, pb, (160, 160, 160), 1)
    return im
