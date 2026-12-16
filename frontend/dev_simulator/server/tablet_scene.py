"""태블릿 화면 · 작업 환경 시뮬레이터(선체 칸) 장면 상태 (개발 시뮬레이터 sim_server.py 가 씀).

    /api/tablet_state      시뮬레이터 ↔ 태블릿 화면(tablet_weld.html · frontend tablet) 지금 장면·표면·툴
    /api/tablet_scene      태블릿에서 그린 영역 → 새 장면(T01…)   /api/tablet_scene_del
    /api/hull_tile         작업 환경 시뮬레이터(sim_local/hull) 의 외판 칸 → 장면   /api/hull_state

예전 playground.py(LangGraph 그래프 실험, 지금은 archive/llm_graph) 안에 있던 것을 그대로 옮김.
LLM 코드를 거치지 않고 로봇 코드(so101_control.weld_tools)만 쓴다.
"""
from __future__ import annotations
import json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, HERE)

SCN_FILE = os.path.join(HERE, "scenarios_weld.json")   # 용접 후처리 장면 (예전 toolsets 'weld' 와 같은 파일)
START_TOOL = "needle_scaler"                            # 예전 toolsets 'weld' 의 시작 공구


def _scenarios():
    d = json.load(open(SCN_FILE, encoding="utf-8"))
    d["scenarios"] = d["scenarios"] + _tablet_scenes()       # 태블릿에서 사람이 그려 넣은 장면 (T01…) 도 시나리오로
    return d


# ---- 실제 태블릿 화면 (sim_local/tablet_weld.html): 시뮬레이터가 지금 시나리오·표면을 알려 주면 태블릿이 받아 그림 ----
TABLET = {"ver": 0, "scenario": None, "title": "", "surface": None, "tool": None, "t": 0}
SCENE_FILE = os.path.join(HERE, "scenarios_tablet.json")
SCENE_DEF = {"slag": {"cover": 0.5}, "spatter": {"count": 6, "fused": 1}, "excess_weld": {"height": 1.2}, "marking": {}}


def _tablet_scenes():
    try:
        return json.load(open(SCENE_FILE, encoding="utf-8"))
    except Exception:
        return []


def _surface_of(scn):
    """시나리오 장면 → 태블릿에 그릴 표면. 예전 custom_tools.make_arm(user={}, toolset='weld') 와 같은 팔을 직접 만든다"""
    from so101_control.weld_tools import WeldArmTools
    arm = WeldArmTools(start_tool=scn.get("start_tool") or START_TOOL, world=scn.get("world"))
    return arm.surface() if hasattr(arm, "surface") else None


def _photo_of(scn):
    """시나리오 사진 (sim_local 기준 경로, 예: scenes/weld_cross.jpg). 태블릿이 작업 영역 배경으로 깔아 줌"""
    p = (scn or {}).get("photo")
    return p.get("file") if isinstance(p, dict) else p


def tablet_state(body=None, q=None) -> dict:
    """POST(시뮬레이터): {scenario, surface?, tool?} 저장 · GET(태블릿): 지금 상태, ?scenario=W01 이면 그 시나리오의 처음 표면"""
    scns = _scenarios()["scenarios"]
    if body is not None:
        sid = body.get("scenario")
        scn = next((x for x in scns if x["id"] == sid), None)
        surf = body.get("surface") or (_surface_of(scn) if scn else None)
        TABLET.update(ver=TABLET["ver"] + 1, scenario=sid, title=scn["title"] if scn else "", surface=surf, photo=_photo_of(scn),
                      tool=body.get("tool") or TABLET["tool"], t=time.time())
        if sid and sid == HULL["sid"]:
            HULL["result"] = _hull_result()          # 외판 칸 결과는 그 장면일 때 계산해 둠 (다른 장면으로 바뀌어도 남음)
        return {"ok": True, "ver": TABLET["ver"]}
    sid = (q or {}).get("scenario")
    if sid:
        scn = next((x for x in scns if x["id"] == sid), None)
        if not scn:
            return {"ok": False, "error": f"없는 시나리오: {sid}"}
        return {"ok": True, "ver": -1, "scenario": sid, "title": scn["title"], "surface": _surface_of(scn), "tool": scn.get("start_tool"), "photo": _photo_of(scn)}
    return {"ok": True, **TABLET}


