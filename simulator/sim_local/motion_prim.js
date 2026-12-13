// motion_prim.js — 도구 동작을 점(POINT)·선(LINE)·면(AREA) 3종 프리미티브로 간소화한 명세 + 경로 생성기.
// 상세 근거는 motion_spec.js (from: 키로 참조). 좌표는 작업 영역 mm, 2D. 시뮬레이터에는 아직 연결하지 않음.
//   POINT : 한 점에 작용을 반복 (치핑 해머 등)            → strokes = 점마다 [[x,y]]
//   LINE  : 폭 w 인 도구를 직선으로 훑음 (용제 와이핑 등)  → strokes = [[p0,p1,(p0,p1…)]]
//   AREA  : 면이 도구 폭보다 크면 ㄹ자로 왕복하며 채움     → strokes = [zigzag]   (so101_control/paths.py zigzag 와 동일 규칙)
// 값 구조: { v, src, confidence }.  src = 'video'(motion_spec 근거) | 'current_code'(현행 tablet.html GRAD 등) | 'placeholder'(임시)
(function (root) {
  const P = (v, src, confidence, note) => ({ v, src, confidence, note: note || '' });

  // GRAD(접촉 반지름, tablet.html) → 폭 = 2×반지름
  const MOTION_PRIM = {
    chipping_hammer:  { from: 'chipping_hammer', prim: 'POINT', w_mm: P(10, 'placeholder', 'unknown', '정 날 폭 미확인'),
                        hz: P(3, 'video', 'inferred', '2~4 Hz 중간값 (HC 98~102s)'), hits_per_point: P(8, 'placeholder', 'unknown'), step_mm: P(10, 'placeholder', 'unknown', '인접점 이동 간격') },
    needle_scaler:    { from: 'needle_scaler', prim: 'POINT', w_mm: P(20, 'placeholder', 'unknown', '바늘 다발 폭 미확인'),
                        dwell_s: P(2, 'placeholder', 'unknown', '점당 압착 시간'), overlap: P(0.2, 'placeholder', 'unknown') },
    scraper:          { from: 'scraper', prim: 'LINE', w_mm: P(100, 'video', 'inferred', '80~120 중간값 (AKZ 44~46s); Bahco 65mm 사양서와 불일치'),
                        angle_deg: P(45, 'video', 'observed'), overlap: P(0.2, 'placeholder', 'unknown'), passes: P(1, 'video', 'inferred') },
    disc_grinder:     { from: 'disc_grinder', prim: 'POINT', w_mm: P(36, 'current_code', 'unknown', 'GRAD grinder 18mm ×2'),
                        angle_deg: P(22, 'video', 'inferred', '15~30° 중간값'), dwell_s: P(2, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    hand_wire_brush:  { from: 'hand_wire_brush', prim: 'LINE', w_mm: P(24, 'current_code', 'unknown', 'GRAD brush 12mm ×2'),
                        passes: P(3, 'placeholder', 'unknown', '짧은 왕복 횟수'), overlap: P(0.2, 'placeholder', 'unknown') },
    // G1 탈지·검사 도구: 영상에 없음 → 현행 코드 값 유지
    wet_rag:          { from: 'solvent_wipe', prim: 'LINE', w_mm: P(50, 'current_code', 'unknown', 'GRAD 25×2'), passes: P(1, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    dry_rag:          { from: 'dry_rag',      prim: 'LINE', w_mm: P(50, 'current_code', 'unknown', 'GRAD 25×2'), passes: P(1, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    rake:             { from: 'raking_light', prim: 'LINE', w_mm: P(50, 'current_code', 'unknown', 'GRAD 25×2'), passes: P(1, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    uv:               { from: 'uv_lamp',      prim: 'LINE', w_mm: P(44, 'current_code', 'unknown', 'GRAD 22×2'), passes: P(1, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    water:            { from: null,           prim: 'POINT', w_mm: P(40, 'current_code', 'unknown', 'GRAD 20×2'), dwell_s: P(1, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
    white:            { from: null,           prim: 'POINT', w_mm: P(14, 'current_code', 'unknown', 'GRAD 7×2'), dwell_s: P(0.5, 'placeholder', 'unknown'), overlap: P(0.2, 'placeholder', 'unknown') },
  };

  // paths.py zigzag 와 같은 규칙 (줄 수 = ceil(h/spacing)+1, 균등 분할)
  function zigzag(x0, y0, x1, y1, spacing, margin, along) {
    [x0, x1] = [x0 + margin, x1 - margin].sort((a, b) => a - b);
    [y0, y1] = [y0 + margin, y1 - margin].sort((a, b) => a - b);
    if (along === 'y') return zigzag(y0, x0, y1, x1, spacing, 0, 'x').map(s => s.map(([x, y]) => [y, x]));
    const n = Math.max(1, Math.ceil((y1 - y0) / spacing)), pts = [];
    for (let i = 0; i <= n; i++) {
      const y = y0 + (y1 - y0) * i / n, [a, b] = i % 2 === 0 ? [x0, x1] : [x1, x0];
      pts.push([a, y], [b, y]);
    }
    return [pts];
  }

  // 영역 r = {x0,y0,x1,y1}(사각) 과 도구 폭 w 로 프리미티브 결정: 두 변 모두 ≤ w → POINT, 한 변만 ≤ w → LINE, 아니면 AREA
  function classify(r, w) {
    const W = Math.abs(r.x1 - r.x0), H = Math.abs(r.y1 - r.y0);
    if (W <= w && H <= w) return 'POINT';
    if (Math.min(W, H) <= w) return 'LINE';
    return 'AREA';
  }

  function pointHits(pts, n) { const s = []; for (const p of pts) for (let k = 0; k < (n || 1); k++) s.push([[p[0], p[1]]]); return s; }
  function linePass(p0, p1, passes) {
    const pts = [[p0[0], p0[1]]];
    for (let k = 0; k < (passes || 1); k++) pts.push(k % 2 === 0 ? [p1[0], p1[1]] : [p0[0], p0[1]]);
    return [pts];
  }
  function areaFill(r, w, overlap) {
    const x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
    const along = (x1 - x0) >= (y1 - y0) ? 'x' : 'y';
    return zigzag(x0, y0, x1, y1, w * (1 - (overlap == null ? 0.2 : overlap)), w / 2, along);
  }

  // plan(tool, region, opts) → { prim, strokes, tool, w, hz?, dwell_s?, note }
  //   region: {x,y}  또는 {points:[[x,y]…]}  또는 {x0,y0,x1,y1}.  opts.mode 로 POINT/LINE/AREA 강제 가능.
  function plan(tool, region, opts) {
    const T = MOTION_PRIM[tool];
    if (!T) throw new Error('unknown tool: ' + tool);
    opts = opts || {};
    const w = (opts.w_mm != null ? opts.w_mm : T.w_mm.v), ov = opts.overlap != null ? opts.overlap : (T.overlap ? T.overlap.v : 0.2);
    const out = { tool, w, hz: T.hz && T.hz.v, dwell_s: T.dwell_s && T.dwell_s.v, angle_deg: T.angle_deg && T.angle_deg.v };
    if (region.points || region.x != null) {
      const pts = region.points || [[region.x, region.y]];
      return Object.assign(out, { prim: 'POINT', strokes: pointHits(pts, T.hits_per_point ? T.hits_per_point.v : 1) });
    }
    const r = region, cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
    let prim = opts.mode || classify(r, w);
    if (prim === 'POINT') return Object.assign(out, { prim, strokes: pointHits([[cx, cy]], T.hits_per_point ? T.hits_per_point.v : 1) });
    if (prim === 'LINE') {
      const horiz = Math.abs(r.x1 - r.x0) >= Math.abs(r.y1 - r.y0);
      const a = horiz ? [Math.min(r.x0, r.x1) + Math.min(w / 2, Math.abs(r.x1 - r.x0) / 2), cy] : [cx, Math.min(r.y0, r.y1) + Math.min(w / 2, Math.abs(r.y1 - r.y0) / 2)];
      const b = horiz ? [Math.max(r.x0, r.x1) - Math.min(w / 2, Math.abs(r.x1 - r.x0) / 2), cy] : [cx, Math.max(r.y0, r.y1) - Math.min(w / 2, Math.abs(r.y1 - r.y0) / 2)];
      return Object.assign(out, { prim, strokes: linePass(a, b, T.passes ? T.passes.v : 1) });
    }
    return Object.assign(out, { prim: 'AREA', strokes: areaFill(r, w, ov) });
  }

  function length(strokes) { let L = 0; for (const s of strokes) for (let i = 1; i < s.length; i++) L += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return L; }

  const API = { MOTION_PRIM, plan, classify, pointHits, linePass, areaFill, zigzag, length };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.MotionPrim = API;
})(typeof window !== 'undefined' ? window : globalThis);
