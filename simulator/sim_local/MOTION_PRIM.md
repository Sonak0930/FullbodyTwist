# 도구 모션 간소화: 점·선·면

상세 명세(`motion_spec.js`, `MOTION_SPEC.md`)를 도구당 프리미티브 1개로 줄인 것. 코드: [motion_prim.js](motion_prim.js) (JS), [paths.py](../so101_control/paths.py) (`classify`, `point_hits`, `line_pass`, `area_fill`). 시뮬레이터에는 아직 연결하지 않음.

## 프리미티브
| 종류 | 언제 | 경로 |
|---|---|---|
| POINT | 작업면이 작은 도구 (치핑 해머 등) | 한 점에서 제자리 반복, 점마다 스트로크 1개 |
| LINE | 도구 폭으로 한 줄을 훑음 (용제 와이핑 등) | 시작→끝 직선, `passes`>1 이면 왕복 |
| AREA | 작업면이 도구 폭보다 큼 | ㄹ자 지그재그. 줄 간격 = 폭×(1−겹침), 가장자리에서 폭/2 안쪽, 긴 변 방향으로 왕복 |

자동 강등(`classify`): 영역 두 변이 모두 폭 이하면 POINT(중심), 한 변만 폭 이하면 LINE(긴 변 따라 중앙선), 아니면 AREA. `plan(tool, region, {mode})` 로 강제 가능.

## 도구별 매핑
| 도구 | 기본 | 폭 mm | 주요 값 | 근거 |
|---|---|---|---|---|
| chipping_hammer | POINT | 10 (임시) | 3 Hz, 점당 8타 (임시) | HC 98~102s 제자리 연타, 주기는 inferred |
| needle_scaler | POINT | 20 (임시) | 점당 2 s (임시) | MZI 569~578s 제자리 압착 |
| scraper | LINE | 100 | 접촉각 45°, 왕복 1 | AKZ 41~46s 45° observed, 폭은 80~120 inferred (Bahco 65 mm 사양서와 불일치) |
| disc_grinder | POINT | 36 (현행 코드) | 접촉각 22° | MZI 505~515s 스폿 연삭, 각도 15~30 inferred |
| hand_wire_brush | LINE | 24 (현행 코드) | 왕복 3 (임시) | MZI 620~635s 짧은 왕복 |
| wet_rag / dry_rag | LINE | 50 (현행 코드) | | 영상에 없음 |
| rake / uv | LINE | 50 / 44 (현행 코드) | | 영상에 없음 |
| water / white | POINT | 40 / 14 (현행 코드) | | 영상에 없음 |

겹침 20%는 모든 도구에서 임시값(근거 없음). 폭 값 중 `placeholder` 와 `current_code` 는 영상 근거가 아니다. 각 값에 `src`(video / current_code / placeholder)와 `confidence` 가 붙어 있다.

## 버린 것 (상세 명세에는 남아 있음)
호(arc) 궤적, 파지·손 위치, 미세 진동, 낙하 칩·불꽃 같은 효과 파라미터. 효과는 도구 FX(`toolfx.js`) 쪽 값으로 따로 둔다.

## 검증 결과
- `node --check` 통과. 모든 `from:` 키가 `motion_spec.js` 에 존재.
- JS `plan()` 과 Python `area_fill` 이 샘플 3개(300×200 / 240×140 / 80×200 mm)에서 줄 수·점 수·총 길이 동일 (700 / 850 / 536 mm). 300×60 → LINE, 60×60 → POINT 강등 확인.

## 다음 단계 (별도 요청 시)
`g1Run` 의 와이핑 경로와 `tablet.html` `GRAD` 를 `plan()` 으로 교체, `weld_tools.py` 스트로크 생성에 연결, 임시값을 도구별 클립으로 확정.
