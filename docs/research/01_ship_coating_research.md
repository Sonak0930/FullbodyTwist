# 선박 도장 시뮬레이터 고도화: 자료조사 결과와 계획

## Context
`brushset_test` 시뮬레이션을 실제 선박 도장 공정에 맞추기 위한 자료조사다. 1번(유분 오염)을 먼저 조사했고, 남겨주신 질문의 답과 1~8번 조사 계획을 정리했다.

출처 약칭 (쪽 번호는 모두 **PDF 파일 기준**)
- **ABS17**: [ABS 2017, 122쪽](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf)
- **ABS구판**: [ABS 구판, 192쪽](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf)
- **PSPC**: [IMO MSC.215(82)](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf)
- **Hempel**: [표면처리 지침 2020](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf)

---

## A. 질문에 대한 답

### A1. 검사는 "육안 + UV"인가?
대체로 맞지만 비중이 다르다. PSPC가 **요구하는 것은 육안검사**이고(p.10), UV(형광등)는 **보조 수단**이다([ABS구판 p.78](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf#page=78)). 일부 합성유는 형광을 내지 않아 UV만으로는 부족하다.

### A2. 탈지제는 일반 청소 용액과 다른가?
기름을 녹여 **물에 씻겨 나가게 만드는 전용 세정제**(알칼리계·유화계)다. 도장 전용이라 씻은 뒤 잔류물, 특히 이온성 잔류물이 남지 않아야 한다([ABS17 p.43](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43)).

| 방법 | 어떻게 하나 | 쓰는 곳 | 출처 |
|---|---|---|---|
| 알칼리·유화 탈지제 | 표면에 **분사** → 반응 시간 → 청수로 헹굼 | 넓은 면 (ABS 권장) | [Hempel p.2](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf#page=2) |
| 용제 | 용제 묻힌 **헝겊**으로 닦음 | **좁은 면만**. 기름이 옮겨 묻을 위험 | [Hempel p.2](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf#page=2) |

제품 예: 5~10분 두었다가 저압 청수를 많이 써서 헹구고, 마르게 두면 안 된다([Altex P40](https://api.altexcoatings.com/download.cfm?download=pds&productid=500)). 원액 분사 후 심한 곳은 솔질하고 거품이 없어질 때까지 헹군다([Spray Nine](https://www.spraynine.com/wp-content/uploads/2022/tds/30232.pdf)). 둘 다 특정 제품 설명서이며 조선 규정은 아니다.

### A3. 청수 세척은 물을 쏘는 것인가, 젖은 헝겊인가?
청수(fresh water)는 소금기 없는 물이고, **기본은 압력수를 쏘는 것**이다. 양동이와 헝겊만으로 헹구면 잔류물이 남기 쉬워 주의하라고 한다([ABS17 p.43](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43)).
- 압력: 최소 7~10 bar, 높을수록 빠름 ([Hempel p.2](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf#page=2))
- 선체 외판 세척 교육자료는 200 bar 이상, 부채꼴 노즐을 **표면에서 60 cm 이내로 띄우고**, 패스를 겹쳐서 ([Corrodere](https://applicator.corrodere.com/lessons/1151/demo))
- 두 수치는 대상과 목적이 달라 차이가 난다. 블록 탈지용 압력을 하나로 정한 문서는 찾지 못했다.

**60 cm는 부채꼴의 폭이 아니라 노즐과 표면 사이의 거리(최대값)다.** 표면에 닿는 폭은 거리와 노즐 각도로 정해진다.

`폭 = 2 × 거리 × tan(분사각 ÷ 2)`

| 거리 | 분사각 15° | 분사각 25° | 분사각 40° |
|---|---|---|---|
| 30 cm | 약 8 cm | 약 13 cm | 약 22 cm |
| 60 cm | 약 16 cm | 약 27 cm | 약 44 cm |

거리·분사각의 출처는 [03 문서](03_washing_nozzle_and_visual_inspection.md)에 있다. 시뮬레이터의 작업면은 30 × 20 cm다.

### A4. 닦는 면적은 원인가 직사각형인가? 주변으로 튀거나 번지나?
| 항목 | 문서 근거 |
|---|---|
| 물 분사 자국 | **부채꼴 노즐**(Corrodere). 면에서 길쭉한 띠가 된다는 것은 내 추론 |
| 분사 폭(cm) | 거리·노즐에 따라 달라짐. 블록 탈지용 값은 **없음** |
| 헝겊의 모양·크기 | **문서 없음** |
| 붓으로 닦으면 | 기름이 **더 넓게 번짐** ([ABS17 p.43](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43), 사진 p.44) |
| 용제 헝겊 | 기름이 제거되지 않고 **옮겨질 수 있음** ([Hempel p.2](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf#page=2)) |
| 블라스팅·그라인딩을 먼저 하면 | 기름이 퍼짐 ([ABS17 p.43](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43)) |
| 물이 튀거나 흘러 주변이 오염되는 범위 | **문서 없음** |

따라서 "번진다"는 것은 근거가 있지만, **얼마나 번지는지는 임시값**으로 표시해야 한다.

### A5. 헝겊을 원으로 표현하는 게 나을까?
**결정(2026-12-11): 헝겊의 모양과 크기는 임의로 정한다.** 현재 코드의 헝겊 접촉 영역은 지름 50 mm 원이다(`brushset_test/g1.js:29-30`).

### A6. 녹은 어떻게 제거하나?
| 방법 | 특징 | 출처 |
|---|---|---|
| **블라스팅** (연마재 분사) | 가장 효과적. 넓은 부위 | [ABS17 p.47, 48](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=47) |
| 동력공구 (그라인더, 와이어 휠, 니들건) | 용접부·모서리·국부 보수용 | [ABS17 p.48](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=48) |
| 수공구 (스크레이퍼, 치핑 해머) | 들뜬 녹만. 느림. 와이어 브러시는 표면을 반들거리게 해 악화 가능 | [ABS17 p.49](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=49) |
| 워터젯 | 녹·염분 제거. 표면 거칠기는 못 만듦 | [ABS17 p.47, 48](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=47) |

PSPC 기준: 블록 단계의 용접부는 Sa 2½(블라스팅). 탑재 이음부는 St 3(동력공구) 이상, 가능하면 Sa 2½ (p.9).

### A7. 프라이머를 바르는 게 도장인가? 손상되면?
맞다. 프라이머도 도장의 한 층이다. 다만 조선에서는 두 가지를 구분한다.
- **숍프라이머**: 강판 입고 직후 바르는 얇은 **임시 방청 도료**
- **본도장**: 블록 조립 후 올리는 실제 보호 도막(에폭시 등)

공정 순서 ([PSPC p.9~10](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf#page=9), [ABS17 p.91](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=91), [ABS구판 p.74](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf#page=74))
1. 강판 블라스팅 → 숍프라이머
2. 절단·용접·블록 조립 (이때 프라이머가 타거나 벗겨지고 기름이 묻음)
3. 육안검사, **유분 제거**
4. 2차 표면처리: 모서리·비드 연삭, 스패터 제거, **손상된 프라이머와 용접부 블라스팅(Sa 2½)**
5. 먼지 제거, 염분 검사
6. **본도장**: 스프레이 2회 + 붓 도장(stripe coat) 2회 (순서는 A9)
7. 블록 탑재 후 이음부 처리와 도장

즉 손상된 프라이머는 4에서 제거하고, 숍프라이머를 다시 바르는 대신 6의 본도장이 덮는다. 손상 없고 본도장과 호환이 확인된 숍프라이머는 남길 수 있다.

### A8. 사진 12-8 위치
보내주신 화면(FIGURE 1·2, 아래쪽 86)은 **ABS17(2017년판)**이라 12-8이 없다. 12-8은 **구판**에 있다.

**여기를 열면 된다 → [ABS 구판 98쪽](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf#page=98)**

| | 맞는 파일 (구판) | 보신 파일 (2017) |
|---|---|---|
| 전체 쪽수 | 192 | 122 |
| 바닥글 | "...INSPECTION, MAINTENANCE AND THE APPLICATION..." | "...APPLICATION AND INSPECTION... 2017" |
| 12-8 | PDF 98쪽 (종이에 찍힌 번호 86) | 없음 |

PDF 뷰어의 쪽 입력칸에는 **98**을 넣는다. 비슷한 사진(분필 자국·흄·유분) 8-4는 같은 구판 75쪽에 있다.

### A9. 본도장은 붓이 먼저인가, 스프레이가 먼저인가?
**결정(2026-12-11): 시뮬레이터는 스프레이를 먼저 한다.**

**순서는 규정되어 있지 않다** ([ABS17 p.91](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=91)).
- 권장: 용접부·모서리에 **붓 먼저** (도료가 잘 스며들고 잘 붙음)
- 조선소 실무: **스프레이 먼저** (표면처리한 강재가 녹슬지 않게 바로 덮음)

규정된 것은 횟수다. stripe coat 최소 2회 + 스프레이 최소 2회이며, stripe coat는 붓이나 롤러로 한다. 롤러는 스캘럽·랫홀 같은 곳에만 쓴다. 용접선의 2차 stripe coat는 도막 두께가 충족되면 줄일 수 있다 ([PSPC p.7](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf#page=7)).

### A10. 용접부는 숍프라이머가 아니라 에폭시로 1차·2차 도장하는가?
맞다. 용접부는 타버린 숍프라이머를 블라스팅(Sa 2½)으로 벗겨낸 뒤 **맨 강재 위에 에폭시 본도장**을 한다. 숍프라이머를 다시 바르지 않는다 ([PSPC p.7~8](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf#page=7)).

| 부위 | 올라가는 도장 |
|---|---|
| 용접부·모서리 | 에폭시 스프레이 2회 **+ 붓(stripe) 2회 추가** |
| 평면 | 에폭시 스프레이 2회 |

총 건조 도막 두께 기준은 320 µm다. 여기서 "1차·2차 도장"은 에폭시를 두 번 올린다는 뜻이고, 위의 "2차 표면처리"(도장 전 블라스팅)와는 다른 말이다.

---

## B. 1번 조사 결과: 유분 오염원
| 오염원 | 근거 | 출처 |
|---|---|---|
| 블록 조립 중 → 숍프라이머 위 어두운 얼룩 | 확인 (사진 있음) | [ABS17 p.43](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43) 사진 3 |
| 절단·용접·곡직 공정을 거치며 누적 | 확인 | [ABS구판 p.74](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf#page=74) |
| 기름에 오염된 블라스팅 연마재 | 확인 | [ABS17 p.46](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=46) |
| 족장 해체 등 후속 작업의 그리스 | 확인 | [ABS17 p.91](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=91) |
| 압축공기 속 기름 | 일반 도장 기준 | [ASTM D4285](https://store.astm.org/d4285-24.html) |
| 절삭유, 스패터 방지제 | 일반 자료 (조선 특정 아님) | [laserstrip](https://www.laserstrip.co.uk/blog/removing-weld-spatter) |
| 유압호스 누유, 와이어로프 그리스 | **근거 없음** | — |

결함 사진: 유분 [ABS17 p.43·44](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43) / 스패터·흄 p.51 / 이면 소손 p.52 / 용접부 녹 p.111 / 백색 녹 [ABS구판 p.74](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf#page=74) / 슬래그·비드 [Graco](https://www.graco.com/gb/en/contractor/solutions/articles/detecting-defects-in-steel-during-surface-preparation.html)

---

## C. 시뮬레이터 반영 (조사가 끝난 뒤)
| 항목 | 내용 | 파일 |
|---|---|---|
| 탈지 공정 추가 | 탈지제 분사 → 대기 → 청수 분사 헹굼. 용제 헝겊은 좁은 얼룩용으로 유지 | `g1.js`, `auto.js` |
| 도구 접촉 형상 | 헝겊은 원 유지. 분사 도구는 길쭉한 타원이며 폭은 A3의 식으로 계산 (분사각은 "임시") | `g1.js` |
| 번짐 | 잘못된 도구·순서일 때 주변으로 번짐 (범위는 "임시") | `g1.js`, `tools.js` |

헝겊 오염 포화는 **반영하지 않는다** (요청).

---

## D. 1~8번 조사 계획
문서 조사가 꼭 필요하다고 하신 3·7·8을 먼저 한다.

| 순서 | 번호 | 조사할 것 | 산출물 |
|---|---|---|---|
| 완료 | 1 | 유분 원인, 결함 사진 위치. 남은 것: 사진 눈으로 확인, 영상 | 위 B |
| 1 | 3 | 사선 조명과 UV가 각각 무엇을 잡는지. 다른 검출법(분필, 물막, 용제 증발)과 비교 | 둘 다 필요한지 판정 |
| 2 | 7 | ISO 8501-3 등급, IACS Rec.47, PSPC 모서리 R2. 비드를 완전히 평평하게 갈아야 하는지 | 연삭 합격 기준 (mm) |
| 3 | 8, 8.1 | 에어리스 스프레이와 stripe coat 방법, 조선소 도장 로봇 사례 | 방식 선택과 이유. 현재 예상: 평면은 스프레이, 용접선·모서리는 붓 |
| 4 | 6 | 코드의 색 계산 확인 + 연삭열 산화막(템퍼 컬러) 문헌 | 보라색이 실제 현상인지 렌더링 문제인지 |
| 5 | 2 | "직사각형 브러시"가 코드의 어느 도구인지, 실제 대응 도구 | 도구 설명 |
| 6 | 4 | 로봇팔 말단 도구, 툴 체인저, 힘 제어, 선박 표면처리 로봇 사례 | 도구별 부착 방식 |
| 7 | 5 | 위 결과를 A7 공정 순서에 맞춰 정리 | 작업 순서별 도구 표 |

## 승인 후 할 일
1. 이 문서를 `docs/research/`에 저장한다.
2. ABS PDF에서 결함 사진을 추출해 직접 확인한다 (저작권 때문에 커밋하지 않음).
3. 3번 조사를 시작한다. 코드는 아직 수정하지 않는다.

## 검증
- 모든 항목에 출처와 PDF 쪽 번호가 있고, 근거 없는 값은 "임시"로 구분한다.
- 추출한 사진이 캡션과 일치하는지 확인한다.

---

## E. 사진을 직접 확인한 결과
사진은 `docs/research/photos/`에 있다 (저작권 때문에 git 제외).

| 파일 | 보이는 형상 |
|---|---|
| `abs17_p043_0.jpg` | **유분:** 회색 숍프라이머의 수평면에 크고 작은 **둥근 어두운 점이 여러 개 흩어짐** |
| `abs17_p044_0.jpg` | 붓+용제로 잘못 닦은 뒤: 경계가 뚜렷한 불규칙한 어두운 얼룩 |
| `abs17_p051_0.jpg` | **스패터:** 용접선 양옆에 흩어진 작은 검은 알갱이, 용접선을 따라 갈색 열 변색 |
| `absold_p098_0.jpg` | **녹:** 모서리와 용접선을 따라 선 모양의 주황갈색. 흰 분필 자국 |
| `absold_p074_0.jpg` | 반대면 열작업 자리의 지그재그·격자 모양 자국 |
| `abs17_p111_0.jpg` | 운항 중 도막 손상: 용접선의 녹과 아래로 흐른 녹물 |

시뮬레이터의 유분은 길쭉한 타원 5개(`brushset_test/surface.js:53`)인데, 사진 3에서는 둥근 점 여러 개에 가깝다.
