# 선박 보호도장 작업 흐름도

선박 보호도장 공정(① 표면처리 → ② 청소 → ③ 도장 → ④ 검사 및 후속 조치)을 로봇이 수행할 수 있는 작업 단위로 나눈 흐름도와 그 근거를 정리한 폴더입니다. 논문 「선박 보호도장 공정을 위한 Physical AI Orchestration 연구」의 2.2.2절에 해당합니다.

| 파일 | 내용 |
|---|---|
| [mermaid_editor.html](./mermaid_editor.html) | 흐름도 편집기 겸 이 설명 문서 뷰어 (오프라인 동작, PNG·SVG 내보내기) |
| [보호도장_작업흐름.mmd](./보호도장_작업흐름.mmd) | 흐름도 Mermaid 코드 원본 |
| [references/](./references/) | 흐름도 작성에 사용한 기준서, 논문, 그림 |
| [tools/embed_docs.py](./tools/embed_docs.py) | 이 README를 HTML 안의 설명 탭에 반영하는 스크립트 |

> 이 문서를 고친 뒤에는 `python tools/embed_docs.py`를 실행해 HTML의 "설명" 탭에도 같은 내용을 반영합니다.

---

## 1. 출발점: 4단계 공정 구분 (2.1.1절)

![선박 보호도장 공정의 4단계](./references/fig_2.1.1_보호도장_공정흐름.png)

그림 2.1.1. 선박 보호도장 공정의 4단계 구분. 이 흐름도는 각 단계의 세부 공정을 모두 판단 노드와 작업 노드로 옮긴 것이다.

## 2. 선박 보호도장 작업 흐름 (2.2.2절 원고)

본 연구는 2.1.1절에서 구분한 네 영역(표면처리, 청소, 도장, 검사 및 후속 조치)을 로봇이 수행할 수 있는 작업 단위로 세분화하여 그림 3과 같은 작업 흐름을 설계하였다. 각 단계의 작업 순서와 판정 기준은 IMO 보호도장 성능 기준(PSPC)의 2차 표면처리 및 도장 요건과 ABS 해양 도장 지침을 근거로 정하였다([IMO, 2006](./references/IMO_2006_PSPC.pdf); [ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)).

작업은 환경 인식 및 작업량 산출에서 시작한다. 카메라 영상에 YOLO와 OpenCV를 적용하여 결함의 종류, 위치 및 면적을 추정하고, 이를 바탕으로 이후 단계의 작업 대상과 작업량을 결정한다. 작업 흐름은 "판단 → 작업 → 재인식 및 검사 → 재판단"의 반복 구조를 기본 단위로 한다. 판단 노드에서 처리 대상이 확인되면 해당 작업을 수행하고, 재인식 및 검사를 거쳐 같은 판단 노드로 복귀한다(그림 3의 점선). 처리 대상이 더 이상 검출되지 않을 때에만 다음 판단 또는 다음 단계로 진행한다.

그림 3. 선박 보호도장 공정의 단계별 작업 흐름 ([IMO, 2006](./references/IMO_2006_PSPC.pdf); [ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf) 기반 재구성). 흐름도는 [mermaid_editor.html](./mermaid_editor.html)의 "다이어그램" 탭에서 볼 수 있다.

### (1) 표면처리

본 연구의 표면처리 단계는 PSPC의 2차 표면처리에 해당하며, 강재 입고 시 1차 표면처리(블라스팅 및 숍 프라이머 도장)를 마친 강판으로 블록을 조립·용접한 이후의 상태를 작업 대상으로 한다.

PSPC는 도막이 규정 두께(NDFT)로 고르게 형성되고 충분한 부착력을 확보하도록 날카로운 모서리 제거, 용접 비드 연삭, 용접 스패터 및 기타 표면 오염물 제거를 요구한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). ABS는 용접부 처리의 최소 기준으로 ISO 8501-3의 P2 등급을 제시하며, 블라스팅 이후 연삭하면 형성된 표면 조도가 손상되므로 모든 연삭 작업을 블라스팅 전에 완료하도록 권고한다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)).

이에 따라 본 연구는 슬래그, 스패터, 용접 비드, 모서리, 숍 프라이머 손상 및 녹의 순서로 판단 노드를 배치하고, 마지막에 블라스팅을 수행하도록 구성하였다. 슬래그는 비드 표면을 덮어 비드 형상과 용접 결함의 인식을 방해하고 연삭 시 연마재를 오염시키므로 가장 먼저 제거하며, 이후 스패터, 비드 덧살, 모서리 순으로 처리한다. 실제 공정에서는 충격 공구 작업(슬래그, 느슨한 스패터)과 연삭 작업(녹아붙은 스패터, 비드, 모서리)으로 묶어 수행하기도 한다.

