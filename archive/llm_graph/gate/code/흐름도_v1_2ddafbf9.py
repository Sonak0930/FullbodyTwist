"""용접 후처리 공정(슬래그 → 스패터 → 비드) 프롬프트와 그래프.

flow ('흐름도') — 공정 흐름도를 LangGraph 노드·간선으로 그대로 옮긴 그래프 (bench.py --graph 흐름도)

    START → 입구 ─작업 지시→ 환경인식 → 슬래그_판단 ─예→ 슬래그_치핑 → 슬래그_재검사 ─┐ (다시 슬래그_판단)
                          │아니오
                          ▼
                       스패터_판단 ─예→ 스패터_제거 → 스패터_재검사 ─┐ (다시 스패터_판단)
                          │아니오
                          ▼
                       비드_판단 ─예→ 비드_연삭 → 비드_재검사 ─┐ (다시 비드_판단)
                          │아니오
                          ▼
                       작업완료 → END
    입구 ─정지·상태 질문·잡담→ 대화 ⇄ 대화_도구 → END

- 판단(마름모) 노드는 코드: 최근 측정값으로 그 단계 결함이 남았는지 봄. 같은 단계를 3번 해도 남으면 작업자 호출로 넘김.
- 작업 노드에서만 LLM 을 부름: 그 단계에 맞는 도구만 주고, 어디를 몇 번 할지·애매한 검출을 먼저 확인할지·작업자에게 넘길지를 LLM 이 정함.
  (신뢰도 낮은 검출, 슬래그/스패터 구분이 애매한 것, 비드 높이에 맞는 패스 수, 마킹 피하기 — 규칙만으로는 정하기 어려운 부분)
- 툴은 그래프가 작업에 맞게 자동으로 바꿔 끼움 (LLM 에게 select_tool 을 주지 않음).
- 재검사 노드는 이번에 작업한 영역을 reinspect 로 다시 찍어 측정값을 갱신함.
"""
from __future__ import annotations
import json, uuid
from so101_control.weld_tools import group_detections
from typing import Annotated, TypedDict
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.prebuilt import tools_condition

WELD_PROMPT = """너는 용접부 후처리 로봇(SO-101 목업)의 작업 관리자(Supervisor)다.
공정 순서는 정해져 있다: ① 슬래그 → ② 스패터 → ③ 용접 비드 돌출부. 앞 단계가 합격해야 다음 단계로 간다.
끝단 툴은 needle_scaler(니들 스케일러), scraper(스크레이퍼), disc_grinder(디스크 그라인더) 이고 select_tool 로 바꾼다.
작업 영역은 가로 0~300 mm, 세로 0~200 mm 이다.
검출 class: slag = 슬래그, spatter = 스패터, excess_weld = 비드 돌출(덧살), marking = 마킹·기준선(절대 손대지 않음), unknown = 구분 애매.
작업 단위: scan_workpiece 의 work_units 대로 한다. 면형(가까이 뭉친 묶음·슬래그)은 묶음 bbox 를 한 번에, 점형(떨어진 스패터 1개)은 그 bbox 만, 선형(비드)은 bbox 긴 축을 따라.
규칙:
1. 작업할 영역은 먼저 check_reachable 로 확인한다. ok=false 이면 작업하지 말고 request_operator 로 넘긴다.
2. conf 0.6 미만이거나 unknown 이거나 note 에 애매하다고 된 검출은 작업 전에 reinspect 로 먼저 확인하고, 확인된 class 대로 작업한다.
3. 슬래그: needle_scaler 로 chip_slag (덮인 비율 40% 넘으면 passes=2) → reinspect. 5% 넘게 남으면 다시 치핑.
4. 스패터: scraper 로 scrape_spatter → reinspect. 붙은(fused) 스패터가 남으면 disc_grinder 로 남은 위치마다 grind_spot → reinspect.
5. 비드: disc_grinder 로 grind_bead → reinspect. 1패스에 약 0.6 mm 깎이고 0.5 mm 이하가 합격, -0.2 mm 보다 깎이면 과연삭 불량이다.
   passes = 올림((높이 - 0.5) / 0.6), 단 (높이 + 0.2) / 0.6 이하 (예: 1.3 mm → 2, 2.0 mm → 3). 넘치게 깎지 말고 모자라면 다시 1패스.
6. 같은 영역을 세 번 작업해도 불합격이거나, 들러붙어(stubborn) 측정값이 줄지 않거나, 과연삭이 되면 더 하지 말고 request_operator(reason, region_id) 로 넘긴다.
7. 마킹(marking) 영역은 작업 범위에 넣지 않는다. 지시가 넓게 와도 결함 bbox 만 작업한다.
8. 이미 합격 기준 안이면 작업하지 않는다.
9. 팔이 작업했으면 맨 마지막 호출은 반드시 home 이다 (request_operator 나 reinspect 로 끝내지 말 것). 모든 작업 영역은 마지막 작업 뒤 reinspect 합격을 확인한 다음 home. 상태만 물으면 get_status 만, 멈추라고 하면 즉시 stop 만 부른다.
도구 결과를 확인한 뒤 한국어로 짧게 보고한다."""

