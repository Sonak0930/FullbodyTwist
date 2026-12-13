# 자산 출처·라이선스 대장 (simulator/sim_local)

규칙: 배포 자산은 CC0 / Public Domain / MIT 만. CC-BY 는 아래 표에 표기 문구를 적고, CC BY-SA·출처불명·제조사 이미지는 **참조 전용**(자산으로 쓰지 않음). 새 자산을 추가할 때 한 줄씩 추가한다.

## 라이브러리 (vendor/)
| 파일 | 출처 | 라이선스 | 비고 |
|---|---|---|---|
| vendor/three.r128.min.js | https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js | MIT | 로컬 번들(오프라인), tablet/index 가 사용 |
| vendor/GLTFLoader.r128.js | https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js | MIT | glTF 도구 모델용(아직 미사용) |

## 텍스처
| 경로 | 출처 | 라이선스 | 상태 |
|---|---|---|---|
| erection_weld_images/pbr_textures/* | ambientCG (https://ambientcg.com) | CC0 1.0 | 원본 보관, 필요한 것만 축소 복사 |
| tex/pbr/steel_color.jpg, steel_rough.jpg | ambientCG Metal055A 축소 | CC0 | 사용 중 |
| tex/pbr/grease.jpg | ambientCG Rust004 축소 | CC0 | 사용 중 (유분 아님 → 1단계에서 교체 예정) |
| tex/pbr/blade_*, disc_* | ambientCG 계열 축소 (`make_pbr.py`) | CC0 | 도구 PBR |
| brushset_test/tex/hull_{steel,rust}_{color,height,rough}.jpg | ambientCG Metal055A / Rust004 1K (tex/pbr/hull_* 복사, make_hull.py) | CC0 | brushset_test 작업면 바탕. 라이선스 미확인 cutouts/·Gemini PNG·tex/*.jpg 는 사용 안 함(참조만) |
| brushset_test/vendor/three.r128.min.js | vendor/ 와 동일 | MIT | 오프라인 번들 |
| tex/steel,rust,weld,ground,derust,blast,dust,stripe,primer,tape,flange,port | **출처 미확인** | 미확인 | 기존 자산. 교체 대상, 확인 전까지 외부 배포 금지 |

## 참조 사진 (erection_weld_images/)
| 경로 | 라이선스 | 용도 |
|---|---|---|
| keep/* 현장 용접 사진 | README·metadata.csv 참조 | 참조·색 보정 기준 |
| tool_photos/* | `tool_photos/metadata.csv` 의 파일별 라이선스 (CC0·Public domain 다수, CC BY / CC BY-SA 일부) | 참조 전용. 자산화는 CC0/PD 만 |
| tool_photos/user_provided/* | 제조사 저작권·출처불명 | **참조 전용** |

## glTF 도구 모델 (조사 결과 2026-12-08)
CC0/CC-BY 로 확인된 그라인더·니들스케일러·치핑해머·블라스트 노즐 glb 는 **찾지 못함**. 검색에 나온 후보는 대부분 유료(CGTrader/TurboSquid), Free3D 는 royalty-free(CC0 아님, glb 아님), Sketchfab 항목은 라이선스 미확인. 확인 전에는 사용하지 않는다.
→ 대안: `tools3d.js` 프리미티브를 PBR·`tool_photos` 참조로 정밀화(폴백), 또는 Sketchfab CC0/CC-BY 필터에서 개별 확인 후 채택.

## 이미지 생성 (AI)
모델·약관·프롬프트·시드는 생성한 자산마다 여기에 기록한다. (아직 없음)
