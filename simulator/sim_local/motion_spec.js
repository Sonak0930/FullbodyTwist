// motion_spec.js — 실제 작업 영상에서 읽은 도구별 동작 명세 (아직 시뮬레이터 코드에는 연결하지 않음).
// 각 값: { v, unit, src:{video,t}, confidence:'observed'|'inferred'|'unknown', note }
//   observed = 영상 화면/자막/해설에서 직접 확인,  inferred = 화면에서 대략 읽음(오차 큼),  unknown = 영상으로 확인 못 함 (v:null)
//   t 는 "초" 또는 [시작,끝] (초). 같은 영상 ID 의 시각 → 프레임은 MOTION_SPEC.md 의 근거 표 참고.
// 영상: MZI=-MziSsDfSSg (NYK 선상 정비), HC=3HCFxi0TkYE (도구 모음 클립), AKZ=dRh1PDIOuc4 (AkzoNobel OBM),
//       NACE=9jGUUJuaK-Y (NACE CIP 교육), N1=n1Bb3FMLtsw (드라이독 블라스팅 홍보), ZM=ZMNOUzFyGxo (인터뷰, 영상 없음), SLF=v6GHZkjU_5k (조선소 블라스트 홀 홍보)
(function (root) {
  const ID = { MZI: '-MziSsDfSSg', HC: '3HCFxi0TkYE', AKZ: 'dRh1PDIOuc4', NACE: '9jGUUJuaK-Y', N1: 'n1Bb3FMLtsw', ZM: 'ZMNOUzFyGxo', SLF: 'v6GHZkjU_5k' };
  const o = (v, unit, video, t, note) => ({ v, unit, src: { video, t }, confidence: 'observed', note: note || '' });
  const i = (v, unit, video, t, note) => ({ v, unit, src: { video, t }, confidence: 'inferred', note: note || '' });
  const u = (unit, note) => ({ v: null, unit, src: null, confidence: 'unknown', note: note || '영상으로 확인 못 함' });

  const MOTION_SPEC = {
    meta: { generated: '2026-12-08', videos: ID, note: '추정값을 채우지 않음. unknown 은 사용자가 도구별 10~30초 클립을 주면 채울 항목.' },

    // ── 치핑 해머 (손 해머 + 정/치즐) ────────────────────────────────────────────
    chipping_hammer: {
      grip: { posture: i('앉거나 쪼그려 한 손으로 해머를 잡고 한 손은 정(또는 면)을 받침', null, ID.HC, [97, 102], '수직 격벽·고정 구조물을 팔 길이 안에서 침'), },
      contact_angle_deg: i('면에 비스듬히(대략 30~60°)', 'deg', ID.HC, [97, 102], '정 날이 면에 낮게 눕는 자세; 수치는 눈대중'),
      motion_pattern: i('제자리 연타 후 인접 위치로 옮김 (선 이동 없음)', null, ID.HC, [97, 102], '타격점이 흑색 스케일 패치 가장자리에서 안쪽으로 번짐'),
      stroke_travel_mm: u('mm', '해머 호는 보이나 길이 환산 기준 없음'),
      overlap_mm: u('mm'),
      strike_hz: i([2, 4], 'Hz', ID.HC, [98, 102], '10fps 프레임에서 해머 머리 위치가 2~4프레임 주기로 반복 — 판독 불확실, 확정값 아님'),
      strike_amplitude_mm: u('mm'),
      sparks: u('', '불꽃 관찰 못 함 (스케일·페인트 면)'),
      debris: i('조각이 아래로 떨어져 바닥에 쌓임 (방향성 없는 낙하)', null, ID.HC, [97, 110], '바닥에 부스러기 흩어진 것 확인'),
      before_after: o('암갈색 스케일/녹 → 밝은 회색 금속, 가장자리는 들쭉날쭉(단단한 경계까지)', null, ID.AKZ, [33, 38], '해설: loose paint·scale 을 firm edge 까지 제거'),
      narration_cautions: o('정이 무디면 녹·스케일을 표면에 박아 넣음; 과하게 치면 건전한 금속을 깎고 버(burr) 남김', null, ID.NACE, [1724, 1798], '해설 28:44~29:58; 화면은 도구·정 정지 사진뿐 (동작 영상 아님)'),
      productivity_m2_per_day: o(6.5, 'm²/day/person', ID.MZI, [530, 535], '화면 자막 "Manual work 6.5 m²/1day·1person" (수작업 전체: 해머·스크레이퍼·브러시)'),
    },

    // ── 공압 치핑건 (HC 영상 라벨: "pneumatic chipping gun") ─────────────────────
    pneumatic_chipping_gun: {
      note: 'HC 120~141초 라벨은 공압 치핑건이나 화면에 보이는 도구는 긴 자루의 손 해머처럼 보임 → 공압 도구 동작으로는 쓰지 말 것',
      strike_hz: u('Hz'), contact_angle_deg: u('deg'), motion_pattern: u(''),
      sparks: u(''), debris: u(''),
    },

    // ── 니들 스케일러 ────────────────────────────────────────────────────────────
    needle_scaler: {
      grip: o('한 손은 몸통, 장갑 낀 다른 손은 앞쪽을 받침. 두 손 파지', null, ID.AKZ, [210, 216], '얼굴 보호구 착용, 아래에서 위로 보는 구조물 작업'),
      contact_angle_deg: i(90, 'deg', ID.MZI, [569, 578], '위에서 본 시험 패널: 바늘 다발이 판에 수직으로 서 있음. 구조물 모서리(AKZ 208~218)는 면에 거의 수직~약간 기운 자세'),
      motion_pattern: o('제자리 압착, 이동 거의 없음(스폿 보수형); 구조물 위에서는 짧게 문질러 옮김', null, ID.MZI, [569, 578], '녹 패치 한 곳에 계속 대고 있음'),
      stroke_travel_mm: u('mm'),
      overlap_mm: u('mm'),
      vibration_hz: u('Hz', '15fps 프레임으로는 바늘 진동 분해 불가'),
      contact_footprint: i('바늘 다발 폭 ≈ 도구 몸통 폭 정도의 작은 원형 접촉', null, ID.MZI, [569, 578], '스케일 기준 없음'),
      debris: o('어두운 녹·스케일 알갱이가 접촉점 둘레로 방사형 흩뿌려짐(약 도구 지름의 2~3배 반경), 일부는 판 위에 남음', null, ID.MZI, [569, 578], ''),
      sparks: o('없음', null, ID.AKZ, [210, 216]),
      before_after: o('녹 패치(갈색~흑색) → 밝은 회색 원형 금속 노출, 둘레 가루 링', null, ID.MZI, [569, 578]),
      narration_cautions: o('금속에 파고들게 누르지 말 것(뾰족한 강 돌기가 생겨 도막을 뚫고 재부식); 용접부·모서리·불규칙면에 적합', null, ID.AKZ, [208, 226], '해설 3:28~3:46; NACE 30:38~30:44'),
    },

    // ── 스크레이퍼 (손 스크레이퍼 / 헤라) ────────────────────────────────────────
    scraper: {
      grip: o('한 손으로 손잡이(또는 자루)를 잡고 다른 손으로 날 쪽을 눌러 줌, 무릎 꿇고 작업', null, ID.AKZ, [38, 46]),
      contact_angle_deg: o(45, 'deg', ID.AKZ, [41, 46], '해설: "light strokes at around 45° to the steel surface for maximum effect"'),
      motion_pattern: o('손 앞쪽으로 미는 직선 스트로크, 반복 왕복', null, ID.AKZ, [40, 46], '날이 지난 자리가 띠 모양으로 깨끗해짐'),
      stroke_rate_hz: i([1, 2], 'Hz', ID.AKZ, [38, 46], '0.5초 간격 프레임에서 매 1~2프레임마다 위치 반전; 대략'),
      blade_width_mm: i([80, 120], 'mm', ID.AKZ, [44, 46], '장갑 폭(약 90~100mm) 대비 날 폭 1.0~1.2배'),
      stroke_travel_mm: u('mm'),
      overlap_mm: u('mm', '띠 모양 제거 흔적은 보이나 인접 띠 겹침 폭 환산 불가'),
      debris: i('얇은 녹 조각이 날 앞에서 떨어져 낙하, 불꽃·먼지 거의 없음', null, ID.MZI, [580, 590]),
      sparks: o('없음', null, ID.AKZ, [38, 46]),
      before_after: o('녹/구 도막 → 날 폭 띠 모양으로 노출 금속, 인접 녹과 경계가 선명', null, ID.AKZ, [41, 46]),
    },

    // ── 와이어 브러시 (손) ───────────────────────────────────────────────────────
    hand_wire_brush: {
      motion_pattern: o('짧고 빠른 왕복(브러시 몸통이 흐릿하게 번짐)', null, ID.MZI, [620, 635]),
      stroke_rate_hz: u('Hz', '프레임당 번짐이라 주기 분해 불가'),
      contact_angle_deg: u('deg'),
      debris: i('녹 가루가 면에 남아 쓸려 나감 → 이후 빗자루로 쓸어냄', null, ID.MZI, [655, 665]),
    },

    // ── 디스크 그라인더 (앵글 그라인더, 연마지 디스크) ───────────────────────────
    disc_grinder: {
      grip: o('두 손 파지(옆 손잡이), 몸 앞쪽 바닥/면에 대고 쪼그려 작업', null, ID.HC, [162, 177]),
      contact_angle_deg: i([15, 30], 'deg', ID.MZI, [505, 510], '디스크 면이 표면에서 15~30° 들려 가장자리(림)로 접촉; 카드 속 가드가 위쪽'),
      motion_pattern: o('스폿 위에서 작은 원/전후 동작으로 제자리 연삭 → 이후 짧은 스트로크로 이동', null, ID.MZI, [505, 515]),
      stroke_travel_mm: u('mm'),
      overlap_mm: i(50, 'mm', ID.AKZ, [172, 178], '가장자리 페더링 폭: 해설 "abrading the edges of spot repairs to a distance of about 50 mm" (해설 2:52~2:58)'),
      contact_radius_mm: u('mm', '디스크 지름 환산 기준 없음 (연삭 흔적 원은 디스크 한 장 크기쯤으로 보이나 mm 미확인)'),
      sparks: o('불꽃 관찰 못 함. 연마지 디스크 + 도장면에서는 가루만 발생', null, ID.MZI, [505, 510], '시뮬레이터의 불꽃 팬 방출과 어긋남. 와이어/절단 휠은 별도'),
      dust: o('접촉부 뒤쪽 가장자리에서 회백색 가루 구름이 가볍게 흩날림', null, ID.AKZ, [148, 156]),
      before_after: o('녹 반점 → 둥근 밝은 금속 노출, 둘레는 서서히 번지는 도막 단(페더링)', null, ID.MZI, [505, 525]),
      narration_cautions: o('가볍게 스트로크; 강 표면을 광택(polish) 내지 말 것; 너무 거친 입도는 깊은 앵커 패턴 유발', null, ID.AKZ, [159, 205], '해설 2:39~2:46, 3:20~3:25; NACE 33:13~33:24'),
      productivity_m2_per_day: o(13, 'm²/day/person', ID.MZI, [535, 540], '화면 자막 "Using power-tools 13 m²/1day·1person"'),
    },

    // ── 공압/전동 샌더, 버핑 머신 (회전 디스크) ──────────────────────────────────
    disc_sander: {
      contact_angle_deg: i(15, 'deg', ID.AKZ, [151, 156], '측면 샷에서 디스크가 면에서 약 15° 들림'),
      motion_pattern: i('디스크를 슬라이드시키는 짧은 왕복', null, ID.AKZ, [151, 156]),
      dust: o('디스크 뒤 가장자리로 먼지 줄기', null, ID.AKZ, [151, 156]),
      sparks: u(''),
    },

    // ── 펜슬(다이) 그라인더 ──────────────────────────────────────────────────────
    pencil_grinder: {
      motion_pattern: o('좁은 원통 안쪽을 돌며 원호로 휘두르는 작은 왕복', null, ID.HC, [150, 160]),
      contact_angle_deg: i('면에 거의 접선 방향, 손으로 반대쪽을 짚어 안정', 'deg', ID.HC, [150, 160]),
      before_after: o('녹 띠 → 밝은 금속 번쩍임, 부분적으로 원주 방향 줄무늬', null, ID.HC, [150, 160]),
      sparks: u(''),
    },

    // ── 회전 와이어 브러시/파워 브러시 ───────────────────────────────────────────
    power_wire_brush: {
      motion_pattern: u(''), contact_angle_deg: u('deg'), debris: u(''),
      narration_cautions: o('과연삭으로 연마된 표면(polished profile) 위험, 오염물 확산 가능', null, ID.NACE, [1640, 1700], 'NACE 슬라이드 "Rotary Wire Brushes" 자막'),
      note: '실제 작업 장면(브러시가 접촉하는 클립)은 못 찾음. AKZ 약 161초에 구리빛 브러시 정지 컷만 있음',
    },

    // ── 하이드로 블라스터 (고압수) ───────────────────────────────────────────────
    hydro_blaster: {
      grip: o('서서 긴 랜스를 양손으로 잡고 아래로 향함', null, ID.HC, [25, 90]),
      contact_angle_deg: i([40, 60], 'deg', ID.HC, [62, 75], '노즐이 갑판에서 대략 40~60° 기울어 전방 하향 분사'),
      standoff_mm: u('mm', '랜스 길이 외 기준 없음'),
      motion_pattern: o('랜스를 좌우로 쓸며 작업자가 뒤로 물러나거나 한 줄씩 전진', null, ID.HC, [75, 100]),
      sweep_width_mm: u('mm'),
      spray: o('부채꼴 분무, 면에 닿는 곳에서 흰 물보라와 안개 확산', null, ID.HC, [62, 85]),
      pressure_psi: o(10000, 'psi', ID.ZM, [430, 445], '인터뷰 해설: 일반 세척 약 10,000 psi, 초고압 20,000~25,000+ psi (영상 속 장면의 측정값 아님)'),
      before_after: o('녹색 도막 위 붉은 도막/녹 잔재 → 분사 지나간 자리에서 붉은 잔재 제거, 바닥이 젖어 광택', null, ID.HC, [62, 90]),
    },

    // ── 연마재 블라스팅 노즐 ─────────────────────────────────────────────────────
    abrasive_blast_nozzle: {
      grip: o('양손으로 노즐 잡고 호스 처짐을 몸으로 받음', null, ID.NACE, [3075, 3105]),
      contact_angle_deg: o('거의 직각(90°)에서 약간 기울임; 두꺼운 밀스케일·용사 코팅은 처음에 45°, 마무리는 90°', 'deg', ID.NACE, [3090, 3112], '해설 51:08~51:55'),
      motion_pattern: o('일정 속도 직선 패스, 각 패스가 앞 패스와 겹침', null, ID.NACE, [3036, 3046], '해설 50:36~50:55'),
      overlap_mm: u('mm', '해설은 "overlapping"만 말함, 폭 수치 없음'),
      traverse_speed: o('"깨끗해질 만큼 빠르게, 불필요한 체류(dwell) 없이"', null, ID.NACE, [3122, 3130], '해설 52:02~52:10, 수치 없음'),
      standoff_mm: u('mm'),
      dust: o('접촉점에서 연마재 먼지 구름이 앞쪽으로 흩어짐', null, ID.NACE, [3075, 3105]),
      field_examples: o('드라이독 선체: 붐 리프트 위 작업자가 선체 측면 블라스팅 / 블라스트 홀: 작업자가 플레이트·파이프에 직접 분사', null, ID.N1, [0, 30], '홍보 영상 수준 — 수치 없음. SLF 40~70초는 실내 블라스트 룸'),
    },

    // ── G1 탈지 관련 도구는 영상에서 못 찾음 (AKZ 의 용제 닦기만 부분 관찰) ─────
    solvent_wipe: {
      motion_pattern: i('헝겊/수세미로 오염부를 원호 또는 짧은 왕복으로 문질러 작업한 뒤 깨끗한 물로 헹굼', null, ID.AKZ, [70, 100], '용제 닦기 → 물 헹굼 순서는 영상으로 확인, 속도·겹침은 못 읽음'),
      speed_mm_s: u('mm/s'), overlap_mm: u('mm'),
      narration_cautions: o('오염을 주변으로 퍼뜨리지 말 것; 용제가 마른 뒤 남은 막은 부착 불량 원인', null, ID.AKZ, [85, 100], '해설 1:25~1:39'),
      rinse: o('호스로 부채꼴 분무를 낮은 각도(하향)로 쏘아 헹굼, 각도 수치는 못 읽음', null, ID.AKZ, [105, 115]),
    },
    uv_lamp: { all: u('', '영상에 없음') },
    raking_light: { all: u('', '영상에 없음') },
    dry_rag: { all: u('', '영상에 없음 (AKZ 에 마른 헝겊 닦기는 있으나 건조 와이핑 속도는 못 읽음)') },
  };

  // ══ 사양서·규정 출처 값 (영상 값과 분리). type: manufacturer | reseller | search_summary | regulation ══════════
  // verified: fetched_text = 원문을 직접 받아 텍스트로 확인 / search_summary = 검색 결과 요약만 확인(원문 미열람, 재확인 필요)
  const D = (v, unit, doc, url, type, verified, note) => ({ v, unit, src: { doc, url, type, verified }, confidence: 'spec_sheet', note: note || '' });
  const R = (clause, doc, url, quote) => ({ clause, src: { doc, url, type: 'regulation', verified: 'fetched_text' }, quote });
  const URL = {
    PSPC: 'https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.215(82).pdf',
    C1198: 'https://wwwcdn.imo.org/localresources/en/OurWork/Safety/Documents/1198.pdf',
    ABS_APP: 'https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/49_application_inspection_marine_coating_systems_2017/Coatings_GN_e-Jan17.pdf',
    ABS_MNT: 'https://ww2.eagle.org/content/dam/eagle/rules-and-guides/current/survey_and_inspection/277_maintenancerepairprotectivecoatings_2017/Coating_Maintenance_GN_e-May17.pdf',
    CP7125: 'https://tools.cp.com/en-au/products/percussivetools/cp7125-sku8941071250',
    AC_P2520: 'https://atlascopco.com/en-ie/itba/products/material-removal-tools/percussive-tools/scalers/p2520-sku8425010315',
    AC_P2551: 'https://atlascopco.com/en-us/itba/products/material-removal-tools/percussive-tools/scalers/p2551-sku8425010351',
    BOSCH_GWS: 'https://www.bosch-professional.com/lb/en/products/gws-12-125-06013A6170',
    WEILER_36244: 'https://www.weilerabrasives.com/product/36244',
    BAHCO_665: 'https://www.bahco.com/int_en/ergotm-heavy-duty-paint-scrapers-with-dual-component-handle-pb_665_.html',
    BAHCO_CHIP: 'https://uk.rs-online.com/web/p/hammers/0164596',
    CLEMCO_AIR: 'https://www.clemcoindustries.com/s/AirVolume_Est.pdf',
    CLEMCO_WEAR: 'https://www.clemcoindustries.com/s/NozzleWear.pdf',
    HAMMELMANN_GUN: 'https://www.hammelmann.com/us/products/water-jet-technology/high-pressure-spray-guns/',
    HAMMELMANN_CAT: 'https://issuu.com/hammelmanngmbh/docs/industriereinigung_en-de_ham_a4_issuu',
  };

  // 도구 사양 (제품 1개 = 예시값. 선박 현장 표준 크기를 대표하지 않음 — 도구 크기 선택은 사용자 결정)
  const SPEC_SHEETS = {
    needle_scaler: {
      cp7125_needles: D('19 × Ø3 mm', null, 'Chicago Pneumatic CP7125', URL.CP7125, 'manufacturer', 'fetched_text', '"Needle capacity: 19x1/8 (3)"'),
      cp7125_blows_per_min: D(4000, 'bpm', 'Chicago Pneumatic CP7125', URL.CP7125, 'manufacturer', 'fetched_text', '≈66.7 Hz (환산: 4000/60, 사양서는 bpm만 표기)'),
      cp7125_stroke_mm: D(33.5, 'mm', 'Chicago Pneumatic CP7125', URL.CP7125, 'manufacturer', 'fetched_text'),
      cp7125_weight_kg: D(2.8, 'kg', 'Chicago Pneumatic CP7125', URL.CP7125, 'manufacturer', 'fetched_text'),
      cp7125_air: D(2.2, 'l/s @6.3 bar', 'Chicago Pneumatic CP7125', URL.CP7125, 'manufacturer', 'fetched_text'),
      atlas_p2520_hz: D(90, 'Hz', 'Atlas Copco P2520', URL.AC_P2520, 'manufacturer', 'search_summary', '검색 요약에서 90 Hz·1.58 kg; 페이지 직접 열람 실패(en-us URL 404)'),
      atlas_p2551_hz: D(40, 'Hz', 'Atlas Copco P2551', URL.AC_P2551, 'manufacturer', 'search_summary', '검색 요약에서 40 Hz·3.35 kg'),
      working_width_mm: u('mm', '어떤 사양서에도 작업 폭 없음 — 바늘 묶음 폭은 바늘 수·배열로만 간접 추정 가능(추정 안 함)'),
    },
    disc_grinder: {
      bosch_gws12_125_disc_mm: D(125, 'mm', 'Bosch PRO GWS 12-125', URL.BOSCH_GWS, 'manufacturer', 'fetched_text'),
      bosch_gws12_125_rpm: D(11000, 'rpm (nominal max, no-load)', 'Bosch PRO GWS 12-125', URL.BOSCH_GWS, 'manufacturer', 'fetched_text'),
      bosch_gws12_125_power_w: D(1200, 'W rated input', 'Bosch PRO GWS 12-125', URL.BOSCH_GWS, 'manufacturer', 'fetched_text'),
      bosch_gws12_125_weight_kg: D(2.2, 'kg', 'Bosch PRO GWS 12-125', URL.BOSCH_GWS, 'manufacturer', 'fetched_text'),
    },
    power_wire_brush: {
      weiler_36244_dia: D(4, 'in (≈101.6 mm, 환산)', 'Weiler Wolverine/Vortec Pro 36244 4in knot wire cup brush', URL.WEILER_36244, 'manufacturer', 'fetched_text', '제조사 페이지 Specifications "Diameter 4 IN". 이전에 인용한 품번 36044 는 제조사 사이트에 없음 → 36244 로 교체'),
      weiler_36244_max_rpm: D(10200, 'rpm', 'Weiler 36244', URL.WEILER_36244, 'manufacturer', 'fetched_text', '"Maximum RPM 10200"'),
      weiler_36244_trim_in: D(1.25, 'in (≈31.8 mm, 환산)', 'Weiler 36244', URL.WEILER_36244, 'manufacturer', 'fetched_text', '"Trim Length 1-1/4 IN"; 와이어 0.025 in 탄소강, 매듭 24개, 5/8"-11 UNC'),
    },
    scraper: {
      bahco_665_blade_mm: D(65, 'mm', 'Bahco 665 ERGO heavy duty paint scraper', URL.BAHCO_665, 'manufacturer', 'fetched_text', '제조사 표 "Blade length 65 mm" (표 머리글은 length 이나 본문 "65mm double edged straight blade" = 날 폭). 영상 추정 80~120 mm 와 불일치'),
      bahco_665_weight_g: D(210, 'g', 'Bahco 665', URL.BAHCO_665, 'manufacturer', 'fetched_text'),
    },
    chipping_hammer: {
      bahco_welders_head_g: D(840, 'g (head)', 'Bahco aluminium-bronze welder chipping hammer', URL.BAHCO_CHIP, 'reseller', 'search_summary', '전체 길이 325 mm. 비불꽃 소재'),
      chisel_width_mm: u('mm', '검색한 어떤 사양서에도 정/치즐 폭 없음'),
    },
    abrasive_blast_nozzle: {
      clemco_orifice_by_no: D({ 'No.4': '1/4 in = 6.5 mm', 'No.5': '5/16 in = 8.0 mm', 'No.6': '3/8 in = 9.5 mm', 'No.7': '7/16 in = 11.0 mm', 'No.8': '1/2 in = 12.5 mm' }, null, 'Clemco "Blast System Air Volume Estimates" / "Effects of Nozzle Wear"', URL.CLEMCO_AIR, 'manufacturer', 'fetched_text', 'Clemco 차트 PDF 2개 상호 일치'),
      clemco_air_cfm_by_no: D({ 'No.4': 81, 'No.5': 137, 'No.6': 196, 'No.7': 254, 'No.8': 338 }, 'cfm', 'Clemco "Effects of Nozzle Wear on Air Consumption"', URL.CLEMCO_WEAR, 'manufacturer', 'fetched_text', '이전에 쓴 No.8=407 cfm 은 제3자 문서 값이라 폐기'),
    },
    hydro_blaster: {
      hammelmann_gun_max_bar: D(3000, 'bar (= 43k psi)', 'Hammelmann high-pressure spray guns (SP 3000 계열)', URL.HAMMELMANN_GUN, 'manufacturer', 'fetched_text', '제조사 페이지 제목 "up to 43k psi [3000 bar]"; SP 1000 계열은 1000 bar'),
      hammelmann_gun_weight_kg: D({ 'SP 1000 M': 3.6, 'SP 3000 E': 3.5, 'SP 3000 MB': 3.7 }, 'kg', 'Hammelmann spray guns', URL.HAMMELMANN_GUN, 'manufacturer', 'fetched_text'),
      nozzle_orifice_mm: u('mm', 'Hammelmann 사이트에 노즐 오리피스 지름 없음(제품 시트는 다운로드 포털 뒤). 랜스 최대 3200 bar·50 l/min 은 카탈로그 검색 요약뿐 (' + URL.HAMMELMANN_CAT + ')'),
    },
  };

  // 규정 교차검증 (원문 텍스트로 확인). 선박 표면처리용인지 도구별 판정은 MOTION_SPEC.md 표 참고
  const REGULATION = {
    pspc_secondary_prep: R('MSC.215(82) Annex 1, Table 1, 3 Secondary surface preparation, 3.1/3.2', 'IMO MSC.215(82) PSPC', URL.PSPC,
      'removing sharp edges, grinding weld beads and removing weld spatter and any other surface contaminant / edges rounded min 2 mm or three pass grinding / Sa 2.5 on damaged shop primer and welds'),
    pspc_after_erection: R('MSC.215(82) Table 1, 3.3 Surface treatment after erection', 'IMO MSC.215(82) PSPC; MSC.1/Circ.1198 (동일 표)', URL.C1198,
      'Butts St 3 or better or Sa 2.5 where practicable. Small damages up to 2% of total area: St 3. Contiguous damages over 25 m2 or over 2% of the total area of the tank, Sa 2.5'),
    pspc_feathering_oil_salt: R('MSC.215(82) Table 1, 3.4~3.7', 'IMO MSC.215(82) PSPC', URL.PSPC,
      'Coating in overlap shall be feathered (mm 값 없음) / salts ≤ 50 mg/m² NaCl / No oil contamination'),
    abs_power_tools: R('ABS Guidance Notes on Application and Inspection of Marine Coating Systems (2017), Sec.4 §3.4', 'ABS GN Application & Inspection 2017', URL.ABS_APP,
      'Power tools ... include sanders, wire brushes or wheels, chipping hammers, scalers, rotating flaps (rotopeen), needle guns, hammer assemblies, and right angle or disk grinders. / Power tools are limited to be only used for weld, edge treatments, and spot coating repairs.'),
    abs_hand_tools: R('ABS GN Application & Inspection 2017, Sec.4 §3.5', 'ABS GN Application & Inspection 2017', URL.ABS_APP,
      'Scrapers, chipping hammers or chisels can be used to remove loose ... Wire brushing can make the surface worse by polishing'),
    abs_water_classes: R('ABS GN Application & Inspection 2017, Sec.4 §3.3', 'ABS GN Application & Inspection 2017', URL.ABS_APP,
      'LP WC <5,000 psi; HP WC 5,000–10,000 psi; HP WJ 10,000–30,000 psi; UHP WJ >30,000 psi'),
    abs_blasting_spot: R('ABS GN Application & Inspection 2017, Sec.4 §3.2.1~3.2.2', 'ABS GN Application & Inspection 2017', URL.ABS_APP,
      'Paint edges must be feathered ... required by IMO PSPC / Light sweeping: fine abrasive 0.2–0.5 mm'),
    abs_solvent_wipe: R('ABS GN Application & Inspection 2017, Sec.4 §3.2.4', 'ABS GN Application & Inspection 2017', URL.ABS_APP,
      'Oil, grease, soluble salts and dirt/dust should be removed ... by methods such as power washing, steam cleaning, solvent wipe'),
    abs_repair_process: R('ABS GN Maintenance and Repair of Protective Coatings (2017), Sec.7 §5 / Table 1', 'ABS GN Maintenance & Repair 2017', URL.ABS_MNT,
      'De-scaling by hand scraping off loose scale / St 3 or Sa 2.5 for FAIR; Sa 2.5 for POOR / Intact coating next to damaged area should be feathered'),
    not_found_in_docs: { v: ['uv_lamp', 'raking_light', 'dry_rag'], note: '이번에 읽은 IMO·ABS 4개 문서의 텍스트에서 해당 도구 언급 없음(UV·사선조명은 검사 보조이지 표면처리 도구가 아님). 다른 문서(ISO 8501 등)는 이번에 안 읽음' },
  };

  MOTION_SPEC.spec_sheets = SPEC_SHEETS;
  MOTION_SPEC.regulation = REGULATION;

  if (typeof module !== 'undefined' && module.exports) module.exports = MOTION_SPEC; else root.MOTION_SPEC = MOTION_SPEC;
})(typeof window !== 'undefined' ? window : globalThis);
