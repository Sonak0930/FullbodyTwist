"""ONBI 워크쓰루 백업 PPT 만들기: python build_pptx.py  →  ONBI_walkthrough_backup.pptx

index.html 과 같은 13장, 같은 media/ 폴더의 사진·영상을 쓴다. 영상은 PPT 안에 넣는다
(media/09_real_so101_arm.mp4 가 아직 없으면 그 자리는 안내 상자로 남는다. 넣은 뒤 다시 실행).
필요: pip install python-pptx pillow
"""
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu, Inches, Pt

HERE = Path(__file__).resolve().parent
M = HERE / "media"
OUT = HERE / "ONBI_walkthrough_backup.pptx"
FONT = "Malgun Gothic"
BG, PANEL, LINE = RGBColor(0x0B, 0x12, 0x20), RGBColor(0x11, 0x1A, 0x2C), RGBColor(0x22, 0x31, 0x4D)
INK, MUT, ACC = RGBColor(0xE6, 0xED, 0xF7), RGBColor(0x8E, 0xA0, 0xBD), RGBColor(0x38, 0xBD, 0xF8)
OK, WARN, BAD = RGBColor(0x22, 0xC5, 0x5E), RGBColor(0xF5, 0x9E, 0x0B), RGBColor(0xEF, 0x44, 0x44)

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
BLANK = prs.slide_layouts[6]
TOTAL = 13


def new(kicker, title, notes, n):
    s = prs.slides.add_slide(BLANK)
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = BG
    if kicker:
        text(s, kicker, 0.65, 0.4, 12, 0.35, 13, ACC, bold=True)
    if title:
        text(s, title, 0.65, 0.72, 12.2, 0.8, 30 if len(title) <= 30 else 25, INK, bold=True)
    if n > 1:
        text(s, "ONBI 워크쓰루 · 팀 온몸비틀기", 0.65, 7.08, 6, 0.3, 10, MUT)
        text(s, f"{n} / {TOTAL}", 11.6, 7.08, 1.1, 0.3, 10, MUT, right=True)
    s.notes_slide.notes_text_frame.text = notes
    return s


def text(s, t, x, y, w, h, size, color=INK, bold=False, right=False):
    tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    for k, line in enumerate(t.split("\n")):
        p = tf.paragraphs[0] if k == 0 else tf.add_paragraph()
        r = p.add_run()
        r.text = line
        f = r.font
        f.size, f.bold, f.name = Pt(size), bold, FONT
        f.color.rgb = color
        if right:
            p.alignment = 3
    return tb


def card(s, x, y, w, h, head, lines, size=14, head_color=ACC, border=LINE):
    b = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    b.adjustments[0] = 0.06
    b.fill.solid()
    b.fill.fore_color.rgb = PANEL
    b.line.color.rgb = border
    tf = b.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(0.15)
    tf.vertical_anchor = 1  # 위쪽
    first = True
    if head:
        r = tf.paragraphs[0].add_run()
        r.text = head
        r.font.size, r.font.bold, r.font.name = Pt(size + 2), True, FONT
        r.font.color.rgb = head_color
        tf.paragraphs[0].alignment = 1  # 왼쪽
        first = False
    for line in lines:
        p = tf.paragraphs[0] if first else tf.add_paragraph()
        first = False
        r = p.add_run()
        r.text = ("• " if not line.startswith("§") else "") + line.lstrip("§")
        r.font.size, r.font.name = Pt(size), FONT
        r.font.color.rgb = INK
        p.alignment = 1
        p.space_before = Pt(3)
    return b


def pic(s, name, x, y, w, h, label=None, white=False):
    """상자 (x,y,w,h) 안에 비율 유지로 맞춰 넣는다."""
    frame = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    frame.fill.solid()
    frame.fill.fore_color.rgb = RGBColor(255, 255, 255) if white else RGBColor(0, 0, 0)
    frame.line.color.rgb = LINE
    iw, ih = Image.open(M / name).size
    k = min(w / iw, h / ih)
    pw, ph = iw * k, ih * k
    s.shapes.add_picture(str(M / name), Inches(x + (w - pw) / 2), Inches(y + (h - ph) / 2), Inches(pw), Inches(ph))
    if label:
        tag(s, label, x, y)


