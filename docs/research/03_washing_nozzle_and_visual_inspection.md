# 청수 세척 노즐 조건, 용접부 육안검사와 조명

## 1. 청수 세척의 거리·분사각

조선소 블록 세척의 거리와 분사각을 함께 정한 문서는 찾지 못했다. 아래는 확인된 값이다.

**선체 세척 교육자료:** 200 bar 이상, 부채꼴 노즐, 표면에서 60 cm 이내
↳ [Corrodere, Methods of Surface Preparation on Ships](https://applicator.corrodere.com/lessons/1151/demo)

**강교량 도장 시방 (뉴욕주, 선박 아님):** 노즐과 강재 거리 15~30 cm(6~12 in), 압력 124~138 bar(1800~2000 psi), 유량 13 L/min 이상. 분사각 규정은 없음
↳ [NYSDOT Section 573-3.02.A (BuildSpec 전재본)](https://buildspec.codes/dot-specs/ny/standard-specifications-construction-and-materials/573)

**압력수 세척 표준 (도장업 일반, 선박 아님):** 일반 세척용 부채꼴 팁 약 15~40°
↳ [PCA Standard P22, 5.2.5.1](https://pcapainted.org/wp-content/uploads/2019/11/PCA-Industry-Standard-P22.pdf#page=4)

**선박 발라스트 탱크 도장 지침:** 청수 세척을 요구함. 거리·분사각 값은 검색어로 찾지 못함
↳ [International, Intergard 677 적용 지침 p.8](https://international.brand.akzonobel.com/m/1c9987f761751335/original/Intergard-677-Application-Guide-Ballast.pdf#page=8)

### 닿는 폭 (위 값으로 한 삼각함수 계산)
`폭 = 2 × 거리 × tan(분사각 ÷ 2)`

| 거리 | 15° | 40° |
|---|---|---|
| 15 cm | 약 4 cm | 약 11 cm |
| 30 cm | 약 8 cm | 약 22 cm |
| 60 cm | 약 16 cm | 약 44 cm |

### 거리를 정하는 기준

**하나로 정해진 값은 없고, 시방서나 훈련된 작업자가 최적 거리를 정한다.**
↳ [PCA Standard P22, 5.2.4](https://pcapainted.org/wp-content/uploads/2019/11/PCA-Industry-Standard-P22.pdf#page=4)

**결과에 영향을 주는 요소:** 압력, 유량, 팁 크기, 팁과 표면의 거리와 각도, 노즐 종류 등
↳ [PCA Standard P22](https://pcapainted.org/wp-content/uploads/2019/11/PCA-Industry-Standard-P22.pdf#page=3)

**거리가 멀수록 표면에 닿는 충격압이 줄어든다** (약 60 cm까지 급격히). 스테인리스강의 생물막 제거 실험이며 유분 실험은 아니다. 원문 미확인, 검색 요약 기준
↳ [High pressure washing of biofilms from stainless steel](https://www.sciencedirect.com/science/article/abs/pii/S0260877408003397)

## 2. 비드·스패터·흠집은 사선 조명 없이 찾기 어려운가

**용접부 검사의 기본은 육안검사다.** 표면 조도 350 lx 이상(500 lx 권장), 눈을 600 mm 이내, 면에서 30° 이상의 각도
↳ [ISO 17637:2016, 4절](https://weldcalc.ssab.com/sisStandards/ISO%2017637.pdf#page=3)

**보조 광원은 선택 사항이다.** 결함과 바탕의 대비와 요철감을 높이기 위해 추가 광원을 "사용할 수 있다". 광원의 각도는 정하지 않음
↳ [ISO 17637:2016, 4절](https://weldcalc.ssab.com/sisStandards/ISO%2017637.pdf#page=3)

**도장 규정도 육안검사를 요구한다.** 블록 제작 후 2차 표면처리 전, 모서리를 포함한 강재 처리 상태를 육안검사
↳ [IMO MSC.215(82) 6.2](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf#page=10)

**스패터는 일반 조명 사진에서도 보인다.** 사진 9
↳ [ABS 2017 p.51](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=51)

## 3. 조선소 현업에서 사선 조명을 쓰는가

사용한다고 적은 조선소·선박 도장 문서는 찾지 못했다.

## 4. 정정
이전에 "사선 조명을 스패터·비드 검사용으로 옮긴다"고 제안한 것은 조선·도장 문서의 근거가 없었다. 철회한다.

## 결정 사항 (2026-12-11)
- 시뮬레이터의 본도장은 스프레이를 먼저 한다.
- 헝겊의 모양과 크기는 임의로 정한다.
- 사선 조명은 시뮬레이터에서 뺀다.

## 시뮬레이터 반영 (`brushset_test`)
| 항목 | 반영 내용 | 근거 |
|---|---|---|
| 작업면 | 회색 숍프라이머 | [ABS 2017 p.43 사진 3](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf#page=43) |
| 유분 | 둥근 어두운 점 여러 개. 개수·크기·위치는 임시값 | 같은 사진 |
| 청수 노즐 | 거리 30 cm, 분사각 25°, 폭 133 mm. 띠 두께는 임시값 | 위 1절의 범위 안에서 고른 값 |
| 용제 헝겊 | 지름 50 mm (임의) | [Hempel p.2](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Surface-Preparation/Surface-preparation-Repair-May-2020.pdf#page=2) |
| 순서 | UV → 용제 헝겊 → 청수 노즐 → UV | 이 순서를 정한 선박 문서는 없음 |
