# ONBI Walkthrough 발표 미디어

발표(`onbi_walkthrough.html`)와 백업 PPT(`ONBI_walkthrough_backup.pptx`)에 쓰는 사진은 `img/`, 영상은 `video/`에 둔다.
파일 이름 앞 번호 = 쓰이는 장 번호 (HTML 기준. 4장 STEP 1은 HTML에서 탭 5개, PPT에서는 4~8장 5장으로 펼쳐져 PPT 번호는 그 뒤로 4씩 밀린다). 사진을 바꿀 때는 같은 이름으로 덮어쓰면 HTML은 그대로 반영된다 (PPT는 `scripts/build_pptx.py`로 다시 만든다).

| 파일 | 장 | 내용 | 출처 |
|---|---|---|---|
| 00_onbi_logo_cover.png | 1 표지 | ONBI 로고 (오른쪽 위, 투명 배경, 부제 글씨 삭제, 짙은 남색은 흰색으로 바꿔 어두운 영상 위에서 보이게) | 민규 제공 이미지 가공 |
| 00_samsung_logo.png / .svg | 1 표지 | 삼성 로고 (왼쪽 위) | Wikimedia Commons "Samsung old logo before year 2015.svg" (cairosvg로 PNG 변환) |
| 01_cover_cinematic.mp4 | 1 표지 | 시뮬레이터(kcs_sim) 화면 녹화: 도크 바닥 높이 2.2 m에서 선수 쪽을 보고 카메라가 앞으로만 천천히 약 21 m 나아감, 로봇은 레일로 22 m 다가와 리프트를 올리고 붐을 뻗어 작업. 새벽 하늘, 작업등과 작업자 없음. 예상 경로, 이음선 점선, 개구부 둘레 선은 숨김. 로봇의 가는 가로선이 끊기지 않게 프레임마다 4번 겹쳐 렌더링(스크립트 project-files onbi_walkthrough/cover_mood/film2.js, var.js, 색은 final/enc_dawn.py). | Playwright 프레임 캡처, 카메라 앞으로만 |
| 01_cover_opening.mp4, 01_cover_opening.jpg | 1 표지 (백업 PPT) | 위 영상에 HTML 표지의 영화 오프닝(어둠 → 검은 띠 걷힘 → 제목, 로고)을 입힌 전체 화면 영상과 제목이 뜬 정지 화면. HTML은 같은 효과를 CSS로 재생 | HTML 표지 녹화 |
| 01_cover_poster.jpg | 1 표지 | 위 영상 첫 장면 (도크 바닥 시점, 영상 못 틀 때) | 같은 렌더 |
| 01_cover_yard.jpg | (예비) | 3D 관제 조선소 전경 | ONBI 3D 관제 캡처 (2026-12-15) |
| 02_field_photo.jpg | 2 개요 첫 화면 | 외업 현장: 비계 위에서 선체 외판을 그라인더로 가는 작업자, 크로아티아 Viktor Lenac 조선소 2017-05-11 (민규 선택 E) | U.S. Navy photo by MC2 Michael Feddersen, 170511-N-GL340-010 (public domain), https://commons.wikimedia.org/wiki/File:170511-N-GL340-010_(34446259072).jpg , 16:9 center crop 1600×900 |
| 02_flow_1_see.jpg | 2 요약 | ① 보고: 결함 모인 부분 확대 + 탐지 박스 | archive/study model 0023 plan.json, 원본 (870,215) 560×315 잘라 확대 |
| 02_flow_2_decide.jpg | 2 요약 | ② 판단: 같은 확대 부분의 공구 경로·작업 순서 번호 | 같은 0023 plan.json에서 다시 그림 |
| 02_flow_3_move.jpg, 02_flow_4_inspect.jpg | 2 요약 | 움직임·검사 실제 시뮬레이터 화면 | ONBI 캡처에서 잘라냄 |
| 02_one_raw.jpg, 02_one_clean.jpg, 02_one_paint.jpg | 2 요약 | 결함 하나 따라가기: 같은 확대 부분 원본 / 큰 슬래그 하나 제거 후 / 도장 후 (③·④ 칸) | 0023 원본에서 잘라냄, 슬래그 자리는 주변 강판 무늬로 채움, 도장은 색 입힘 |
| 02_fl_raw.jpg | 2 요약 (사람 네 단계, 손전등 장면) | 우리가 합성한 선체 표면 P-c10-r03 원본 1200×800: 처리 전 · 세정 후 · 도장 후 | 팀 합성 데이터 (_onbi_overview_src/images/before·cleaned·final) |
| 02_overview_human_to_onbi.mp4 | 2 요약 (PPT) | 손전등 시점 사람 네 단계 → 불이 켜지며 ONBI 네 단계, 약 16초 (12-23: 사람 장면 1.8배속, ONBI 네 칸 거의 한 번에) | index.html 2장: 사람 부분은 window.__ovfl(t) 로 프레임 녹화, ONBI 부분은 실시간 녹화. 12-23: 고화질 배경으로 다시 녹화 (가상 시계로 392프레임, project-files/onbi_walkthrough/overview_hires/rec_ppt.js) · 12-23: ONBI 네 칸을 2×2로 크게, 스캔선만 움직임 (14.4초) · 12-23: 네 칸을 작게, 글자는 그림 오른쪽 (C안) |
| 02_overview_final.jpg | 2 요약 (PPT) | 위 영상 마지막 장면 | 같은 녹화 |
| 03_robot_envirobot.jpg | 3 WHY | 워터젯 자석 크롤러 (표면처리) | CMU NREC "Paint Stripping" 페이지 사진 (nrec.ri.cmu.edu) |
| 03_robot_ambpr.jpg | 3 WHY | 고소차 블라스트·도장 로봇 AMBPR | Damen Shiprepair "DSDu takes delivery of five AMBPR robots" (2025-02, damen.com) |
| 03_robot_hhi_spray.jpg | 3 WHY | HHI 선저 자동 도장 스프레이 헤드 | Marine Link "HHI automatic painting" (2014-09) |
| 03_robot_sparrow.jpg | 3 WHY | 검사: 강판에 붙은 자석 등반형 두께 측정 로봇 Sparrow (img/sparrow_thickness_robot.webp를 정사각형으로 잘라 씀) | Enjikalayil Abdulkader 외, "Sparrow", J. Mar. Sci. Eng. 2020, 8(6), 469, CC BY 4.0 |
| 03_why_no_conductor.png | 3 WHY (PPT) | 끊긴 공정 사슬 단계 (둥근 사진 4장, 점선 ✕) | index.html 3장 2단계 캡처 |
| 03_why_onbi_conductor.png | 3 WHY (PPT) | ONBI 띠 + 선으로 이어진 마지막 상태 (영상 포스터) | index.html 3장 3단계 캡처 |
| 03_why_onbi_hop.mp4 | PPT 3 WHY | 로봇 캐릭터가 사진 4장을 징검다리처럼 건너며 공정을 잇고 ONBI 띠·선이 나타남 | HTML WHY 3단계 녹화 (12-16) |
| 04_cine_tools.jpg | 4 STEP 1 줌아웃 ① | 가상 공구 T1~T8 한 줄 (3200×1800, 첫 장면은 T7 끝 확대) | ONBI 시뮬레이터 공구 모델을 따로 렌더 (2026-12-15) |
| 04_fly_T1.webp ~ 04_fly_T8.webp | 4 STEP 1 공구 → 거치대 전환 | 공구 하나씩 투명 배경 그림 (너비 360). 공구 그림에서 태블릿 거치대 칸으로 날아가 꽂힘, T1은 팔이 든 자리로 | 공구 렌더에서 잘라냄 (2026-12-15) |
| 04_real_so101_cut.webp | 4 STEP 1 로봇팔 장면 | 실물 SO-101(직접 조립)과 태블릿, 민규 사진에서 배경 제거 (rembg birefnet + 태블릿 다각형) | 민규 제공 사진 (2026-12-16) |
| 04_pen_holder_design.webp | 4 STEP 1 로봇팔 장면 (왼쪽) | 직접 설계한 펜 홀더 3D 모델 렌더. 출력용 STL(A_Angle_v42f, B_PenFlange_v42h, P_Cap_v41, PW517 v2)을 Fusion 조립 화면과 같은 자세로 맞춤 | docs/fabrication/pen_tool/stl |
| 04_onbi_emblem_dark.webp | 4 STEP 1 마지막 ONBI 장면 | ONBI 공식 로고 엠블럼, 어두운 배경용(흰색·하늘색)으로 바꿈 | 00_onbi_logo.png에서 만듦 (2026-12-16) |
| 00_onbi_logo.png | (원본) | ONBI 공식 로고 원본 (흰 배경) | 민규 제공 (2026-12-16) |
| 04_cine_atc.mp4 / .webm · 04_cine_atc_end.jpg | 4 STEP 1 ② | 시뮬레이터 실제 공구 교체(ATC): SO-101이 T1을 반납하고 T7 롤러를 끼움 (3.5초) / 끝 장면 | So101Scene 헤드리스 렌더 (가상 시계로 한 장씩) |
| 04_cine_pull.mp4 / .webm | 4 STEP 1 ③④ | kcs_sim 한 컷: 레일 로봇 헤드의 팔 → 레일 로봇 전체(6.0초에서 멈춤) → 도크 전체 (13초, 카메라는 한 방향으로 뒤로·위로만) | kcs_sim 자체 렌더러, 카메라 경로 보간 |
| 04_cine_drift.mp4 / .webm | 4 STEP 1 ④~ | 도크 전체에서 카메라가 한 방향으로 아주 천천히 흐르다 멈춤 (20초, 반복 없음, 첫 장면 = 위 영상 끝 장면). 예상 이동경로 끔 | kcs_sim 렌더 (2026-12-16) |
| 04_cine_dock.jpg | 4 STEP 1 ④ | 도크 전체 장면 (영상 포스터), 그 위에 시스템 아키텍처 | 04_cine_pull 마지막 프레임 |
| 04_step1_cinematic.mp4 / 04_step1_poster.jpg | 4 STEP 1 (PPT) | HTML 줌아웃 시네마틱 녹화 (약 41초, 1600×900) / 끝 장면. 12-23: 기중기·도크 줌아웃 두 구간만 1.3배속 (HTML PULL=1.3과 같음). 12-23: 시스템 구성도 화살표 양방향으로 바꾼 뒤 32.4초부터 다시 녹화 | index.html 4장 녹화 |
| 05_lngc_side_zoom.mp4 / .webm | 5 칸 고르기 | LNGC 옆모습 → 좌현 외판 칸 P-c25-r03 줌 (5초, 1600×900) | ONBI 시뮬레이터(kcs_sim) 카메라 렌더, 조선소 건물 숨김 |
| 05_lngc_side.jpg | 5 칸 고르기 | 줌 영상 첫 장면 (처음 화면) | 같은 렌더 첫 프레임 |
| 05_hull_unit_close.jpg | 5 칸 고르기 | 줌 영상 끝 장면, 떠오르는 작업 단위 판 그림 | 같은 렌더 끝 프레임 |
| 05_exec_cell_tablet.jpg | 5 칸 고르기 | 모사 실험 EXECUTION CELL 전체 확대 (SO-101 팔 + 태블릿, P-U050-07) | ONBI 캡처 |
| 05_tablet_plate_flat.jpg | 5 칸 고르기 | 위 그림의 태블릿 판을 펴 놓은 것 (전환 때 판이 태블릿에 딱 맞게 내려앉도록) | 05_exec_cell_tablet.jpg 원근 보정 |
| 05_step2_cinematic.mp4 | STEP 2 (PPT) | HTML 시네마틱 전체 녹화 16.5초 (조명 0.9초 두 번 깜빡임, 선체 위 주황 타원 빛 없음) | index.html STEP 2 장 녹화 (12-22) |
| 06_rail_station_path_3d.jpg | (예비) | 칸 격자·작업 단위·다음 경로 | ONBI 3D 관제 캡처 |
| 06_rail_robot.jpg | (예비) | 레일 로봇 전체 (스테이션 S7/21) | ONBI 3D 관제 캡처 |
| 06_rail_head.jpg | (예비) | 작업 헤드 근접 | ONBI 3D 관제 캡처 |
| 06_rail_unit_travel.mp4 | 6 레일 로봇 | 레일 이동(먼 시점) → 헤드 근접: 스테이션 칸 표시, 지나온 작업 단위만 번호와 함께 경로로 이어짐 (예상 경로 없음). 자막은 C안: 상자 없이 흰 글자 + 가리키는 선, 한 번에 둘까지 (21초, 5배속) | kcs_sim을 PC 브라우저에서 자막 없이 녹화(+프레임별 화면 좌표) → 클라우드에서 자막·선·칸·경로 합성 (12-16) |
| 06_rail_unit_travel.jpg | 6 레일 로봇 | 위 영상의 포스터 (첫 장면) | 위 영상에서 추출 |
| 07_scan_plate.jpg | 7 표면 보기 | 스캔 연출 바탕 칸 사진 (상자는 HTML이 그림) | rendered_tiles P-c43-r07_tab.jpg |
| 07_yolo_scan.mp4 | 7 STEP 4 | 백업 PPT용 녹화 (학습 데이터 패널 포함 전체): ① YOLO 스캔 → ② 경유점 → ③ 작업 우선순위 판단 (팀 보호도장 작업 흐름도 Mermaid가 판단 칸을 차례로 비춤) → ④ 우선순위대로 경로 (41초, 12-22 단순화한 흐름도로 다시 녹화) | HTML 슬라이드를 Playwright로 프레임마다 window.__s4(t) 찍어 합침 (12-16) |
| 07_yolo_path_end.jpg | 7 STEP 4 | 위 영상의 끝 장면 (PPT 포스터) | 위 영상에서 추출 |
| 07_train_renders.jpg | 7 STEP 4 | 학습 데이터 패널: 3D로 렌더한 강판 사진 12장 + 정답 상자 (전체 2,316장, 상자 55,740개, 결함 7종) | frontend/public/assets/rendered_tiles 의 _tab.jpg + _labels.json 으로 합성 (12-15) |
| 07_yolo_labels_overlay.jpg | (예비) | 칸 P-c43-r07 렌더 위 학습 정답 상자 193개 (결함 7종 색) | rendered_tiles P-c43-r07_tab.jpg + _labels.json 으로 그림 |
| 07_dataset_4states.jpg | (예비) | 같은 칸 4가지 상태 렌더 | 시뮬레이터 렌더 데이터셋 |
| 08_tool_T{1..8}_*.mp4 / .jpg | 8 STEP 5 | 공구별 표면 영향 (T1 와이퍼 … T8 스프레이), 각 공구가 맞는 오염(기름·슬래그·비드·녹·블라스트·분진·스트라이프·도장)을 작업하는 근접 장면, 7초 반복, 점선 구역·경로선 없음 12-23: T8은 0.6배속(23.2초) → 보간 프레임이 일렁여서 같은 판·같은 공정을 시뮬레이터에서 다시 녹화 (23.2초, 30 fps, 보간 없음, 카메라는 한 방향으로만 천천히) | 모사 실험 탭 SO-101 시뮬레이터, 공정 1~4단계만 돌리고 카메라가 공구를 아주 천천히 따라가고 작업 속도는 절반 (민규: 어지럽지 않게 + 깔끔한 판 사용 → 작업 단위 P-U051-07 판(가로 용접선 한 줄)에서 12-16 재녹화, 800×500, 20 fps; T1·T2는 공정이 짧아 느리게 늘림. T7·T8은 같은 판을 한 번에 이어 찍고, T8은 스프레이가 이음부 띠 전체를 덮을 때까지 빨리 감은 뒤 다 칠한 판을 한눈에 보여 주며 끝남 — 민규: 완전히 작업된 판 하나) |
| 08_tools_grid.mp4 / .jpg | PPT 8 | 위 8개를 4×2로 합친 영상 (12-23: T8에 맞춰 23.2초, 나머지는 반복) | ffmpeg xstack (12-15, 12-23) |
| 08_path_plan.png | (예비) | 스테이션 묶음과 작업 순서 | 경로 계획 그림 (12-12) |
| 08_blast_boundary_path.jpg | (예비) | 블라스팅 경계 경로 | 12-14 캡처 |
| 09_exec_cell.jpg | 9 실행 | EXECUTION CELL (시뮬레이터 팔) | ONBI 캡처 |
| **09_real_so101_arm.mp4** | 9 실행 | **실제 SO-101 팔 영상 1분 — 아직 없음, 이 이름으로 넣으면 됨** | 민규 제공 예정 |
| 09_s2r_w01_before_after.png | 9 실행 | W01 지그재그 보정 전후 | Sim-to-Real 실험보고서 1215 그림 1 |
| 10_dft_look_vs_map.jpg | (미사용, Step 7 삭제) | 보이는 도장 vs DFT 지도 | 12-14 캡처 |
| 10_dft_map.jpg | (미사용, Step 7 삭제) | 칸 위 DFT 지도 | 12-14 캡처 |
| 11_db_process.mp4 / .jpg | STEP 7 | 강판 한 장(P-U050-07)이 표면처리 → 청소 → 도장 → 검사를 거치는 영상 (30.6초, 오른쪽 DB 표와 같은 시각으로 움직임) | So101Scene 헤드리스 녹화 (12-22), 스크립트는 프로젝트 파일 step7_db/scripts |
| 11_db_blast.webm | 10 STEP 7 | 왼쪽 작업 영상 (08_tool_T5_blast.mp4의 webm, 헤드리스 녹화용) | ffmpeg VP9 (12-15) |
| 11_db_record.mp4 / .jpg | PPT STEP 7 | HTML STEP 7 녹화 (공정 4개 → 표 8개, 실제 작업 33번 기록 → 습도 120 % CHECK 거부 → 비상정지) | window.__s7(t,u,a,p,vt) 프레임 녹화, 화면 전체 1600×900, 40.8초 (12-22) |
| 11_estop_btn.webp | STEP 7 | 비상정지 버튼 (3D 모델 렌더 11장, 왼쪽부터 튀어나온 상태 → 눌린 상태) | three.js 렌더, 소스는 프로젝트 파일 step7_db/scripts/estop_button (12-22) |
| 11_backend_db_flow.png | (예비) | 슈퍼바이저 → FastAPI → DB → 화면 | 발표자료 핵심 정리 그림 |
| 12_monitoring.jpg | STEP 8 | 관제·로그 탭 (LIVE, 3D 선체 진행·작업 시간) | 192.168.0.54:5174 대시보드 캡처(LIVE) 2026-12-16, 1600×900 @2 (Edge 헤드리스) |
| 12_qa_report.jpg | STEP 8 | QA 리포트 탭 (DEMO 예시 답 + 작업 보고서 생성, 민규 결정) | 192.168.0.54:5174 대시보드 캡처 2026-12-16 |
| 12_side_qa.jpg | STEP 8 | QA 리포트 탭이 선택된 왼쪽 메뉴 | 192.168.0.54:5174 QA 리포트 탭(LIVE) @2 캡처의 왼쪽 메뉴 (12-16) |
| 12_monitoring_hull.jpg | STEP 8 | 흩어진 완료 칸 3개를 지운 관제 화면 (완료 칸은 HTML 이 연속으로 그림) | 12_monitoring.jpg 편집 (12-16) |
| 12_monitoring_hull_sharp.jpg · 12_monitoring_sharp.jpg | STEP 8 | HTML 이 실제로 쓰는 관제 화면(선체 · 왼쪽 메뉴). 선체 그림은 원본(12_monitoring_hull.jpg, 3200×1800)의 선체 띠(y 300~900)만 가는 선을 3 px 로 굵게(MaxFilter 3) 한 뒤 2400×1350 으로 줄임: 브라우저가 3배 줄이면 격자 세로선이 사라지고 들쭉날쭉해져서 줄어든 뒤 모습을 미리 맞춤. 왼쪽 메뉴 그림은 UnsharpMask(radius 2, 130%). (영상으로 재생해 보았으나 브라우저가 영상을 줄여 그릴 때 더 흐려져서 쓰지 않음) | PIL 가공 (12-22) |
| 12_monitoring_hull_w{900…2400}.jpg · 12_monitoring_w{…}.jpg · 12_side_qa_w{…}.jpg | STEP 8 | 관제 화면 첫 장면의 크기별 그림 (폭 900·1000·1100·1200·1320·1440·1600·1800·2000·2400). HTML 이 화면에 그려지는 가로 픽셀(틀 폭 × 화면 배율)에 가장 가까운 것을 골라 씀. 원본 3200×1800 을 라이브러리로 그 크기에 맞춰 줄이고 UnsharpMask(radius 1.0, 150%)로 글씨를 또렷하게 함, 선체 그림은 줄이기 전에 가는 선을 굵게(MaxFilter 3). 칸으로 확대할 때는 12_monitoring_hull_sharp.jpg(2400) | PIL 가공 (12-23) |
| s8_closed·slag·temp·load·volt·resid·spatter·sum·att.jpg, s8_slag_tall·att_tall.jpg | STEP 8 | 칸 작업 장면. 실제 대시보드 캡처(1920×1080)와 패널을 길게 이어 붙인 2장을 HTML 이 커서·클릭·스크롤 애니메이션으로 보여 준다 (영상 아님): 슬래그 회차 상세 → 모터 그래프 탭 → 스패터 진행 요약·회차 상세. 작업 표면은 P-c25-r03 예전 기록 사진, 공정 데이터는 가짜, 모터 그래프는 목업 | 임시 백엔드(8081) 대시보드를 Edge 헤드리스로 캡처 (12-16) |
| 12_step8_follow.mp4 / .jpg | STEP 8 (PPT) | HTML STEP 8 장면 녹화, 알림함 창 전(0~31.4초)은 프레임 단위 2배 해상도(3200×1800) 캡처로 다시 만들어 2560×1440 으로 인코딩, 그 뒤는 기존 영상 (관제·로그 → 끝난 칸 → 작업 #33 실제 기록 영상 → 알림함 재작업 → Q&A, 71초) | Playwright recordVideo of index.html#12 with window.__s8(n) (12-16); 0~8.7초(관제 화면 → 확대·스캔 선 → 칸 테두리가 커지며 작업 화면)는 12-23 새 연출로 프레임 단위 다시 녹화, 그 뒤는 그대로 |
| 12_exec_cell.mp4 | STEP 8 | 작업 단계 장면 왼쪽 아래 작은 화면: EXECUTION CELL 시뮬레이터에서 SO-101 팔이 태블릿 위 판을 니들 → 그라인더 → 와이어 → 블라스트 → 진공 순서로 작업 (26초, 카메라 고정) | So101Scene 단독 페이지 + Playwright clock 녹화 (12-16) |
| 13_tobe_rail.mp4 | 로드맵 (마지막 장) | S자 길: 지나온 길(자동) → 한계점 → 실물 모형 시험 → 실제 선체 → 조선소 생산관리(스마트 AI 조선소 도착) → "감사합니다" (PPT용, 30.1초, 1600×900) | index.html #tobe 녹화, 로드맵 스레드 v6 기대 효과 장면 삭제 (12-22) |
| 13_tobe_end.png | 로드맵 (마지막 장) | 마지막 "감사합니다" 화면 (PPT 영상 포스터) | 같은 장 스크린샷 v6 기대 효과 장면 삭제 (12-22) |
| 13_tobe_block.jpg | 로드맵 "실물 모형 시험" | 도크 위로 들어 올리는 실제 선체 블록 (USS John F. Kennedy CVN 79 선미, 2017-06-22, 우리 시험 사진 아님) | U.S. Navy photo/Released, 170622-N-N2201-140, https://www.dvidshub.net/image/3512386 , DVIDS 이용 조건 적용 (public domain 표시는 확인 못 함), 정사각 crop 480×480 |
| 13_tobe_lng.jpg | 로드맵 "실제 선체" | 실제 LNG 운반선 Norman Lady, Cove Point 입항 | U.S. Coast Guard photo by CWO Donnie Brzuska (public domain), https://www.dvidshub.net/image/1074290 , 정사각 crop 480×480 |
| 02_fl_ground.jpg | 2 OVERVIEW ③ | 02_fl_raw.jpg 위 용접선 띠에 그라인더 결(호 모양 긁힘)을 합성한 그림 | 직접 만듦 |
| fonts/nanum_pen_script_sub.woff2 | 2 OVERVIEW ② | Nanum Pen Script(OFL) 중 "용접 슬래그" 글자만 남긴 부분 폰트 | Google Fonts |
| 09_s6end_slide.png | STEP 6 결론 (PPT) | HTML 장 스크린샷: 같은 W01 지그재그 학습 전 2.93 mm(빨강) / 학습 후 0.83 mm(초록), 실제 크기. 오른쪽에 09_s2r_real_run.mp4를 얹음 | index.html #s6end 스크린샷 (12-22) 12-23: 표본 27,215개로 고치고 설명 한 줄 추가, 결론 장을 강화학습 앞(13번)으로 옮김. 12-23: 글자 자리를 옮긴 화면으로 다시 만듦. |
| 09_s6rl.mp4 / 09_s6rl_end.jpg | STEP 6 ④ 강화학습 (PPT) | 방식 → 1차의 한계 → 2차 세 장면 (20.6초) | index.html #s6rl을 window.__s6rl(t)로 녹화, 강화학습 스레드 v6 (12-22) 12-23: 표본 27,215개로 고치고 설명 한 줄 추가, 결론 장을 강화학습 앞(13번)으로 옮김. 12-23: 글자 자리를 옮긴 화면으로 다시 만듦. |
| 02_fl_paint2.jpg | 2 OVERVIEW ④ | 판 모양(흰 선 사이)을 따라 매끄럽게 칠한 면, 02_fl_ground.jpg와 같은 영역 | 직접 만듦 |
| 02_fl_grinder_photo.webp | 2 OVERVIEW ③ | 그라인더를 쥔 손(위·뒤에서 본 1인칭 방향)을 오려 냄, 팔은 화면 밖 어둠으로 이어지게 늘림. 출처: Sid Mbog, "Aiguisage d'une machette à la meule.jpg", Wikimedia Commons, CC BY-SA 4.0 (sha1 564421178c…). 고친 이미지도 CC BY-SA 4.0. 12-23: 만든 소매는 빼고, 두 팔이 손전등 빛 밖 어둠 속으로 어두워지며 사라지게 함 | Wikimedia Commons (12-22) |
| 02_fl_inspect.webp | 2 OVERVIEW ④ | 1인칭으로 측정기 본체를 들고 프로브를 대는 두 손을 오려 냄, 로고 지움, 화면 숫자 지움(HTML이 285 µm 표시), 왼팔 소매는 같은 사진에 찍힌 실제 검은 니트 소매를 아래로 이음. 출처: Grey and red fairy, "Ultraschallschichtdickenmessung.jpg", Wikimedia Commons, CC BY-SA 4.0 (sha1 84045af4fc…). 고친 이미지도 CC BY-SA 4.0. 12-22: 누끼 다시 땀(엄지·검지 사이 접힌 손가락은 원본대로 살림). 12-23: 오른팔에 만든 소매는 빼고 손목을 가늘게, 팔이 빛 밖 어둠 속으로 사라지게 함. 왼팔 소매는 사진 속 실제 소매 | Wikimedia Commons (12-22) |
| 09_s6res.mp4 / 09_s6res_end.jpg | STEP 6 ① 잔차 학습 (PPT) | 회차별 도형과 벗어난 방향 삼각형 화살표(길이 2.5배) + 최종 모델 결과, 전체 화면 녹화 14초 (12-23, step6_arrows/triangles_B) | index.html #s6res를 window.__s6res(t)로 녹화, STEP 6 그래프 스레드 v7 (12-22) |
| 02_fl_hd_raw.jpg, 02_fl_hd_ground.jpg, 02_fl_hd_paint.jpg | 2 OVERVIEW 손전등 장면 배경 | 12-23 고화질 교체(02_fl_raw·ground·paint2 대신 사용). 같은 칸 P-c10-r03의 표면 맵을 2배 해상도(4784×3384)로 다시 만들고 화면에 보이는 부분만 Blender Cycles로 렌더한 3200×1800 그림: 처리 전 · 그라인딩 후 · 도장 후. 용접선·흰 테두리 위치는 전과 같고, 작은 자국의 모양과 위치는 조금 다름 | 팀 합성 데이터, 스크립트는 project-files/onbi_walkthrough/overview_hires |
| 09_s6exp.mp4 / 09_s6exp_end.jpg | STEP 6 ② 가설 실험 (PPT) | 오른쪽 그림 세 줄을 줄이고 여백을 넓힌 화면, 전체 화면 녹화 12.7초 (12-23) | onbi_walkthrough.html #s6exp를 window.__s6exp(t)로 녹화(1600×900, 15 fps) |