def tag(s, label, x, y):
    wide = sum(0.165 if ord(c) > 0x2000 else 0.09 for c in label) + 0.25
    t = text(s, label, x + 0.1, y + 0.08, wide, 0.3, 11, INK)
    t.fill.solid()
    t.fill.fore_color.rgb = RGBColor(5, 8, 15)
    t.text_frame.auto_size = 1


def video(s, name, poster, x, y, w, h, label, missing_msg):
    path = M / name
    if path.exists():
        s.shapes.add_movie(str(path), Inches(x), Inches(y), Inches(w), Inches(h),
                           poster_frame_image=str(M / poster) if poster else None, mime_type="video/mp4")
    else:
        b = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        b.fill.solid()
        b.fill.fore_color.rgb = PANEL
        b.line.color.rgb = LINE
        b.line.dash_style = 4
        b.text_frame.text = missing_msg
        for p in b.text_frame.paragraphs:
            p.alignment = 2
            for r in p.runs:
                r.font.size, r.font.name = Pt(16), FONT
                r.font.color.rgb = MUT
    tag(s, label, x, y)


def table(s, rows, x, y, w, col_w, size=13, row_h=0.36):
    t = s.shapes.add_table(len(rows), len(rows[0]), Inches(x), Inches(y), Inches(w), Inches(row_h * len(rows))).table
    for j, cw in enumerate(col_w):
        t.columns[j].width = Inches(cw)
    for i, row in enumerate(rows):
        for j, val in enumerate(row):
            c = t.cell(i, j)
            c.fill.solid()
            c.fill.fore_color.rgb = PANEL if i else LINE
            c.text = val
            for p in c.text_frame.paragraphs:
                for r in p.runs:
                    r.font.size, r.font.name = Pt(size), FONT
                    r.font.bold = i == 0
                    r.font.color.rgb = MUT if i == 0 else INK


# 1 표지 ---------------------------------------------------------------
s = new(None, None, "ONBI는 선박 보호도장 공정(표면처리 → 청소 → 도장 → 검사)을 로봇에게 나눠 시키고 결과를 확인하는 관제 시스템입니다. "
        "오늘은 작업자가 화면을 켜서 칸 하나를 끝낼 때까지의 순서대로 보여 드립니다.", 1)
s.shapes.add_picture(str(M / "01_cover_yard.jpg"), 0, 0, prs.slide_width, prs.slide_height)
shade = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
shade.fill.solid()
shade.fill.fore_color.rgb = RGBColor(0, 0, 0)
shade.fill.transparency = 0.45  # 일부 뷰어는 무시함
from pptx.oxml.ns import qn  # noqa: E402
sf = shade.fill._xPr.find(qn("a:solidFill"))
clr = sf[0]
a = clr.makeelement(qn("a:alpha"), {"val": "58000"})
clr.append(a)
shade.line.fill.background()
text(s, "● ONBI", 0.65, 4.2, 6, 0.4, 18, ACC, bold=True)
text(s, "선박 표면처리·도장\nAI 오케스트레이션 시스템 워크쓰루", 0.65, 4.6, 12, 1.5, 38, INK, bold=True)
text(s, "작업자가 ONBI를 켜고 선체 한 칸을 처리하는 순서를 따라갑니다", 0.65, 6.15, 12, 0.4, 16, MUT)
text(s, "팀 온몸비틀기 · 김민규 · 박재홍 · 배성우 · 차재민", 0.65, 6.6, 12, 0.4, 15, INK)

# 2 요약 ---------------------------------------------------------------
s = new("OVERVIEW", "ONBI는 보고, 판단하고, 움직이고, 검사합니다",
        "네 동사로 시스템을 요약하고, 아래 9단계가 오늘 발표의 순서입니다.", 2)
for k, (h, b) in enumerate([("보고", "카메라·검사 장비로 칸의 표면 상태와 결함을 찾습니다"),
                            ("판단하고", "슈퍼바이저가 공정 순서, 공구, 경로를 정하고 환경 조건을 확인합니다"),
                            ("움직이고", "레일 로봇이 칸으로 가고, 팔이 공구로 경로를 따라 작업합니다"),
                            ("검사합니다", "도막 두께와 결함을 재고, 불합격이면 다시 합니다. 모든 기록은 DB에 남습니다")]):
    card(s, 0.65 + k * 3.05, 1.6, 2.9, 1.35, h, ["§" + b], 13)
