# 도구별 모션 명세 (영상 근거)

작성 2026-12-08 · 값은 [motion_spec.js](motion_spec.js) 와 같음 · **시뮬레이터 코드는 아직 안 고쳤음** (검토 후 별도 단계).
confidence: **observed**(화면·자막·해설에서 직접) / **inferred**(화면에서 대략, 오차 큼) / **unknown**(미확인, 값 안 채움).
프레임 → 시각은 초(분:초). 영상 ID: `MZI`=-MziSsDfSSg(NYK 선상정비 교육), `HC`=3HCFxi0TkYE(도구 모음 클립, 음악만), `AKZ`=dRh1PDIOuc4(AkzoNobel OBM), `NACE`=9jGUUJuaK-Y(교육, 2시간 19분), `N1`=n1Bb3FMLtsw, `ZM`=ZMNOUzFyGxo, `SLF`=v6GHZkjU_5k.
확인용 프레임 시트는 `C:\Users\samsung\AppData\Local\Temp\claude\s\721766355091\scratchpad\sh\` (저장소 밖, 영상은 `...\scratchpad\vid\`).

## 영상별 쓸모

| 영상 | 쓸모 | 이유 |
|---|---|---|
| AKZ | ★★★ | 스크레이퍼·샌더·니들건 실작업 + 각도·페더링 50mm 해설 |
| MZI | ★★★ | 그라인더·니들 스케일러 스폿 작업 클로즈업, 작업량 자막 |
| HC | ★★ | 해머·니들건·펜슬 그라인더·하이드로 실현장 클립 (해설 없음, 수치 없음) |
| NACE | ★★ | 블라스팅 노즐 해설(각도·겹침), 해머·스케일러는 사진/짧은 클립뿐 |
| N1, SLF | ★ | 홍보 영상: 블라스팅 장면은 있으나 수치·클로즈업 없음 |
| ZM | ✗ | 인터뷰 화면만(영상 없음). 압력 수치 해설만 사용 |

## 도구별 정리

### 치핑 해머 (손)
- 근거 프레임: HC 97~102(핑크 작업복, 수직 격벽 연타), HC 102~110(맨홀 주변 연타), AKZ 33~38 해설(firm edge 까지).
- 자세: 앉거나 쪼그려 한 손 해머, 정은 면에 낮게 눕힘(inferred 30~60°). 이동: 한 곳 연타 후 옮김. 타격 주기 **2~4 Hz (inferred, 10fps 판독 불확실)**. 진폭 미확인.
- 부수 효과: 불꽃 안 보임, 조각은 아래로 낙하해 바닥에 쌓임. 전후: 암갈색 스케일 → 회색 금속, 가장자리 들쭉날쭉.
- 해설(NACE 28:44~29:58): 정이 무디면 녹을 박아 넣음, 과하면 모재 손상·버 발생. 작업량 6.5 m²/일(MZI 530~535 자막, 수작업 전체).
- ⚠ HC 120~141 "pneumatic chipping gun" 라벨은 화면상 손 해머처럼 보임 → 공압 치핑건 근거로 쓰지 않음.

### 니들 스케일러
- 근거 프레임: MZI 569~578(위에서 본 스폿 작업), AKZ 210~216(구조물 모서리 작업), HC 144~149(니들건), NACE 1830~1840(클립).
- 자세: 두 손 파지, 바늘이 면에 거의 수직(MZI 상 ≈90°). 이동: **제자리 압착(스폿형)**, 구조물에선 짧게 문질러 이동. 진동수·진폭 미확인(15fps 로 분해 불가).
- 부수 효과: 불꽃 없음. 어두운 녹 알갱이가 접촉점 둘레로 방사 비산(도구 지름 2~3배 반경), 판 위에 가루 링 남음. 전후: 갈색~흑색 패치 → 밝은 회색 원형 금속.
- 해설(AKZ 3:28~3:46): 금속에 파고들게 누르지 말 것.

### 스크레이퍼 (손)
- 근거 프레임: AKZ 38~41(무릎 꿇고 볼라드 기단), AKZ 42~46(블레이드 클로즈업), MZI 580~590(정/스크레이퍼 + 손), HC 96~100 인접 장면.
- 접촉각 **45° (observed, AKZ 해설 0:41~0:46 "light strokes ~45°")**. 이동: 앞으로 미는 직선 스트로크 왕복, 주기 ≈1~2 Hz (inferred). 블레이드 폭 80~120 mm (장갑 폭 대비, inferred). 한 번 훑는 길이·띠 겹침 미확인.
- 부수 효과: 불꽃 없음, 얇은 녹 조각이 날 앞에서 낙하. 전후: 날 폭 띠 모양으로 금속 노출.

### 디스크 그라인더 / 샌더 / 펜슬 그라인더
- 근거 프레임: MZI 505~510(연마지 디스크, 스폿), MZI 512~525(연삭 후 밝은 원 + 둘레 번짐), AKZ 151~156(공압 디스크 측면, 먼지 뒤로), AKZ 189~196, HC 150~160(펜슬 그라인더, 원통 안쪽), HC 162~177(바닥/배관 디스크).
- 접촉각 디스크 면이 표면에서 **15~30° 들림 (inferred)**, 림으로 접촉. 동작: 스폿 위 작은 원/전후 왕복 → 짧은 스트로크. 접촉 반지름·한 번 훑는 길이 미확인.
- **불꽃: 못 봄 (연마지 디스크 + 도막/녹 면).** 가루 먼지만 접촉부 뒤쪽 가장자리로 날림.
- 페더링: 스폿 보수 가장자리를 약 **50 mm** 겹치게 연마(AKZ 해설 2:52~2:58, observed). 강 표면 광택(polish) 금지, 가볍게 스트로크.
- 작업량: 전동공구 13 m²/일 (MZI 535~540 자막).

### 하이드로 블라스터 (고압수)
- 근거 프레임: HC 66~72(랜스 하향 약 40~60° inferred), HC 75~87(부채꼴 + 물보라), HC 28~42(갑판 작업), AKZ 105~115(헹굼 호스).
- 서서 양손 랜스, 좌우로 쓸며 후진/전진. 스탠드오프·쓸림 폭 미확인. 압력은 인터뷰 해설(ZM 430~445 초): 일반 ≈10,000 psi, 초고압 20,000~25,000+ psi — **영상 장면의 측정값 아님**.

### 연마재 블라스팅 노즐
- 근거 프레임: NACE 3075~3105(야외 수작업), NACE 3035~3045(블라스트 룸), N1 0~30(붐 리프트 선체), SLF 40~70(블라스트 홀).
- 해설(NACE 50:36~52:10): 일정 속도 직선 패스, 각 패스는 앞 패스와 겹침. 노즐은 직각에 가깝게 + 약간 기울임(되튐 방지); 두꺼운 밀스케일·용사 코팅은 처음 45°, 마무리 90°. 속도 "깨끗해질 만큼 빠르게, 체류 없이". 겹침 mm·스탠드오프 수치 없음.

### 와이어 브러시 / 파워 브러시
- 손 브러시: MZI 620~635 (짧은 빠른 왕복, 번짐), 이후 빗자루 정리 MZI 655~665. 주기 미확인.
- 회전 파워 브러시: 작업 클립 못 찾음 (AKZ 161 정지 컷, NACE 1640~1700 슬라이드 해설만: 과연삭·오염 확산 주의).

### 용제 와이핑(G1 탈지) — 부분만
- AKZ 70~100: 세제 용액을 붓고(70~77) 헝겊/수세미로 문질러 오염을 풀어줌(77~95), AKZ 105~115 깨끗한 물 헹굼. **원호/왕복, 속도, 겹침은 미확인.** 해설: 오염을 주변으로 퍼뜨리지 말 것(AKZ 85~99).

## 현재 코드 값과 차이

| 항목 | 현재 코드 | 영상 | 판정 |
|---|---|---|---|
| `GRAD.scraper` 접촉 반지름 9 mm(폭 18) [tablet.html:145](tablet.html) | 블레이드 폭 80~120 mm (inferred) | **크게 어긋남 가능** — 단, G1 용 소형 스크레이퍼일 수 있어 확인 필요 |
| `GRAD.grinder` 18 mm | 디스크 크기 환산 기준 없음 | 판정 불가 |
| `GRAD.brush` 12 mm | 파워 브러시 클립 없음 | 판정 불가 |
| `GRAD.wet_rag/dry_rag/rake/uv/water/white` | 영상에 없음 (rag 만 AKZ 부분) | 판정 불가 |
| grinder 불꽃 90~610개/초, ±65° 팬 [toolfx.js:85](toolfx.js) | 연마지 디스크에서는 불꽃 안 보임, 먼지만 | **어긋남** — 불꽃은 와이어/절단 휠 때만, 연마지 디스크는 먼지 위주로 |
| needle_scaler 칩 110~330개/초, 반구 방사 [toolfx.js:86](toolfx.js) | 스폿 압착 + 둘레 방사 비산 | 방향은 **일치**, 개수는 판정 불가 |
| scraper 부스러기 50~200개/초, 진행 방향 앞쪽 [toolfx.js:87](toolfx.js) | 조각이 날 앞에서 낙하, 먼지 거의 없음 | 대체로 **일치**(먼지 비율 0.15 는 다소 많음) |
| 속도 기준 0.04 m/s | 스크레이퍼 스트로크 1~2Hz 라 속도 미확인 | 판정 불가 |
| `chip_slag` 지그재그 pitch 6 mm, 30 mm/s, 패스마다 x/y 교대 [weld_tools.py:251](../so101_control/weld_tools.py) | 영상은 래스터가 아니라 **스폿 위 제자리 압착 + 짧은 이동** | **어긋남(패턴)**, pitch·속도는 미확인 |
| `scrape_spatter` ±4 mm 왕복 [weld_tools.py:274](../so101_control/weld_tools.py) | 직선 푸시 스트로크, 45° | 패턴 대체로 일치, 길이 미확인 |
| `grind_spot` 나선 r=5, pitch 3 mm [weld_tools.py:299](../so101_control/weld_tools.py) | 스폿 위 작은 원/왕복 + 50 mm 페더링 | 개념 일치, 페더링 겹침 반영 없음 |
| g1Run 와이핑 95/110 mm/s, 래스터 30 mm, 스크레이퍼 22 mm 청크 [index.html:4045](index.html) | 영상에 속도·겹침 없음 | 판정 불가 |
| 타격(해머/치핑) 주기 | 시뮬에 해머 도구 없음 | 신규 도구면 2~4Hz(불확실) |

## 영상으로 확인 못 한 도구 / 항목

- **전혀 없음:** UV 램프, 사선(레이킹) 조명, 건조 와이핑(마른 헝겊), 흰 헝겊·레이크(rake) 검사, 육안 검사 동작.
- **동작은 있으나 수치 미확인:** 모든 도구의 한 번 훑는 길이·겹침 폭, 니들 스케일러 진동수·진폭, 그라인더 접촉 반지름·실제 이동 속도, 해머 타격 진폭, 하이드로 스탠드오프·쓸림 폭, 블라스팅 스탠드오프·패스 속도, 파워 브러시 동작.
- **영상이 약함:** N1·SLF(홍보), ZM(영상 없음), HC(해설 없음, 라벨과 화면 불일치 있음), NACE(해머·스케일러는 정지 사진/짧은 클립).

## 사용자에게 요청할 클립 (도구별 10~30초)

1. 니들 스케일러 — 고정 시점, 슬래그/녹 면을 훑는 장면(속도·겹침·진동)
2. 디스크 그라인더 — 스폿 보수와 비드 연삭을 각각, 불꽃 유무가 보이게(연마지 vs 와이어 휠)
3. 스크레이퍼 — 옆에서 본 각도와 스트로크 길이, 인접 띠 겹침이 보이는 클립
4. 치핑 해머/공압 치핑건 — 타격 주기를 셀 수 있는 정면 클립
5. G1용: 용제 와이핑 → 마른 헝겊 와이핑, UV 점검, 사선 조명 점검 실제 장면
6. 눈금자나 손 같은 크기 기준이 같이 찍힌 클립이면 mm 환산 가능

---

## 부록 A. 도구 사양서 값 (영상 값과 분리, 출처 필수)

`motion_spec.js` 의 `spec_sheets` 에 같은 값이 있다. **제품 1개의 예시값이며 선박 현장 표준 크기가 아니다.** 열람 상태: `원문` = 페이지/PDF 를 직접 열어 확인, `검색요약` = 검색 결과 요약만 확인(재확인 필요).

| 도구 | 항목 | 값 | 출처 (종류) | 열람 |
|---|---|---|---|---|
| 니들 스케일러 | 바늘 | 19개 × Ø3 mm | [Chicago Pneumatic CP7125](https://tools.cp.com/en-au/products/percussivetools/cp7125-sku8941071250) (제조사) | 원문 |
| | 타격수 / 행정 | 4000 bpm (≈66.7 Hz, 환산) / 33.5 mm | 위와 같음 | 원문 |
| | 무게 / 공기 | 2.8 kg / 2.2 l/s @6.3 bar | 위와 같음 | 원문 |
| | 타격수 | P2520 90 Hz, P2551 40 Hz | [Atlas Copco P2520](https://atlascopco.com/en-ie/itba/products/material-removal-tools/percussive-tools/scalers/p2520-sku8425010315), [P2551](https://atlascopco.com/en-us/itba/products/material-removal-tools/percussive-tools/scalers/p2551-sku8425010351) (제조사) | 검색요약 |
| | 작업 폭 | **미확인** (사양서에 없음) | — | — |
| 디스크 그라인더 | 디스크 / 회전수 | 125 mm / 최대 11,000 rpm | [Bosch PRO GWS 12-125](https://www.bosch-professional.com/lb/en/products/gws-12-125-06013A6170) (제조사) | 원문 |
| | 입력 / 무게 | 1200 W / 2.2 kg | 위와 같음 | 원문 |
| 파워 와이어 브러시 | 컵 브러시 지름 / 트림 길이 | 4 in(≈101.6 mm) / 1-1/4 in(≈31.8 mm) | [Weiler 36244](https://www.weilerabrasives.com/product/36244) (제조사) | 원문 |
| | 최대 rpm / 와이어 / 매듭 | 10,200 rpm / 0.025 in 탄소강 / 24개 | 위와 같음 (품번 36044 는 제조사 사이트에 없어 36244 로 교체) | 원문 |
| 스크레이퍼 | 날 폭 / 무게 | 65 mm("65mm double edged straight blade") / 210 g | [Bahco 665 ERGO](https://www.bahco.com/int_en/ergotm-heavy-duty-paint-scrapers-with-dual-component-handle-pb_665_.html) (제조사) | 원문 |
| 치핑 해머 | 머리 무게 | 840 g, 전체 325 mm (Bahco 용접공용) | [RS](https://uk.rs-online.com/web/p/hammers/0164596) (판매처) | 검색요약 |
| | 정 폭 | **미확인** | — | — |
| 블라스팅 노즐 | 오리피스 No.4~8 | 1/4 in=6.5 mm, 5/16=8.0, 3/8=9.5, 7/16=11.0, 1/2=12.5 mm | [Clemco 차트 PDF](https://www.clemcoindustries.com/s/AirVolume_Est.pdf), [노즐 마모 차트](https://www.clemcoindustries.com/s/NozzleWear.pdf) (제조사) | 원문 |
| | 공기 소비 No.4~8 | 81 / 137 / 196 / 254 / 338 cfm (이전 407 cfm 은 제3자 값이라 폐기) | 위와 같음 | 원문 |
| 하이드로 블라스터 | 스프레이 건 최대 압력 / 무게 | 3000 bar(43k psi) / SP 1000 M 3.6 kg, SP 3000 E 3.5 kg | [Hammelmann 스프레이 건](https://www.hammelmann.com/us/products/water-jet-technology/high-pressure-spray-guns/) (제조사) | 원문 |
| | 노즐 오리피스 지름 | **미확인** (사이트에 없음, 제품 시트는 다운로드 포털) | — | — |
| | 랜스 최대 | 3200 bar, 50 l/min | [Hammelmann 카탈로그](https://issuu.com/hammelmanngmbh/docs/industriereinigung_en-de_ham_a4_issuu) | 검색요약 |

**영상 값과 비교:** 스크레이퍼 날 폭은 영상 추정 80~120 mm(장갑 폭 비교) 인데 제조사 원문은 65 mm 다. `GRAD.scraper` 9 mm(폭 18 mm)는 두 값 모두와 크게 다르다. 영상 추정이 과대였을 가능성이 있다.

## 부록 B. IMO·ABS 교차검증 (원문 텍스트로 확인)

읽은 문서 4개: [IMO MSC.215(82) PSPC](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf), [MSC.1/Circ.1198](https://wwwcdn.imo.org/localresources/en/OurWork/Safety/Documents/1198.pdf), [ABS 적용·검사 지침 2017](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf), [ABS 유지·보수 지침 2017](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/277_maintenancerepairprotectivecoatings_2017/Coating_Maintenance_GN_e-May17.pdf).

| 도구 | 선박 표면처리 도구인가 | 근거 (조항) |
|---|---|---|
| 니들 스케일러 | 예 (파워툴로 명시) | ABS 적용·검사 §4.3.4 "scalers ... needle guns" |
| 치핑 해머 | 예 (파워툴·핸드툴 양쪽에 명시) | ABS 적용·검사 §4.3.4, §4.3.5 |
| 디스크 그라인더 | 예, 용접부·모서리·스폿 보수 한정 | ABS §4.3.4 "right angle or disk grinders", "limited to ... weld, edge treatments, and spot coating repairs"; PSPC Table 1 §3 "grinding weld beads", 모서리 반경 2 mm 이상 또는 3-pass 연삭 |
| 샌더 | 예 | ABS §4.3.4 "sanders" |
| 파워 와이어 브러시 | 예, 단 주의 | ABS §4.3.4 "wire brushes or wheels"; §4.3.5 "wire brushing can make the surface worse by polishing" |
| 스크레이퍼 | 예 (핸드툴) | ABS §4.3.5; 보수 지침 §7 "de-scaling by hand scraping off loose scale" |
| 블라스팅 | 예 (기준 공정) | PSPC 1차 Sa 2.5, 30~75 µm; 2차 손상 쇼프라이머·용접부 Sa 2.5 |
| 하이드로/워터젯 | 예, 보조·세정 | ABS §4.3.3 압력 구분(HP WC 5,000~10,000 psi, HP WJ 10,000~30,000 psi, UHP >30,000 psi). PSPC 는 잔존 쇼프라이머 "high-pressure water washing or equivalent" 허용 |
| 용제 와이핑 | 예 (전처리) | ABS §4.3.2.4 "solvent wipe"; PSPC "No oil contamination" |
| UV 램프, 사선 조명, 마른 헝겊 | **이번에 읽은 4개 문서에 언급 없음** | 표면처리 도구가 아니라 검사 보조. ISO 8501 등 다른 문서는 안 읽음 |

**규정 수치 (시뮬레이터 판정 기준으로 쓸 수 있는 값):**
- 소규모 손상(탱크 면적 2% 이하): 파워툴 St 3 허용. 연속 손상 25 m² 초과 또는 2% 초과: Sa 2.5 (PSPC Table 1 §3.3, Circ.1198 에서 확인).
- 겹침부 코팅은 페더링: PSPC 에 mm 수치 없음. 50 mm 는 AkzoNobel 영상 해설값만 근거다.
- 염분 한계 50 mg/m² NaCl, 유분 없음 (PSPC).
- ABS 는 파워툴을 "용접부·모서리·스폿 보수 한정"이라 규정하므로 큰 면적 작업은 블라스팅이 기준이다. 시뮬레이터에서 니들 스케일러·그라인더를 넓은 면적에 쓰는 장면은 규정과 어긋난다.

**한계:**
- OCR 텍스트에서 PSPC 의 "Sa 2½" 가 "Sa 2Y" 등으로 깨져 있어 Circ.1198(동일 표)로 대조했다.
- 사양서 표에서 `검색요약`으로 남은 항목(Atlas Copco 타격수, Hammelmann 랜스 최대치)은 원문 재확인 전까지 잠정값이다. Bahco·Hammelmann 은 자동 fetch 가 403 이라 브라우저 창으로 열람했다.
- 규정 문서는 도구의 크기·치수를 정하지 않는다. 크기는 사양서 값만 근거다.

## brushset_test 연결 표 (TOOL_PHYS ↔ 근거, 2026-12-09)
`brushset_test/tools.js` 의 값과 이 문서의 근거 대응. "임시" = 근거 없음, UI 에도 배지 표시.

| 도구 | 값 | 상태 | 근거 |
|---|---|---|---|
| 그라인더 | 디스크 Ø125 mm | 근거 | Bosch GWS 12-125 (spec_sheets) |
| 그라인더 | 기울기 20° | 임시 | 영상 MZI 505~515s 추정 15~30°(inferred) 의 중간값 |
| 그라인더 | 눌림 2 mm · 접촉 환 4 mm → 접촉 호 ≈53 mm | 임시 | 문서 없음. 형상 = 기울어진 디스크 림이 평면과 만나는 초승달 호 |
| 스크레이퍼 | 날 폭 65 mm | 근거 | Bahco 665 원문, AKZ 41~46s(45°) |
| 스크레이퍼 | 접촉 두께 3 mm | 임시 | — |
| 와이어 브러시 | 컵 Ø101.6 mm | 근거 | Weiler 36244 원문 |
| 와이어 브러시 | 접촉 패치 30×60 mm | 임시 | — |
| 니들 스케일러 | 바늘 19×Ø3 mm, 4000 bpm | 근거 | CP7125 원문 |
| 니들 스케일러 | 다발 폭 15 mm | 임시 | 육각 배열 계산값, 실측 아님 |
| 치핑 해머 | 타격 3 Hz | 임시 | 영상 추정 2~4 Hz |
| 치핑 해머 | 정 폭 8 mm | 임시 | — |
| 블라스팅 | 오리피스 12.5 mm (No.8) | 근거 | Clemco |
| 블라스팅 | 패턴 Ø60 mm | 임시(잠정) | 경험식 0.125×이격+오리피스, 단일 출처 |
| 결함 치수 | 비드 높이 0.35 mm·폭 4.4 mm, 스패터 r 0.12~0.9 mm, 슬래그 0.15~0.4 mm | 임시 | 문서에 일반값 없음(ISO 5817 은 허용 한도만, 2차 출처). 참조 사진 육안 비교 |

결함×도구 제거 능력(`tools.js` MATRIX): 문서 = 그 도구로 그 결함을 규정·해설이 다룸 / 부분 = loose 한정 등 / 임시 = 문서 없음. 근거 문서: IMO MSC.215(82) Table 1 3.1~3.3, Hempel PSPC 해설, ABS GN 2017 §3.4~3.5, ISO 8501-3:2001 표 1 (미리보기). 퍼센트 크기는 전부 임시.
