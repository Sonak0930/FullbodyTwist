"""Kamvas 펜 리더: 태블릿 USB(HID) 원본 신호를 직접 읽어 시뮬레이터 서버로 보냄.
Windows 커서를 거치지 않으므로, Windows 펜 입력을 꺼 두면 마우스 커서·포커스에 영향이 없습니다.
태블릿 화면(tablet_weld.html)은 서버에서 이 값을 받아 잉크를 그리고, dot_center.py·calibrate.py 도 그대로 이 값을 씁니다.

    pip install hidapi
    python backend/supervisor/nodes/control/calibration/pen_hid.py              # 켜 두기 (끄기: Ctrl+C)
    python backend/supervisor/nodes/control/calibration/pen_hid.py --print      # 값 확인용: 화면에 계속 출력

신호 형식 (hid_probe.py 로 확인, 2026-12-08, Kamvas 22 Plus VID 256C PID 006D 인터페이스 0):
  b0 = 0x08, b1 = 상태 (0x81 닿음 / 0x80 떠 있음 / 0x00 벗어남),
  x = b2 | b3<<8 | b8<<16, y = b4 | b5<<8 | b9<<16, 필압 = b6 | b7<<8 (0~8191), 틸트 X/Y = b10/b11 (부호 있는 °)
"""
from __future__ import annotations
import argparse, json, sys, threading, time, urllib.request

VID = 0x256C
SW, SH = 476.64, 268.11          # 화면 크기 mm (so101_control/frames.py, tablet_weld.html 과 같음)
OX, OY = 88.32, 34.06            # 작업 영역 원점 (tablet_weld.html DEF, 12-15 화면 세로 가운데로)


def s8(v):
    return v - 256 if v > 127 else v


def pen_state(b1):
    """상태 바이트 → down/hover/out. 비트7 = 감지 범위 안, 비트0 = 펜촉 닿음, 비트1·2 = 옆 버튼 (무시).
    2026-12-11: 옆 버튼이 눌린 채면 0x82/0x83 이 와서, 0x80/0x81 만 받던 예전 코드는 전부 '벗어남'으로 버렸음."""
    return "out" if not b1 & 0x80 else "down" if b1 & 0x01 else "hover"


assert [pen_state(b) for b in (0x81, 0x80, 0x83, 0x82, 0x00)] == ["down", "hover", "down", "hover", "out"]


def find_iface(hid):
    for d in hid.enumerate(VID):
        if d.get("usage_page") == 0xFF00:
            return d
    return None


def read_params(h):
    """Huion 원본 모드 켜기 + 최대값 읽기 (문자열 디스크립터 200: x 최대 3바이트, y 최대 3바이트, 필압 최대 2바이트, 해상도 2바이트)"""
    try:
        s = h.get_indexed_string(200)
    except Exception as e:
        return None, f"문자열 200 읽기 실패: {e}"
    raw = s.encode("utf-16-le") if isinstance(s, str) else bytes(s or b"")
    if len(raw) < 10:
        return None, f"문자열 200 이 짧음: {raw.hex()}"
    le = lambda b: int.from_bytes(b, "little")
    return {"x_max": le(raw[0:3]), "y_max": le(raw[3:6]), "p_max": le(raw[6:8]), "res": le(raw[8:10])}, raw.hex()