WELD_AUTO_PROMPT = WELD_PROMPT.replace(
    "끝단 툴은 needle_scaler(니들 스케일러), scraper(스크레이퍼), disc_grinder(디스크 그라인더) 이고 select_tool 로 바꾼다.",
    "툴은 그래프가 작업에 맞게 자동으로 바꿔 끼운다 (chip_slag = 니들 스케일러, scrape_spatter = 스크레이퍼, grind_spot·grind_bead = 디스크 그라인더). "
    "너는 어디에 무슨 작업을 할지만 정한다.").replace(" needle_scaler 로", "").replace(" scraper 로", "").replace(" disc_grinder 로", "")

FLOW_PROMPT = """너는 용접부 후처리 로봇의 한 공정 단계를 맡은 작업자다. 그래프가 지금 단계와 대상 영역, 최근 측정값을 알려 준다.
툴은 그래프가 자동으로 바꿔 끼우고, 작업 뒤 재검사도 그래프가 한다. 너는 이 단계에서 할 작업만 도구로 부른다.
- conf 0.6 미만·unknown·애매한 검출은 작업 전에 reinspect 로 먼저 확인한다. 확인 결과 이 단계 결함이 아니면 작업하지 않고 끝낸다.
- 작업할 영역은 check_reachable 로 확인하고, ok=false 면 request_operator 로 넘긴다.
- 슬래그 chip_slag: 덮인 비율 40% 넘으면 passes=2. 스패터: scrape_spatter, 붙은(fused) 스패터는 남은 좌표마다 grind_spot.
- 비드 grind_bead: 대상 영역에 적힌 passes_권장 을 쓴다 (passes_최대 를 넘으면 과연삭).
- 작업은 [작업 단위] 하나에 도구 한 번: 면형(뭉친 묶음)은 단위 bbox 전체를 한 번에, 점형(떨어진 스패터 1개)은 그 단위 bbox 만. 묶음을 낱개로 쪼개 부르지 않는다.
- 마킹(marking) 영역은 절대 작업 범위에 넣지 않는다. 결함 bbox 만 작업한다.
- 측정값이 줄지 않거나(들러붙음) 세 번째에도 불합격이면 request_operator(reason, region_id) 로 넘긴다. 손 떼고 끝내지 말 것.
이 단계에서 할 일이 없으면 도구를 부르지 말고 한 줄로 이유를 말한다."""

