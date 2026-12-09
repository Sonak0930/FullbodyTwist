"""index.html 정적 서빙 + 데이터셋 저장 (POST /save?path=paint_dataset/...).
사용: python serve_paint.py [포트=8765]  →  http://localhost:8765/index.html
시뮬레이터의 '데이터 생성' 이 PNG/JPG/JSON 을 이 서버로 보내 paint_dataset/ 에 쓴다."""
import http.server, os, sys, urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
ALLOWED = ('paint_dataset',)

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def do_POST(self):
        q = urllib.parse.urlparse(self.path)
        if q.path != '/save': self.send_error(404); return
        rel = urllib.parse.parse_qs(q.query).get('path', [''])[0].replace(chr(92), '/')
        dest = os.path.normpath(os.path.join(ROOT, rel))
        top = rel.split('/')[0]
        if top not in ALLOWED or not dest.startswith(os.path.join(ROOT, top) + os.sep):
            self.send_error(400, 'bad path'); return
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        n = int(self.headers.get('Content-Length', 0))
        with open(dest, 'wb') as f: f.write(self.rfile.read(n))
        self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a): pass

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f'http://localhost:{port}/index.html  (dataset -> {os.path.join(ROOT, "paint_dataset")})')
    http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
