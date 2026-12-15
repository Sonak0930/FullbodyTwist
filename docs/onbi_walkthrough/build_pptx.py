"""ONBI Walkthrough 백업 PPT 만들기: python build_pptx.py  →  ONBI_walkthrough_backup.pptx

index.html 과 같은 순서 (HTML 4장 STEP 1의 탭 5개는 PPT에서 5장으로 펼쳐 모두 17장), 같은 media/ 폴더의 사진·영상을 쓴다. 영상은 PPT 안에 넣는다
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
TOTAL = 16  # index.html 13장. 단 4장(STEP 1)은 HTML에서 탭 5개 → PPT에서는 탭마다 한 장 (4~8장)


def new(kicker, title, notes, n):
    s = prs.slides.add_slide(BLANK)
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = BG
    if kicker:
        text(s, kicker, 0.65, 0.4, 12, 0.35, 13, ACC, bold=True)
    if title:
        text(s, title, 0.65, 0.72, 12.2, 0.8, 30 if len(title) <= 30 else 25, INK, bold=True)
    n = len(prs.slides)  # 쪽 번호는 실제 순서로 센다 (STEP 1 탭 장이 끼어도 뒤 번호가 맞게)
    if n > 1:
        text(s, "ONBI Walkthrough · 팀 온몸비틀기", 0.65, 7.08, 6, 0.3, 10, MUT)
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
if (M / "01_cover_cinematic.mp4").exists():
    s.shapes.add_movie(str(M / "01_cover_cinematic.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                       poster_frame_image=str(M / "01_cover_poster.jpg"), mime_type="video/mp4")
else:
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
text(s, "선박 표면처리·도장\nAI 오케스트레이션 시스템 Walkthrough", 0.65, 4.6, 12, 1.5, 38, INK, bold=True)
text(s, "팀 온몸비틀기 · 김민규 · 박재홍 · 배성우 · 차재민", 0.65, 6.6, 12, 0.4, 15, INK)

# 2 요약 ---------------------------------------------------------------
s = new(None, None, "사람이 보고·판단·움직이고·검사하는 모습 → '이걸 ONBI가 대신합니다' → 같은 네 동작의 실제 시뮬레이터 화면으로 넘어가는 15초 영상입니다. 아래 9단계가 오늘 발표 순서입니다.", 2)
s.shapes.add_movie(str(M / "02_overview_human_to_onbi.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                   poster_frame_image=str(M / "02_overview_final.jpg"), mime_type="video/mp4")

# 3 배경 ---------------------------------------------------------------
s = new("WHY", "보호도장은 네 단계이고, 단계 사이를 지휘하는 일이 비어 있습니다",
        "배경은 본 발표에서 자세히 다루므로 한 장으로 줄였습니다. 핵심은 공정 전체를 지휘하는 두뇌가 없다는 점입니다.", 3)
pic(s, "03_protective_coating_flow.png", 0.65, 1.6, 12.0, 3.0)
card(s, 0.65, 4.85, 5.9, 1.9, None, ["블라스팅·도장 같은 단일 작업 로봇은 이미 있습니다",
                                     "무엇을 먼저 할지, 환경이 맞는지, 다시 해야 하는지는 아직 사람이 판단합니다"], 15)
card(s, 6.75, 4.85, 5.9, 1.9, None, ["ONBI는 이 판단과 순서를 맡는 관제 쪽을 만듭니다",
                                     "대상은 세 시나리오 중 선체 외판부터 진행합니다"], 15)

# 4 STEP 1 (HTML 4장의 탭 5개 → 탭마다 한 장) ------------------------------
STEP1_TABS = [
    ("3D 관제", "VESSEL LOCATOR", "04_tab_3d.jpg",
     ["조선소 도크, LNG 운반선, 바닥 레일 위 레일 로봇을 3D로 봅니다",
      "선체 외판은 ¼ 칸 작업 단위로 나뉘고, 지금 단위(주황)와 다음 순서(①~⑤)가 표시됩니다",
      "레일 로봇이 서 있는 스테이션(예: S7/21)이 함께 뜹니다",
      "오른쪽 패널: 작업 칸 지도 P-U051-07, 작업 시작, 공정 흐름 15노드"],
     "어느 배, 어느 칸을 할지 고르고 로봇 위치를 확인합니다 (STEP 2·3)",
     "3D 관제는 처음 켜면 보이는 화면입니다. 조선소 도크와 LNG 운반선, 바닥 레일 위의 레일 로봇을 3D로 보여 줍니다. "
     "선체는 ¼ 칸 작업 단위로 나뉘어 있고, 지금 단위는 주황, 다음 순서는 번호로 표시됩니다. "
     "오른쪽 패널의 칸 지도와 작업 시작, 공정 흐름은 어느 탭에서나 그대로입니다."),
    ("모사 실험", "TABLET SURFACE · EXECUTION CELL", "04_tab_sim.jpg",
     ["위: 칸 표면 사진, 왼쪽 검사 장비(CAM·INS), 오른쪽 공구함 T1~T8",
      "아래: SO-101 팔이 태블릿 위 칸을 공구로 작업합니다. 관절 각도와 IK 좌표가 실시간으로 보입니다",
      "표면 상태·시점·탐지 결과·경로를 위쪽 메뉴로 바꿔 봅니다",
      "도막 두께(DFT) 지도로 도장 결과를 겹쳐 봅니다"],
     "표면을 보고, 계획을 세우고, 팔을 실행합니다 (STEP 4·5·6)",
     "모사 실험 탭은 고른 칸 하나를 태블릿 위로 옮겨 SO-101 팔이 작업하는 장면입니다. 위쪽은 태블릿에 뜨는 칸 표면과 검사 장비, "
     "공구 버튼이고, 아래쪽은 시뮬레이터 팔이 관절 각도와 IK로 움직이는 모습입니다. 실물 팔도 같은 화면을 보고 같은 경로를 그립니다."),
    ("관제·로그", "진행률 · 작업 흐름 · 시간순 로그", "04_tab_monitor.jpg",
     ["전체 공정 진행률, 지금 공정, 품질 검사 합격률, 재작업 누적을 한눈에 봅니다",
      "작업 진행률은 날짜 → 작업 → 단계 → 시도 순으로 펼쳐집니다",
      "시간순 로그에 공정, FSM 상태, 검사 수치가 남습니다. 재작업은 WARNING으로 표시됩니다",
      "LIVE 모드에서는 FastAPI 백엔드의 DB 기록을 그대로 보여 줍니다"],
     "공정이 어디까지 왔고 무엇을 다시 했는지 확인합니다 (STEP 7·8)",
     "관제·로그 탭은 관리자 시점입니다. 위쪽 숫자 네 개가 전체 진행률, 지금 공정, 검사 합격률, 재작업 횟수이고, 가운데는 날짜, 작업, "
     "단계, 시도 순으로 펼쳐지는 진행률, 아래는 시간순 로그입니다. LIVE 모드에서는 FastAPI 백엔드 DB 기록을 읽습니다."),
    ("QA 리포트", "질의응답 POST /qa · 보고서 생성", "04_tab_qa.jpg",
     ["작업 기록을 근거로 자연어 질문에 답합니다",
      "자주 쓰는 질문은 버튼: 진행 상황 요약, 불합격·재작업 이력, 환경 조건 이상",
      "답에 작업 전(CAM) · 작업 후 검증(INS) 이미지가 근거로 붙습니다",
      "오른쪽 '보고서 생성'은 관제·검사 기록으로 마크다운 보고서를 씁니다"],
     "사람에게 설명하고 보고합니다 (STEP 8)",
     "QA 리포트 탭에서는 작업 기록에 대해 자연어로 묻고 답을 받습니다. 자주 쓰는 질문은 버튼으로 있고, 답에는 작업 전후 사진 같은 "
     "근거가 붙습니다. 오른쪽에서 같은 기록으로 보고서를 만듭니다."),
    ("태블릿 화면", "tablet.html · 실물 SO-101 앞", "04_tab_tablet.jpg",
     ["실제 SO-101 팔 앞 태블릿에 띄우는 화면입니다",
      "가운데 칸 표면(P-U051-07, 300 × 200 mm), 왼쪽 검사 장비, 오른쪽 공구 버튼",
      "팔이 펜(PEN STYLUS)으로 공구 버튼을 누르고 표면 위에 경로를 그립니다",
      "대시보드와 짝 번호로 묶여, 모사 실험 EXECUTION CELL의 판 그림을 그대로 받아 띄웁니다"],
     "시뮬레이터 경로가 실물 팔로 넘어갑니다 (STEP 6 Sim-to-Real)",
     "태블릿 화면은 대시보드 왼쪽 아래 '태블릿 화면' 버튼으로 여는 별도 화면입니다. 실제 SO-101 팔 앞 태블릿에 띄우고, 팔이 펜으로 "
     "공구 버튼을 누르고 칸 표면 위에 경로를 그립니다. 대시보드 창과 짝 번호로 묶여 모사 실험 탭의 3D 판 그림을 그대로 받아 보여 줍니다."),
]
for k, (name, sub, img, lines, why, notes) in enumerate(STEP1_TABS):
    s = new(f"STEP 1 · 접속  ({k + 1}/5)", "왼쪽 네 개의 탭과 태블릿 화면으로 시작합니다", notes, 4 + k)
    for j, (other, *_rest) in enumerate(STEP1_TABS):  # 탭 줄: 지금 탭만 강조
        x = 0.65 + j * 1.62
        b = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(1.5), Inches(1.52), Inches(0.38))
        b.fill.solid()
        b.fill.fore_color.rgb = RGBColor(0x0F, 0x2A, 0x3D) if j == k else PANEL
        b.line.color.rgb = ACC if j == k else LINE
        b.text_frame.text = f"{j + 1}  {other}"
        for p in b.text_frame.paragraphs:
            p.alignment = 2
            for r in p.runs:
                r.font.size, r.font.name, r.font.bold = Pt(12), FONT, j == k
                r.font.color.rgb = INK if j == k else MUT
    pic(s, img, 0.65, 2.05, 8.0, 4.85, f"{name} · {sub}")
    card(s, 8.85, 2.05, 3.8, 4.85, name, lines + ["§", "§여기서: " + why], 13)

# 5 STEP 2 ------------------------------------------------------------
# HTML에서는 누르면 재생되는 시네마틱 (LNGC 옆모습 → 외판 줌 → 작업 단위가 떠올라 태블릿으로). PPT는 그 장면을 녹화한 영상 한 편.
s = new("STEP 2 · 선박과 작업 칸 고르기", "외판 칸 하나가 태블릿 위 작업 판이 됩니다",
        "LNG 운반선 옆모습에서 시뮬레이터 카메라가 좌현 외판 칸 하나로 들어가고, 그 칸의 ¼인 작업 단위 P-U050-07이 떠올라 "
        "모사 실험 탭의 태블릿 위 판으로 바뀝니다. 영상을 누르면 재생됩니다 (12초). 선저 칸은 이번 경로에서 뺐습니다.", 5)
video(s, "05_step2_cinematic.mp4", "05_lngc_side.jpg", 0.65, 1.6, 8.9, 5.01, "LNGC 옆모습 → 외판 칸 → 태블릿 (시뮬레이터 캡처)", "")
card(s, 9.75, 1.6, 2.95, 2.75, "칸과 작업 단위", ["칸 = 약 2.97 × 2.1 m, 한 현측 82열 × 16줄", "작업 단위 = 칸의 ¼, 1.49 × 1.05 m",
                                               "태블릿 300 × 200 mm 경로 × 5 = 작업 단위 한 개"], 12)
card(s, 9.75, 4.5, 2.95, 2.11, "이름 규칙  P-U050-07", ["§현측(P/S) · 단위 열 000~163 (선미 → 선수) · 단위 줄 00~31 (갑판 → 선저)"], 12)

# 6 STEP 3 ------------------------------------------------------------
s = new("STEP 3 · 레일 로봇 (VESSEL LOCATOR)", "도크 바닥 레일 위에서 칸을 찾아갑니다",
        "로봇 몸체는 바닥 레일 위 탑 형태로 정했습니다. 1.6 m 단일 마스트가 허용 오차를 넘어 2.4 m로 보강했습니다. "
        "스테이션 = 칸 4열(약 12 m) 묶음, 한 현측 21개. 스테이션 안에서는 단위 열마다 세로 지그재그로 움직입니다.", 6)
video(s, "06_rail_robot_video.mp4", "06_rail_robot.jpg", 0.65, 1.6, 7.4, 4.16, "레일 로봇 주행 영상", "")
pic(s, "06_rail_robot.jpg", 8.25, 1.6, 4.4, 2.48, "스테이션 S7/21")
card(s, 8.25, 4.25, 4.4, 2.6, None, ["레일 대차: 선체를 따라 선미 → 선수로 이동", "2.4 m 보강 마스트 + 랙·피니언 승강 대차",
                                     "붐 끝 작업 헤드: SO-101 팔과 카메라", "대차 양옆에 공구 T1~T8과 검사 장비 매거진"], 13)

# 7 STEP 4 (YOLO 오염·결함 인식) ------------------------------------------
s = new("STEP 4 · 표면 보기", "YOLO가 칸 사진에서 오염과 용접 결함을 찾습니다",
        "실제 선체 사진은 구하기 어렵고 라벨도 없어서, 칸마다 결함을 그려 넣어 렌더하고 그 위치를 정답 상자로 씁니다 (2,316칸, 상자 55,590개). "
        "스패터가 3만 6천 개로 가장 많고 작아서 1280 px 그대로 학습합니다. YOLO-World에서 시작해 우리 7종으로 파인튜닝하고, "
        "대시보드 탐지 메뉴에서 정답 / YOLO 기본 / YOLO 파인튜닝을 같은 칸에서 비교합니다. 받은 그대로의 YOLO는 우리 결함을 거의 못 찾습니다.", 7)
pic(s, "07_yolo_labels_overlay.jpg", 0.65, 1.6, 7.3, 5.15, "칸 P-c43-r07 · 학습 정답 상자 193개")
text(s, "□ 노랑 스패터  □ 주황 슬래그  □ 하늘 용접 덧살  □ 분홍 백청  □ 초록 기름  □ 빨강 마킹  □ 보라 러그 자국", 0.65, 6.78, 7.3, 0.3, 10, MUT)
card(s, 8.15, 1.6, 4.5, 1.85, "모델: YOLO-World → 7종 파인튜닝",
     ["시작 가중치 yolov8s-worldv2, 상자(detection)", "입력 1280 px 그대로 (스패터 한 변 4 px 안팎)",
      "슈퍼바이저 탐지 노드가 공구·경로 판단과 재검사에 사용"], 12)
table(s, [["종류", "상자 수"], ["스패터", "35,997"], ["슬래그", "9,645"], ["백청 (오염)", "4,003"], ["러그 자국", "1,938"],
          ["용접 덧살", "1,821"], ["기름 (오염)", "1,288"], ["마킹 (오염)", "854"]], 8.15, 3.6, 4.5, [2.6, 1.9], 11, 0.27)
text(s, "렌더 2,316칸 · 상자 55,590개 · train 1,916 / val 248 / test 152 (블록 단위) · COCO + YOLO", 8.15, 5.85, 4.5, 0.4, 10, MUT)
text(s, "대시보드 '탐지' 메뉴: 정답 / YOLO 기본 / YOLO 파인튜닝 비교", 8.15, 6.35, 4.5, 0.4, 11, ACC, bold=True)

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

# STEP 7 DB --------------------------------------------------------
s = new("STEP 7 · 기록 (DB)", "모든 작업은 한 DB에 쌓이고, 모든 화면이 같은 DB를 봅니다",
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

# STEP 8 -----------------------------------------------------------
s = new("STEP 8 · 모니터링과 Q&A·보고서", "같은 기록으로 진행을 보고, 질문에 답합니다",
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