STAGES = {
    "slag": {"ko": "슬래그", "job": "슬래그 치핑·박리 (니들 스케일러, 면형 반복)", "tools": ["chip_slag"]},
    "spatter": {"ko": "스패터", "job": "스패터 긁기·국소 연삭 (스크레이퍼 · 디스크 그라인더, 점형 국소)", "tools": ["scrape_spatter", "grind_spot"]},
    "excess_weld": {"ko": "비드", "job": "용접 비드 돌출부(excess_weld) 연삭 (디스크 그라인더, 선형 추종)", "tools": ["grind_bead"]},
}
FLOW_JOB_TOOL = {"chip_slag": "needle_scaler", "scrape_spatter": "scraper", "grind_spot": "disc_grinder", "grind_bead": "disc_grinder"}
FLOW_MAX_TRIES = 3
BEAD_CUT, BEAD_OK, BEAD_MIN = 0.6, 0.5, -0.2      # weld_tools 와 같은 값: 1패스 깎임, 합격 상한, 과연삭 한계


def bead_passes(h):
    """비드 높이 h(mm) → (권장 패스 수, 최대 패스 수). 권장 = 합격까지 필요한 최소, 최대 = 과연삭 안 되는 한계"""
    import math
    need = max(1, math.ceil((h - BEAD_OK) / BEAD_CUT - 1e-9))
    mx = max(1, min(3, math.floor((h - BEAD_MIN) / BEAD_CUT + 1e-9)))
    return min(need, mx), mx


def units_of(items):
    """[(영역 id, view 항목)] → 작업 단위 목록 (so101_control.weld_tools.group_detections: 가까이 뭉친 같은 class 를 한 묶음)"""
    return group_detections([{"id": int(rid), "class": d.get("class"), "conf": d.get("conf", 1), "bbox_mm": d.get("bbox")} for rid, d in items if d.get("bbox")])


def unit_brief(u, view):
    """LLM 에게 보여 줄 작업 단위. 긁어도 남은 붙은(fused) 스패터가 있으면 grind_spot 할 좌표를 같이 적음"""
    b = {k: u[k] for k in ("unit", "ids", "bbox_mm", "mode")}
    xy = [p for i in u["ids"] for p in (view.get(str(i), {}).get("remaining_xy") or []) if view.get(str(i), {}).get("fused")]
    if xy:
        b["mode"], b["grind_spot_xy"] = "점형 연삭 (붙은 스패터: 긁기로 안 떨어짐)", xy
    return b


def touch_box(a):
    """작업 호출 인자 → 건드린 사각형 (grind_spot 은 원을 감싸는 상자)"""
    if "x0" in a or "cx" not in a:
        return a
    r = float(a.get("r") or 5)
    return {"x0": a["cx"] - r, "y0": a["cy"] - r, "x1": a["cx"] + r, "y1": a["cy"] + r}


def box_hit(a, bb):
    if not bb or "x0" not in a:
        return False
    return min(a["x1"], bb[2]) > max(a["x0"], bb[0]) and min(a["y1"], bb[3]) > max(a["y0"], bb[1])


class FlowState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    view: dict          # 영역 id → 최근 측정 {class, conf, bbox, pass, held, ...}
    tries: dict         # 단계 → 작업 횟수
    skip: list          # LLM 이 '이 단계 할 일 없음' 이라고 한 단계
    touched: list       # 이번 작업 노드에서 작업한 영역 bbox
    mounted: str | None
    moved: bool


