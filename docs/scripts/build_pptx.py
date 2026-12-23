"""ONBI Walkthrough 백업 PPT 만들기: python build_pptx.py  →  ONBI_walkthrough_backup.pptx

onbi_walkthrough.html 과 같은 순서, 같은 docs/img·docs/video 의 사진·영상을 쓴다. 영상은 PPT 안에 넣는다
(video/09_real_so101_arm.mp4 가 아직 없으면 그 자리는 안내 상자로 남는다. 넣은 뒤 다시 실행).
필요: pip install python-pptx pillow
"""
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu, Inches, Pt

# 백업 PPT 용량 관리 (GitHub 파일 한도 100 MB): 6 MB 넘는 영상은 PPT 안에만 낮은 화질(crf 28)로 넣는다. 덱의 원본 영상은 그대로.
import subprocess, tempfile
from pptx.shapes.shapetree import SlideShapes
_PPT_CACHE = Path(tempfile.gettempdir()) / "onbi_ppt_video"
_KEEP_QUALITY = {"12_step8_follow.mp4"}  # 2560x1440 고화질로 다시 만든 영상은 압축하지 않는다 (약 9 MB)
_add_movie = SlideShapes.add_movie
def _small(path):
    path = Path(path)
    if path.suffix != ".mp4" or path.stat().st_size <= 6_000_000 or path.name in _KEEP_QUALITY:
        return str(path)
    _PPT_CACHE.mkdir(exist_ok=True)
    out = _PPT_CACHE / f"{path.stem}_{int(path.stat().st_mtime)}.mp4"
    if not out.exists():
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-c:v", "libx264", "-preset", "slow", "-crf", "28",
                        "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", str(out)], check=True)
    return str(out)
SlideShapes.add_movie = lambda self, movie_file, *a, **k: _add_movie(self, _small(movie_file), *a, **k)

DOCS = Path(__file__).resolve().parent.parent


class _Media:  # 이름만 주면 확장자로 docs/img 또는 docs/video 를 고른다
    def __truediv__(self, name):
        return DOCS / ("video" if name.endswith((".mp4", ".webm")) else "img") / name


M = _Media()
OUT = DOCS / "ONBI_walkthrough_backup.pptx"
FONT = "Malgun Gothic"
BG, PANEL, LINE = RGBColor(0x0B, 0x12, 0x20), RGBColor(0x11, 0x1A, 0x2C), RGBColor(0x22, 0x31, 0x4D)
INK, MUT, ACC = RGBColor(0xE6, 0xED, 0xF7), RGBColor(0x8E, 0xA0, 0xBD), RGBColor(0x38, 0xBD, 0xF8)
OK, WARN, BAD = RGBColor(0x22, 0xC5, 0x5E), RGBColor(0xF5, 0x9E, 0x0B), RGBColor(0xEF, 0x44, 0x44)

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
BLANK = prs.slide_layouts[6]
TOTAL = 19  # STEP 6 ③ 한 장(영상); + STEP 6 ④ 강화학습 1장; index.html 16장 + WHY 두 장 + 개요 앞 외업 사진 1장 + STEP 6 ③ 캘리브레이션의 → 장면 3장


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


