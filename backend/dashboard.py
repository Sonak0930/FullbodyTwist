"""관제 대시보드 (Streamlit). 실행: streamlit run dashboard.py

DB 를 직접 읽지 않고 FastAPI 만 부른다. 그래서 백엔드 내부가 바뀌어도 이 화면은 그대로다.
쓰는 건 관리자 답(POST /reviews/{id}) 하나뿐.
"""
from datetime import date

import pandas as pd
import requests
import streamlit as st

st.set_page_config(page_title="표면처리 로봇 관제", layout="wide")
API = st.sidebar.text_input("백엔드 주소", "http://localhost:8000")
JOINTS = ["J1 베이스", "J2 어깨", "J3 팔꿈치", "J4 손목", "J5 회전"]
# 단계 ID → 화면 이름 (1·2·3·5·6 은 슈퍼바이저 단계, 나머지는 가짜 세계가 흐름도 범위를 채우려고 쓰는 이름)
STAGE_NAMES = {"1_slag": "슬래그", "2_spatter": "스패터", "3_bead": "비드", "4_edge": "모서리",
               "5_primer_rust": "녹·도막 손상", "6_blast": "블라스팅", "7_dust": "분진", "8_salt": "유분·염분",
               "9_primer": "1차도장"}


def get(path: str, **params):
    try:
        r = requests.get(API + path, params={k: v for k, v in params.items() if v is not None}, timeout=3)
        r.raise_for_status()
        return r.json()
    except Exception as e:
        st.error(f"백엔드 응답 없음 ({path}): {e}")
        return None


def post(path: str, body: dict):
    try:
        r = requests.post(API + path, json=body, timeout=3)
        if r.status_code == 409:
            st.warning("이미 답한 요청이에요.")
            return None
        r.raise_for_status()
        return r.json()
    except Exception as e:
        st.error(f"보내기 실패 ({path}): {e}")
        return None


st.title("표면처리 로봇 관제")


# ------------------------------------------------------------ 1. 현재 상태 (2초마다 새로고침)
@st.fragment(run_every=2)
def status_card():
    s = get("/status")
    if not s:
        return
    run, step, robot = s["run"], s["current_step"], s["robot"] or {}
    prog = s.get("progress") or {}
    env = s.get("env")
    link = {"connected": "🟢 연결", "offline": "🔴 끊김", "no_data": "⚪ 데이터 없음"}
    src = " (가짜 세계)" if s["robot_source"] == "fake" else ""
    c = st.columns(6)
    c[0].metric("연결", link.get(s["link_status"], s["link_status"]) + src)
    c[1].metric("작업", f"{run['run_id']}번 ({run.get('cell_id') or '-'}) {run['result']}" if run else "대기")
    c[2].metric("진행률", f"{prog['progress_pct']:.0f}%" if prog.get("progress_pct") is not None else "-")
    c[3].metric("지금 단계", f"{step['node']} {STAGE_NAMES.get(step.get('stage'), '')}" if step else "-")
    c[4].metric("추종 오차", f"{robot['track_err_mm']} mm" if robot.get("track_err_mm") is not None else "-")
    c[5].metric("환경", ("🟢 " if env["ok"] else "🔴 ") + f"{env['humidity']:g}% · {env['temp_c']:g}℃" if env else "-")
    if run and run["result"] == "확인대기":
        st.warning("관리자 확인을 기다리는 중이에요. 아래 '확인 필요'에서 답해 주세요.")
    if run and run["result"] == "환경대기" and env:   # 작업 환경 불가 → 눈에 띄게 빨간 경고
        st.error("⚠ 작업 환경 불가 (환경대기): " + " / ".join(env.get("reasons") or [])
                 + f"  ·  기온 {env['temp_c']:g}℃, 습도 {env['humidity']:g}%, 이슬점 {env['dew_point']:g}℃"
                 + (f", 표면 {env['surface_temp_c']:g}℃" if env.get("surface_temp_c") is not None else ""))
    if prog.get("progress_pct") is not None:
        st.progress(min(prog["progress_pct"], 100) / 100)
    if step:
        st.caption(f"{step.get('reason') or ''}")
    if prog.get("stages"):    # 이 칸의 단계별 작업량 비중과 끝낸 양 (작업량에 따라 칸마다 다름)
        df = pd.DataFrame(prog["stages"])
        df["stage"] = df["stage"].map(lambda x: STAGE_NAMES.get(x, x))
        st.dataframe(df.rename(columns={
            "stage": "단계", "share_pct": "비중(%)", "planned_sec": "예상(초)", "done_sec": "완료(초)",
            "attempts": "회차"}), hide_index=True)


st.subheader("현재 상태")
status_card()


