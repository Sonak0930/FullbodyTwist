// 도장 환경 판정 로직 (IMO MSC.215(82) PSPC Table 1 4.2 / ABS 2017 Sec.8 3.3.4)
// 브라우저(<script>)와 node 양쪽에서 쓴다.
(function (root) {
  const RH_MAX = 85;      // % — PSPC: 상대습도 85% 초과 시 도장 금지
  const DEW_MARGIN = 3;   // ℃ — PSPC: 강판 표면 온도가 이슬점보다 3℃ 이상 높지 않으면 금지

  // Magnus 식 (Sonntag 계수). 입력 ℃, %, 출력 이슬점 ℃. PSPC 원문에는 계산식이 없고 일반 공식이다.
  function dewPoint(tAir, rh) {
    const a = 17.62, b = 243.12;
    const g = Math.log(rh / 100) + (a * tAir) / (b + tAir);
    return (b * g) / (a - g);
  }

  // 시나리오: 하루(0~24h) 동안의 공기 온도·습도, 강판 온도(공기보다 느리게 따라간다 = 1차 지연)
  // 아래 수치는 모두 "시뮬레이션 가정값"이며 표준 근거가 없다.
  const SCENARIOS = {
    humid_night: { name: '습한 날 — 밤엔 습도 상승, 아침 강판이 차가움', tMean: 17, tAmp: 6, rhMean: 78, rhAmp: 16, lag: 3.0 },
    dry_day:     { name: '건조한 날 — 하루 종일 조건 양호',           tMean: 22, tAmp: 5, rhMean: 55, rhAmp: 12, lag: 3.0 },
    cold_damp:   { name: '춥고 눅눅한 날 — 오후에도 습도 높음',        tMean: 9,  tAmp: 4, rhMean: 86, rhAmp: 8,  lag: 3.0 },
  };

  // 24h 곡선 생성 (시간 간격 dt 시간). 기온 최저 05시, 최고 15시. 습도는 기온과 반대.
  function series(sc, dt) {
    dt = dt || 0.25;
    const out = [];
    let tSteel = null;
    // 하루를 한 바퀴 미리 돌려 강판 온도 초기값을 정상 상태로 만든다(전날 사이클).
    for (let pass = 0; pass < 2; pass++) {
      for (let h = 0; h < 24 - 1e-9; h += dt) {
        const phase = ((h - 9) / 24) * 2 * Math.PI;          // 최고 15시
        const tAir = sc.tMean + sc.tAmp * Math.sin(phase);
        const rh = Math.min(100, Math.max(20, sc.rhMean - sc.rhAmp * Math.sin(phase)));
        if (tSteel === null) tSteel = tAir;
        tSteel += (tAir - tSteel) * (dt / sc.lag);           // 강판은 공기를 느리게 따라간다
        if (pass === 1) out.push({ h, tAir, rh, tSteel });
      }
    }
    return out;
  }

  // 판정. opt.heat(℃): 강판 가열량, opt.dehum(%p): 습도 감소량 — 둘 다 "설계 문서의 D0a 가정"이다.
  function judge(p, opt) {
    opt = opt || {};
    const tSteel = p.tSteel + (opt.heat || 0);
    const rh = Math.max(0, p.rh - (opt.dehum || 0));
    const dew = dewPoint(p.tAir, p.rh);                       // 가열·제습 시 공기 이슬점은 단순화해서 원래 값 유지하되
    const dewEff = dewPoint(p.tAir, rh);                      // 제습 시에는 낮아진 습도로 다시 계산
    const margin = tSteel - dewEff;
    // 도료 선택 시(opt.paint, paints.js): 시트 RH·최소/최대 온도를 추가한다. RH는 PSPC 85%와 시트 값 중 낮은 값.
    const paint = opt.paint || null;
    const rhMax = paint ? Math.min(RH_MAX, paint.rhMax) : RH_MAX;
    const tLow = Math.min(p.tAir, tSteel), tHigh = Math.max(p.tAir, tSteel);   // 공기·강판 중 불리한 쪽(가정)
    const tMinOk = !paint || tLow >= paint.tMin;
    const tMaxOk = !paint || paint.tMax == null || tHigh <= paint.tMax;
    const rhOk = rh <= rhMax;
    const dewOk = margin >= DEW_MARGIN;
    const reasons = [];
    if (!rhOk) reasons.push({ rule: 'RH', text: `상대습도 ${rh.toFixed(1)}% > ${rhMax}%`, src: paint ? `PSPC Table 1 · 4.2 .1 / ${paint.sheet}` : 'PSPC Table 1 · 4.2 .1' });
    if (!dewOk) reasons.push({ rule: 'DEW', text: `강판 ${tSteel.toFixed(1)}℃ − 이슬점 ${dewEff.toFixed(1)}℃ = ${margin.toFixed(1)}℃ < ${DEW_MARGIN}℃`, src: 'PSPC Table 1 · 4.2 .2' });
    if (!tMinOk) reasons.push({ rule: 'TMIN', text: `온도 ${tLow.toFixed(1)}℃ < 최소 ${paint.tMin}℃`, src: `제품 시트 ${paint.sheet}` });
    if (!tMaxOk) reasons.push({ rule: 'TMAX', text: `온도 ${tHigh.toFixed(1)}℃ > 최대 ${paint.tMax}℃`, src: `제품 시트 ${paint.sheet}` });
    // 시방서 일반 지침(5℃ 이상 권고)은 경고만 한다(판정에는 쓰지 않음).
    const warn5 = !!paint && tLow < 5 && tMinOk;
    return { ok: rhOk && dewOk && tMinOk && tMaxOk, rhOk, dewOk, tMinOk, tMaxOk, rhMax, warn5, rh, tSteel, dew: dewEff, dewRaw: dew, margin, reasons };
  }

  const api = { RH_MAX, DEW_MARGIN, SCENARIOS, dewPoint, series, judge };
  if (typeof module !== 'undefined') module.exports = api; else root.EnvLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