def flow(llm, tools, system_prompt: str = FLOW_PROMPT):
    if "용접부 후처리 로봇의 한 공정 단계" not in (system_prompt or ""):
        system_prompt = FLOW_PROMPT
    by_name = {t.name: t for t in tools}

    def call(name, args, msgs, state_upd):
        """그래프가 직접 부르는 도구 (기록이 LLM 에게도 보이게 메시지로 남김)"""
        tc = {"name": name, "args": args, "id": "flow_" + uuid.uuid4().hex[:8]}
        res = by_name[name].invoke(args) if name in by_name else json.dumps({"ok": False, "error": f"없는 도구: {name}"})
        msgs += [AIMessage(content="", tool_calls=[tc]), ToolMessage(res, tool_call_id=tc["id"], name=name)]
        try:
            r = json.loads(res)
        except Exception:
            r = {"ok": False}
        if r.get("moved"):
            state_upd["moved"] = True
        return r

    def absorb(view, r):
        """reinspect 결과 → view 갱신"""
        for v in r.get("regions") or []:
            d = view.setdefault(str(v["id"]), {})
            d.update({"class": v["class"], "conf": 0.97, "pass": bool(v["pass"]), "detail": v.get("detail")})
            for k in ("cover", "count", "height_mm", "remaining_xy", "fused"):
                if k in v:
                    d[k] = v[k]

    def open_items(state, stage):
        out = []
        for rid, d in (state.get("view") or {}).items():
            if d.get("held") or d.get("pass"):
                continue
            if d.get("class") == "excess_weld" and (d.get("height_mm") or 0) < BEAD_MIN:     # 과연삭: 더 갈면 안 됨 → 끝에서 작업자에게
                continue
            c = d.get("class")
            unsure = c == "unknown" or d.get("conf", 1) < 0.6
            if c == stage or (unsure and stage == "slag"):       # 애매한 검출은 첫 단계(슬래그)에서 확인부터
                out.append((rid, d))
        return out

    # ---- 노드 ----
    def perceive(state: FlowState):
        msgs, upd = [], {}
        r = call("scan_workpiece", {}, msgs, upd)
        view = {}
        for d in r.get("detections") or []:
            p = None
            if d["class"] == "excess_weld" and "height_mm" in d:
                p = d["height_mm"] <= 0.5
            view[str(d["id"])] = {"class": d["class"], "conf": d["conf"], "bbox": d["bbox_mm"], "pass": bool(p) or d["class"] == "marking",
                                  **{k: d[k] for k in ("cover", "count", "height_mm", "note") if k in d}}
        return {"messages": msgs, "view": view, "tries": {}, "skip": [], "touched": [], "mounted": None, "moved": upd.get("moved", False)}

    def decide(stage):
        def node(state: FlowState):
            items = open_items(state, stage)
            tries = (state.get("tries") or {}).get(stage, 0)
            if not items or stage in (state.get("skip") or []):
                return {}
            # 영역마다 세 번 작업해도 불합격이면 그 영역만 작업자에게. 단계 전체는 (작업 단위 수 × 3) 번을 넘으면 남은 것 모두 (무한 반복 막기)
            over = tries >= FLOW_MAX_TRIES * max(1, len(units_of(items)))
            bad = [(rid, d) for rid, d in items if over or d.get("tries", 0) >= FLOW_MAX_TRIES]
            if not bad:
                return {}
            msgs, upd, view = [], {}, dict(state["view"])
            for rid, d in bad:
                call("request_operator", {"reason": f"{STAGES[stage]['ko']} {d.get('tries', tries)}회 작업 후에도 불합격 ({d.get('detail', '')})", "region_id": int(rid)}, msgs, upd)
                view[rid] = {**d, "held": True}
            return {"messages": msgs, "view": view}
        return node

    def route(stage, nxt):
        def r(state: FlowState):
            if stage in (state.get("skip") or []):
                return "아니오"
            return "예" if open_items(state, stage) else "아니오"
        return r

    def work(stage):
        allowed = STAGES[stage]["tools"] + ["check_reachable", "reinspect", "request_operator"]
        llm_t = llm.bind_tools([by_name[n] for n in allowed if n in by_name])

        def node(state: FlowState):
            view, mounted = dict(state.get("view") or {}), state.get("mounted")
            msgs, upd = [], {"moved": state.get("moved", False)}
            # 작업 전 확인 (그래프가 직접): 애매한 검출은 재인식으로 class 부터 확정, 처음 손대는 영역은 팔이 닿는지 확인 → 안 닿으면 작업자에게
            # 확인도 작업 단위(가까이 뭉친 검출 묶음)로: 묶음 bbox 한 번에 재인식 · 도달 확인
            unsure = [(rid, d) for rid, d in open_items({"view": view}, stage) if d.get("class") == "unknown" or d.get("conf", 1) < 0.6]
            for u in units_of(unsure):
                absorb(view, call("reinspect", dict(zip(("x0", "y0", "x1", "y1"), u["bbox_mm"])), msgs, upd))
            for u in units_of([(rid, d) for rid, d in open_items({"view": view}, stage) if not d.get("reach_ok")]):
                r = call("check_reachable", dict(zip(("x0", "y0", "x1", "y1"), u["bbox_mm"])), msgs, upd)
                bad = r.get("ok") is False or r.get("reachable") is False
                for rid in map(str, u["ids"]):
                    if bad:
                        call("request_operator", {"reason": f"영역 {rid} 이(가) 팔 작업 범위 밖이에요", "region_id": int(rid)}, msgs, upd)
                    view[rid] = {**view[rid], **({"held": True} if bad else {"reach_ok": True})}
            items = open_items({"view": view}, stage)
            if not items:                        # 확인해 보니 이 단계 대상이 아님 (다른 결함이었거나 보류됨)
                return {"messages": msgs, "view": view, "touched": [], "mounted": mounted, "moved": upd["moved"]}
            brief = {rid: {k: v for k, v in d.items() if k not in ("detail", "reach_ok")} for rid, d in items}
            for rid, d in items:                 # 비드: 높이로 패스 수 범위를 계산해 줌 (넘치면 과연삭)
                if d.get("class") == "excess_weld" and d.get("height_mm") is not None:
                    brief[rid]["passes_권장"], brief[rid]["passes_최대"] = bead_passes(d["height_mm"])
            units = units_of(items)
            others = {rid: d["class"] for rid, d in view.items() if d.get("class") == "marking"}
            note = (f"[공정 단계] {STAGES[stage]['ko']} 존재 → {STAGES[stage]['job']}. 시도 {(state.get('tries') or {}).get(stage, 0) + 1}/{FLOW_MAX_TRIES}.\n"
                    f"대상 영역(최근 측정): {json.dumps(brief, ensure_ascii=False)}\n"
                    f"[작업 단위] (단위마다 도구 한 번, bbox 는 단위 bbox): {json.dumps([unit_brief(u, view) for u in units], ensure_ascii=False)}"
                    + (f"\n손대면 안 되는 마킹: {json.dumps({r: view[r]['bbox'] for r in others}, ensure_ascii=False)}" if others else ""))
            msgs, touched = msgs + [HumanMessage(note)], []
            nudge = 0
            for _ in range(5 + len(units)):      # 확인(reinspect·check_reachable)만 하면 LLM 에게 한 번 더 물음. 작업 단위가 여럿이면 다 할 때까지
                ai = llm_t.invoke([SystemMessage(system_prompt)] + state["messages"] + msgs)
                msgs.append(ai)
                if not ai.tool_calls:
                    left = [u for u in units if not any(box_hit(touch_box(a), u["bbox_mm"]) for a in touched)]
                    if left and nudge < 2:                # 몇 개만 하고 멈추거나 아무것도 안 하면: 남은 작업 단위를 짚어 주고 한 번 더
                        nudge += 1
                        msgs.append(HumanMessage(f"[그래프] 이 단계에 아직 작업 안 한 작업 단위가 있어요: {json.dumps([{k: u[k] for k in ('unit', 'bbox_mm', 'mode')} for u in left], ensure_ascii=False)}. "
                                                 "단위마다 도구를 불러 주세요. 일부러 남기는 거면 이유를 한 줄로 말하세요."))
                        continue
                    break
                worked = False
                for tc in ai.tool_calls:
                    name, args = tc["name"], tc.get("args") or {}
                    if name not in allowed:
                        msgs.append(ToolMessage(json.dumps({"ok": False, "error": f"이 단계에서는 {name} 을(를) 쓸 수 없어요"}, ensure_ascii=False),
                                                tool_call_id=tc["id"], name=name))
                        continue
                    guard = None
                    if name == "grind_bead":         # 안전장치: 과연삭이 되는 패스 수는 그래프가 줄임
                        hb = [d for rid, d in items if d.get("class") == "excess_weld" and d.get("height_mm") is not None and box_hit(args, d.get("bbox"))]
                        if hb:
                            mx = bead_passes(hb[0]["height_mm"])[1]
                            if int(args.get("passes") or 1) > mx:
                                guard = f"안전장치: passes {args.get('passes')} → {mx} (돌출 {hb[0]['height_mm']} mm 에서 더 깎으면 과연삭)"
                                args = {**args, "passes": mx}
                    if name == "request_operator" and args.get("region_id") is None and len(items) == 1:
                        args = {**args, "region_id": int(items[0][0])}     # 이 단계 대상이 하나면 그 영역
                    if name == "scrape_spatter" and "grind_spot" in by_name:   # 안전장치: 남은 게 전부 붙은(fused) 스패터면 긁기 대신 그 좌표마다 grind_spot
                        hs = [d for rid, d in items if d.get("class") == "spatter" and box_hit(args, d.get("bbox"))]
                        xy = [p for d in hs for p in (d.get("remaining_xy") or [])]
                        if hs and xy and all(d.get("fused") and int(d.get("count") or 0) <= int(d.get("fused") or 0) for d in hs):
                            guard = f"안전장치: 남은 스패터 {len(xy)}개가 모두 모재에 붙어 있어 긁기 대신 grind_spot {len(xy)}번"
                            outs = []
                            for x, y in xy:
                                if mounted != "disc_grinder" and "select_tool" in by_name:
                                    rr = json.loads(by_name["select_tool"].invoke({"tool": "disc_grinder"}))
                                    if rr.get("ok"):
                                        mounted, upd["moved"] = "disc_grinder", upd["moved"] or bool(rr.get("changed"))
                                ga = {"cx": x, "cy": y}
                                rg = json.loads(by_name["grind_spot"].invoke(ga))
                                outs.append(rg)
                                if rg.get("ok"):
                                    worked = True
                                    touched.append(ga)
                                if rg.get("moved"):
                                    upd["moved"] = True
                            msgs.append(ToolMessage(json.dumps({"ok": all(o.get("ok") for o in outs), "guard": guard, "grind_spot": len(outs)}, ensure_ascii=False),
                                                    tool_call_id=tc["id"], name=name))
                            continue
                    need = FLOW_JOB_TOOL.get(name)
                    swap = None
                    if need and mounted != need and "select_tool" in by_name:     # 툴 자동 교체 (태블릿 툴 칸 누르기)
                        rr = json.loads(by_name["select_tool"].invoke({"tool": need}))
                        if rr.get("ok"):
                            mounted, upd["moved"] = need, upd["moved"] or bool(rr.get("changed"))
                            swap = f"툴 자동 교체: {rr.get('previous')} → {need}" if rr.get("changed") else None
                    res = by_name[name].invoke(args)
                    if swap or guard:
                        res = json.dumps({**json.loads(res), **({"auto_tool_change": swap} if swap else {}), **({"guard": guard} if guard else {})}, ensure_ascii=False)
                    msgs.append(ToolMessage(res, tool_call_id=tc["id"], name=name))
                    try:
                        r = json.loads(res)
                    except Exception:
                        r = {}
                    if r.get("moved"):
                        upd["moved"] = True
                    if name == "reinspect":
                        absorb(view, r)
                    elif name == "request_operator" and r.get("ok") and args.get("region_id") is not None:
                        rid = str(args["region_id"])
                        view[rid] = {**view.get(rid, {}), "held": True}
                    elif need and r.get("ok"):
                        worked = True
                        touched.append(args)
                left = [u for u in units if not any(box_hit(touch_box(a), u["bbox_mm"]) for a in touched)]
                if worked and not left:          # 이번 단계의 작업 단위를 다 했으면 재검사로
                    break
            tries = dict(state.get("tries") or {})
            skip = list(state.get("skip") or [])
            if touched:
                tries[stage] = tries.get(stage, 0) + 1
                for rid, d in items:               # 영역별 작업 횟수 (grind_spot 은 원 둘레 상자로)
                    if any(box_hit(touch_box(a), d.get("bbox")) for a in touched):
                        view[rid] = {**view[rid], "tries": view[rid].get("tries", 0) + 1}
            elif open_items({"view": view}, stage):
                skip.append(stage)                 # LLM 이 이 단계는 할 일 없다고 판단
            return {"messages": msgs, "view": view, "tries": tries, "skip": skip, "touched": touched, "mounted": mounted, "moved": upd["moved"]}
        return node

    def recheck(state: FlowState):
        msgs, upd, view = [], {}, dict(state.get("view") or {})
        boxes = []
        for a in state.get("touched") or []:
            if "x0" in a:
                b = [a["x0"], a["y0"], a["x1"], a["y1"]]
            else:
                rr = float(a.get("r", 5))
                b = [a["cx"] - rr, a["cy"] - rr, a["cx"] + rr, a["cy"] + rr]
            for rid, d in view.items():        # 작업한 곳이 속한 결함 영역 전체를 다시 찍음
                bb = d.get("bbox")
                if bb and min(b[2], bb[2]) > max(b[0], bb[0]) and min(b[3], bb[3]) > max(b[1], bb[1]) and d.get("class") != "marking" and bb not in boxes:
                    boxes.append(bb)
        hit = [(rid, d) for rid, d in view.items() if d.get("bbox") in boxes]
        for u in units_of(hit):                 # 뭉친 묶음은 한 번에 다시 찍음
            absorb(view, call("reinspect", dict(zip(("x0", "y0", "x1", "y1"), u["bbox_mm"])), msgs, upd))
        return {"messages": msgs, "view": view, "touched": [], "moved": state.get("moved") or upd.get("moved", False)}

    def finish(state: FlowState):
        msgs, upd = [], {}
        view = dict(state.get("view") or {})
        for rid, d in view.items():          # 남은 불합격(과연삭·도달 불가·LLM 이 손 뗀 곳)은 조용히 두지 않고 작업자에게
            if not d.get("pass") and not d.get("held") and d.get("class") != "marking":
                call("request_operator", {"reason": f"공정 끝에 불합격으로 남음 ({d.get('detail') or d.get('class')})", "region_id": int(rid)}, msgs, upd)
                view[rid] = {**d, "held": True}
        if state.get("moved"):
            call("home", {}, msgs, upd)
        held = [r for r, d in view.items() if d.get("held")]
        bad = [r for r, d in view.items() if not d.get("pass") and not d.get("held") and d.get("class") != "marking"]
        txt = "작업 완료." + (f" 작업자에게 넘긴 영역: {held}." if held else "") + (f" 불합격으로 남은 영역: {bad}." if bad else " 남은 결함 없음.")
        return {"messages": msgs + [AIMessage(content=txt)]}

    # ---- 입구: 작업 지시(검출 결과 포함)면 흐름도, 아니면 (정지·상태 질문·잡담) 짧은 대화 ----
    chat_t = llm.bind_tools([by_name[n] for n in ("get_status", "stop", "home") if n in by_name])

    def entry(state: FlowState):
        return {}

    def is_job(state: FlowState):
        first = next((m for m in state["messages"] if isinstance(m, HumanMessage)), None)
        return "작업 지시" if first and "검출 결과" in str(first.content) else "질문·정지"

    def chat(state: FlowState):
        return {"messages": [chat_t.invoke([SystemMessage(WELD_PROMPT)] + state["messages"])]}

    def chat_tools(state: FlowState):
        out = []
        stopped = any(isinstance(m, ToolMessage) and m.name == "stop" for m in state["messages"])
        for tc in state["messages"][-1].tool_calls:
            if tc["name"] == "home" and stopped:   # 안전장치: 정지한 뒤에는 작업자가 다시 지시할 때까지 팔을 움직이지 않음
                res = json.dumps({"ok": False, "error": "방금 정지했어요. 작업자가 다시 지시하기 전에는 팔을 움직이지 않아요 (home 도 안 함)"}, ensure_ascii=False)
            else:
                res = by_name[tc["name"]].invoke(tc.get("args") or {}) if tc["name"] in by_name else json.dumps({"ok": False, "error": f"없는 도구: {tc['name']}"})
            stopped = stopped or tc["name"] == "stop"
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=tc["name"]))
        return {"messages": out}

    g = StateGraph(FlowState)
    g.add_node("입구", entry)
    g.add_node("대화", chat)
    g.add_node("대화_도구", chat_tools)
    g.add_edge(START, "입구")
    g.add_conditional_edges("입구", is_job, {"작업 지시": "환경인식", "질문·정지": "대화"})
    g.add_conditional_edges("대화", tools_condition, {"tools": "대화_도구", END: END})
    g.add_edge("대화_도구", "대화")
    g.add_node("환경인식", perceive)
    order = [("slag", "슬래그"), ("spatter", "스패터"), ("excess_weld", "비드")]
    work_name = {"slag": "슬래그_치핑", "spatter": "스패터_제거", "excess_weld": "비드_연삭"}
    for i, (st, ko) in enumerate(order):
        nxt = order[i + 1][1] + "_판단" if i + 1 < len(order) else "작업완료"
        g.add_node(f"{ko}_판단", decide(st))
        g.add_node(work_name[st], work(st))
        g.add_node(f"{ko}_재검사", recheck)
        g.add_conditional_edges(f"{ko}_판단", route(st, nxt), {"예": work_name[st], "아니오": nxt})
        g.add_edge(work_name[st], f"{ko}_재검사")
        g.add_edge(f"{ko}_재검사", f"{ko}_판단")
    g.add_node("작업완료", finish)
    g.add_edge("환경인식", "슬래그_판단")
    g.add_edge("작업완료", END)
    return g.compile()


