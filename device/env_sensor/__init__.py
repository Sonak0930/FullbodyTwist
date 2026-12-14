"""온습도 센서 (KY-015 + 라즈베리파이 자리). 지금은 기상청 날씨를 내보내는 가짜 센서."""
from .weather import Ky015Sim, read

__all__ = ["Ky015Sim", "read"]
