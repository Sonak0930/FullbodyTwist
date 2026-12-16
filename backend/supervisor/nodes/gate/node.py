"""환경 조건 노드 (Gate · Rule-based): 온/습도로 needs_env 작업(블라스팅 BE, 이후 도장 D0)을 허가·보류한다.

PSPC 조건: 상대습도 85% 이하, 강판 표면온도 ≥ 이슬점 + 3°C. (기온 5~40°C는 일반 도료 사용 범위)
조건 미달이면 흐름도의 "작업 대기 · 제습 / 가열"로 간다.
KY-015(DHT11)에는 표면온도가 없으므로 값이 없으면 기온으로 대신한다.
센서 값은 현장 장치(device/env_sensor)에서 받는다: DeviceSensor. 지금 장치는 기상청 날씨를 내보내는 가짜 센서.
값을 직접 정하고 싶으면 StubSensor(기온, 습도).
"""
import math

from ...schema import EnvReading

LIMITS = dict(rh_max=85.0, t_min=5.0, t_max=40.0, dew_margin=3.0)


def dew_point(t, rh):
    a, b = 17.62, 243.12
    g = math.log(max(rh, 1e-3) / 100) + a * t / (b + t)
    return b * g / (a - g)


class StubSensor:
    def __init__(self, temp_c=22.0, humidity=55.0):
        self.temp_c, self.humidity = temp_c, humidity

    def read(self):
        return EnvReading(self.temp_c, self.humidity, source='stub')


class DeviceSensor:
    """현장 장치의 온습도 센서 값을 받는다 (device/env_sensor). 실물이면 MQTT 구독 자리.
    지금 장치는 기상청 거제 작년 이날·이 시각 날씨를 내보내는 가짜 센서(Ky015Sim)다.
    at: 기준 시각을 고정할 때 (시연용)"""

    def __init__(self, at=None):
        from device.env_sensor import Ky015Sim
        self.dev = Ky015Sim(at)

    def read(self):
        m = self.dev.read()
        return EnvReading(m['temp_c'], m['humidity'], surface_temp_c=m['surface_temp_c'],
                          source=f"{m['sensor']} ({m['source']})")


class GateNode:
    def __init__(self, sensor=None, limits=None):
        self.sensor = sensor or DeviceSensor()
        self.limits = {**LIMITS, **(limits or {})}

    def check(self, r):
        L = self.limits
        surf = r.surface_temp_c if r.surface_temp_c is not None else r.temp_c
        dp = dew_point(r.temp_c, r.humidity)
        reasons = []
        if r.humidity > L['rh_max']:
            reasons.append(f'습도 {r.humidity:.0f}% > {L["rh_max"]:.0f}%')
        if not L['t_min'] <= r.temp_c <= L['t_max']:
            reasons.append(f'기온 {r.temp_c:.1f}°C 범위 밖')
        if surf < dp + L['dew_margin']:
            reasons.append(f'표면 {surf:.1f}°C < 이슬점 {dp:.1f}+{L["dew_margin"]:.0f}°C')
        return not reasons, reasons, round(dp, 1)

    def __call__(self, tasks):
        """허가된 작업만 돌려준다. 보류된 작업은 status='blocked'로 표시."""
        r = self.sensor.read()
        ok, reasons, dp = self.check(r)
        allowed = []
        for t in tasks:
            if t.needs_env and not ok:
                t.status, t.note = 'blocked', '; '.join(reasons)
            else:
                allowed.append(t)
        info = dict(temp_c=r.temp_c, humidity=r.humidity, surface_temp_c=r.surface_temp_c, dew_point=dp, paint_ok=ok,
                    reasons=reasons, source=r.source)
        return allowed, info
