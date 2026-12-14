// 도료별 도장 조건 데이터 — 출처: CMP Chugoku(씨엠피 츄고쿠삼화) Product Manual 2023년 1월 (사용자 제공 "시방서.pdf")
// 쪽 번호는 그 PDF 기준. 값은 각 제품 시트의 "제품 정보" 표(도장 조건)와 "기술 자료" 표(온도별)에서 옮겼다.
// 온도별 표(TEMPS ℃ 순서)는 null = 시트에 값 없음("–").
// 브라우저(<script>)와 node 양쪽에서 쓴다.
(function (root) {
  const TEMPS = [-5, 0, 5, 10, 15, 20, 25, 30, 35, 40];
  const D = 24; // 일 → 시간

  const PAINTS = {
    bannoh1500: {
      name: 'BANNOH 1500 (반노 1500)', kind: '탱크 도장 (용제형 유니버셜 프라이머)',
      sheet: '5084-K', pages: 'p.51~52 (사양: p.12 9-3 워터 발라스트 탱크)',
      tMin: 0, tMax: null, rhMax: 85, dft: '320 μm (WBT 사양) / 시트 75~250 μm', coats: '2회',
      recoatMin: [80, 48, 27, 18, 13, 9, 7, 5, 4, 3.5],
      recoatMax: [30, 30, 30, 30, 30, 30, 30, 30, 30, 30].map(d => d * D),   // 비고 *) 발라스트 탱크 적용 시
      potLife:   [10, 7, 6, 5, 4, 3, 2.5, 1.5, 1.5, 1],
      note: '제품 정보 표의 재도장 최소(10℃ 19 h)와 기술 자료 표(10℃ 18 h)가 1 h 다르다. 기술 자료 표 값을 썼다.',
    },
    bannoh2000: {
      name: 'BANNOH 2000 (반노 2000)', kind: '탱크 도장 (용제형 유니버셜 프라이머)',
      sheet: '5082-K', pages: 'p.47~48 (사양: p.12 9-3)',
      tMin: -5, tMax: null, rhMax: 85, dft: '320 μm (WBT 사양) / 시트 100~250 μm', coats: '2회',
      recoatMin: [86, 56, 28, 18, 16, 9, 8, 5, 4, 3],
      recoatMax: [25, 25, 20, 20, 20, 20, 15, 15, 15, 15].map(d => d * D),   // 비고 *) 발라스트 탱크 적용 시
      potLife:   [24, 15, 8, 6, 4, 3, 2, 1.5, 1, 0.5],
      note: '',
    },
    bannoh5000: {
      name: 'BANNOH 5000 (반노 5000, 무용제)', kind: '탱크 도장 (무용제형 유니버셜 프라이머)',
      sheet: '6189G-K', pages: 'p.163~164 (사양: p.12 9-3)',
      tMin: 10, tMinRec: 15, tMax: null, rhMax: 85, dft: '320 μm (WBT 사양) / 시트 100~320 μm', coats: '1~2회',
      recoatMin: [null, null, null, 40, 28, 16, 13, 10, 7, 5],
      recoatMax: [null, null, null, 14, 14, 14, 14, 14, 14, 14].map(d => d === null ? null : d * D),
      potLife:   [null, null, null, 100 / 60, 90 / 60, 80 / 60, 70 / 60, 60 / 60, 50 / 60, 40 / 60],
      note: '시트: 도장 온도 최소 10℃(추천 15℃). 10℃ 미만 표는 없다. 저온에서는 주제·경화제를 따로 가열 후 혼합(비고 2).',
    },
    zincB2: {
      name: 'EPICON ZINC RICH PRIMER B-2 (에피콘 징크 리치 B-2)', kind: '숍프라이머 — 조립 전 공장 공정 (탱크 안 도장 아님)',
      sheet: '1034-K', pages: 'p.25~26 (표면처리 표: p.15)',
      tMin: -5, tMax: null, rhMax: 85, dft: '15~25 μm (기준 18 μm)', coats: '1회',
      recoatMin: [40, 30, 24, 20, 18, 16, 13, 10, 8, 6],
      recoatMax: [6, 6, 6, 6, 6, 6, 6, 5, 4, 4].map(m => m * 30 * D),         // 개월 → 일 → 시간(1개월 = 30일 근사)
      potLife:   [90, 80, 72, 60, 54, 48, 36, 24, 16, 12],
      note: '재도장 최대는 개월 표기를 30일/월로 환산한 근사값이다.',
    },
    cerabond2000: {
      name: 'CERABOND 2000 (세라본드 2000)', kind: '숍프라이머 — 조립 전 공장 공정 (탱크 안 도장 아님)',
      sheet: '1049D-K', pages: 'p.27~28 (표면처리 표: p.15)',
      tMin: -5, tMax: 40, rhMax: 90, rhPspcNote: true, dft: '10~30 μm (기준 15 μm)', coats: '1회',
      recoatMin: [20, 18, 16, 8, 5, 4, 4, 4, 3, 3],                          // 무기질 상도 기준(시간). 유기질은 14일~6일(시트 참조)
      recoatMax: [6, 6, 6, 6, 6, 6, 6, 6, 6, 6].map(m => m * 30 * D),
      potLife:   [48, 42, 36, 30, 26, 24, 18, 15, 12, 8],
      note: '시트 도장 조건 RH 최대 90%이나 비고 2: "PSPC 용도는 PSPC TDS 참조(상대습도 최대 85%)". 판정은 PSPC 4.2 .1(85% 초과 금지)과 시트 값 중 낮은 값을 쓴다. 재도장 최소는 무기질 상도 기준이며, 유기질 상도는 14일(−5~5℃)~6일(35~40℃).',
    },
  };

  // 온도별 표 선형 보간. 표의 범위 밖이거나 값이 없으면 null.
  function interp(table, t) {
    if (t < TEMPS[0] || t > TEMPS[TEMPS.length - 1]) return null;
    let i = 0;
    while (i < TEMPS.length - 2 && t > TEMPS[i + 1]) i++;
    const a = table[i], b = table[i + 1];
    if (a == null || b == null) return null;
    return a + (b - a) * (t - TEMPS[i]) / (TEMPS[i + 1] - TEMPS[i]);
  }

  const api = { TEMPS, PAINTS, interp };
  if (typeof module !== 'undefined') module.exports = api; else root.Paints = api;
})(typeof window !== 'undefined' ? window : globalThis);