결함 유형에 따라 공구와 작업 경로를 달리 적용한다. 넓게 분포하는 슬래그는 면형 반복 경로, 국부적으로 산재하는 스패터는 점형 국소 경로, 용접선과 자유단을 따라 분포하는 비드와 모서리는 선형 추종 경로로 처리한다. 모서리는 반경 2 mm 이상으로 라운딩하거나 3회 연삭(three-pass grinding)한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)).

강판은 블록 조립 기간 동안 녹을 막기 위해 가공 전에 숍 프라이머를 도장한 상태로 입고된다. 이 숍 프라이머는 용접 열, 절단 및 취급 과정에서 손상되고, 노출된 강재에는 녹이 발생한다. PSPC는 손상된 숍 프라이머와 용접부를 Sa 2½로 처리하도록 규정한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 본 연구에서는 손상 프라이머와 녹을 별도의 인식 클래스로 검출하되, 하나의 판단 노드에서 블라스팅 전 국부 전처리를 수행하도록 구성하였다. 공구는 오염물의 고착 정도와 표면 형상에 따라 선택한다. 용접 열영향부와 번스루의 탄 프라이머는 용접선을 따라 좁은 띠로 나타나고 비드 주변의 요철부에 위치하므로, 형상을 따라 휘어지며 모재 손상이 적은 파워 브러시로 선형 추종 작업을 수행한다. 평판부의 고착 녹은 브러시로 제거하기 어려우므로 디스크 샌더로 면형 반복 작업을 수행한다. 이 단계는 최종 청정도를 만드는 단계가 아니며, 요구 청정도(Sa 2½)는 후속 블라스팅으로 확보한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)).

결함 제거가 확인되면 표면 전체를 블라스팅하여 청정도와 조도를 형성한다. 판정 기준은 청정도 Sa 2½, 표면 조도 30–75 μm이며, 기준에 미달하면 재블라스팅한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 청정도는 ISO 8501-1의 표준 사진과의 육안 비교로 판정하며, 조도는 비교판 또는 레플리카 테이프로 측정한다. 본 연구에서는 육안 비교 방식인 청정도 판정을 비전 기반 분류로 대체하고, 조도는 블라스팅 경로의 수행 여부로 간접 확인한다. 블라스팅은 선체 표면의 넓은 영역을 빠짐없이 처리해야 하므로 면형 래스터 경로를 적용한다. 선체 블라스팅의 로봇 자동화와 품질 평가, 완전 커버리지 경로 계획은 선행 연구에서 다루어져 왔다([Souto et al., 2012](https://doi.org/10.5772/50847); [이준호·진태석, 2016](https://doi.org/10.5391/jkiis.2016.26.5.383); [Muthugala et al., 2020](./references/Muthugala_2020_Blasting_Quality.xml); [Le et al., 2021](https://doi.org/10.1016/j.oceaneng.2020.108477)).

### (2) 청소

청소 단계는 PSPC의 도장 전 청정도 기준을 두 개의 판단 노드로 나누어 표면처리 단계와 같은 반복 구조로 구성하였다([IMO, 2006](./references/IMO_2006_PSPC.pdf)).

첫 번째 판단은 연마재와 분진의 잔류 여부이며, 기준은 분진 크기 등급 3–5에 대한 분진량 등급 1 이하이다. 잔류가 확인되면 진공 흡입 또는 깨끗하고 건조한 공기를 이용한 블로잉으로 상부에서 하부 방향으로 제거한다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)). 두 번째 판단은 유분과 염분 오염의 존재 여부이며, 기준은 수용성 염분 NaCl 환산 50 mg/m² 이하 및 유분 오염 없음이다. 오염이 확인되면 용제 와이핑과 진공 재흡입으로 오염 영역을 국소 처리한다. 두 판단 모두 작업 후 재인식 및 검사를 거쳐 같은 판단으로 복귀하며, 두 기준을 모두 충족해야 도장 단계로 진행한다.

실제 공정에서는 유분과 그리스를 블라스팅 전에 제거하는 것이 원칙이다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)). 본 연구는 2.1.1절의 재분류에 따라 오염물 제거를 청소 단계에 포함하였다.