text(s, "오늘 따라갈 순서:  1 접속 · 2 칸 고르기 · 3 레일 로봇 · 4 표면 보기 · 5 계획 · 6 실행(시뮬레이터 + 실물) · 7 검사·재작업 · 8 기록(DB) · 9 모니터링·Q&A",
     0.65, 3.1, 12, 0.6, 14, ACC)
pic(s, "02_system_concept.png", 0.65, 3.8, 12.0, 3.1, white=True)

# 3 배경 ---------------------------------------------------------------
s = new("WHY", "보호도장은 네 단계이고, 단계 사이를 지휘하는 일이 비어 있습니다",
        "배경은 본 발표에서 자세히 다루므로 한 장으로 줄였습니다. 핵심은 공정 전체를 지휘하는 두뇌가 없다는 점입니다.", 3)
pic(s, "03_protective_coating_flow.png", 0.65, 1.6, 12.0, 3.0)
card(s, 0.65, 4.85, 5.9, 1.9, None, ["블라스팅·도장 같은 단일 작업 로봇은 이미 있습니다",
                                     "무엇을 먼저 할지, 환경이 맞는지, 다시 해야 하는지는 아직 사람이 판단합니다"], 15)
card(s, 6.75, 4.85, 5.9, 1.9, None, ["ONBI는 이 판단과 순서를 맡는 관제 쪽을 만듭니다",
                                     "대상은 세 시나리오 중 선체 외판부터 진행합니다"], 15)

# 4 STEP 1 ------------------------------------------------------------
s = new("STEP 1 · 접속", "한 화면에 네 개의 탭과 태블릿 화면이 있습니다",
        "왼쪽 메뉴의 네 탭이 오늘 순서의 뼈대입니다. 오른쪽 패널(현재 칸, 작업 시작, 비상정지, 공정 흐름)은 탭을 바꿔도 그대로 있습니다. "
        "태블릿 화면은 실제 SO-101 팔이 펜으로 그리는 화면입니다.", 4)
pic(s, "04_screen_sim_tab.jpg", 0.65, 1.6, 7.4, 4.9, "모사 실험 탭")
table(s, [["탭", "하는 일"], ["3D 관제", "조선소·선체·레일 로봇 (VESSEL LOCATOR)"],
          ["모사 실험", "칸 하나를 태블릿 위에 옮겨 SO-101 팔로 작업"],
          ["관제·로그", "진행률, 공정 흐름, 검사 결과, 작업 로그"], ["QA 리포트", "기록을 근거로 질의응답·보고서"]],
      8.25, 1.6, 4.4, [1.2, 3.2], 12)
pic(s, "04_screen_tablet.jpg", 8.25, 4.05, 4.4, 2.45, "태블릿 화면")
text(s, "오른쪽 패널은 어느 탭에서나 같습니다: 작업 칸, 작업 시작 / 비상정지, 공정 흐름", 0.65, 6.6, 12, 0.35, 12, MUT)

# 5 STEP 2 ------------------------------------------------------------
s = new("STEP 2 · 선박과 작업 칸 고르기", "LNG 운반선 외판을 작업 단위로 나눕니다",
        "3D 화면에서 칸을 누르면 그 칸의 ¼ 단위 하나가 골라지고, 오른쪽 패널 지도에도 같은 이름이 뜹니다. 선저 칸은 이번 경로에서 뺐습니다.", 5)
pic(s, "06_rail_station_path_3d.jpg", 0.65, 1.6, 7.4, 5.3, "3D 관제: 칸 격자, 지금 단위(주황), 다음 경로(번호)")
card(s, 8.25, 1.6, 4.4, 1.75, "칸과 작업 단위", ["칸 = 약 2.97 × 2.1 m, 한 현측 82열 × 16줄", "작업 단위 = 칸의 ¼, 1.49 × 1.05 m",
                                               "태블릿 300 × 200 mm 경로 × 5 = 작업 단위 한 개"], 12)
