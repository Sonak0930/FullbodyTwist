"""센서 값 확인: python -m device.env_sensor [YYYY-MM-DDTHH]"""
import json
import sys
from datetime import datetime

from .weather import read

at = datetime.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else None
print(json.dumps(read(at), ensure_ascii=False))