### (3) 도장

도장은 환경 조건을 확인한 후 시작한다. PSPC는 상대습도가 85%를 초과하거나 강판 표면 온도가 이슬점보다 3℃ 이상 높지 않으면 도장을 금지한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 따라서 조건이 충족될 때까지 작업을 대기하거나 제습·가열을 수행하는 분기를 두었다.

환경 조건이 충족되면 남은 도장 층이 있는지 판단한다. PSPC는 최소 2회의 스트라이프 코팅과 2회의 스프레이 도장을 요구하며, 각 도장층은 제조사 권장 조건에 따라 충분히 경화된 후 다음 층을 도장해야 한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 이에 따라 스트라이프 코팅과 스프레이 도장을 한 층의 작업 단위로 묶었다. 남은 층이 있으면 이 작업 단위를 수행하고, 경화 후 같은 판단으로 복귀하여 규정 층수를 채울 때까지 반복한다.

한 층의 작업 단위 안에서는 모서리, 용접부, 스캘럽, 슬롯 등 도막이 얇아지기 쉬운 부위에 스트라이프 코팅을 먼저 실시하고, 이후 프라이머 및 일반 도장을 스프레이로 수행한다. 스트라이프 코팅은 붓 또는 롤러로 실시하되 롤러는 스캘럽과 래트홀 등에 한정한다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 작업 경로는 스트라이프 코팅에 선형 추종 경로, 스프레이 도장에 면형 래스터 경로를 적용한다.

### (4) 검사 및 후속 조치

도장이 완료되면 표면 상태 확인, 도막 두께 측정, 도장 결함 판별을 순서대로 수행한 뒤 품질을 판정한다. 표면 상태 확인에서는 외관, 미도장부 및 오염 여부를 점검한다. 도막 두께는 90/10 규칙으로 판정한다. 즉, 전체 측정값의 90% 이상이 NDFT 이상이어야 하고 나머지 10%도 0.9×NDFT 미만이어서는 안 되며, 에폭시계 도장의 NDFT는 320 μm이다([IMO, 2006](./references/IMO_2006_PSPC.pdf)). 도장 결함으로는 핀홀, 흘러내림(sag), 미도장부(holiday), 들뜸 및 과도막 등을 판별한다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)).

품질 판정에서 불합격한 영역은 재작업한다. ABS는 미도장부와 같은 결함을 소지(substrate)가 드러날 때까지 연마한 후 도장 시스템을 재도장하여 보수하도록 제시한다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)). 따라서 미달 영역은 국소 연마 후 터치업 도장하고, 해당 영역을 재검사하여 품질 판정으로 복귀한다. 합격 판정을 받으면 작업을 완료한다.

### (5) 연구 범위 내 적용

그림 3의 판단 노드는 2.2.1절 Supervisor가 작업 상태 전이를 결정하는 기준으로 사용된다. 다만 본 연구는 액정 태블릿에 표시한 선체 이미지 위에서 표면작업을 모사하므로 청정도, 표면 조도, 분진, 염분, 환경 조건 및 도막 두께는 실측하지 않는다. 이러한 판정은 재인식 결과를 이용한 검사로 대체하며, 실제 계측 장비와의 연동은 후속 연구 범위로 둔다.

**표 4. 단계별 작업 및 판정 기준**

