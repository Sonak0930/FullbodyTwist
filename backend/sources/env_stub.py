"""온습도 센서 대신 쓰는 가짜 값 (라즈베리파이 센서 자리).

실험 환경에서는 값이 크게 안 바뀌므로, 기상청 거제(294) 데이터에서 그 달의 범위(하위 5% ~ 상위 5%)를 정하고
그 안에서 직전 값과 비슷하게 조금씩 움직이는 값을 만든다 (가운데로 천천히 돌아오는 무작위 걸음).
범위 끝(습한 날, 추운 날)에 가면 작업 불가 값도 가끔 나온다 → 관제의 환경대기 경고를 시험할 수 있다.

  EnvStub().read()   → {"temp_c", "humidity", "surface_temp_c", "dew_point", "ok", "reasons", "source": "stub"}

  python -m sources.env_stub                         지금 달 범위로 10개 출력
  python -m sources.env_stub --month 7 -n 20
  python -m sources.env_stub --post 3 --every 5      run_id 3 작업에 5초마다 /ingest/env 로 보냄 (센서 흉내)

데이터셋이 없으면 기본 범위(기온 12~28℃, 습도 40~90%)를 쓴다. 표면 온도는 기온 -1 ~ +3℃ (강판 실측 아님).
"""
import csv
import math
import random
from datetime import datetime

import config

# 환경검사 기준
MAX_RH = 85.0
TEMP_RANGE = (5.0, 40.0)
DEW_MARGIN = 3.0
SURFACE_OFFSET = (-1.0, 3.0)        # 표면 온도 = 기온 + 이 범위 (실내 강판이라 기온과 비슷하다고 봄)
DEFAULT_RANGE = {"temp": (12.0, 28.0), "rh": (40.0, 90.0)}


# 이슬점 ℃ (Magnus 식)
def dew_point(t: float, rh: float) -> float:
    a, b = 17.62, 243.12
    g = math.log(rh / 100) + a * t / (b + t)
    return round(b * g / (a - g), 1)


# 작업하면 안 되는 이유 목록 (비어 있으면 작업 가능). 기준: 습도 ≤ 85%, 기온 5~40℃, 표면 ≥ 이슬점 + 3℃
def env_reasons(t: float, rh: float, surface, dp: float) -> list[str]:
    out = []
    if rh > MAX_RH:
        out.append(f"습도 {rh:g}% > {MAX_RH:g}%")
    if not TEMP_RANGE[0] <= t <= TEMP_RANGE[1]:
        out.append(f"기온 {t:g}℃ 범위({TEMP_RANGE[0]:g}~{TEMP_RANGE[1]:g}℃) 밖")
    if surface is not None and surface < dp + DEW_MARGIN:
        out.append(f"표면 {surface:g}℃ < 이슬점 {dp:g}℃ + {DEW_MARGIN:g}℃")
    return out


# 기상청 데이터셋에서 그 달 기온·습도 범위(5% ~ 95%)를 정한다. 데이터셋이 없으면 기본 범위
def month_range(month: int, path=None) -> dict:
    try:
        with open(path or config.ENV_DATASET, encoding="utf-8-sig") as f:
            rows = [r for r in csv.DictReader(f) if int(r["t"][5:7]) == month]
    except FileNotFoundError:
        rows = []
    if not rows:
        return dict(DEFAULT_RANGE)

    def q(vals, p):
        vals = sorted(vals)
        return vals[int(p * (len(vals) - 1))]
    t = [float(r["temp_c"]) for r in rows]
    h = [float(r["humidity"]) for r in rows]
    return {"temp": (q(t, 0.05), q(t, 0.95)), "rh": (q(h, 0.05), q(h, 0.95))}


class EnvStub:
    """read() 할 때마다 직전 값과 비슷한 다음 값을 준다. 범위 밖으로는 안 나간다."""

    def __init__(self, month: int | None = None, seed: int | None = None, path=None):
        self.rng = random.Random(seed)
        self.month = month or config.ENV_STUB_MONTH or datetime.now().month
        self.range = month_range(self.month, path)
        self.temp = sum(self.range["temp"]) / 2
        self.rh = sum(self.range["rh"]) / 2
        self.offset = sum(SURFACE_OFFSET) / 2

    # 가운데로 조금 끌려가면서 무작위로 작게 한 걸음 (범위 폭의 1/25 정도). 범위 밖이면 끝에 붙인다
    def _step(self, x: float, lo: float, hi: float, pull: float = 0.03) -> float:
        x += pull * ((lo + hi) / 2 - x) + self.rng.gauss(0, (hi - lo) / 25)
        return min(hi, max(lo, x))

    def read(self) -> dict:
        self.temp = self._step(self.temp, *self.range["temp"])
        self.rh = self._step(self.rh, *self.range["rh"])
        self.offset = self._step(self.offset, *SURFACE_OFFSET, pull=0.1)
        t, rh = round(self.temp, 1), round(self.rh, 1)
        surface = round(t + self.offset, 1)
        dp = dew_point(t, rh)
        reasons = env_reasons(t, rh, surface, dp)
        return {"temp_c": t, "humidity": rh, "surface_temp_c": surface, "dew_point": dp,
                "ok": not reasons, "reasons": reasons or None, "source": "stub"}


if __name__ == "__main__":
    import argparse
    import json
    import time
    import urllib.request

    ap = argparse.ArgumentParser()
    ap.add_argument("--month", type=int, default=None, help="기상청 데이터에서 범위를 가져올 달 (기본: 지금 달)")
    ap.add_argument("-n", type=int, default=10, help="출력할 개수 (--post 가 없을 때)")
    ap.add_argument("--post", type=int, default=None, metavar="RUN_ID", help="이 작업에 /ingest/env 로 계속 보냄")
    ap.add_argument("--every", type=float, default=5.0, help="보내는 간격 (초)")
    ap.add_argument("--api", default="http://localhost:8000")
    a = ap.parse_args()
    s = EnvStub(month=a.month)
    print(f"[env_stub] {s.month}월 범위: 기온 {s.range['temp'][0]:g}~{s.range['temp'][1]:g}℃, "
          f"습도 {s.range['rh'][0]:g}~{s.range['rh'][1]:g}%")
    if a.post is None:
        for _ in range(a.n):
            print(s.read())
    else:
        while True:   # Ctrl+C 로 끈다
            body = dict(s.read(), run_id=a.post)
            req = urllib.request.Request(f"{a.api}/ingest/env", data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"})
            try:
                print(body["temp_c"], body["humidity"], body["ok"], urllib.request.urlopen(req, timeout=0.5).read())
            except Exception as e:
                print("보내기 실패:", e)
            time.sleep(a.every)
