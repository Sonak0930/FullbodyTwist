# 신조 밸러스트 탱크 도장 전 표면처리 — 참고 자료 정리

2026-12-07 · 텍스처 제작용 자료 조사 결과

## 1. 요약

- 우리 시뮬레이터가 다루는 단계는 **신조 블록 단계의 강재 결함 처리 + 2차 표면처리**(IMO PSPC, MSC.215(82))다. 용접은 끝났고 도장은 하기 전인 상태.
- 녹물·도막 박리가 보이는 탱크 사진/영상(Teslanano 사진, Elios 3 드론 검사 영상 등)은 **운항 중 검사** 단계라 텍스처 참고로는 맞지 않는다. 대신 "B1~B5를 안 하면 이렇게 된다"는 동기 자료로는 좋다.
- 텍스처 핵심 단서: 실제 블록 내부는 대개 **적갈색 숍 프라이머** 위에 은색 비드, 검은 그을음, 슬래그 조각이 있는 모습이다. 지금 텍스처는 회색 바탕.

## 2. 자료 구분 기준: 신조 vs 운항선

| | 우리 시뮬레이터 (신조) | 운항선 검사 |
|---|---|---|
| 시점 | 블록 용접 직후, 도장 전 | 진수 후 수년 운항 |
| 표면 | 숍 프라이머 + 용접 비드 | 회백색 에폭시 본도장 |
| 결함 | 슬래그, 스패터, 덧살, 날카로운 모서리, 탄 프라이머 (B1~B5) | 녹물 흐름, 점녹, 도막 부풀음·박리 |
| 작업 | 연삭·청소 → 블라스팅 → 도장 | 상태 판정 → 국부 보수 |

## 3. PSPC 기준 신조 도장 전 공정과 B1~B5

1. **1차 표면처리**: 강재 입고 시 Sa 2.5 쇼트 블라스팅 + 숍 프라이머.
2. **블록 조립(절단·취부·용접)**: 프라이머가 타고 슬래그·스패터·비드가 남는다. ← 우리 텍스처 상태
3. **블록 완성 검사**: 조선소 QC, 선주 감독관, 선급 검사관이 강재 상태 확인.
4. **강재 결함 처리 (ISO 8501-3 P2)**: 슬래그 제거(B1), 스패터 제거(B2), 비드 연삭(B3), 모서리 R2 mm 이상 또는 3회 연삭(B4).
5. **2차 표면처리**: 손상 프라이머·용접부 Sa 2.5 (B5). 멀쩡한 프라이머는 유지(미인증 프라이머면 Sa 2, 70% 이상 제거 스윕 블라스팅). 그라인더는 탑재 이음·수밀시험 용접부만, 탱크 면적의 2% 미만.
6. **도장 직전 검사**: 분진(ISO 8502-3), 염분 50 mg/m² 이하, 거칠기 30~75 μm, 습도 85% 이하, 강판 온도 이슬점 +3 °C 이상.
7. **도장**: 스트라이프 코팅 2회 + 본도장 2회, 목표 도막 320 μm.
8. **탑재 후**: 탑재 이음 용접부만 4~7단계 반복. ← 우리 erection 텍스처

※ 분진·염분·거칠기·도막 두께 수치는 PSPC 표 1 기준 기억치. 보고서 인용 전 IMO 원문 확인 필요.

## 4. 텍스처 방향

- 바탕: 적갈색 숍 프라이머 + 가벼운 점녹(야드 대기 기간). 참고: Chemco 영상 "Before Application" 장면.
- 용접부: 은색 비드, 검은 그을음 띠, 슬래그 조각, 스패터. 참고: "Block of ships welding" 영상.
- 결함 클로즈업: ISO 8501-3 설명 영상의 결함 사진.

## 5. 참고 영상

