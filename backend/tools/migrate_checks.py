"""예전 DB 에 CHECK 제약을 입히는 이전 스크립트.

CHECK 는 표를 만들 때만 걸 수 있어서(SQLite), 새 스키마로 새 파일을 만들고 데이터를 옮긴 뒤 바꿔치기한다.
  1) 서버(main.py)와 recorder.py 를 끈다
  2) python tools/migrate_checks.py            (config.DB_PATH) 또는  python tools/migrate_checks.py 다른경로.db
  - 먼저 같은 폴더에 *_before_checks_시각.db 로 백업한다
  - 옛 9단계 단계 이름(1_slag …)은 새 이름(B1_slag …)으로 바꿔 옮기고, pass_pct → pass_percentage, pending → waiting 도 바꾼다
  - 사진: DB 안에 들어 있던 사진 바이트(data)는 config.IMAGE_DIR 아래 파일로 꺼내고, 표에는 경로(path)·크기(size)만 남긴다
    (git 그림 주소 src 는 그대로. 사진 파일은 data/images/ 에 생기므로 DB 를 옮길 때 이 폴더도 같이 옮겨야 한다)
  - 규칙을 어긴 줄이 하나라도 있으면 아무것도 바꾸지 않고, 어긴 줄 예시를 보여 주고 끝낸다
"""
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import config  # noqa: E402
import db  # noqa: E402

TABLES = ["runs", "steps", "inspections", "env_readings", "reviews", "robot_states", "images"]


def move_images(c) -> int:
    """옛 images(data 바이트) → 새 images(path·size 또는 src). 바이트가 있는 줄만 파일로 쓴다."""
    old_cols = {r[1] for r in c.execute("PRAGMA old.table_info(images)")}
    src_expr = "src" if "src" in old_cols else "NULL"
    rows = c.execute(
        f"SELECT image_id, run_id, fix_stage(stage), kind, attempt, mime, data, taken_at, {src_expr} FROM old.images ORDER BY image_id"
    ).fetchall()
    n = 0
    for image_id, run_id, stage, kind, attempt, mime, data, taken_at, src in rows:
        if src:                                      # git 그림 주소 줄: 주소만
            c.execute("INSERT INTO main.images(image_id, run_id, stage, kind, attempt, mime, src, taken_at)"
                      " VALUES (?,?,?,?,?,?,?,?)", (image_id, run_id, stage, kind, attempt, mime, src, taken_at))
            continue
        data = bytes(data or b"")
        rel = db._image_rel(run_id, image_id, stage, kind, attempt, mime)
        db._write_image(rel, data)
        c.execute("INSERT INTO main.images(image_id, run_id, stage, kind, attempt, mime, path, size, taken_at)"
                  " VALUES (?,?,?,?,?,?,?,?,?)", (image_id, run_id, stage, kind, attempt, mime, rel, len(data), taken_at))
        n += 1
    return n