card(s, 8.25, 3.5, 4.4, 1.6, "이름 규칙  P-U050-07", ["§현측(P/S) · 단위 열 000~163 (선미 → 선수) · 단위 줄 00~31 (갑판 → 선저)"], 12)
pic(s, "05_hull_cell_select.png", 8.25, 5.25, 4.4, 1.65, "오른쪽 패널 칸 지도")

# 6 STEP 3 ------------------------------------------------------------
s = new("STEP 3 · 레일 로봇 (VESSEL LOCATOR)", "도크 바닥 레일 위에서 칸을 찾아갑니다",
        "로봇 몸체는 바닥 레일 위 탑 형태로 정했습니다. 1.6 m 단일 마스트가 허용 오차를 넘어 2.4 m로 보강했습니다. "
        "스테이션 = 칸 4열(약 12 m) 묶음, 한 현측 21개. 스테이션 안에서는 단위 열마다 세로 지그재그로 움직입니다.", 6)
video(s, "06_rail_robot_video.mp4", "06_rail_robot.jpg", 0.65, 1.6, 7.4, 4.16, "레일 로봇 주행 영상", "")
pic(s, "06_rail_robot.jpg", 8.25, 1.6, 4.4, 2.48, "스테이션 S7/21")
card(s, 8.25, 4.25, 4.4, 2.6, None, ["레일 대차: 선체를 따라 선미 → 선수로 이동", "2.4 m 보강 마스트 + 랙·피니언 승강 대차",
                                     "붐 끝 작업 헤드: SO-101 팔과 카메라", "대차 양옆에 공구 T1~T8과 검사 장비 매거진"], 13)

# 7 STEP 4 ------------------------------------------------------------
s = new("STEP 4 · 표면 보기", "칸 사진에서 결함과 오염을 찾습니다",
        "실제 선체 사진은 구하기 어렵고 라벨도 없어서, 칸 단위로 렌더한 사진을 데이터로 씁니다.", 7)
pic(s, "07_dataset_4states.jpg", 0.65, 1.6, 7.4, 5.3, "같은 칸의 4가지 상태 (시뮬레이터 렌더)")
card(s, 8.25, 1.6, 4.4, 1.5, "찾는 것", ["슬래그, 스패터, 용접 비드, 모서리", "프라이머 손상·녹, 유분·염분, 분진"], 13)
card(s, 8.25, 3.25, 4.4, 3.0, "데이터는 시뮬레이터에서", ["학습 사진은 시뮬레이터 렌더로만 만듭니다",
                                                     "칸 하나를 작업 전 → 표면처리 후 → 청소 후 → 도장 후 4가지 상태로 찍습니다",
                                                     "오염 정보는 사진 색 채널에 함께 담아 화면 전체가 같은 값을 씁니다"], 13)

# 8 STEP 5 ------------------------------------------------------------
s = new("STEP 5 · 계획", "공구, 순서, 경로를 정하고 환경이 맞을 때만 진행합니다",
        "공정 흐름은 16단계이고 BE와 D0는 환경만 확인하는 게이트입니다. 넓은 공정은 스테이션 전체에 한 번씩, 국부 작업은 결함 칸만. "
        "환경이 안 맞을 때의 자동 재계획은 아직 설계 단계입니다.", 8)
table(s, [["공정", "단계", "공구"],
          ["① 표면처리", "B1 슬래그 · B2 스패터 · B3 비드 · B4 모서리 · B5 녹", "T2 니들 · T3 그라인더 · T4 와이어"],
          ["", "BE 블라스팅 환경 확인 → B6 블라스팅 → Q1 청정도·조도", "T5 블라스트"],
          ["② 청소", "C1 분진 · C2 유분·염분", "T6 진공·에어 · T1 와이퍼"],
          ["③ 도장", "D0 도장 환경 확인 → D1 층별 도장", "T7 롤러 · T8 스프레이"],
          ["④ 검사", "E1 표면 · E2 도막 두께 · E3 결함 · E4 판정", "검사 장비"]],
      0.65, 1.6, 7.6, [1.3, 3.9, 2.4], 12, 0.5)