def pic(s, name, x, y, w, h, label=None, white=False, fill=None):
    """상자 (x,y,w,h) 안에 비율 유지로 맞춰 넣는다. fill = 바탕색 (없으면 white 에 따라 흰색/검정)"""
    frame = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    frame.fill.solid()
    frame.fill.fore_color.rgb = fill or (RGBColor(255, 255, 255) if white else RGBColor(0, 0, 0))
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
    if label:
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
# 영화 오프닝(어둠 → 띠 걷힘 → 제목, 로고)까지 녹화한 전체 화면 영상. 제목과 로고는 영상 안에 있다
s.shapes.add_movie(str(M / "01_cover_opening.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                   poster_frame_image=str(M / "01_cover_opening.jpg"), mime_type="video/mp4")

# 2 요약 앞: 외업 현장 사진 (HTML은 개요 장의 첫 화면, → 로 개요 시작) ----------------------
s = new(None, None, "지금 외업 현장: 작업자가 비계 위에서 선체 외판을 직접 그라인더로 갈아냅니다. 다음 장부터 이 일을 ONBI가 어떻게 대신하는지 봅니다. (U.S. Navy photo by MC2 Michael Feddersen, 170511-N-GL340-010, Viktor Lenac 조선소, public domain)", 2)
p = s.shapes.add_picture(str(M / "02_field_photo.jpg"), 0, 0, prs.slide_width, prs.slide_height)
s.shapes._spTree.remove(p._element)
s.shapes._spTree.insert(2, p._element)
text(s, "U.S. Navy photo · MC2 Michael Feddersen (public domain)", 9.4, 7.05, 3.8, 0.3, 10, INK)

# 2 요약 ---------------------------------------------------------------
s = new(None, None, '(클릭 또는 → 로 한 단계씩, ← 뒤로. 다섯 번 넘기면 ONBI 장면, 한 번 더 넘기면 다음 장) 어두운 선체 앞에서 작업자의 손전등 시점으로 시작합니다. 같은 용접선 슬래그(우리가 합성한 선체 표면 P-c10-r03)를 손전등으로 찾아 눈으로 보고(①), 분필로 동그라미를 치고 "용접 슬래그"라고 적어 감으로 판단하고(②, 동그라미 속 어두운 덩어리가 슬래그, 주변 작은 점이 스패터), 그라인더로 불꽃과 분진 속에서 용접선을 따라 직접 갈고(③, 갈린 자리는 금속 결), 칠한 뒤 도막 두께 측정기 프로브를 대서 285 µm를 읽고 손으로 적습니다(④). 그라인더를 쥔 손은 Sid Mbog "Aiguisage d\'une machette à la meule", 측정기를 든 두 손은 Grey and red fairy "Ultraschallschichtdickenmessung" 사진입니다(둘 다 Wikimedia Commons, CC BY-SA 4.0). 배경을 지우고 로고를 지웠고 측정기 화면 숫자를 바꿨으며, 고친 사진도 같은 CC BY-SA 4.0 라이선스를 따릅니다(화면 오른쪽 위에 출처 표기). 단계마다 아래에 현재 문제가 뜹니다. (5번째 →) 불이 켜지며 판 전체가 보이고, 스캔선이 한 번 지나가며 같은 슬래그를 ONBI가 사진에서 찾고, 경로를 정하고, 로봇팔로 없애고, 도장 두께로 합격을 판정하는 네 칸이 완성된 모습으로 드러납니다.', 2)
s.shapes.add_movie(str(M / "02_overview_human_to_onbi.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                   poster_frame_image=str(M / "02_overview_final.jpg"), mime_type="video/mp4")

# 3 배경 WHY ------------------------------------------------------------
# HTML 3장은 클릭 3단계 (로봇들 → 공정 끊김 → ONBI가 이음). PPT는 뒤 두 단계를 HTML 화면 그대로 두 장으로.
WHY_NOTES = ("이미 외판 자동화 로봇은 있습니다: 자석 크롤러 초고압 워터젯 박리 로봇, 고소차 블라스트·도장 로봇(AMBPR), 선저 자동 도장 헤드, AI 도막 검사. "
             "그런데 각자 작업자가 따로 조종하고 서로의 결과를 모릅니다. 순서·환경·재작업 판단은 여전히 사람이 합니다. "
             "ONBI는 로봇을 하나 더 만드는 게 아니라 이 로봇들 위에서 보고·판단·움직이고·검사하는 지휘 계층입니다.")
for img in ("03_why_no_conductor.png", "03_why_onbi_hop.mp4"):
    s = new("", "", WHY_NOTES, 3)
    if img.endswith(".mp4"):  # 로봇이 사진 4장을 징검다리처럼 건너며 공정을 잇는 장면 (HTML 녹화)
        p = s.shapes.add_movie(str(M / img), 0, 0, prs.slide_width, prs.slide_height,
                               poster_frame_image=str(M / "03_why_onbi_conductor.png"), mime_type="video/mp4")
    else:
        p = s.shapes.add_picture(str(M / img), 0, 0, prs.slide_width, prs.slide_height)
    s.shapes._spTree.remove(p._element)
    s.shapes._spTree.insert(2, p._element)  # 그림을 맨 뒤로 → 쪽 번호가 위에 보이게

# 4 STEP 1 우리가 직접 만든 것 (HTML은 → 마다 카메라가 뒤로 빠지는 줌아웃 시네마틱, PPT는 그 장면 녹화 영상) ----------
s = new("STEP 1 · 우리가 직접 만든 것", "ONBI를 위해 처음부터 직접 만들었습니다",
        "공구 하나부터 시작합니다. 필요한 공구들(가상) → 시뮬레이터 SO-101이 거치대에서 T7 롤러를 끼움(실제 공구 교체 동작) → 부품을 사고 3D 출력해 직접 조립한 실물 SO-101 사진 → "
        "같은 팔을 붐 끝에 단 레일 로봇으로 카메라가 한 번에 빠지고(직접 설계) → LNG 운반선과 도크 전체(3D로 직접 구현, 카메라가 한 방향으로 천천히 흐름) → "
        "그 위에 시스템 아키텍처 전체. 마지막에 ONBI가 이 모두를 묶습니다. 영상을 누르면 재생됩니다 (약 34초).", 4)
video(s, "04_step1_cinematic.mp4", "04_step1_poster.jpg", (13.333 - 9.42) / 2, 1.6, 9.42, 5.3, "공구 → 공구 교체 → 레일 로봇 → 도크 → 시스템 아키텍처", "")

# 5 STEP 2 ------------------------------------------------------------
# HTML에서는 누르면 재생되는 시네마틱 (LNGC 옆모습 → 외판 줌 → 작업 단위가 떠올라 태블릿으로). PPT는 그 장면을 녹화한 영상 한 편.
s = new("STEP 2 · 선박과 작업 단위 고르기", "외판 작업 단위 하나가 태블릿 위 작업 판이 됩니다",
        "LNG 운반선 옆모습에서 시뮬레이터 카메라가 좌현 외판 작업 단위 하나로 들어가고, 작업 단위 P-U050-07이 떠올라 "
        "모사 실험 탭의 태블릿 위 판으로 바뀝니다. 영상을 누르면 재생됩니다 (12초). 선저 쪽은 이번 경로에서 뺐습니다.", 5)
video(s, "05_step2_cinematic.mp4", "05_lngc_side.jpg", 0.65, 1.6, 8.9, 5.01, "LNGC 옆모습 → 작업 단위 → 태블릿 (시뮬레이터 캡처)", "")
card(s, 9.75, 1.6, 2.95, 3.0, "작업 단위", ["작업 단위 = 1.49 × 1.05 m", "한 현측 164열 × 32줄",
                                               "태블릿 300 × 200 mm 경로 × 5 = 작업 단위 한 개", "시뮬레이션에 실제 강판 두께까지 반영"], 12)
card(s, 9.75, 4.75, 2.95, 1.86, "이름 규칙  P-U050-07", ["§현측(P/S) · 단위 열 000~163 (선미 → 선수) · 단위 줄 00~31 (갑판 → 선저)"], 12)

# 6 STEP 3 ------------------------------------------------------------
s = new("STEP 3 · 레일 로봇 (VESSEL LOCATOR)", "작업 단위를 고르면 레일 로봇이 찾아갑니다",
        "설명은 영상 안 라벨: 크레인 레일 재사용, 2.4 m 마스트, 선체 옆면 전체 → 스테이션 → 작업하며 경로가 그려짐 "
        "(붐이 좌우로 돌지 않아 열마다 세로 지그재그, 대차 이동 최소) → 공정마다 공구 교체 한 번. 5배속.", 6)
video(s, "06_rail_unit_travel.mp4", "06_rail_unit_travel.jpg", 1.5, 1.55, 10.33, 5.81, None, "")

# 7 STEP 4 (YOLO 스캔 → 경유점 → 작업 우선순위 판단 → 경로) ---------------------
s = new("STEP 4 · 표면 보기 → 경로", "YOLO가 찾은 결함으로 작업 경로를 정합니다",
        "영상: ① 스캔선이 판을 훑으며 YOLO가 찾은 오염·결함 상자가 종류별 색으로 뜹니다 (이 판의 정답 라벨 193개). "
        "② 찾은 결함마다 경유점이 찍힙니다. ③ 팀의 보호도장 작업 흐름도가 판단 칸을 차례로 비추며 작업 우선순위를 정합니다: "
        "1 슬래그 → 2 스패터 → 3 비드(덧살·러그·마킹) → 4 녹(백청) → 5 기름. 그 순서대로 경유점 색이 바뀝니다. "
        "④ 우선순위 1번 결함부터 차례로 찾아가며 없애는 경로가 그려집니다. "
        "왼쪽: YOLO는 우리가 3D로 직접 렌더한 강판 사진 2,316장과 정답 상자 55,740개(결함 7종)로 학습했습니다.", 7)
video(s, "07_yolo_scan.mp4", "07_yolo_path_end.jpg", 0.62, 1.55, 12.1, 5.58, None, "")

# 8 STEP 5 ------------------------------------------------------------
s = new("STEP 5 · 태블릿 작업 도구", "공구 8개가 판 표면을 바꿉니다",
        "모사 실험 탭의 SO-101 팔이 공구 8개를 바꿔 끼우며 태블릿 위 판을 작업하는 장면을 실제 시뮬레이터에서 녹화했습니다. "
        "공구 크기와 닿는 모양은 실물 크기 그대로이고, 공구마다 판 표면이 다르게 바뀝니다. 같은 판 그림이 실물 팔 앞 태블릿에도 뜹니다.", 8)
GX, GY, GW = 0.65, 2.3, 12.03
GH = GW * 600 / 1920
video(s, "08_tools_grid.mp4", "08_tools_grid.jpg", GX, GY, GW, GH, "T1 와이퍼 · 탈지", "video/08_tools_grid.mp4 없음")
for i, (t, nm, ef) in enumerate([("T1", "와이퍼", "탈지"), ("T2", "니들", "치핑"), ("T3", "그라인더", "연삭"), ("T4", "와이어", "녹 제거"),
                                 ("T5", "블라스트", "조도"), ("T6", "진공·에어", "흡입"), ("T7", "롤러", "스트라이프"), ("T8", "스프레이", "도장")]):
    if i: tag(s, f"{t} {nm} · {ef}", GX + (i % 4) * GW / 4, GY + (i // 4) * GH / 2)

# 9 STEP 6-1 ----------------------------------------------------------
s = new("STEP 6 · 실행 — 시뮬레이터와 실물", "시뮬레이터 팔과 실제 SO-101이 같은 동작을 합니다",
        "왼쪽은 ONBI 모사 실험 탭의 시뮬레이터 팔, 오른쪽은 같은 경로를 실제 SO-101 팔이 태블릿 위에서 그리는 영상입니다.", 9)
video(s, "09_sim_real_pair.mp4", "09_sim_real_pair.jpg", 0.65, 1.75, 12.03, 3.38, None, "")

# 9b~9e STEP 6 Sim-to-Real (발표 대본 순서: ① 잔차 학습 → ② 가설 실험 → ③ 캘리브레이션 → 결론) ---------------------
def flow(s, items, y):
    """숫자 카드 가로 줄: [(작은 글씨, 큰 숫자, 강조?)] 사이에 → """
    w = (12.03 - 0.45 * (len(items) - 1)) / len(items)
    for k, (small, big, hi) in enumerate(items):
        x = 0.65 + k * (w + 0.45)
        c = card(s, x, y, w, 0.95, None, [], 12)
        if hi:
            c.line.color.rgb = OK
        text(s, small, x + 0.12, y + 0.05, w - 0.2, 0.3, 11, MUT)
        text(s, big, x + 0.12, y + 0.35, w - 0.2, 0.5, 22, OK if hi else INK, bold=True)
        if k:
            text(s, "→", x - 0.38, y + 0.3, 0.35, 0.4, 18, MUT)


s = new(None, None, '명령한 동작과 실제 동작의 차이(잔차)를 배워, 그릴 경로를 미리 반대로 비틀어 그립니다. 장에 들어오면 약 10초 재생되고, → 를 누르면 최종 모델의 결과가, 한 번 더 누르면 다음 장이 나옵니다. 12-09~12-10 학습 가운데 1~20회차를 네 묶음으로 나눠 실제 팔이 그린 결과입니다. 1회차만 보정 없이, 2회차부터 보정을 켜고 그렸고 태블릿이 읽은 펜 위치로 잰 값입니다(숫자는 묶음 전체의 오차, 도형은 오차가 묶음 값에 가장 가까운 것 하나씩: 1 · 3 · 8 · 14회차의 도형으로 각각 2.55 · 1.35 · 1.03 · 0.79 mm, 회차마다 도형이 다름): 2.51 → 1.36 → 1.04 → 0.85 mm. 21~30회차는 가로줄 채우기와 짧은 선이 대부분이고 도형이 없어 화면에서 뺐습니다(오차는 0.72 mm 로 더 작음). 6회차부터 한 회차씩 보면 0.59~1.24 mm 로 오르내리기도 하지만 묶으면 꾸준히 줄어듭니다. 파란 선은 태블릿이 읽은 펜 자취 그대로이고, 확대하지 않은 실제 비율입니다. 붉은 면이 목표와 벌어진 곳입니다. 노란 화살표는 변을 여섯 구간으로 나눠 구간마다 평균으로 어느 쪽으로 얼마나 벗어났는지를 보여 줍니다(길이는 2.5배로 늘려 그림, 모서리와 0.25 mm 미만은 뺌). 1회차 사각형은 위아래 변이 모두 아래쪽으로 3~4 mm 밀렸습니다. 첫 장면의 숫자는 고정대를 쓰기 전에 그린 결과입니다. 두 번째 장면: 로봇팔과 태블릿을 한 판에 고정한 뒤(고정대는 ③ 장에서 설명, 12-13~12-14) 표본 27,215개를 새로 모아 다시 학습한 최종 모델이 처음 보는 도형에서 낼 예상 오차(교차검증)입니다. 보정을 끄면 2.03, 켜면 릿지 회귀 0.98 → MLP 신경망(은닉 32×2, 3개 평균) 0.78 mm. 세 값 모두 고정한 뒤의 값이라, 줄어든 것은 고정이 아니라 학습의 효과입니다. 고정은 배운 내용이 계속 맞게 해 줍니다. 앞 장면의 회차별 오차(2.51 → 0.85 mm)와는 다른 숫자입니다. 이어 말할 때: "고정한 뒤 처음부터 다시 배웠습니다. 보정을 끄면 2 mm 넘게 벗어나고, 켜면 0.78 mm 입니다." 0.85 에서 2.03 으로 나빠진 것이 아니라, 보정을 끈 상태를 다시 보여 주는 것입니다. 그림은 단계마다 다른 실제 선입니다. 보정 없는 선은 실제로 잰 값이고, 보정한 두 선은 그 선을 보지 않은 모델의 예상 오차만큼 되돌려 계산한 것입니다(다시 그은 결과가 아님). 오차가 큰 숫자와 비슷한 선 중에서 점점 매끈한 것을 골랐습니다. 전체 데이터에서는 선이 목표에 가까워질 뿐, 흔들림 자체는 거의 그대로입니다. 큰 숫자는 표본 전체의 값입니다.', 0)
s.shapes.add_movie(str(M / "09_s6res.mp4"), 0, 0, prs.slide_width, prs.slide_height, poster_frame_image=str(M / "09_s6res_end.jpg"), mime_type="video/mp4")  # ① 잔차 학습: HTML 장을 window.__s6res(t) 로 찍은 영상

s = new(None, None, '장에 들어오면 약 11초 재생되고 멈춥니다. 왼쪽 학습 곡선(최종 모델, 처음 보는 도형의 예상 오차. 앞 장의 30회차와는 다른 학습): 표본 약 1만 개(반나절)부터 0.72~0.78 mm 에서 평평해짐. 학습은 시간을 들일수록 좋아지지만 반나절쯤 지나면 효율이 떨어져, 같은 조건으로 계속 학습하기보다 조건을 하나씩 바꿔 실물 A/B 로 비교했습니다(같은 날 같은 도형을 번갈아 그림, 0.05 mm 안쪽 차이는 "차이 없음"). 효과 있던 것: 적분 보정(관절 추종 오차 펜끝 환산 4~4.6 → 0.1~0.2 mm), 누름 2 mm(원인 = 누름 1 mm 가 높이 격자 오차 ±1 mm 와 같은 크기라 펜이 뜸), 세로선 표본 보강(위로 긋는 세로선 0.94~1.00 → 0.55~0.59 mm). 오른쪽 그림은 빨강 = 바꾸기 전, 초록 = 바꾼 뒤, 흐린 팔과 점선 = 목표를 보여 주는 모식도입니다. 팔은 SO-101 모델에 실제 펜 홀더 설계를 붙여 그렸고, 처짐은 실제 비율로는 거의 보이지 않아 각도를 8배로 크게 그렸습니다(1.5° → 12°, 0.1° → 0.8°). 맨 아래 = 그 밖의 실험. 남긴 것: 신경망(MLP), 명령 주기, 파지 위치. 뺀 것: 고정 속도, 펜 기울기, 방향별로 나눈 학습, PD 제어값. 모터별 오차 학습은 보류. 이 결과로 최종 학습 조건을 정했습니다. 단, 적분 보정을 켜자 옛 모델은 0.66 → 1.48 mm 로 나빠져 다시 학습했습니다.', 0)
s.shapes.add_movie(str(M / "09_s6exp.mp4"), 0, 0, prs.slide_width, prs.slide_height, poster_frame_image=str(M / "09_s6exp_end.jpg"), mime_type="video/mp4")  # ② 가설 실험: HTML 장을 window.__s6exp(t) 로 찍은 영상

s = new(None, None, "장에 들어오면 고정 없이 맞춰 본 장면이 나오고, → 를 누를 때마다 맞춰도 다시 어긋난 장면, 고정 전 자리 모음, 고정대 설계도, 메이커센터 사진, 실물, 고정 후가 차례로 나옵니다. 한 번 더 누르면 다음 장입니다. 첫 두 장면: 고정대를 만들기 전에도 세 점을 찍어 자리를 맞추고(3점 보정), 아홉 곳을 눌러 높이를 맞췄습니다(12-09 11:15, 높이 곡면과 잰 점의 차이 최대 1 mm). 맞춘 직후에는 맞았지만, 다음에 다시 재면 태블릿 자리가 벌어져 있었습니다. 화면의 3 → 5 → 4 → 14 → 25 mm 는 12-09 하루에 1.5 mm 넘게 벌어진 다섯 번을 순서대로 보여 준 것이고, 세 점의 평균 거리입니다. 사이에 팔이나 펜 홀더를 다시 조립한 때도 있습니다. 즉 방법이 틀린 것이 아니라 바닥이 고정되지 않아 맞춘 값이 오래가지 못했고, 그래서 고정대를 만들었습니다. 보고서 그림 14 · 15 의 수치는 고정한 뒤(12-14, 12-15)의 것이라 여기 쓰지 않았습니다. 고정 전 장면 왼쪽: 고정대를 만들기 전(12-08~12-10) 3점 맞추기를 36번 하며 잰, 팔을 기준으로 한 태블릿 자리를 실제 비율로 옮겨 다니며 보여 줍니다(움직이는 속도는 연출). 팔을 분해하거나 태블릿이 움직일 때마다 자리가 바뀌어 가장 멀리는 26 mm 벌어졌고, 그때마다 학습한 내용이 노이즈가 됐습니다. 가운데: 팀 회의에서 고정 장치가 필요하다고 정했고, 배성우 학생이 설계하고 메이커센터의 도움으로 레이저 커팅 고정대를 만들었습니다(12-11). 오른쪽: 12-11 오후에 다시 11번 잰 자리로, 가장 멀리 벌어진 두 번도 0.7 mm 입니다. 왼쪽은 사흘, 오른쪽은 약 45분 동안의 기록이라 기간이 다릅니다. [발표 전 확인: 12-11 오후 기록이 새 고정대에서 잰 것인지. 기록에는 '새 고정대'가 12-12 부터 나오고, 잰 자리는 12-12 와 비슷함] 고정한 뒤에도 남는 밀림과 회전은 세 점(파란 십자)을 찍어 맞추고(12-14 기준 x +1.8, y +6.6 mm, 회전 −0.27°. 끄면 그림 전체가 약 6 mm 밀림), 높이는 20곳을 재서 맞춥니다(곳마다 최대 3 mm 차이). ① 장의 최종 모델(0.78 mm)은 이 고정대를 쓴 뒤(12-13~14)에 배운 것입니다. 이 보정과 잔차 학습을 모두 합쳐 경로 오차가 2.9 → 0.8 mm 로 줄었습니다.", 0)
s.shapes.add_movie(str(M / "09_s6cal.mp4"), 0, 0, prs.slide_width, prs.slide_height, poster_frame_image=str(M / "09_s6cal_end.jpg"), mime_type="video/mp4")  # ③ 캘리브레이션: HTML 장을 window.__s6cal(t) 로 찍은 영상

s = new(None, None, '왼쪽: 같은 W01 지그재그를 실제 팔로 그린 결과. 흰 선이 목표, 점이 태블릿이 읽은 펜 위치(실제 크기, 과장 없음). 학습 전은 정합·모델을 모두 끈 12-13 실행(2.93 mm, 전체가 약 6 mm 밀림), 학습 후는 12-14 최종 모델(0.83 mm). 점은 원래 그래프(09_s2r_w01_overlay.png)에서 그대로 옮긴 것. 신경망만의 효과는 무작위 도형 A/B 1.23 → 0.82 mm. 펜을 2 mm 눌러 선이 99~100% 이어집니다. 오른쪽 영상: 완성된 모델로 실제 SO-101이 지그재그를 그리는 모습(다른 그림, 같은 순간 아님). ① 장의 0.78 mm 는 모델이 처음 보는 도형에서 낼 것으로 예상한 오차(RMS)이고, 0.83 mm 는 그 모델로 W01 을 실제로 그려 잰 평균 거리입니다. 재는 대상과 방법이 달라 다시 나빠진 것이 아니라, 예상과 비슷하게 나온 것입니다. 두 실행 모두 고정대를 쓴 뒤이고, 최종 모델은 22회차 · 표본 27,215개로 배웠습니다. 다음은 강화학습입니다.', 13)
# STEP 6 결론: HTML 장 스크린샷(왼쪽 W01 학습 전·후 그림 + 숫자) 위에 오른쪽 실물 영상
p = s.shapes.add_picture(str(M / "09_s6end_slide.png"), 0, 0, prs.slide_width, prs.slide_height)
s.shapes._spTree.remove(p._element)
s.shapes._spTree.insert(2, p._element)
K = 13.333 / 1600
s.shapes.add_movie(str(M / "09_s2r_real_run.mp4"), Inches(1042.4 * K), Inches(278.8 * K), Inches(477.6 * K), Inches(565.2 * K),
                   poster_frame_image=str(M / "09_s2r_real_run.jpg"), mime_type="video/mp4")

s = new(None, None, '로봇팔이 안정적으로 동작하게 되면서 다음 단계로 강화학습에 도전했습니다. 첫 화면: 강화학습이 표면을 보고 속도와 기울기를 골라 깎고, 강판 면에 가깝고 고를수록 높은 점수를 받습니다. 오른쪽 값은 가로 용접선에서 실제로 고른 값이라 기울이지 않고 속도만 바뀝니다. → 자유도: 기존에 고정했던 펜의 기울기와 이동 속도에 자유도를 줬습니다. 경로와 누름 깊이는 규칙과 똑같습니다. 여기서 팔은 0~20도로 기울이고 느리게 또는 빠르게 움직일 수 있는 범위를 보여 주는 모식도이고, 실제로 고른 값은 아닙니다(점은 같은 시간 간격, 촘촘할수록 느림). → 목표와 제약: 목표는 사상 후 남은 높이의 평균을 낮추는 것이고, 강판을 깊이 파면 벌점을 줍니다. 오른쪽 막대에서 남은 높이가 낮아질수록 점수를 받고, 강판이 깊이 파일수록 벌점을 받습니다. 점선은 가로 용접선의 작업 전 실제 단면이고, 깎인 면과 붉게 파인 자리, 막대의 값은 모식도입니다(실제 결과는 다음 1차, 2차 그래프). → 1차: 비드를 많이 제거했지만 표면이 울퉁불퉁해졌습니다. → 2차: 남은 높이의 표준편차에 벌점을 더하고 펜이 옆으로 밀리는 상황까지 학습에 넣어 규칙보다 고르게 깎았습니다. → 남은 단차: 비드의 단차가 여전히 남아, 남은 높이를 낮추는 목표와 벌점 사이의 균형점을 찾고 있습니다. 확인할 것: 보고서에는 최대 파임이 넘으면 안 되는 제약이 아니라 벌점으로 적혀 있고, 과열과 소요 시간에도 벌점이 있습니다. 질문이 나오면 "벌점으로 제한했다"고 답합니다. 실제로 고른 값: 가로 용접선에서는 끝까지 세워서 깎고 속도만 조절했으며(갈 때는 대체로 규칙보다 빠르게, 되돌아올 때는 0.6~0.85배), 세로 용접선에서는 갈 때 8~10도 기울였습니다. 학습은 시뮬레이션에서 1차 6,400회에 2,880회를 더해 9,280회씩 3번 했습니다. 꼭 지킬 것: 가로 용접선의 남은 높이는 규칙 0.64, 2차 0.65 mm 로 거의 같으므로 "규칙보다 낮게 깎았다"고 말하지 않습니다. 질문이 나오면 쓸 숫자(화면에는 없음, 가로와 세로 용접선 2곳 각 3번을 합친 평균이고 가로만의 높이 편차와 최대 파임은 자료에 없음): 남은 높이 0.64 → 1차 0.46 → 2차 0.56, 높이 편차 0.35 → 0.48 → 0.24, 최대 파임 0.22 → 0.66 → 0.08 mm. 시뮬레이션에서는 시험 용접선 39곳 모두에서 규칙보다 고르게 깎았고, 남은 높이는 0.80 mm 로 같았습니다. 시간은 실물 20.3 → 19.5초입니다. 주의: 곡선과 숫자의 높이는 실제 로봇팔이 태블릿에 그은 획으로 계산한 모사 값(곡선은 3번 평균)이고 철판을 깎아 잰 값이 아닙니다. 실물은 용접선 2곳, 각 3회뿐이라 "어디서나 더 낫다"고 말하지 않습니다. 화면의 규칙 곡선은 2차 때 그은 것 하나로 통일했습니다. 1차는 원래 1차 때 그은 규칙(높이 편차 0.34 mm)과 비교한 것이고, 0.35 mm 와 거의 같아 결론은 바뀌지 않습니다. 다음은 DB 전문가 박재홍 님.', 0)
s.shapes.add_movie(str(M / "09_s6rl.mp4"), 0, 0, prs.slide_width, prs.slide_height, poster_frame_image=str(M / "09_s6rl_end.jpg"), mime_type="video/mp4")  # ④ 강화학습 (초안, 결과 숫자 없음): HTML 장을 window.__s6rl(t) 로 찍은 영상

# STEP 7 DB --------------------------------------------------------
# HTML STEP 7 장 전체 녹화 (공정 4개 → 습도 120 % 거부 → 비상정지)
s = new(None, None, "강판 한 장이 표면처리, 청소, 도장, 검사를 차례로 거치는 동안 공정마다 생기는 기록이 오른쪽 SQLite 표 8개에 들어갑니다. 오른쪽 숫자는 표에 쌓인 줄 수입니다. 표의 값은 모두 실제 SO-101 로봇의 작업 33번(2026-12-21 11:22~11:56, 칸 P-c25-r03, 통과) DB 기록이고, 34분 49초를 영상 31초에 맞춰 줄였습니다. 왼쪽 영상은 같은 칸을 작업하는 시뮬레이터 장면이라 화면의 움직임과 기록이 한 동작씩 맞지는 않습니다. 실측과 아닌 것: 모터 전류·온도(어깨 들기 2번 모터, 온도는 순간적으로 튄 값을 뺀 가운데값), 시각, 소요 시간은 로봇이 남긴 값입니다. 결함 수는 태블릿에 띄운 판의 정답 표시 기준이고, 습도는 센서 값이 아니라 입력한 값이고, 청정도·분진·염분·도막 두께 판정은 모의 계측입니다. 태블릿 위 모사 작업이라 실제 철판 작업의 부하도 아닙니다. reviews(관리자 확인 요청)와 estop_events(비상정지)는 이 작업에서 일이 없어 0줄입니다. 검사가 끝난 뒤에는 센서가 습도 120 %를 보낸 경우를 가정한 장면으로, 작업 33번 기록이 아닙니다. DB가 CHECK 제약(ck_env_humidity: 0~100)으로 직접 거부합니다. 표 8개에 이런 제약이 75개 있습니다. 그다음은 비상정지 장면입니다. 로봇이 다시 작업하는 중에 비상정지 버튼을 누르면 정지 신호가 로봇과 DB로 동시에 나갑니다. 이 장면도 예시이고 작업 33번에는 비상정지가 없었습니다. 실제 코드 순서: 대시보드 버튼은 같은 번호(event_id)의 요청 두 개를 한꺼번에 보냅니다. 하나는 로봇 서버(8770)로 바로 가고, 하나는 백엔드로 갑니다. 백엔드도 로봇 서버에 정지를 한 번 더 넘기므로 둘 중 하나만 닿아도 로봇이 멈춥니다. DB 줄은 백엔드가 로봇에 닿았는지 확인한 바로 뒤에 써서(robot_delivered 칸) 로봇 정지보다 조금 늦습니다. 작업 중인 팔은 다음 관절 명령 전에 멈추고, 그 뒤 펜을 들고 천천히 대기 자리로 돌아가며 작업은 자동으로 이어지지 않습니다. 소프트웨어 정지라서 확실한 정지는 서보 전원을 뽑는 것입니다.", 11)
p = s.shapes.add_movie(str(M / "11_db_record.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                       poster_frame_image=str(M / "11_db_record.jpg"), mime_type="video/mp4")
s.shapes._spTree.remove(p._element)
s.shapes._spTree.insert(2, p._element)

# STEP 8 -----------------------------------------------------------
# HTML은 → 마다 한 장면 (관제 화면 → 칸 줌인 → 작업 단계 실제 화면 → 질문 → 답·전후 사진 → 보고서). PPT는 그 장면 녹화 영상.
s = new("", "", '한 칸(P-U050-07)을 따라갑니다. 관제·로그에서 끝난 칸을 고르면 실제 대시보드가 작업 #33(12월 21일, 실물 SO-101)의 기록을 보여 줍니다: 슬래그부터 스패터까지 단계 기록과 모터 그래프(온도·부하·전압·잔차). 이어서 로봇의 확인 요청 3건(알림함, 예시 화면) 중 70번에 재작업 2회를 보내고, 71번에 대해 질문하면 Q&A가 DB 기록을 근거로 답합니다(예시 화면). 관제 화면과 확대 화면의 주황 "작업중 40%" 칸(P-U049-07)과 더 그린 파란 칸은 연출입니다.', 12)
p = s.shapes.add_movie(str(M / "12_step8_follow.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                       poster_frame_image=str(M / "12_step8_follow.jpg"), mime_type="video/mp4")
s.shapes._spTree.remove(p._element)
s.shapes._spTree.insert(2, p._element)

# 13 TO-BE: ONBI가 가는 길 (HTML은 → 마다 WHY의 로봇이 레일을 달려 다음 역에 도착, PPT는 그 장면 녹화 영상) -----------
s = new(None, None, '(자동) 지나온 길입니다. 로봇팔을 직접 조립했고, 보정으로 경로 오차를 2.93 mm 에서 0.83 mm 로 줄였고, 인식·판단·작업·기록을 하나의 흐름으로 연결했습니다. (→) 마주한 한계입니다. 실제로 움직인 것은 로봇팔뿐이고 강판은 태블릿으로 대신했습니다. YOLO 는 렌더링한 사진으로만 학습해 현장 사진 검증과 정량 평가가 남아 있습니다. 도막 두께는 모의 값, 온습도는 기상청 거제 기록입니다. (화면은 그대로 두고 말로) 기대 효과입니다. 네 목표가 구현되면 앞에서 짚은 문제를 줄일 수 있을 것으로 기대합니다. ① 작업 대상 인식은 결함을 같은 기준으로 찾아 판단의 편차를 줄입니다. ② 수퍼바이징 시스템은 작업 순서와 재작업 여부를 일관되게 정합니다. ③ 로봇암 강화학습은 위험한 표면작업을 로봇이 맡게 하여 작업자를 분진과 소음에서 분리합니다. ④ 대시보드(ONBI)는 작업과 검사 결과를 자동으로 남겨 기록 누락을 막습니다. 나아가 숙련공의 경험에 기대던 공정을 시스템이 이어받아 숙련 인력 부족에 대응할 수 있습니다. (→) 앞으로의 방향입니다. 먼저 이 시스템을 바탕으로 강판 시편이나 블록 모형에 실제 공구를 적용하는 실물 모형 시험을 거칩니다. (→) 그다음 실제 선체로, (→) 조선소 생산관리 시스템으로 단계적으로 확장하여 스마트 AI 조선소 구축에 활용할 수 있을 것이라 기대합니다. (→) 들어주셔서 감사합니다.', 13)
p = s.shapes.add_movie(str(M / "13_tobe_rail.mp4"), 0, 0, prs.slide_width, prs.slide_height,
                       poster_frame_image=str(M / "13_tobe_end.png"), mime_type="video/mp4")
s.shapes._spTree.remove(p._element)
s.shapes._spTree.insert(2, p._element)

# 영상 자동 재생 ---------------------------------------------------------
# python-pptx 의 add_movie 는 '클릭하면 재생'만 넣는다 → 슬라이드가 열리면 바로 재생(PowerPoint '시작: 자동')으로 타이밍을 바꿈.
# 반복은 HTML 에서 loop 인 영상만 (장면 녹화는 한 번).
import hashlib
import struct

from lxml import etree

LOOP = ("06_rail_unit_travel", "08_tools_grid", "09_sim_real_pair", "09_real_so101_arm", "09_sim_so101_arm", "09_s2r_real_run")
NS = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main", "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}
BY_HASH = {hashlib.sha1(f.read_bytes()).hexdigest(): f.stem for f in (DOCS / "video").glob("*.mp4")}


def mp4_ms(blob):
    """mp4 길이(ms): mvhd 상자의 timescale·duration"""
    i = blob.find(b"mvhd")
    if i < 0:
        return 10000
    if blob[i + 4] == 1:
        ts, du = struct.unpack(">IQ", blob[i + 24:i + 36])
    else:
        ts, du = struct.unpack(">II", blob[i + 16:i + 24])
    return int(du * 1000 / ts) if ts else 10000


def autoplay(slide):
    vids = []
    for pic in slide._element.iter("{%s}pic" % NS["p"]):
        vf = pic.find(".//a:videoFile", NS)
        if vf is None:
            continue
        part = slide.part.related_part(vf.get("{%s}link" % NS["r"]))
        vids.append((pic.find(".//p:cNvPr", NS).get("id"), mp4_ms(part.blob), BY_HASH.get(hashlib.sha1(part.blob).hexdigest(), "")))
    if not vids:
        return
    old = slide._element.find("p:timing", NS)
    if old is not None:
        slide._element.remove(old)
    n = iter(range(3, 999))
    plays = "".join(
        f'<p:par><p:cTn id="{next(n)}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="{"afterEffect" if k == 0 else "withEffect"}">'
        f'<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr>'
        f'<p:cTn id="{next(n)}" dur="{ms}" fill="hold"/><p:tgtEl><p:spTgt spid="{sid}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst></p:cTn></p:par>'
        for k, (sid, ms, _) in enumerate(vids))
    a, b = next(n), next(n)
    media = "".join(
        f'<p:video><p:cMediaNode vol="80000" mute="1"><p:cTn id="{next(n)}"{" repeatCount=\"indefinite\"" if name.startswith(LOOP) else ""} fill="hold" display="0">'
        f'<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="{sid}"/></p:tgtEl></p:cMediaNode></p:video>'
        for sid, ms, name in vids)
    xml = (f'<p:timing xmlns:p="{NS["p"]}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
           f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
           f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>'
           f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{plays}</p:childTnLst></p:cTn></p:par>'
           f'</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn>'
           f'<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
           f'<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
           f'{media}</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>')
    el = etree.fromstring(xml)
    ext = slide._element.find("p:extLst", NS)          # timing 은 extLst 앞에 와야 함
    if ext is not None:
        ext.addprevious(el)
    else:
        slide._element.append(el)


for sl in prs.slides:
    autoplay(sl)

assert len(prs.slides) == TOTAL
prs.save(OUT)
print("저장:", OUT)