# ------------------------------------------------------------ 1-2. 확인 필요 (관리자 답, 3초마다 새로고침)
@st.fragment(run_every=3)
def review_card():
    rv = get("/reviews", status="pending")
    if not rv or not rv["items"]:
        st.caption("확인할 요청이 없어요.")
        return
    who = st.text_input("답하는 사람", key="review_who")
    for r in rv["items"]:
        st.warning(f"{r['review_id']}번 · {r['cell_id'] or '-'} · {STAGE_NAMES.get(r['stage'], r['stage'])} · "
                   f"{r['attempt']}회 작업 · 처음 {r['found_count']} → 남음 {r['left_count']} "
                   f"({r['left_pct']}% > 기준 {r['pass_pct']}%)\n\n{r['reason']}")
        note = st.text_input("메모", key=f"note_{r['review_id']}")
        b = st.columns(3)
        for col, (ans, label) in zip(b, (("retry", "재작업"), ("accept", "통과 처리"), ("abort", "이 칸 중단"))):
            if col.button(label, key=f"{ans}_{r['review_id']}"):
                if post(f"/reviews/{r['review_id']}", {"answer": ans, "answered_by": who or None,
                                                        "note": note or None}):
                    st.success(f"{r['review_id']}번에 '{label}' 답을 보냈어요.")


st.subheader("확인 필요")
review_card()

# ------------------------------------------------------------ 2. 진행률
st.subheader("진행률")
day = st.date_input("날짜", date.today()).isoformat()
p = get("/progress", date=day)
if p:
    sm = p["summary"]
    c = st.columns(4)
    c[0].metric("작업 수", sm["runs"])
    c[1].metric("완료", sm["finished"])
    c[2].metric("통과", sm["passed"])
    c[3].metric("통과율", f"{sm['pass_rate'] * 100:.0f}%" if sm["pass_rate"] is not None else "-")
    if p["runs"]:
        df = pd.DataFrame(p["runs"]).set_index("run_id")
        st.caption("작업(칸)별 진행률 (%) = 끝낸 작업량 ÷ 전체 작업량 (예상 작업 시간 기준, 재작업 시 전체 증가)")
        st.bar_chart(df["progress_pct"].rename("진행률(%)"))
        st.bar_chart(df[["stages_total", "stages_passed", "rework_count"]].rename(
            columns={"stages_total": "단계 수", "stages_passed": "합격 단계", "rework_count": "재작업"}),
            stack=False)

# ------------------------------------------------------------ 3. 검사 결과 (필터)
st.subheader("검사 결과")
f1, f2 = st.columns(2)
stage = f1.selectbox("단계", ["전체"] + [k for k in STAGE_NAMES if k != "9_primer"],
                     format_func=lambda k: STAGE_NAMES.get(k, k))
passed = f2.selectbox("합격 여부", ["전체", "합격", "불합격"])
res = get("/results", date=day, stage=None if stage == "전체" else stage,
          passed=None if passed == "전체" else (passed == "합격"))
if res and res["items"]:
    df = pd.DataFrame(res["items"])
    df["stage"] = df["stage"].map(lambda x: STAGE_NAMES.get(x, x))
    by = df.groupby("stage")["passed"].mean().mul(100).rename("합격률(%)")
    st.bar_chart(by)
    st.caption("합격 = 남은 비율 ≤ 기준(%) 또는 남은 결함 0")
    st.dataframe(df[["t", "run_id", "cell_id", "stage", "attempt", "defect_type", "found_count", "left_count",
                     "left_pct", "pass_pct", "passed"]], width="stretch", hide_index=True)
else:
    st.info("조건에 맞는 검사 결과가 없어요.")

# ------------------------------------------------------------ 4. 모터 상태 (작업 선택)
st.subheader("모터 상태")
runs = [r["run_id"] for r in (p or {}).get("runs", [])]
if runs:
    rid = st.selectbox("작업 번호", runs, index=len(runs) - 1)
    h = get("/robot/history", run_id=rid, mode="actual", include_motor=True)
    if h and h["frames"]:
        fr = pd.DataFrame(h["frames"])
        fr["t"] = pd.to_datetime(fr["t"])
        fr = fr.set_index("t")
        temp = pd.DataFrame(fr["temp"].tolist(), index=fr.index, columns=JOINTS)
        load = pd.DataFrame(fr["load"].tolist(), index=fr.index, columns=JOINTS)
        c = st.columns(2)
        c[0].caption("관절별 온도 (℃)")
        c[0].line_chart(temp)
        c[1].caption("관절별 부하 (%)")
        c[1].line_chart(load)
        st.caption("추종 오차 (mm): 제어 코드 목표 vs 실제 위치")
        st.line_chart(fr["track_err_mm"])
else:
    st.info("이 날짜에 작업 기록이 없어요.")