def main(path: Path) -> int:
    if not path.exists():
        print(f"DB 가 없다: {path}")
        return 1
    ro = sqlite3.connect(path)
    sql = ro.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='runs'").fetchone()
    img_cols = {r[1] for r in ro.execute("PRAGMA table_info(images)")}
    ro.close()
    if sql and "ck_runs_result" in sql[0] and "path" in img_cols and "data" not in img_cols:
        print("이미 CHECK 제약이 있고 사진도 파일+경로 방식인 DB 다. 할 일 없음")
        return 0

    stamp = time.strftime("%Y%m%d_%H%M%S")
    backup = path.with_name(f"{path.stem}_before_checks_{stamp}{path.suffix}")
    with sqlite3.connect(path) as a, sqlite3.connect(backup) as b:
        a.backup(b)
    print(f"백업: {backup}")

    new = path.with_name(path.name + ".new")
    for suffix in ("", "-wal", "-shm"):
        Path(str(new) + suffix).unlink(missing_ok=True)
    c = sqlite3.connect(new)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.create_function("fix_stage", 1, lambda v: db.LEGACY_STAGES.get(v, v))

    def fix_counts(v):                       # 검출 기록 found_counts 의 단계 이름 키도 새 이름으로
        if v is None:
            return None
        try:
            d = json.loads(v)
        except ValueError:
            return v
        if isinstance(d, dict):
            d = {db.LEGACY_STAGES.get(k, k): x for k, x in d.items()}
            return json.dumps(d, ensure_ascii=False)
        return v
    c.create_function("fix_counts", 1, fix_counts)
    c.executescript(db.render_schema((config.BASE_DIR / "schema.sql").read_text(encoding="utf-8")))
    c.execute("ATTACH DATABASE ? AS old", (str(path),))   # 읽기만 한다
    failed = False
    for t in TABLES:
        new_cols = [r[1] for r in c.execute(f"PRAGMA main.table_info({t})")]
        old_cols = {r[1] for r in c.execute(f"PRAGMA old.table_info({t})")}
        cols, exprs = [], []                 # 새 칸 이름, 옛 DB 에서 가져올 식
        for k in new_cols:
            if k in old_cols:
                e = k
            elif k == "pass_percentage" and "pass_pct" in old_cols:     # 이름이 바뀐 칸
                e = "pass_pct"
            else:
                continue
            if t == "reviews" and k == "status":                        # pending → waiting
                e = "CASE status WHEN 'pending' THEN 'waiting' ELSE status END"
            if k == "stage":                                            # 옛 단계 이름 → 새 이름
                e = "fix_stage(stage)"
            if t == "steps" and k == "found_counts":
                e = "fix_counts(found_counts)"
            cols.append(k)
            exprs.append(e)
        cols, exprs = ", ".join(cols), ", ".join(exprs)
        if t == "images" and "data" in old_cols:     # 사진 바이트 → 파일 (표에는 경로·크기만)
            try:
                moved = move_images(c)
            except sqlite3.IntegrityError as e:
                c.rollback()
                failed = True
                print(f"[images] 규칙을 어긴 줄이 있다: {e}")
                break
            c.commit()
            print(f"  사진 {moved}장을 {config.IMAGE_DIR} 아래 파일로 꺼냈다")
            continue
        try:
            c.execute(f"INSERT INTO main.{t} ({cols}) SELECT {exprs} FROM old.{t}")
            c.commit()
        except sqlite3.IntegrityError as e:
            c.rollback()
            failed = True
            print(f"[{t}] 규칙을 어긴 줄이 있다: {e}")
            shown = 0
            for r in c.execute(f"SELECT {exprs} FROM old.{t}").fetchall():
                try:
                    c.execute(f"INSERT INTO main.{t} ({cols}) VALUES ({','.join('?' * len(r))})", tuple(r))
                except sqlite3.IntegrityError as e2:
                    print(f"   예: 첫 칸 값 {r[0]} → {e2}")
                    shown += 1
                    if shown >= 5:
                        break
            c.rollback()
            break
    if not failed:
        for t in ("runs", "steps", "inspections", "env_readings", "reviews", "robot_states", "images"):
            row = c.execute("SELECT seq FROM old.sqlite_sequence WHERE name=?", (t,)).fetchone()
            if row:
                c.execute("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name=?", (row[0], t))
        bad = c.execute("PRAGMA foreign_key_check").fetchall()
        if bad:
            failed = True
            print(f"외래키 위반 {len(bad)}건 (예: {tuple(bad[0])})")
        for t in TABLES:
            n_old = c.execute(f"SELECT count(*) FROM old.{t}").fetchone()[0]
            n_new = c.execute(f"SELECT count(*) FROM main.{t}").fetchone()[0]
            print(f"  {t}: {n_old} → {n_new}")
            failed = failed or n_old != n_new
        c.commit()
    c.close()
    if failed:
        for suffix in ("", "-wal", "-shm"):
            Path(str(new) + suffix).unlink(missing_ok=True)
        print("이전 실패. 원본 DB 는 그대로다.")
        return 1
    for suffix in ("-wal", "-shm"):          # 옛 보조 파일 (지우지 못해도 비어 있어서 괜찮다)
        try:
            Path(str(path) + suffix).unlink(missing_ok=True)
        except OSError:
            pass
    os.replace(new, path)
    print("완료. 서버를 다시 켜면 된다.")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]) if len(sys.argv) > 1 else config.DB_PATH))
