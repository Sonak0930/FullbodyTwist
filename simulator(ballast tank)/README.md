# 밸러스트 탱크 자석 보행 로봇 · 가능성 데모

최종 시뮬레이터를 만들 팀원에게 "이런 방식이 가능하다"는 것을 보여 주기 위한 목업이다.
실물 로봇팔·태블릿과의 연동은 없고, 모든 동작은 그래픽스 안에서만 일어난다.

- **실행:** `index.html` 더블클릭 (three.js 를 CDN 에서 받으므로 인터넷 필요)
- **화면:** 왼쪽 3인칭 뷰, 오른쪽 로봇 카메라 1인칭 뷰
- **로봇:** 발끝에 전자석이 달린 4족 거미형 크롤러 (원본 디자인). 바닥(스트링거)·외판·내판에 붙어 걷고, 면을 옮겨 붙을 수 있다. 등에 그라인더를 든 로봇팔, 몸통 앞 아래쪽에 카메라
- **강판 텍스처 매핑:** 나노바나나로 만든 실척(1000×562 mm) 강판 이미지 20장(`source_tex/`, 외판·내판 / 웹 프레임 / 탑재 이음 / 바닥 각 5장)을 용접선 좌표계 띠로 잘라 3D 용접선 위에 이어 붙인다: 종늑골 이중 필릿(벽), 웹 프레임 보강재 필릿(웹 면), 탑재 이음(x=7.5 벽·바닥), 벽-바닥 모서리 필릿(바닥 가장자리). 띠 가장자리는 투명하게 녹여 맨판 프라이머(같은 이미지에서 잘라 이음매 없게 만든 0.31 m 패치)와 섞는다. 묶음 파일은 `tex_assets.js` (`gen_tex_assets.py` 로 생성, 이미지마다 용접선 위치·방향 포함).
- **1인칭 검출 박스:** `tex_dataset/` 초벌 라벨(5클래스: 비드 돌출·슬래그·스패터·손상 프라이머·녹)을 카메라 화면에 투영한 것 (실시간 YOLO 추론 아님). 스패터·녹은 6 cm 묶음으로 처리한다.
- **6자유도:** 슬라이더를 움직이면 자유 이동 모드로 바뀌어 X·Y·Z·Roll·Pitch·Yaw 를 직접 조정
- **조작:** W/S 앞뒤, A/D 옆, C 벽 오르기/내려오기, G 카메라가 보는 곳 작업, "자동 순회" 버튼 (배속 최대 16×)
- **작업 순서 (순서도 B1~B5):** 작업 위치마다 B1 슬래그 치핑(니들 스케일러, 면형 반복) → B2 스패터 제거(그라인더, 점형) → B3 비드 돌출 연삭(디스크 그라인더, 선형 추종) → B5 손상 프라이머·녹 전처리(파워 브러시, 선형 추종). B4 날카로운 모서리는 형상 정보라 이미지 라벨이 없어 제외. 처리한 자리는 공구별 맨 강재 자국이 남는다.
- **자동 순회 범위:** 가운데 칸(x 5~10 m, 탑재 이음 포함)의 바닥 → 외판 → 내판. 벽에서는 몸이 종늑골 플랜지 위에 걸쳐 종늑골 사이 가운데에 선다. 16×로 약 2.6분, 약 95% 처리 (종늑골 웹 바로 옆 필릿 뿌리 일부는 팔이 닿지 않아 남는다). 웹 프레임 면은 텍스처만 있고 순회하지 않는다.

## 탱크 형상 — 1차 버전 (참고용, 현재는 아래 2차 조사 기준)

로봇개가 걸어서 이동하는 상황이므로, **이중선측(double side) 밸러스트 탱크의 한 층**을 모델링했다.
바닥은 아래 스트링거(수평 거더) 판, 천장은 위 스트링거 판이고, 양옆은 외판(side shell)과 내판(inner hull)이다.