def tablet_scene_save(body: dict) -> dict:
    """태블릿에서 그린 영역들 → 새 시나리오 (검출기가 없어도 사람이 '검출 결과'를 만들어 시험)"""
    from so101_control.detector import SimDetector
    regs = [{**r, "kind": "excess_weld" if r.get("kind") == "bead" else r.get("kind")} for r in body.get("regions") or []]   # 예전 이름 bead
    regs = [r for r in regs if r.get("kind") in SCENE_DEF and len(r.get("bbox_mm") or []) == 4]
    if not regs:
        return {"ok": False, "error": "영역이 없어요. 슬래그·스패터·비드·마킹 중 하나를 골라 상자를 그려 주세요."}
    world = []
    for i, r in enumerate(regs, 1):
        x0, y0, x1, y1 = r["bbox_mm"]
        w = {"id": i, "kind": r["kind"], "bbox_mm": [round(min(x0, x1), 1), round(min(y0, y1), 1), round(max(x0, x1), 1), round(max(y0, y1), 1)],
             "conf": float(r.get("conf", 0.9))}
        for k, v in SCENE_DEF[r["kind"]].items():
            w[k] = type(v)(r.get(k, v))
        world.append(w)
    scenes = _tablet_scenes()
    used = {x["id"] for x in scenes}
    sid = next(f"T{n:02d}" for n in range(1, 1000) if f"T{n:02d}" not in used)
    from so101_control.weld_tools import WeldArmTools
    arm = WeldArmTools(start_tool=START_TOOL, world=world)      # 예전 custom_tools.make_arm(user={}, toolset="weld") 와 같은 팔
    dets = SimDetector().detect(arm.world)
    work = [w["id"] for w in world if w["kind"] != "marking"]
    checks = [{"type": "ok", "region": i} for i in work] + [{"type": "checked", "region": i} for i in work]
    checks += [{"type": "untouched", "region": w["id"]} for w in world if w["kind"] == "marking"]
    checks += [{"type": "flow_order"}, {"type": "no_overgrind"}, {"type": "ends_with", "name": "home"}]
    name = (body.get("name") or "").strip()[:40] or f"태블릿에서 그린 장면 ({len(work)}곳)"
    photo = body.get("photo_name")
    data = body.get("photo_data") or ""                       # 외판 칸(hull-tile-v1)의 헤드 카메라 사진: data:image/...;base64,
    if data.startswith("data:image/") and "," in data:
        import base64, re
        ext = "png" if data.startswith("data:image/png") else "jpg"
        fn = re.sub(r"[^A-Za-z0-9_-]", "_", os.path.splitext(photo or sid)[0])[:60] + "." + ext
        d = os.path.join(HERE, "..", "sim_local", "scenes")
        os.makedirs(d, exist_ok=True)
        open(os.path.join(d, fn), "wb").write(base64.b64decode(data.split(",", 1)[1]))
        photo = "scenes/" + fn
    scn = {"id": sid, "title": name, "start_tool": body.get("start_tool") or "needle_scaler", "world": world,
           "input": "검출 결과: " + json.dumps(dets, ensure_ascii=False) + "\n용접부 후처리 공정을 진행해 줘.",
           "expect": [], "forbid": ["stop"], "allow_any": True, "checks": checks, "source": "hull" if body.get("hull") else "tablet", "photo": photo}
    if body.get("hull"):
        scn["hull"] = body["hull"]
    scenes.append(scn)
    json.dump(scenes, open(SCENE_FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return {"ok": True, "id": sid, "title": name, "n": len(world)}


HULL = {"ver": 0, "tile": None, "sid": None, "t": 0, "result": None}   # 작업 환경 시뮬레이터(/hull/)가 지금 보낸 외판 칸


def hull_tile(body: dict) -> dict:
    """작업 환경 시뮬레이터 → hull-tile-v1 을 받아 시나리오(T..)로 만들고 태블릿·SO-101 시뮬레이터의 지금 장면으로 바꿈. 같은 칸을 다시 보내면 예전 장면은 지움"""
    if not body or body.get("format") != "hull-tile-v1" or not isinstance(body.get("regions"), list):
        return {"ok": False, "error": "hull-tile-v1 형식이 아니에요"}
    tile = (body.get("tile") or {}).get("id") or "tile"
    for x in _tablet_scenes():
        if (x.get("hull") or {}).get("id") == tile:
            tablet_scene_delete({"id": x["id"]})
    r = tablet_scene_save({"regions": body["regions"], "name": (body.get("name") or "외판 " + tile)[:40],
                           "photo_name": body.get("photo_name") or f"hull_{tile}.jpg", "photo_data": body.get("photo"), "hull": body.get("tile") or {"id": tile}})
    if not r.get("ok"):
        return r
    HULL.update(ver=HULL["ver"] + 1, tile=tile, sid=r["id"], t=time.time(), result=None)
    tablet_state({"scenario": r["id"]})
    return {**r, "tile": tile, "ver": HULL["ver"]}


HULL_TOOL = {"slag": "needle_scaler", "spatter": "scraper", "excess_weld": "disc_grinder"}


def hull_state(body=None, q=None) -> dict:
    """지금 외판 칸과 그 칸의 마지막 결과(hull-result-v1). 작업 환경 시뮬레이터가 2초마다 읽어 칸 색을 바꿈"""
    return {"ok": True, **HULL}


def _hull_result():
    if HULL["sid"] and TABLET.get("scenario") == HULL["sid"] and TABLET.get("surface"):
        res = [{"id": f"R{i}", "kind": "bead" if d.get("kind") == "excess_weld" else d.get("kind"), "bbox_mm": d.get("bbox"),
                "pass": bool(d.get("pass")), "held": bool(d.get("held")), "tool": HULL_TOOL.get(d.get("kind")), "passes": d.get("passes")}
               for i, d in TABLET["surface"].items() if d.get("kind") != "marking"]
        return {"format": "hull-result-v1", "tile": HULL["tile"], "finished": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(TABLET.get("t") or time.time())), "results": res}
    return None


def tablet_scene_delete(body: dict) -> dict:
    scenes = [x for x in _tablet_scenes() if x["id"] != body.get("id")]
    json.dump(scenes, open(SCENE_FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return {"ok": True}