class Poster(threading.Thread):
    """서버로 100 Hz 로 보냄. trail = 최근 샘플 150개 (번호 붙음) → 태블릿 화면이 몇 번 못 받아도 번호로 이어 붙여 잉크가 끊기지 않음"""

    def __init__(self, url):
        super().__init__(daemon=True)
        self.url, self.lock, self.buf, self.cur, self.fails = url.rstrip("/") + "/api/robot/pen", threading.Lock(), [], None, 0

    def add(self, cur, sample):
        with self.lock:
            self.cur = cur
            if sample:
                self.buf.append(sample)
                del self.buf[:-150]

    def run(self):
        while True:
            time.sleep(0.01)
            with self.lock:
                cur, trail, new = self.cur, list(self.buf), self.buf and self.buf[-1][0] != getattr(self, "last_seq", None)
                if trail:
                    self.last_seq = trail[-1][0]
            if cur is None:
                continue
            changed = cur["state"] != getattr(self, "last_state", None)
            self.last_state = cur["state"]
            if not new and not changed and time.monotonic() - getattr(self, "t_last", 0) < 0.5:
                continue                                        # 새 샘플 없으면 0.5초에 한 번만 (살아 있음 신호 → 태블릿 화면이 '리더 연결됨' 유지)
            body = dict(cur, trail=trail)
            try:
                req = urllib.request.Request(self.url, json.dumps(body).encode(), {"Content-Type": "application/json"})
                urllib.request.urlopen(req, timeout=0.3).read()
                self.fails, self.t_last = 0, time.monotonic()
            except Exception:
                self.fails += 1
                if self.fails in (1, 50):
                    print("[주의] 시뮬레이터 서버에 못 보내요 (켜져 있나요?)")