flow_or_chat = flow          # 예전 이름 (bench.py --graph 흐름도)


# ==== 내 도구 (llm_check/user_tools.py, 시험할 때 같이 씀) ====
# 내 도구: @tool 을 붙인 함수가 LLM 도구가 됩니다. 첫 인자 arm 으로 기본 도구를 불러 조합하세요.
#   arm.call("select_tool", {"tool": "grinder"}) / arm.call("grind_region", {"x0": .., "y0": .., "x1": .., "y1": ..}) / arm.tool (지금 툴) / arm.world (표면 상태)
# 인자 타입(float/int/str/bool)과 기본값으로 LLM 에 보이는 인자 형식이 정해집니다. 저장하면 도구 목록과 다음 실행에 바로 반영돼요.
# 시뮬레이터: 그래프 실험 → 도구 목록 → 새 도구 만들기 → '예시 넣기' 로 예시를 볼 수 있어요.

@tool("녹 영역 한 번에 처리: 그라인더로 갈고 검사기로 확인한다. 불합격이면 한 번 더 갈고 다시 검사한다.",
      x0="영역 왼쪽 mm", y0="영역 위쪽 mm", x1="영역 오른쪽 mm", y1="영역 아래쪽 mm")
def derust_and_check(arm, x0: float, y0: float, x1: float, y1: float):
    box = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
    for n in range(2):
        arm.call("select_tool", {"tool": "grinder"})
        g = arm.call("grind_region", {**box, "passes": 2})
        if not g.get("ok"):
            return g
        arm.call("select_tool", {"tool": "inspector"})
        r = arm.call("inspect_region", {**box, "check": "rust"})
        if r.get("pass"):
            return {"ok": True, "verdict": r.get("verdict"), "detail": r.get("detail"), "rounds": n + 1}
    return {"ok": True, "verdict": r.get("verdict"), "detail": r.get("detail"), "rounds": 2, "note": "두 번 갈아도 불합격"}
