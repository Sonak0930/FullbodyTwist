"""1단계: Kamvas(Huion) 펜 원본 신호 찾기. 브라우저·Windows Ink 를 거치지 않고 USB(HID) 보고서를 직접 읽어 봅니다.

    pip install hidapi
    python backend/supervisor/nodes/control/calibration/hid_probe.py            # 장치 목록 + 각 인터페이스를 12초씩 읽으며 펜을 움직여 보기
    python backend/supervisor/nodes/control/calibration/hid_probe.py --list     # 목록만

읽는 동안 할 일: 펜으로 화면을 '왼쪽 위 → 오른쪽 아래'로 천천히 긋고, 몇 번 세게/약하게 눌렀다 떼기.
결과는 화면에 나오고 runs_real/hid_probe_MMDD_HHMMSS.txt 에도 저장됩니다 (Claude 가 그 파일을 읽어 분석).
아무것도 바꾸지 않아요 (읽기만 함). 장치를 끄거나 드라이버를 건드리지 않습니다.
"""
from __future__ import annotations
import argparse, os, sys, time
from collections import defaultdict

HUION_VIDS = {0x256C}          # Huion (Kamvas). 다른 회사 펜 태블릿이면 --vid 로 추가
OUT_LINES: list[str] = []


def say(s=""):
    print(s)
    OUT_LINES.append(s)


def hexs(b):
    return " ".join(f"{x:02x}" for x in b)


def analyse(reports):
    """바이트 위치별 변화 범위, 16비트(리틀엔디언) 묶음별 범위 → x / y / 필압 후보 추정"""
    by_id = defaultdict(list)
    for r in reports:
        if r:
            by_id[r[0]].append(r)
    for rid, rs in by_id.items():
        n = min(len(r) for r in rs)
        say(f"  · 보고서 ID 0x{rid:02x}: {len(rs)}개, 길이 {n} 바이트")
        say("    바이트별 [최소~최대 · 서로 다른 값 수]:")
        cells = []
        for i in range(n):
            col = [r[i] for r in rs]
            cells.append(f"b{i}[{min(col)}~{max(col)}·{len(set(col))}]")
        for k in range(0, len(cells), 6):
            say("      " + "  ".join(cells[k:k + 6]))
        cand = []
        for i in range(1, n - 1):
            v = [r[i] | (r[i + 1] << 8) for r in rs]
            rng = max(v) - min(v)
            if rng > 200 and len(set(v)) > 20:
                cand.append((rng, i, min(v), max(v)))
        cand.sort(reverse=True)
        if cand:
            say("    16비트 값 후보 (범위 큰 순, b_i | b_(i+1)<<8):")
            for rng, i, lo, hi in cand[:6]:
                say(f"      b{i}-b{i + 1}: {lo} ~ {hi} (범위 {rng})")
        st = sorted({r[1] for r in rs}) if n > 1 else []
        if st:
            say(f"    b1 (보통 상태 바이트) 값들: {[hex(x) for x in st[:12]]}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true", help="목록만 보기")
    ap.add_argument("--vid", type=lambda s: int(s, 0), action="append", default=[], help="추가 VID (예: 0x28bd)")
    ap.add_argument("--secs", type=float, default=12.0, help="인터페이스마다 읽는 시간 (초)")
    ap.add_argument("--init", action="store_true", help="Huion 원본 모드 켜기 시도 (문자열 디스크립터 200 읽기)")
    ap.add_argument("--only", type=int, help="이 번호 인터페이스만 읽기 (예: --only 0)")
    ap.add_argument("--out", default="runs_real")
    a = ap.parse_args()
    try:
        import hid
    except ImportError:
        raise SystemExit("hidapi 가 없어요. 먼저:  pip install hidapi")
    if not hasattr(hid, "enumerate") or not hasattr(hid, "device"):
        raise SystemExit("다른 'hid' 패키지가 깔려 있어요.  pip uninstall hid  후  pip install hidapi")

    vids = HUION_VIDS | set(a.vid)
    devs = []
    for d in hid.enumerate():
        name = f"{d.get('manufacturer_string') or ''} {d.get('product_string') or ''}".strip()
        if d["vendor_id"] in vids or any(k in name.lower() for k in ("huion", "kamvas", "tablet")):
            devs.append(d)
    say(f"=== Huion/태블릿 HID 인터페이스 {len(devs)}개 ===")
    for i, d in enumerate(devs):
        say(f"[{i}] VID 0x{d['vendor_id']:04x} PID 0x{d['product_id']:04x} · 인터페이스 {d.get('interface_number')} · "
            f"usage_page 0x{d.get('usage_page', 0):04x} usage 0x{d.get('usage', 0):04x} · "
            f"{d.get('manufacturer_string')} / {d.get('product_string')}")
        say(f"     path {d['path']!r}")
    if not devs:
        say("못 찾았어요. 태블릿 USB(데이터) 케이블이 꽂혀 있는지 확인하세요. 모든 HID 장치 VID 목록:")
        say("  " + ", ".join(sorted({f"0x{d['vendor_id']:04x}" for d in hid.enumerate()})))
    if a.list or not devs:
        return save(a)

    say(f"\n이제 인터페이스마다 {a.secs:.0f}초씩 읽어요. 읽는 동안 펜으로 화면을 왼쪽 위→오른쪽 아래로 긋고, 몇 번 눌렀다 떼세요.")
    for i, d in enumerate(devs):
        if a.only is not None and i != a.only:
            continue
        say(f"\n--- [{i}] usage_page 0x{d.get('usage_page', 0):04x} usage 0x{d.get('usage', 0):04x} 읽기 ---")
        h = hid.device()
        try:
            h.open_path(d["path"])
        except Exception as e:
            say(f"  열 수 없음: {e}  (Windows 가 독점하는 인터페이스일 수 있어요 — 정상)")
            continue
        try:
            if a.init:
                try:
                    say(f"  원본 모드 시도: 문자열 200 = {h.get_indexed_string(200)!r}")
                except Exception as e:
                    say(f"  원본 모드 시도 실패: {e}")
            h.set_nonblocking(1)
            if a.only is None:
                input(f"  Enter 를 누르고 {a.secs:.0f}초 동안 펜을 움직이세요 ")
            else:
                for k in (3, 2, 1):
                    print(f"  {k}초 뒤 시작…"); time.sleep(1)
                print(f"  시작! {a.secs:.0f}초 동안 펜을 움직이세요")
            reps, t_end, shown = [], time.monotonic() + a.secs, 0
            while time.monotonic() < t_end:
                r = h.read(64)
                if r:
                    reps.append(bytes(r))
                    if shown < 8 or len(reps) % 100 == 0:
                        say(f"  {len(reps):5d}: {hexs(r)}")
                        shown += 1
                else:
                    time.sleep(0.001)
            say(f"  받은 보고서 {len(reps)}개")
            if reps:
                analyse(reps)
        finally:
            h.close()
    return save(a)


def save(a):
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, time.strftime("hid_probe_%m%d_%H%M%S.txt"))
    open(path, "w", encoding="utf-8").write("\n".join(OUT_LINES) + "\n")
    print(f"\n저장: {path}")


if __name__ == "__main__":
    main()
