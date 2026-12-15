"""사진: 단계·회차별 사진 목록과 사진 본문 (흐름도 화면의 회차별 사진 칸이 부른다). 조회만."""
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

import db

router = APIRouter(tags=["사진"])

KINDS = ("before", "annotated", "depth", "path", "after")


@router.get("/images")
def images(run_id: int, stage: str | None = None, kind: str | None = None):
    """사진 목록 (본문 빼고). 예: /images?run_id=93&stage=B1_slag → 회차마다 path·after 사진"""
    kinds = (kind,) if kind else KINDS
    rows = db.query_images(run_id, stage=stage, kinds=kinds, last_attempt_only=False)
    items = [
        {
            "image_id": r["image_id"],
            "stage": r["stage"],
            "kind": r["kind"],
            "attempt": r["attempt"],
            "taken_at": r["taken_at"],
            "url": r.get("src") or f"/images/{r['image_id']}",   # git 그림이면 그 주소 그대로, 아니면 서버가 파일을 내줌
        }
        for r in rows
    ]
    return {"count": len(items), "items": items}


@router.get("/images/{image_id}")
def image(image_id: int):
    with db.connect() as c:
        r = c.execute("SELECT * FROM images WHERE image_id=?", (image_id,)).fetchone()
    if not r:
        raise HTTPException(404, "사진 없음")
    if r["src"]:   # git 의 그림 (예: /assets/rendered_tiles/...) → 그 주소로
        return RedirectResponse(r["src"])
    p = db.image_file(dict(r))   # 서버 PC 의 사진 파일
    if p is None or not p.is_file():
        raise HTTPException(404, "사진 파일 없음")
    return FileResponse(p, media_type=r["mime"], headers={"Cache-Control": "max-age=86400"})