| 단계 | 판단 / 작업 | 도구 | 경로 | 판정 기준 | 근거 |
|---|---|---|---|---|---|
| ① 표면처리 | 슬래그 치핑 및 박리 | 치핑 해머, 니들 스케일러 | 면형 반복 | 재인식 시 미검출 | ISO 8501-3 P2 (ABS, 2017) |
| | 스패터 긁기 및 국소 연삭 | 스크레이퍼, 그라인더 | 점형 국소 | 재인식 시 미검출 | IMO (2006) |
| | 용접 비드 돌출부 연삭 | 디스크 그라인더 | 선형 추종 | 재인식 시 미검출 | IMO (2006) |
| | 모서리 라운딩 | 그라인더, 에지 툴 | 선형 추종 | R ≥ 2 mm 또는 3회 연삭 | IMO (2006) |
| | 손상 프라이머 및 녹 국부 전처리 | 용접 열영향부·번스루: 파워 브러시 / 평판부 고착 녹: 디스크 샌더 | 선형 추종 / 면형 반복 | 재인식 시 미검출 | IMO (2006) |
| | 블라스팅 | 블라스팅 노즐 | 면형 래스터 | Sa 2½, 조도 30–75 μm | IMO (2006) |
| ② 청소 | 연마재 및 분진 제거 | 진공 흡입 노즐, 에어 블로 | 상부→하부 면형 | 분진량 등급 ≤ 1 | IMO (2006); ABS (2017) |
| | 표면 오염물 제거 | 용제 와이핑, 진공 재흡입 | 오염 영역 국소 | NaCl ≤ 50 mg/m², 유분 없음 | IMO (2006) |
| ③ 도장 | 도장 환경 확인 | — | — | RH ≤ 85%, 강판 ≥ 이슬점 + 3℃ | IMO (2006) |
| | 남은 도장 층 판단 | — | — | 스트라이프·스프레이 각 최소 2회, 층간 경화 | IMO (2006) |
| | 층별 도장: 스트라이프 코팅 | 붓, 롤러 | 선형 추종 | 모서리·용접부·스캘럽·슬롯 선행 도장 | IMO (2006) |
| | 층별 도장: 프라이머 및 일반 도장 | 에어리스 스프레이, 롤러 | 면형 래스터 | 층 단위 도장 | IMO (2006) |
| ④ 검사 및 후속 조치 | 표면 상태 확인 | 비전 검사 | 면형 스캔 | 미도장부·오염 없음 | ABS (2017) ※ |
| | 도막 두께 측정 | DFT 게이지 | 측정점 격자 | 90/10 규칙, NDFT 320 μm | IMO (2006) |
| | 도장 결함 판별 | 비전 검사 | 면형 스캔 | 핀홀, 흘러내림, 미도장부 등 없음 | ABS (2017) |
| | 미달 영역 재작업 | 연마 공구, 붓·스프레이 | 점형·면형 국소 | 재검사 후 품질 판정 합격 | ABS (2017) |

※ "표면 상태 확인" 행의 ABS (2017) 근거는 원문 해당 절을 아직 확인하지 않았다.

---

## 3. 설계 메모

흐름도를 만들며 정한 판단과 그 이유를 남긴다. 논문 본문에 바로 쓰지 않더라도 질문이 나왔을 때 답할 근거로 쓴다.

### 숍 프라이머와 1차·2차 표면처리
- **프라이머**는 도장 시스템의 첫 층이고, **숍 프라이머**는 강판 입고 직후 1차 표면처리(블라스팅) 뒤에 얇게 칠하는 임시 방청 도막이다.
- 본 흐름도의 ① 표면처리는 PSPC의 **2차 표면처리**다. 블록 조립·용접이 끝나 숍 프라이머가 칠해진 상태에서 시작한다.
- PSPC는 손상부와 용접부를 Sa 2½로 처리하도록 한다. 건전한 숍 프라이머는 사전 인증된 시스템이 아니면 Sa 2로 70% 이상 제거하고, 인증된 시스템이면 스윕 블라스팅 등으로 남겨 둘 수 있다([IMO, 2006](./references/IMO_2006_PSPC.pdf)).
- **번스루(burn-through)**: 용접 열로 판 뒷면의 숍 프라이머가 타 버린 띠. 비드가 없는 면에 생기며, 손상 프라이머의 한 종류로 다룬다.

### 표면처리 순서
| 순서 | 공구 | 처리 대상 |
|---|---|---|
| 1 | 충격 공구 (치핑 해머, 니들 스케일러, 스크레이퍼) | 슬래그, 느슨한 스패터 |
| 2 | 연삭 공구 (디스크 그라인더) | 녹아붙은 스패터, 비드 덧살, 모서리 |
| 3 | 동력 공구 (파워 브러시, 디스크 샌더) | 손상 숍 프라이머, 녹 |
| 4 | 블라스팅 | 전체 면 (Sa 2½ / Sa 2 / 스윕) |

ABS가 명시하는 것은 스패터 제거와 모든 연삭을 블라스팅 전에 끝낸다는 점뿐이다([ABS, 2017](./references/ABS_2017_Marine_Coatings.pdf)). 1~3의 세부 순서는 공구 특성에 따른 실무 관행이다.

### 파워 브러시와 디스크 샌더의 선택
| 기준 | 파워 브러시 | 디스크 샌더 |
|---|---|---|
| 오염물 고착 정도 | 들뜬·탄 프라이머, 들뜬 녹 | 단단히 붙은 녹, 피팅 녹 |
| 표면 형상 | 비드 주변, 필릿, 요철부 | 넓고 평평한 판면 |
| 모재 손상 위험 | 낮음 | 높음 (과삭, 열) |