| 항목 | 데모 값 | 근거 |
|---|---|---|
| 이중선측 폭 | 2.5 m | 이중선측 탱크 최소 폭 2 m ([NRC, Tanker Spills 부록 E](https://www.nationalacademies.org/read/1621/chapter/14)) |
| 스트링거 간 높이 | 3.5 m | 가정값 (선박마다 다름) |
| 웹 프레임 간격 | 4.0 m | 가정값 (선급 규칙·선형에 따라 다름) |
| 종늑골(longitudinal) 간격 | 0.85 m, L형강 깊이 0.35 m | 600~1100 mm 범위에서 선택 ([Sefrian Peinado 학위논문](https://matheo.uliege.be/bitstream/2268.2/13281/4/Marcos_Sefrian_Peinado_Master_Thesis_URO.pdf)) |
| 웹 프레임 출입구 | 600 × 800 mm, 하단 높이 150 mm | 최소 600 × 800 mm, 바닥에서 600 mm 이하 ([IMO MSC.1/Circ.686](https://deutsche-flagge.de/de/redaktion/dokumente/interpretationen/solas/xi-1/msc-1-circ-686-guidelines-on-the-means-of-access-to-structures-for-inspection-and-maintenance-of-oil-tankers-and-bulk-carriers.pdf)) |
| 스트링거 해치 | 600 × 800 mm + 수직 사다리 | 수평 개구 최소 600 × 600 mm (같은 문서) |
| 조명 | 없음 (로봇개 헤드라이트만) | 밸러스트 탱크는 조명이 없고 좁은 출입구·미끄러운 바닥 등 위험 요소가 많음 ([arXiv 2404.19045](https://arxiv.org/html/2404.19045v1)) |

구조 용어 참고: 이중저의 거더·플로어, 종늑골 정의 ([MARDEP 안내문](https://www.mardep.gov.hk/en/msnote/pdf/msin1253anx1.pdf), [Marine Insight](https://www.marineinsight.com/design-of-ships-bottom-structure/)).

## 구조 조사 (2차, 2026-12-05) — 다음 버전의 근거

1차 버전(위 표)은 실제 탱크와 많이 달랐다. 공개 자료로 다시 확인한 내용이다.

- **밸러스트 탱크는 J(또는 U)자형 한 공간:** 이중저 + 호퍼 + 이중선측이 이어진 "J-ballast tank" ([IACS 이중선체 유조선 검사 지침 Fig.4](https://www.iimsaustralia.com.au/wp-content/uploads/2015/12/IACS-Double-Hull-Oil-Tankers-Guidelines-for-Surveys.pdf), [Tasneef 유조선 구조설계 가이드](https://www.tasneefmaritime.ae/wp-content/uploads/files/pdf_guide/Guide_for_the_structural_design_of_oil_tankers_(2016).pdf)). 부재명: vertical web in wing ballast tank, horizontal girder(stringer), side/inner hull longitudinal, hopper web, floor, girder.
- **웹 프레임 = 링 구조:** 선측·호퍼·이중저를 한 바퀴 도는 판 구조이고, 큰 라운드 개구(lightening/access opening)가 위아래로 이어진다 (Tasneef Fig.7 웹 프레임 링 FE 모델, [DSME VLCC 구조설계 논문](http://tscforum.org/TSCF/bfiles/6/Paper%202.3%20VLCC%20Structural%20Design.PDF) Fig.1~4 단면도).
- **스트링거:** 이중선측에 3~4단 (DSME VLCC: 원래 3단, SOLAS PMA 때문에 1단 추가). 스트링거 간격은 6 m 이하, 각 웹에는 스트링거·탱크 바닥 위 600 mm 이내에 출입구 (Tasneef 가이드 PMA 절).
- **간격:** 종늑골 간격 유조선 0.74~1.05 m (Tasneef 설계 사례: 제품선 0.740/0.863, 아프라막스 0.754~0.920, VLCC 0.910/1.046). 웹 프레임 간격 약 4~5 m (수에즈막스 4.8 m, VLCC 5.0~5.2 m, 비공식 자료). 이중저 높이 ≥ min(B/15, 2.0 m).
- **종늑골 관통부:** T형 종늑골이 웹을 지날 때 슬릿형 컷아웃 + 러그/칼라 판, 스트링거와 만나는 곳에 브래킷 (DSME 논문, Tasneef Fig.60).
- **실측 탱크 크기:** 이중선측 폭 2.5 m(유조선), 4.8~5.5 m(FPSO), 출입구 0.8×0.6 m, 1.2×0.6 m, 1.3×0.6 m, 이중저 최소 0.7×0.5 m ([arXiv 2404.19045](https://arxiv.org/html/2404.19045v1)).

## 표면처리 조사

- 도장 전 2차 표면처리는 블록 조립 후 용접·열로 상한 부위에 집중된다: 탑재 이음(erection joint) 용접부는 Sa 2½ 블라스팅 또는 St3 동력공구 처리, 손상 부위 2% 이하 ([AkzoNobel Intergard 7500](https://marinecoatings.brand.akzonobel.com/m/4eb1b868b7b9b38f/original/Intergard_7500_IMO_PSPC_WBT_eng_A4_20200701.pdf), [Hempel IMO PSPC 가이드](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Application-Methods/IMO-PSPC-Ballast-Tanks.pdf)).
- 날카로운 스패터는 디스크 샌더·그라인더로 둔하게, 용접 비드 연삭, 자유단 3회 모서리 연삭(PSPC), 용접부를 "광택 내지" 말 것 ([ABS 도장 가이드](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf), [amarineblog PSPC](https://amarineblog.com/2017/07/29/pspc-performance-standard-for-coating-of-ballast-tanks/)).
- 사진 자료 후보: MARAD/NSRP 1982 "Japanese Shipbuilding Surface Preparation" (DTIC ADA443635), 1993 NSRP 밸러스트 탱크 표면처리 보고서 (ADA458144) — 미국 정부 공개 자료지만 자동 접속은 막혀 있음. JSTRA 표면처리 사진 기준(St3/St3+).

## 다시 만들 때 바꿀 수 있는 것

- 실제 대상 선박의 도면이 있으면 위 표의 가정값(스트링거 높이, 웹 프레임 간격)을 바꾼다. `index.html` 맨 위 `TANK`, `FRAMES`, `LONGI` 상수.
- `assets.js` 는 `gen_assets.py` 로 만든다 (학습 이미지 + YOLO 라벨을 base64 로 묶음).

## 변경 이력

- 2026-12-05: 첫 버전 (단순 직육면체 탱크)
- 2026-12-05: 이중선측 탱크 구조로 재구성, 작업 중 카메라 흔들림 수정
- 2026-12-05: VLCC 이중선측 한 층(폭 3.0 m, 높이 5.0 m, 웹 간격 5.0 m, T형 종늑골 0.9 m)으로 재구성. 로봇개를 자석 발 거미 로봇으로 교체. 학습 이미지를 라벨 크롭 데칼(255개 중 241개 배치)로 용접선 옆에 배치. 자동 순회로 241개 모두 도달·제거 확인. 3인칭 카메라는 면을 옮겨 붙으면 자동으로 다시 맞춤
- 2026-12-05: 스패터가 안 보이던 문제 수정 — 작은 데칼 확대(최대 3배), 데칼 재질을 판 색과 맞춰 하얗게 날아가던 것 수정, 그라인딩 중 1인칭 줌인. 배치 228개, 전부 도달·제거 확인
- 2026-12-05: 카메라 팬/틸트 조작 제거, 작업면 법선 방향으로 고정. 작업 위치를 카메라 바로 아래로 맞춤. 3인칭 뷰의 검은 선 수정 (용접 비드 텍스처 복제본에 이미지가 안 들어가 검게 렌더되던 버그, weld.png 투명 배경도 회색으로 평탄화)
- 2026-12-05: 매핑을 생성 강판 텍스처 20장으로 교체 — 이미지의 용접선을 실제 용접선(종늑골·보강재 필릿, 탑재 이음, 벽-바닥 모서리)에 맞춰 띠로 붙임(318개), 초벌 라벨 5클래스를 결함 목록으로 투영, 작업을 순서도 B1→B2→B3→B5 공구·경로로 나눔(니들 스케일러/그라인더/파워 브러시), 자동 순회를 가운데 칸으로 줄임, 벽 작업 위치를 종늑골 사이로 옮겨 1인칭 검출이 종늑골 웹에 가려지던 문제 수정, 맨판을 생성 이미지의 프라이머 패치로 바꾸고 조명 세기를 그에 맞춤. 이번 매핑에서 텍스처로 대체된 3D 비드·St3 밴드와 옛 데칼(`assets.js` 의 ATLAS/CROPS)은 쓰지 않는다.