### 결함 클로즈업 (텍스처용 최우선)
- [Fabrication defects and their treatment to AS 8501-3](https://www.youtube.com/watch?v=uOxm_DJCqrE) — Rob Francis, 7:49. 비드·스패터 클로즈업.
- [STEEL PREPARATION ISO 8501 part 3](https://www.youtube.com/watch?v=fpLPa0GSM_s) — 3:03. 연삭된 용접부, 날카로운 모서리(B3·B4).
- [Check the Steel Before You Prepare It (ISO 8501-3)](https://www.youtube.com/watch?v=-rTNp551K2A) — 5:33. 업로드 직후·조회수 적음, AI 제작 가능성 있어 확인 필요.
- [BGAS-CSWIP 녹 등급과 표면처리 등급](https://www.youtube.com/watch?v=grZch5jwNWk) — 7:17. ISO 8501-1 사진 비교(B5 기준).

### 신조 블록 표면
- [Block of ships welding](https://www.youtube.com/watch?v=-YUPCeHqh3I) — 2:14. 프라이머 위 비드·슬래그 클로즈업(B1·B3).
- [Ballast Tank Refurbishment Over Shop Primed Surface](https://www.youtube.com/watch?v=Xy0-aK3y5GU) — Chemco, 2:45. 적갈색 숍 프라이머 + 점녹 → 스트라이프 코팅 → 상도. 신조/운항 여부 불명확하나 화면은 도장 전 상태와 가장 가까움.
- [Shipwelder in the double bottom block](https://www.youtube.com/watch?v=CtF0GhwmY3E) — 9:42. 이중저 블록 내부.
- [이중저 탱크 안 용접 (히로시마)](https://www.youtube.com/watch?v=65JLLM85CpA) — 9:32.
- [DB 블록 벌크선 쇼츠](https://www.youtube.com/watch?v=bE_QRuPFYVw) — 0:37.
- [ship Grinding (한국 조선소)](https://www.youtube.com/watch?v=kPUvN6YGJ04) — 1:24. 사상 작업.
- [HD현대삼호 "선박취부" 교육](https://www.youtube.com/watch?v=HCo3314DcY0) — 4:51.

### 표면처리·도장 단계
- Sponge-Jet 조선소 밸러스트 탱크 블라스팅 [1편](https://www.youtube.com/watch?v=f92drhWkvqA), [2편](https://www.youtube.com/watch?v=Xi_H7psXlqw).
- [블라스팅 내부작업](https://www.youtube.com/watch?v=PvZmsxVWoS8), [블라스팅](https://www.youtube.com/watch?v=ONZYrT9w3lU) — "나는 블라스팅 사수다". 블록 내부 1인칭(로봇 카메라 연출 참고).
- [전남 조선소 도장 직무 소개](https://www.youtube.com/watch?v=q2SBP8B9mHc) — 6:15.

### 전체 흐름·발표용
- [조선소 블록 제작 과정 설명](https://www.youtube.com/watch?v=LhMOIXCKQv4) — 7:52.
- [KBS광주 다큐 "블록 – 쇠와 땀과 꿈을 싣고"](https://www.youtube.com/watch?v=f7_FC_ecPQc) — 1시간.
- [EBS 극한직업 조선소 24시](https://www.youtube.com/watch?v=LgYg92og5dc), [EBS 선박 용접](https://www.youtube.com/watch?v=HE2x8OAf-6M), [KBS 다큐3일 조선소 72시간](https://www.youtube.com/watch?v=DrzAeol2Uoo).
- [일본 내항선 조선소 투어](https://www.youtube.com/watch?v=sPge54DWGeQ) — 14:43.

### 경쟁·유사 로봇
- [SABRE 밸러스트 탱크 자율 블라스팅 로봇](https://www.youtube.com/watch?v=-mPg3cQ_2IQ) — 0:41.
- [Qlayers 신조 도장 로봇 시연](https://www.youtube.com/watch?v=I5ualut3KPU) — 2:52.

## 6. 참고 문서

- [IMO MSC.215(82) PSPC 원문](https://wwwcdn.imo.org/localresources/en/OurWork/Safety/Documents/215(82).pdf) — 표 1: 1·2차 표면처리, 모서리 R2, 분진·염분. 보고서 인용용.
- [IMO MSC.1/Circ.1198 PSPC 해석 지침](https://wwwcdn.imo.org/localresources/en/OurWork/Safety/Documents/1198.pdf) — 그라인더 허용 범위 등.
- [Hempel IMO-PSPC 밸러스트 탱크 가이드](https://www.hempel.com/-/media/Hempel/Files/Technical-Guidelines/Application-Methods/IMO-PSPC-Ballast-Tanks.pdf) — 실무 순서, 짧음.
- [ABS 도장 가이드](https://maritimesafetyinnovationlab.org/wp-content/uploads/2015/06/abs-guiance-notes-on-coatings-pub49_coatingsnov07.pdf) — 블록 단계 검사 흐름, 결함 사진 가능성.
- [AkzoNobel Intergard 7600](https://marinecoatings.brand.akzonobel.com/m/1f7247d92f93358d/original/Intergard-7600-Ballast-Tanks.pdf), [Interline 644](https://marinecoatings.brand.akzonobel.com/m/5fc698d624fb0daf/original/Interline-644-Ballast-Tanks.pdf) — 숍 프라이머, 스윕 블라스팅.
- [Inspenet: 밸러스트 탱크 해양 도장](https://inspenet.com/en/articles/ballast-tanks-application-marine-coatings/) — PSPC QA/QC 개요(Sa 2.5, 이슬점 +3 °C, 스트라이프 코팅). R2 등 수치는 없음.
- [MP: PSPC와 초고압 워터젯](https://materialsperformance.com/articles/coating-linings/2024/12/pspc-requirements-and-ultra-high-pressure-water-jetting)
- [PDHonline 도장 검사 기초](https://pdhonline.com/courses/m478/m478content.pdf), [Scribd PSPC 발표자료](https://www.scribd.com/document/442455568/11-Performance-Standard-Protective-Coating-PSPC-pdf) — 사진 수록 여부 미확인.
- 국내 논문: [koreascience 1](https://koreascience.or.kr/article/JAKO200665771824108.pdf), [koreascience 2](https://koreascience.kr/article/JAKO200721161769132.pdf), [부식과학기술](https://www.j-cst.org/data/issue/CST/C000704/C00070400219.pdf)

## 7. 제외한 자료 (운항선 단계)

- [Teslanano: 스트라이프 코팅 대체](https://teslanano.com/eliminate-stripe-coating-with-teslan/) 사진 — 운항 수년 후 도막 파손. 동기 자료로만.
- [Elios 3 드론 밸러스트 탱크 검사](https://www.youtube.com/watch?v=SfFR3TFuHYo) — 운항선 정기 검사.
- "Repair Vessel", Chemco Refurbishment 시리즈 대부분, 승선 검사 브이로그.

검색 팁: 사진은 "ISO 8501-3 weld spatter", "ISO 8501-3 sharp edge", "damaged shop primer weld", "블록 사상 전" 등 표준 용어로 찾는 것이 가장 잘 나온다.
