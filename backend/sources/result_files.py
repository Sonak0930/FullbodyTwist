"""공정 코드가 남기는 결과 파일(JSON)을 읽어 DB 에 넣는 출처.

※ 팀원 시험용이다. 슈퍼바이저는 결과 파일 없이 /ingest 로만 보낸다 (김민규 제안).
   필드 이름은 /ingest/{kind} 와 같다. 형식이 다르게 정해지면 _load() 만 고치면 된다.

파일 1개 = 작업(run) 1개 = 격자 칸 1개. 단계(stage)마다 회차(attempt)를 센다.
data/results/run_0017.json
{
  "run": {"source": "real", "cell_id": "S-c40-r03", "scenario": null, "detector": "yolo-v3",
          "motion_model": "nn-v2", "started_at": "2026-12-10T10:15:00.000",
          "ended_at": "2026-12-10T10:24:00.000", "result": "통과", "conditions_passed": 1, "conditions_total": 1},
  "steps": [{"node": "검출", "t": "...", "reason": "스패터 103개",
             "found_counts": {"B1_slag": 0, "B2_spatter": 103, "B3_bead": 0, "B5_primer_rust": 0, "B6_blast": null}},
            {"node": "작업판단", "stage": "B2_spatter", "attempt": 1, "decision": "예", "t": "...",
             "reason": "스패터 103개 검출", "confidence": 0.91},
            {"node": "작업", "stage": "B2_spatter", "attempt": 1, "order_in_stage": 1, "tool": "T3 그라인더",
             "path_type": "점", "decision": "예", "t": "..."}],
  "env": [{"stage": "B2_spatter", "attempt": 1, "temp_c": 21.5, "humidity": 62, "surface_temp_c": 22.0,
           "dew_point": 13.9, "ok": true, "source": "stub", "t": "..."}],
  "inspections": [{"stage": "B2_spatter", "attempt": 1, "passed": false, "defect_type": "스패터",
                   "found_count": 103, "left_count": 12, "left_pct": 11.7, "pass_percentage": 10, "t": "..."},
                  {"stage": "B2_spatter", "attempt": 2, "passed": true, "defect_type": "스패터",
                   "found_count": 103, "left_count": 0, "left_pct": 0, "pass_percentage": 10, "t": "..."}],
  "images": [{"stage": "A_scan", "kind": "before", "attempt": 1, "path": "run_0017/scan.jpg", "mime": "image/jpeg"},
             {"stage": "B2_spatter", "kind": "after", "attempt": 1, "path": "run_0017/spatter_1.png"},
             {"stage": "B2_spatter", "kind": "after", "attempt": 2, "path": "run_0017/spatter_2.png"}]
  (images.kind: before / after / depth / path(작업 경로) / annotated(검출 표시))
  (found_counts: 검출 때 단계별 결함 수. 0 = 대상 없음, null = 개수 없는 공정. 시간 기준 진행률에 쓴다)
}
처리한 파일은 data/results/done/ 으로 옮긴다.
"""
import json
import shutil
from pathlib import Path

import config
import db


# 옛 이름(1_slag …, pass_pct)으로 쓴 파일도 받는다
def _legacy(d: dict) -> dict:
    d = dict(d)
    if "pass_pct" in d:
        d["pass_percentage"] = d.pop("pass_pct")
    if d.get("stage") in db.LEGACY_STAGES:
        d["stage"] = db.LEGACY_STAGES[d["stage"]]
    if isinstance(d.get("found_counts"), dict):
        d["found_counts"] = {db.LEGACY_STAGES.get(k, k): v for k, v in d["found_counts"].items()}
    return d


# 결과 파일 폴더를 지켜보다가 새 JSON 을 DB 에 넣는 공정 기록 담당
class ResultFileSource:
    # 결과 폴더와 처리 끝난 파일을 옮길 done 폴더를 준비한다
    def __init__(self, folder: Path = config.RESULT_DIR):
        self.folder = Path(folder)
        self.done = self.folder / "done"
        self.folder.mkdir(parents=True, exist_ok=True)
        self.done.mkdir(exist_ok=True)

    # 아직 안 끝난 작업 번호를 DB 에서 찾아 준다
    def current_run_id(self) -> int | None:
        return db.open_run_id()

    # recorder 가 부를 때마다 새 JSON 을 읽어 넣고, 다 넣은 파일은 done 으로 옮긴다
    def poll(self) -> None:
        for f in sorted(self.folder.glob("*.json")):
            try:
                self._load(f)
                shutil.move(str(f), self.done / f.name)
            except Exception as e:   # 쓰는 중인 파일일 수 있으니 다음 번에 다시 시도
                print(f"[result_files] {f.name} 건너뜀: {e}")

    # 파일 하나를 열어 내용을 DB 표들에 나눠 넣는다
    def _load(self, f: Path) -> None:
        d = json.loads(f.read_text(encoding="utf-8"))
        r = d["run"]
        # 작업 정보 → runs 표
        run_id = db.start_run(source=r.get("source", "real"), cell_id=r.get("cell_id"), scenario=r.get("scenario"),
                              detector=r.get("detector"), motion_model=r.get("motion_model"),
                              conditions_total=r.get("conditions_total"), started_at=r.get("started_at"))
        # 판단 → steps 표, 검사 → inspections 표
        for s in d.get("steps", []):
            db.add_step(run_id, **_legacy(s))
        for i in d.get("inspections", []):
            db.add_inspection(run_id, **_legacy(i))
        # 환경 측정 → env_readings 표
        for e in d.get("env", []):
            db.add_env(run_id, **_legacy(e))
        # 사진: 파일에 적힌 경로의 그림을 읽어 images 표에
        for im in map(_legacy, d.get("images", [])):
            data = (f.parent / im.pop("path")).read_bytes()
            db.add_image(run_id, data=data, **im)
        # 끝난 시각이 있으면 작업을 마감한다
        if r.get("ended_at"):
            db.end_run(run_id, r.get("result", "통과"), r.get("conditions_passed"), r["ended_at"])