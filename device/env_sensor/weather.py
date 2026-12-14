"""가짜 온습도 센서: 기상청 거제(294) 관측소 '작년 이날·이 시각' 날씨를 센서 값처럼 내보낸다.

실물은 KY-015(DHT11) + 라즈베리파이가 MQTT로 값을 쏘는 자리다. 여기서는 MQTT 대신 파이썬 함수로 흉내 낸다.
받는 쪽(수퍼바이저 환경 조건 노드)은 read()가 돌려주는 메시지만 본다. 실물로 바꿀 때 이 파일만 바꾼다.

메시지 (MQTT 페이로드라고 생각하면 된다):
    {"sensor": "ky015-sim", "ts": "2026-12-14T13:40:00",
     "temp_c": 7.9, "humidity": 46.0, "surface_temp_c": 18.8,
     "source": "kma 거제294 2025-12-14 13시"}

데이터는 작업 시간 08~17시, 1시간 간격이다. 그 밖의 시각은 가까운 끝(08시·17시) 값을 쓰고, 분은 버린다.
2월 29일은 2월 28일 값을 쓴다.

명령줄에서 값 확인:
    python -m device.env_sensor                 # 지금
    python -m device.env_sensor 2026-12-14T08   # 그 시각
"""
import csv
from datetime import datetime
from pathlib import Path

DATASET = Path(__file__).resolve().parents[2] / "backend" / "datasets" / "kma_geoje_294_2025.csv"


class Ky015Sim:
    """at: 기준 시각을 고정할 때 (없으면 읽을 때마다 지금 시각)"""

    def __init__(self, at: datetime | None = None, path: Path = DATASET):
        self.at = at
        self.rows: dict[str, dict] = {}
        with open(path, encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                self.rows[r["t"][:13]] = r  # 'YYYY-MM-DDTHH'
        self.year = int(next(iter(self.rows))[:4])

    def _key(self, when: datetime) -> str:
        m, d = when.month, when.day
        if (m, d) == (2, 29):
            d = 28
        h = min(17, max(8, when.hour))
        return f"{self.year:04d}-{m:02d}-{d:02d}T{h:02d}"

    def read(self) -> dict:
        now = self.at or datetime.now()
        k = self._key(now)
        r = self.rows[k]
        return {
            "sensor": "ky015-sim",
            "ts": now.isoformat(timespec="seconds"),
            "temp_c": float(r["temp_c"]),
            "humidity": float(r["humidity"]),
            "surface_temp_c": float(r["surface_temp_c"]) if r["surface_temp_c"] else None,
            "source": f"kma 거제294 {k[:10]} {k[11:]}시",
        }


_default: Ky015Sim | None = None


def read(at: datetime | None = None) -> dict:
    """센서 값 한 번 읽기 (MQTT 구독에서 마지막 메시지를 받는 것에 해당)"""
    global _default
    if at is not None:
        return Ky015Sim(at).read()
    if _default is None:
        _default = Ky015Sim()
    return _default.read()

