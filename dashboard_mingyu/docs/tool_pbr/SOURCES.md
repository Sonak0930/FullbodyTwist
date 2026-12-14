# 공구 PBR 텍스처 출처 (SOURCES)

2026-12-14, `src/features/tooling/infrastructure/ToolSurfaceFX.ts`

## 외부 에셋: 없음

공구·검사 장비의 표면 연출에 쓰는 텍스처는 **모두 코드가 실행 중에 절차적으로 만든다.**
ambientCG, Poly Haven 등 외부 이미지·스캔 텍스처는 내려받지도, 저장소에 넣지도 않았다.
따라서 라이선스 표기가 필요한 제3자 자료가 없고, 브랜드 로고나 상표도 없다.

| 항목 | 만드는 곳 | 내용 |
|---|---|---|
| 공유 노이즈 512² RGBA (밉맵, 약 1.4 MB GPU) | `getSharedNoiseTexture()` | R 큰 얼룩 fBm, G 잔결 fBm, B 캔버스로 그린 긁힘, A 칩·반점 fBm |
| 모서리 마모·틈 AO | `bakeEdgeAttributes()` | 로딩 때 메시의 날카로운 볼록/오목 모서리까지 거리를 정점 속성(fxEdge, fxCav)으로 굽는다 |
| 가공 결·헤어라인·널링·니들 열변색·와이어 가닥·롤러 도료 크러스트·오버스프레이 | 셰이더 (`FRAG_MAIN`) | 위 노이즈 텍스처와 수식으로 계산 |

기존 `RealDeviceModels.ts`(검사 장비), `RollerToolBuilder.ts`(롤러 털)의 캔버스 텍스처도 원래부터 절차적이며, 그 위에 사용감만 덧입힌다.

## 나중에 스캔 텍스처를 쓰려면

CC0 자료만 쓴다 (ambientCG: https://ambientcg.com, Poly Haven: https://polyhaven.com, 둘 다 CC0 1.0).
512~1K, KTX2/Basis로 압축해 아틀라스 한 장에 묶고, 이 표에 자료 이름·URL·받은 날짜를 적는다.

## 끄고 비교하기

주소 뒤에 `?nofx` 를 붙이면 (예: http://localhost:5174/?nofx) 연출 없이 원래 재질로 그린다.
