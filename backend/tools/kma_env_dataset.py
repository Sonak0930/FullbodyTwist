"""기상청 지상관측(ASOS) 시간자료로 작업 환경 데이터셋(csv)을 만든다.

삼성중공업 거제조선소와 가장 가까운 기상청 관측소 = 거제(294).
작업 시간(기본 08~17시) 값을 남기고, 환경검사 기준(습도 ≤ 85%, 기온 5~40℃, 표면 ≥ 이슬점 + 3℃)으로
작업 가능 여부(ok, reasons)를 미리 계산해 둔다. 작업 불가 값도 넣어 둬야 관제의 환경대기 경고를 시험할 수 있다
(--ok-only 면 작업 가능한 값만).
가짜 세계(sources/fake_world.py)가 이 파일이 있으면 무작위 값 대신 이 실제 날씨로 환경검사를 한다.

  python tools/kma_env_dataset.py                       2025년 1년치 → datasets/kma_geoje_294_2025.csv
  python tools/kma_env_dataset.py --from 20250601 --to 20250831 --hours 9-16

인증키는 backend/.env 의 KMA_AUTH_KEY (git 에 올리지 않음). 한 번 요청에 최대 31일이라 한 달씩 받는다.
표면 온도는 기상청 지면온도(TS)로 대신한다 (강판 표면 온도 실측이 아님).
"""
import argparse
import csv
import json
import os
import sys
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BASE / ".env")
from sources.fake_world import dew_point, env_reasons  # noqa: E402  (기준을 가짜 세계와 같게)

URL = "https://apihub.kma.go.kr/api/typ01/url/kma_sfctm3.php?tm1={tm1}&tm2={tm2}&stn={stn}&help=0&authKey={key}"
COLS = 46                                  # 응답 한 줄의 칸 수
TA, TD, HM, RN, TS = 11, 12, 13, 15, 36    # 기온, 이슬점, 습도, 강수량, 지면온도 칸 번호


# 결측 표시(-9, -99, -999)면 None. 영하 16℃ 같은 진짜 값은 그대로
def num(s: str):
    v = float(s)
    return None if v in (-9.0, -99.0, -999.0) else v


# tm1~tm2 기간을 한 번에 받아 줄 목록으로
def fetch(stn: int, tm1: str, tm2: str, key: str) -> list[list[str]]:
    with urllib.request.urlopen(URL.format(tm1=tm1, tm2=tm2, stn=stn, key=key), timeout=60) as r:
        text = r.read().decode("euc-kr", errors="replace")
    return [ln.split() for ln in text.splitlines() if ln and not ln.startswith("#")]


# 시작~끝 날짜를 한 달씩 잘라서 받는다
def fetch_range(stn: int, d1: date, d2: date, key: str) -> list[list[str]]:
    rows, cur = [], d1
    while cur <= d2:
        nxt = (cur.replace(day=1) + timedelta(days=32)).replace(day=1)
        end = min(d2, nxt - timedelta(days=1))
        part = fetch(stn, cur.strftime("%Y%m%d") + "0000", end.strftime("%Y%m%d") + "2300", key)
        print(f"  {cur} ~ {end}: {len(part)}줄")
        rows += part
        cur = nxt
    return rows


# 기상청 한 줄 → 데이터셋 한 줄 (작업 시간 밖이거나 기온·습도 결측이면 None)
def to_row(p: list[str], h1: int, h2: int) -> dict | None:
    if len(p) != COLS:
        return None
    t = datetime.strptime(p[0], "%Y%m%d%H%M")
    if not h1 <= t.hour <= h2:
        return None
    ta, hm = num(p[TA]), num(p[HM])
    if ta is None or hm is None or hm <= 0:
        return None
    td = num(p[TD])
    if td is None:                         # 이슬점이 비어 있으면 기온·습도로 계산
        td = dew_point(ta, hm)
    ts = num(p[TS])
    rn = num(p[RN])
    reasons = env_reasons(ta, hm, ts, td)
    return {"t": t.isoformat(timespec="milliseconds"), "stn": int(p[1]), "temp_c": ta, "humidity": hm,
            "dew_point": round(td, 1), "surface_temp_c": ts, "rain_mm": rn,
            "ok": int(not reasons), "reasons": json.dumps(reasons, ensure_ascii=False) if reasons else ""}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stn", type=int, default=294, help="기상청 지점번호 (거제 294)")
    ap.add_argument("--from", dest="d1", default="20250101")
    ap.add_argument("--to", dest="d2", default="20251231")
    ap.add_argument("--hours", default="8-17", help="작업 시간 (시작-끝 시, 둘 다 포함)")
    ap.add_argument("--out", default=None)
    ap.add_argument("--ok-only", action="store_true", help="작업 가능한 값만 남긴다 (기본: 작업 불가 값도 포함)")
    a = ap.parse_args()
    key = os.getenv("KMA_AUTH_KEY")
    if not key:
        raise SystemExit("backend/.env 에 KMA_AUTH_KEY 가 없어요")
    d1, d2 = datetime.strptime(a.d1, "%Y%m%d").date(), datetime.strptime(a.d2, "%Y%m%d").date()
    h1, h2 = (int(x) for x in a.hours.split("-"))
    out = Path(a.out) if a.out else BASE / "datasets" / f"kma_geoje_{a.stn}_{a.d1}_{a.d2}.csv"

    print(f"[kma] 지점 {a.stn}, {d1} ~ {d2}, {h1}~{h2}시")
    raw = fetch_range(a.stn, d1, d2, key)
    rows = [r for r in (to_row(p, h1, h2) for p in raw) if r]
    bad = sum(1 for r in rows if not r["ok"])
    if a.ok_only:                          # 작업 가능한 값만 남긴다
        rows = [r for r in rows if r["ok"]]
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"[kma] {len(rows)}줄 저장 → {out}  (작업 불가 {bad}줄 {'뺌' if a.ok_only else '포함'})")


if __name__ == "__main__":
    main()