card(s, 0.65, 5.2, 7.6, 1.6, "환경 게이트 (PSPC)", ["§습도 85% 이하, 강판 온도가 이슬점 + 3℃ 이상일 때만 블라스팅·도장. 기상청 거제 날씨 데이터로 시뮬레이션합니다."], 13)
pic(s, "08_path_plan.png", 8.45, 1.6, 4.2, 4.7, "스테이션 묶음과 작업 순서", white=True)
text(s, "환경이 안 맞으면 다음 스테이션 표면처리를 먼저 하는 재계획 [계획]", 8.45, 6.4, 4.2, 0.5, 11, WARN)

# 9 STEP 6 ------------------------------------------------------------
s = new("STEP 6 · 실행 — 시뮬레이터와 실물", "같은 경로를 시뮬레이터 팔과 실제 SO-101이 그립니다",
        "실물 오차는 ① 캘리브레이션(3점 정합, 높이 격자, 펜 방향) ② 실물 A/B 실험으로 조건 결정 ③ 잔차 신경망(residual_p20, 표본 21,553개) 학습으로 줄였습니다. "
        "남은 문제: 공구 버튼 칸이 눌리지 않음, 먼 구석 계획 거부, 대시보드 시작 버튼이 아직 실물 팔을 부르지 않음.", 9)
pic(s, "09_exec_cell.jpg", 0.65, 1.6, 5.9, 3.4, "시뮬레이터: EXECUTION CELL")
video(s, "09_real_so101_arm.mp4", None, 6.75, 1.6, 5.9, 3.4, "실물: SO-101 + 태블릿",
      "실제 SO-101 팔 영상 (1분)\nmedia/09_real_so101_arm.mp4 를 넣고 build_pptx.py 를 다시 실행")
for k, (big, small) in enumerate([("2.93 → 0.83 mm", "지그재그 작업(W01) 평균 오차, 보정 전 → 최종"),
                                  ("1.23 → 0.82 mm", "무작위 도형 A/B, 보정 없음 → 최종 모델"),
                                  ("99~100%", "선이 끊기지 않은 비율 (누름 1.0 → 2.0 mm)")]):
    b = card(s, 0.65 + k * 2.75, 5.2, 2.6, 1.6, None, [], 12)
    text(s, big, 0.75 + k * 2.75, 5.3, 2.45, 0.6, 19, OK, bold=True)
    text(s, small, 0.75 + k * 2.75, 5.95, 2.45, 0.8, 11, MUT)
pic(s, "09_s2r_w01_before_after.png", 8.95, 5.2, 3.7, 1.6, white=True)

# 10 STEP 7 -----------------------------------------------------------
s = new("STEP 7 · 검사와 재작업", "숫자로 검사하고, 불합격이면 다시 합니다",
        "결함 위에 도장해도 그대로 보이도록 두었고, 검사 단계에서 잡아냅니다. 관리자 답은 DB에 저장되며, 슈퍼바이저가 읽어 반영하는 부분은 다음 단계 작업입니다.", 10)
pic(s, "10_dft_look_vs_map.jpg", 0.65, 1.6, 4.0, 5.2, "보이는 도장 vs DFT 지도")
pic(s, "10_dft_map.jpg", 4.8, 1.6, 4.0, 5.2, "칸 위 DFT 지도")
card(s, 9.0, 1.6, 3.65, 1.7, "검사", ["E1 표면 → E2 도막 두께 → E3 결함 → E4 판정", "빨강 미달 · 초록 규격 · 보라 초과"], 12)
card(s, 9.0, 3.45, 3.65, 1.8, "재작업", ["불합격이면 해당 부분만 다시 작업하고 재검사", "반복 불합격이면 관리자에게 확인 요청 (알림함)"], 12)
card(s, 9.0, 5.4, 3.65, 1.4, "비상정지", ["§버튼 또는 ESC: 모든 관절·펌프·공구 즉시 정지"], 12, BAD, BAD)

# 11 STEP 8 DB --------------------------------------------------------
s = new("STEP 8 · 기록 (DB)", "모든 작업은 한 DB에 쌓이고, 모든 화면이 같은 DB를 봅니다",
        "화면 세 개(관제, 알림함, Q&A·리포트)는 FastAPI에 물어보기 때문에 어느 화면에서도 같은 숫자가 나옵니다. "
        "DB가 값을 검사하는 이유는 어떤 경로로 들어와도 잘못된 값이 저장되지 않게 하기 위해서입니다. 한계: JSON 칸 안의 값은 모양까지만 검사합니다.", 11)
