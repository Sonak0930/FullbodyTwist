"""작업 후 영상 렌더 연동: 공구 경로를 대시보드의 SurfaceWorkRenderer로 판 이미지에 그린다.

카메라가 없을 때 쓰는 '작업 후 영상'을 슈퍼바이저 안에서 흉내내지 않고, 대시보드(dashboard_mingyu)와
같은 공구 효과 코드로 그린다. 공구별 표면 처리는 팀원의 dashboard_mingyu/src/features/surface/infrastructure/SurfaceWorkRenderer.ts.

구조 (추가 패키지 없음)
  슈퍼바이저 ── 작업(JSON) ──▶  이 모듈의 로컬 HTTP 서버  ◀── 가져가기(GET /job) ── render.html (브라우저)
             ◀── 결과 이미지 ──                         ── 결과(POST /result) ──▶
  render.html 은 dashboard_mingyu 개발 서버(npm run dev, 기본 http://localhost:5174)가 서빙한다.
  브라우저는 Edge/Chrome 헤드리스로 자동 실행하거나(show=False), 사용자가 직접 연다(show=True).

Supervisor(capture_after=DashboardRender(...)) 로 끼운다.
"""
import base64
import json
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np

from .contract import load as load_contract
from .nodes.control import to_strokes, WORK_MM

DEFAULT_PAGE = 'http://localhost:5174/render.html'

# 슈퍼바이저 공구 → 대시보드 공구: contract.json 의 tools 표 (웹과 같이 쓰는 계약). None = 대시보드에 없음 → 이미지 변화 없음
#   스크레이퍼·디스크 샌더 → 그라인더, 터치업 붓 → 스프레이 도막(대상 칸 안에만), 담수 세척 → 없음
TOOL_MAP = {k: v for k, v in load_contract()['tools'].items() if not k.startswith('_')}
TOOL_MAP['solvent_wiper'] = None   # 대시보드에 와이퍼(09)는 있지만 render.html 에서 아직 확인 안 함 → 예전처럼 그리지 않음

# 대상 상자 안에만 효과를 남기는 공구. 대시보드 공구 자국이 슈퍼바이저 공구보다 넓어(붓 도막 36 mm 등)
# 그대로 그리면 상자 밖까지 번진다. 판 전체를 덮는 블라스팅·진공·스프레이는 자르지 않는다
CLIPPED = {'touch_up_brush', 'stripe_brush', 'disc_sander', 'power_brush'}
CLIP_MARGIN = 0.1     # 상자 바깥 여유(비율). (예전 planning.py margin 값, planning은 2026-12-14부터 여유 없이 웹 규칙)


def _clip(task):
    W, H = WORK_MM
    out = []
    for d in task.targets:
        cx, cy, w, h = d.box
        w, h = w * (1 + 2 * CLIP_MARGIN), h * (1 + 2 * CLIP_MARGIN)
        out.append([round(max(0, (cx - w / 2) * W), 2), round(max(0, (cy - h / 2) * H), 2),
                    round(min(W, (cx + w / 2) * W), 2), round(min(H, (cy + h / 2) * H), 2)])
    return out or None


BROWSERS = [
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    'msedge', 'chrome', 'google-chrome', 'chromium',
]


def _find_browser():
    for b in BROWSERS:
        p = b if os.path.isfile(b) else shutil.which(b)
        if p:
            return p
    return None


class DashboardRender:
    """capture_after(stage, plans, current) → 작업 후 영상 (BGR ndarray)."""

    def __init__(self, page=DEFAULT_PAGE, show=False, browser=None, timeout=120.0, log=print):
        self.timeout, self.log = timeout, log
        self._jobs, self._results, self._closed = queue.Queue(), {}, False
        self._cv = threading.Condition()
        self._last = None
        self._server = ThreadingHTTPServer(('127.0.0.1', 0), self._handler())
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        bridge = f'http://127.0.0.1:{self._server.server_port}'
        url = f'{page}?bridge={bridge}'
        self._proc, self._profile = None, None
        if show:
            log(f'[render] 브라우저에서 이 주소를 여세요: {url}')
            return
        exe = browser or _find_browser()
        if not exe:
            raise RuntimeError('Edge/Chrome을 찾지 못함. show=True(--render-show)로 직접 여세요: ' + url)
        self._profile = tempfile.mkdtemp(prefix='sv_render_')
        self._proc = subprocess.Popen(
            [exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
             f'--user-data-dir={self._profile}', url],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        log(f'[render] 헤드리스 브라우저로 렌더 페이지 연결: {page}')

    # ── HTTP ──────────────────────────────────────────────
    def _handler(self):
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _head(self, code, ctype=None):
                self.send_response(code)
                self.send_header('Access-Control-Allow-Origin', '*')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
                self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
                if ctype:
                    self.send_header('Content-Type', ctype)
                self.end_headers()

            def do_OPTIONS(self):
                self._head(204)

            def do_GET(self):
                if self.path != '/job':
                    return self._head(404)
                if outer._closed:
                    return self._head(410)
                try:
                    job = outer._jobs.get(timeout=20)
                except queue.Empty:
                    return self._head(204)
                self._head(200, 'application/json')
                self.wfile.write(json.dumps(job).encode())

            def do_POST(self):
                if not self.path.startswith('/result/'):
                    return self._head(404)
                jid = self.path[len('/result/'):]
                body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
                self._head(204)
                with outer._cv:
                    outer._results[jid] = body
                    outer._cv.notify_all()

        return H

    # ── 렌더 ─────────────────────────────────────────────
    def __call__(self, stage, plans, current):
        strokes, skipped = [], set()
        for p in plans:
            tool = TOOL_MAP.get(p.task.tool)
            if not tool:
                skipped.add(p.task.tool)
                continue
            clip = _clip(p.task) if p.task.tool in CLIPPED else None
            for s in to_strokes(p.waypoints, WORK_MM):
                st = {'tool': tool, 'pts': [[round(x, 2), round(y, 2)] for x, y in s]}
                if clip:
                    st['clip'] = clip
                strokes.append(st)
        if skipped:
            self.log(f'[render] {stage}: 대시보드에 없는 공구라 이미지 변화 없음 → {", ".join(sorted(skipped))}')
        job = {'id': uuid.uuid4().hex, 'strokes': strokes}
        if current is not self._last:          # 처음이거나 바깥에서 영상이 바뀜 → 새 판으로 시작
            job['reset'] = 'data:image/jpeg;base64,' + base64.b64encode(
                cv2.imencode('.jpg', current, [cv2.IMWRITE_JPEG_QUALITY, 95])[1]).decode()
        self._jobs.put(job)
        with self._cv:
            if not self._cv.wait_for(lambda: job['id'] in self._results, timeout=self.timeout):
                raise RuntimeError(f'[render] {self.timeout:.0f}초 안에 렌더 결과가 없음. '
                                   f'dashboard_mingyu 개발 서버(npm run dev)가 켜져 있는지 확인')
            res = self._results.pop(job['id'])
        if 'error' in res:
            raise RuntimeError(f'[render] 렌더 페이지 오류: {res["error"]}')
        raw = base64.b64decode(res['image'].split(',', 1)[1])
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        self._last = img
        return img

    def close(self):
        self._closed = True
        if self._proc:
            self._proc.terminate()
            try:
                self._proc.wait(5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._server.shutdown()
        if self._profile:
            shutil.rmtree(self._profile, ignore_errors=True)