class RawLog:
    """태블릿 원본 기록 (--log): HID 보고서를 받는 즉시 시각(perf_counter_ns, 제어 기록과 같은 시계)을 붙여 메모리에 쌓고,
    별도 스레드가 0.5초마다 파일에 씀. 이 프로그램은 제어 프로그램과 다른 프로세스라 팔 제어 주기에 영향 없음.
    t = 이 PC 가 보고서를 받은 시각. 태블릿 자체 시각은 USB 보고서에 없어서 t_dev 는 항상 null.
    tag 파일(--tag, 실험 스크립트가 반복마다 고쳐 씀)의 run_id·rep·cond 를 각 줄에 붙임."""

    def __init__(self, path, tag_path=None):
        import collections
        self.q, self.f, self.tag, self.tag_path = collections.deque(), open(path, "a", encoding="utf-8"), {}, tag_path
        threading.Thread(target=self._writer, daemon=True).start()
        if tag_path:
            threading.Thread(target=self._watch, daemon=True).start()

    def _watch(self):
        import os
        last = None
        while True:
            try:
                m = os.stat(self.tag_path).st_mtime_ns
                if m != last:
                    self.tag, last = json.load(open(self.tag_path, encoding="utf-8")), m
            except Exception:
                pass
            time.sleep(0.02)

    def add(self, t_ns, seq, state, raw, bx, by, p, tx, ty):
        self.q.append((t_ns, seq, state, raw, bx, by, p, tx, ty, self.tag))

    def _writer(self):
        while True:
            time.sleep(0.5)
            self.flush()

    def flush(self):
        while self.q:
            t, seq, st, raw, bx, by, p, tx, ty, tag = self.q.popleft()
            self.f.write(json.dumps({"t": t, "t_dev": None, "seq": seq, "st": st, "raw": raw, "bx": bx, "by": by, "p": p, "tx": tx, "ty": ty,
                                     "run_id": tag.get("run_id"), "rep": tag.get("rep"), "cond": tag.get("cond"), "src": "hid"}) + chr(10))
        self.f.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sim-url", default="http://localhost:8770")
    ap.add_argument("--rot", type=int, default=0, help="1 = 태블릿 작업면 180°. robot_link.tablet_open 의 ?rot= 과 같아야 함. "
                    "2026-12-11 새 지그: 태블릿 원래 위쪽 모서리가 로봇 쪽 → 0 (탭 2번으로 확인). 예전 거치는 1")
    ap.add_argument("--x-max", type=int, help="x 최대값 직접 지정 (자동으로 못 읽을 때)")
    ap.add_argument("--y-max", type=int)
    ap.add_argument("--p-max", type=int, default=8191)
    ap.add_argument("--print", action="store_true", help="값을 계속 화면에 출력")
    ap.add_argument("--log", help="모든 HID 보고서를 이 파일(jsonl)에 기록 (step_probe 분석용)")
    ap.add_argument("--tag", default="runs_real/trace_tag.json", help="--log 일 때 읽을 실험 표지 파일")
    a = ap.parse_args()
    try:
        import hid
    except ImportError:
        raise SystemExit("hidapi 가 없어요:  pip install hidapi")

    d = find_iface(hid)
    if not d:
        raise OSError("Kamvas 펜 인터페이스(usage_page 0xff00)를 못 찾았어요. 태블릿 USB 케이블을 확인하세요.")
    h = hid.device()
    h.open_path(d["path"])
    prm, info = read_params(h)
    x_max = a.x_max or (prm and prm["x_max"])
    y_max = a.y_max or (prm and prm["y_max"])
    p_max = (prm and prm["p_max"]) or a.p_max
    print(f"태블릿 인터페이스 열림 · 문자열200 {info}")
    if prm:
        print(f"  x 최대 {prm['x_max']} · y 최대 {prm['y_max']} · 필압 최대 {prm['p_max']} · 해상도 {prm['res']} lpi"
              + (f"  → 화면 {prm['x_max'] / prm['res'] * 25.4:.1f} × {prm['y_max'] / prm['res'] * 25.4:.1f} mm (실제 {SW} × {SH})" if prm["res"] else ""))
    if not x_max or not y_max:
        raise SystemExit("x/y 최대값을 못 읽었어요. --x-max, --y-max 로 지정하세요.")

    rawlog = RawLog(a.log, a.tag) if a.log else None
    post = Poster(a.sim_url)
    post.start()
    h.set_nonblocking(1)
    print(f"펜을 읽는 중 → {a.sim_url} (끄기: Ctrl+C)")
    seq, last_rx, state, last_print = 0, time.monotonic(), "out", 0.0
    try:
        while True:
            r = h.read(64)
            t_ns = time.perf_counter_ns()
            now = time.monotonic()
            if not r:
                if state != "out" and now - last_rx > 0.15:            # 신호가 끊기면 펜이 멀어진 것
                    state = "out"
                    post.add({"state": "out", "src": "hid"}, None)
                time.sleep(0.001)
                continue
            if r[0] != 0x08 or len(r) < 12:
                continue
            last_rx = now
            st = pen_state(r[1])
            if rawlog and st == "out":
                rawlog.add(t_ns, None, "out", None, None, None, None, None, None)
            if st == "out":
                if state != "out":
                    post.add({"state": "out", "src": "hid"}, None)
                state = "out"
                continue
            x = r[2] | r[3] << 8 | r[8] << 16
            y = r[4] | r[5] << 8 | r[9] << 16
            praw = r[6] | r[7] << 8
            tx, ty = s8(r[10]), s8(r[11])
            sx, sy = x / x_max * SW, y / y_max * SH                    # 화면 mm (태블릿 원래 방향)
            if a.rot:
                sx, sy = SW - sx, SH - sy                               # tablet_weld 의 Rot 와 같은 변환
            bx, by = sx - OX, sy - OY                                   # 작업 영역 mm
            p = min(1.0, praw / p_max) if st == "down" else 0.0
            seq += 1
            state = st
            cur = {"bx": round(bx, 2), "by": round(by, 2), "p": round(p, 4), "state": st, "type": "pen", "tx": tx, "ty": ty,
                   "src": "hid", "seq": seq, "raw": [x, y, praw]}
            post.add(cur, [seq, round(bx, 2), round(by, 2), round(p, 4), tx, ty])
            if rawlog:
                rawlog.add(t_ns, seq, st, [x, y, praw], round(bx, 2), round(by, 2), round(p, 4), tx, ty)
            if a.print and now - last_print > 0.1:
                last_print = now
                print(f"\r{st:5s} 작업영역 ({bx:7.2f}, {by:7.2f}) mm · 필압 {p:.3f} (원본 {praw:4d}) · 틸트 {tx:+3d}° {ty:+3d}°   ", end="", flush=True)
    except KeyboardInterrupt:
        print("\n끝")
    finally:
        post.add(None, None)                                       # 다시 연결할 때 옛 전송 스레드가 지난 값을 계속 보내지 않게
        if rawlog:
            rawlog.flush()
        h.close()


if __name__ == "__main__":
    while True:                                                    # USB 가 잠깐 끊겨도(read error) 죽지 않고 다시 연결
        try:
            main()
            break
        except OSError as e:
            print(f"[펜 리더] {e} → 2초 뒤 다시 연결", flush=True)
            time.sleep(2)