pic(s, "11_backend_db_flow.png", 0.65, 1.6, 6.6, 2.9, white=True)
card(s, 0.65, 4.7, 6.6, 2.1, "잘못된 값은 DB가 직접 막습니다",
     ["§7개 테이블에 CHECK 제약 67개. 규칙 6가지: 음수 불가, 범위, 허용 목록, 예/아니오, 형식, 앞뒤 일관성. 어기면 저장 거부, 서버는 422 오류."], 13)
table(s, [["테이블 (SQLite)", "담는 것"], ["runs", "작업 1건 = 칸 하나의 공정 전체"], ["steps", "단계별 판단·작업 기록"],
          ["inspections", "검사 결과 (회차, 결함 수, 합격)"], ["env_readings", "온도·습도·이슬점, 작업 가능 여부"],
          ["reviews", "관리자 확인 요청과 답"], ["robot_states", "로봇 관절 상태 (모터 5개)"], ["images", "작업 사진"]],
      7.45, 1.6, 5.2, [1.7, 3.5], 12, 0.4)
text(s, "수집 입구는 POST /ingest/{kind} 하나. 모든 표는 run_id로 이어지고(run > stage > attempt > step), 단계마다 달라지는 값은 JSON 한 칸에 담습니다.",
     7.45, 5.0, 5.2, 1.5, 12, MUT)

# 12 STEP 9 -----------------------------------------------------------
s = new("STEP 9 · 모니터링과 Q&A·보고서", "같은 기록으로 진행을 보고, 질문에 답합니다",
        "관제 화면의 각 요소는 백엔드 값과 1:1로 이어져 있습니다. Q&A는 로컬 Ollama로 바꿨고 설정에서 Gemini로 되돌릴 수 있습니다. "
        "알림함에서는 확인 요청에 재작업·통과·중단·질문하기로 답합니다.", 12)
pic(s, "12_monitoring.jpg", 0.65, 1.6, 5.9, 4.4, "관제·로그")
pic(s, "12_qa_report.jpg", 6.75, 1.6, 5.9, 4.4, "QA 리포트")
text(s, "전체 진행률은 단계 개수가 아니라 소요시간 기준 · 시간순 로그는 steps + inspections · 확인 요청 뱃지는 reviews", 0.65, 6.1, 5.9, 0.8, 12, MUT)
text(s, "로컬 LLM(Ollama qwen3:8b)이 DB 기록만 근거로 답함 · 요청 값이 DB와 다르면 서버가 비교해 ⚠ 안내 · 날짜·작업별 보고서", 6.75, 6.1, 5.9, 0.8, 12, MUT)

# 13 정리 -------------------------------------------------------------
s = new("SUMMARY", "지금 된 것과 다음에 할 것",
        "강화학습, VLA·월드 모델 같은 방향은 정해진 경로를 실물에서 정확히 그리는 기반을 먼저 만든 뒤 검토할 단계입니다.", 13)
card(s, 0.65, 1.6, 5.9, 5.2, "지금 된 것", ["LNG 운반선 외판 칸·작업 단위, 레일 로봇 스테이션 경로", "16단계 공정 흐름과 환경 게이트, 공구 T1~T8",
                                         "시뮬레이터 팔과 실물 SO-101이 같은 경로 (실물 오차 0.8 mm)",
                                         "SQLite 7개 테이블 + CHECK 제약 67개, 관제·알림함·Q&A가 같은 DB 사용"], 17, OK)
card(s, 6.75, 1.6, 5.9, 5.2, "다음에 할 것", ["대시보드 작업 시작 → 실물 팔 실행 연결 (슈퍼바이저 실물 제어 노드 시험)",
                                           "관리자 답(재작업·통과·중단)을 슈퍼바이저가 읽어 반영", "환경이 안 맞을 때 스테이션 순서 재계획",
                                           "실물: 공구 버튼 칸 누르기, 먼 구석 도달, 접근 길이 줄인 뒤 재학습"], 17, WARN)

assert len(prs.slides) == TOTAL
prs.save(OUT)
print("저장:", OUT)
