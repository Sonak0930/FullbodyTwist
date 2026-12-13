"""제어 기록기: 모터 명령·엔코더 읽기를 메모리에만 쌓았다가 끝난 뒤 한 번에 파일로 씀 (제어 주기에 디스크가 안 끼어듦).
시계는 time.perf_counter_ns() — 같은 PC 의 모든 프로세스가 공유하는 QueryPerformanceCounter (이 PC 의 time.monotonic 은 15.6 ms 단위라 못 씀).
"""
import json, time


class Trace:
    def __init__(self, run_id, meta=None):
        self.run_id, self.meta, self.ev = run_id, dict(meta or {}), []
        self.rep, self.cond = 0, ""

    def add(self, kind, **kw):
        self.ev.append((time.perf_counter_ns(), kind, self.rep, self.cond, kw))

    def dump(self, path):
        with open(path, "w", encoding="utf-8") as f:
            f.write(json.dumps({"k": "meta", "run_id": self.run_id, "clock": "perf_counter_ns", **self.meta}, ensure_ascii=False) + "\n")
            for t, k, rep, cond, kw in self.ev:
                f.write(json.dumps({"k": k, "t": t, "run_id": self.run_id, "rep": rep, "cond": cond, **kw}) + "\n")