와이어 브러시는 표면을 반들거리게 만들어(burnishing) 부착력을 떨어뜨릴 수 있으나, 이후 블라스팅을 하므로 이 공정에서는 문제가 되지 않는다. 두 공구의 선택 기준은 PSPC·ABS에 규정된 것이 아니라 실무 관행이다.

### 청정도·조도 검사 방법
| 항목 | 방법 | 기준 |
|---|---|---|
| 청정도 | ISO 8501-1 표준 사진과 육안 비교 | Sa 2½ |
| 조도 | 비교판(ISO 8503-1/-2), 레플리카 테이프(ISO 8503-5), 침형 깊이 게이지 | 30–75 μm |
| 분진 | ISO 8502-3 테이프 시험 | 분진량 등급 ≤ 1 |
| 수용성 염분 | ISO 8502-6/-9 브레슬 패치 시험 | NaCl ≤ 50 mg/m² |

청정도 판정은 강재의 처음 녹 상태(녹 등급 A~D)에 맞는 표준 사진과 비교해야 한다. 아래 그림은 ISO 8501-1의 녹 등급과 처리 등급 사진 예시다([ISO 8501-1 요약본](https://www.academia.edu/9826217/STANDARD_ISO_8501_Corrosion_Protection_of_Steel_Structures_by_Painting)).

![ISO 8501-1 녹 등급 A~D 사진 예시](./references/ISO8501-1_fig1_rust_grades.jpg)

그림 A. 녹 등급 A~D. A: 밀스케일이 대부분 붙어 있고 녹이 거의 없음, B: 녹이 생기기 시작하고 밀스케일이 벗겨지기 시작함, C: 밀스케일이 녹슬어 떨어졌거나 긁어낼 수 있고 약간의 피팅이 보임, D: 밀스케일이 녹슬어 떨어지고 피팅이 넓게 퍼짐 ([출처](https://www.academia.edu/figures/2792338/figure-1-representative-photographic-examples-of-rust-grades)).

![ISO 8501-1 처리 등급 사진 예시](./references/ISO8501-1_fig2_preparation_grades.jpg)

그림 B. 녹 등급별 처리 등급 예시. Sa는 블라스팅, St는 수공구·동력 공구 처리 등급이다. 같은 Sa 2½라도 처음 녹 등급(B·C·D)에 따라 표면 모습이 다르다 ([출처](https://www.academia.edu/9826217/STANDARD_ISO_8501_Corrosion_Protection_of_Steel_Structures_by_Painting)).

> 두 그림은 ISO 8501-1 원문이 아니라 academia.edu에 게시된 요약 자료(IPQ 문서)에서 가져온 것이다. 자료 자체에도 "표준의 요약일 뿐이며 사진은 대표 사진으로 쓸 수 없다"는 단서가 있다. 논문에는 ISO 8501-1을 출처로 인용하고, 사진을 그대로 싣지 않는다. 저장소를 공개하기 전에는 이 두 파일을 빼는 것을 검토한다.

카메라 기반 자동화는 청정도 판정에 적합하고(Muthugala et al., 2020), μm 단위의 조도는 레이저 변위 센서나 접촉식 게이지가 필요하다. ISO 표준 번호와 측정 방법은 일반적으로 알려진 내용이며, 논문에 인용하기 전에 ABS (2017) 원문의 해당 절을 확인한다.

### 흐름도 레이아웃
- 점선 복귀선은 모두 바로 앞의 판단 노드로만 돌아가게 하여 불필요한 꺾임을 없앴다.
- 레이아웃은 ELK(`nodePlacementStrategy: LINEAR_SEGMENTS`)를 사용해 모든 선을 직각으로 정리했다. 기본 배치(dagre)로 돌리려면 `.mmd` 첫 줄에서 `"layout": "elk", "elk": {...},` 부분을 지운다.

---

## 4. 참고문헌

| 표기 | 문헌 | 자료 |
|---|---|---|
| IMO, 2006 | International Maritime Organization (IMO), Resolution MSC.215(82), *Performance Standard for Protective Coatings for Dedicated Seawater Ballast Tanks in All Types of Ships and Double-Side Skin Spaces of Bulk Carriers*, 2006. | [로컬 PDF](./references/IMO_2006_PSPC.pdf) · [원문](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215%2882%29.pdf) |
| ABS, 2017 | American Bureau of Shipping (ABS), *Guidance Notes on the Application and Inspection of Marine Coating Systems*, 2017. | [로컬 PDF](./references/ABS_2017_Marine_Coatings.pdf) · [원문](https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf) |
| ISO 8501-1 | ISO 8501-1, *Preparation of steel substrates before application of paints and related products — Visual assessment of surface cleanliness — Part 1: Rust grades and preparation grades of uncoated steel substrates and of steel substrates after overall removal of previous coatings*. (유료 표준, 요약본 사진만 보관) | [요약본 (academia.edu)](https://www.academia.edu/9826217/STANDARD_ISO_8501_Corrosion_Protection_of_Steel_Structures_by_Painting) · [그림 1](https://www.academia.edu/figures/2792338/figure-1-representative-photographic-examples-of-rust-grades) |
| Souto et al., 2012 | Souto, D., Faiña, A., Deibe, Á., Lopez-Peña, F., & Duro, R. J. (2012). A Robot for the Unsupervised Grit-Blasting of Ship Hulls. *International Journal of Advanced Robotic Systems*, 9(3). | [DOI](https://doi.org/10.5772/50847) |
| 이준호·진태석, 2016 | 이준호, 진태석. (2016). 도장전처리 작업을 위한 블라스팅 로봇 시스템 개발 및 성능평가. *한국지능시스템학회 논문지*, 26(5), 383–389. | [DOI](https://doi.org/10.5391/jkiis.2016.26.5.383) |
| Muthugala et al., 2020 | Muthugala, M. A. V. J., Le, A. V., Cruz, E. S., Elara, M. R., Veerajagadheswar, P., & Kumar, M. (2020). A Self-Organizing Fuzzy Logic Classifier for Benchmarking Robot-Aided Blasting of Ship Hulls. *Sensors*, 20(11), 3215. | [로컬 원문 XML](./references/Muthugala_2020_Blasting_Quality.xml) · [DOI](https://doi.org/10.3390/s20113215) |
| Le et al., 2021 | Le, A. V., Kyaw, P. T., Veerajagadheswar, P., Muthugala, M. A. V. J., Elara, M. R., Kumar, M., & Nhan, N. H. K. (2021). Reinforcement learning-based optimal complete water-blasting for autonomous ship hull corrosion cleaning system. *Ocean Engineering*, 220, 108477. | [DOI](https://doi.org/10.1016/j.oceaneng.2020.108477) |

**references 폴더 구성**

| 파일 | 출처 | 사용한 곳 |
|---|---|---|
| `IMO_2006_PSPC.pdf` | IMO MSC.215(82) | 판정 기준 대부분 (Sa 2½, 조도, 분진, 염분, 환경 조건, 도장 층수, NDFT) |
| `ABS_2017_Marine_Coatings.pdf` | ABS 지침 | ISO 8501-3 P2, 연삭·스패터 제거 시점, 분진 제거 방법, 도장 결함과 보수 |
| `Muthugala_2020_Blasting_Quality.xml` | Sensors 20(11) 원문 | 블라스팅 품질의 이미지 기반 판정 |
| `fig_2.1.1_보호도장_공정흐름.png` | 논문 2.1.1절 그림 | 4단계 공정 구분 (흐름도의 출발점) |
| `ISO8501-1_fig1_rust_grades.jpg` | ISO 8501-1 요약본 그림 1 (academia.edu) | 녹 등급 A~D (청정도 판정의 기준 상태) |
| `ISO8501-1_fig2_preparation_grades.jpg` | ISO 8501-1 요약본 그림 2 (academia.edu) | Sa·St 처리 등급 예시 (청정도 판정) |

---

## 5. 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-04 | 손상 프라이머·녹 노드를 "국부 전처리"로 바꾸고 대상별 공구(파워 브러시 / 디스크 샌더)를 명시 |
| 2026-12-04 | 레이아웃을 ELK(LINEAR_SEGMENTS)로 바꿔 선을 직각으로 정리 |
| 2026-12-04 | 표면처리 순서, 1차·2차 표면처리, 청정도·조도 검사 방법을 본문과 설계 메모에 추가 |
| 2026-12-04 | references 폴더 신설 (IMO, ABS, Muthugala, 2.1.1절 그림, ISO 8501-1 요약본 그림 2개) |
