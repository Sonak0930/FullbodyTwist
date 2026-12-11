// tools.js — 도구 실치수(TOOL_PHYS, 출처/미확인 표기), 결함×도구 제거 표(MATRIX), 접촉 시간 기반 제거 법칙.
// 스탬프 1회 = 접촉 시간 dt × 압력 × 접촉 형상 가중치. 좌표는 mm (y 위쪽 +), ang = 진행 방향(rad).
// 규칙: 문서 근거가 없는 값은 known:false / 'tmp' 로 표시한다. 제거 "비율(속도)" 숫자는 문서에 없으므로 전부 임시.
(function () {
  const S = window.Surf, W = S.W, H = S.H, PX = S.PXMM;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const sm = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  // known:true = 원문/영상 근거 있음, false = 임시값(UI에 "임시" 배지)
  const PHYS = {
    grinder: { label: '디스크 그라인더(연마지/플랩)', disc_mm: 125, disc_src: 'Bosch GWS 12-125 사양서 (motion_spec.js spec_sheets)',
      tilt_deg: 20, tilt_known: false, tilt_note: '디스크 면이 표면에서 15~30° 들림 (영상 MZI 505~515s 추정, inferred) — 20° 는 중간값, 정확값 미확인',
      press_mm: 2.0, ring_mm: 4, patch_known: false, patch_note: '눌림 깊이 2 mm · 접촉 환 폭 4 mm 는 근거 없음 — 임시. 접촉 형상 = 기울어진 Ø125 디스크의 림이 평면과 만나는 호(초승달)' },
    scraper: { label: '스크레이퍼', blade_mm: 65, blade_src: 'Bahco 665 원문 (spec_sheets), AKZ 영상 41~46s', thick_mm: 3, thick_known: false, thick_note: '날 접촉 두께 3 mm는 미확인 — 임시값' },
    wire: { label: '와이어 브러시(컵)', dia_mm: 101.6, dia_src: 'Weiler 36244 원문 (spec_sheets)', patch_mm: [30, 60], patch_known: false, patch_note: '접촉 패치(30 × 60 mm)는 미확인 — 임시값' },
    needle: { label: '니들 스케일러', needle_dia_mm: 3, n: 19, bpm: 4000, src: 'CP7125 원문 (spec_sheets)', bundle_mm: 15, bundle_known: false, bundle_note: '다발 폭 15 mm는 Ø3×19개 계산값 — 실측 미확인. 바늘이 닿는 위치는 타격마다 무작위(임시)' },
    hammer: { label: '치핑 해머', tip_mm: 8, tip_known: false, hz: 3, hz_note: '타격 2~4 Hz (영상 추정, MZI/HC)', tip_note: '정 접촉 폭은 미확인 — 임시값' },
    blast: { label: '블라스트 노즐', orifice_mm: 12.5, orifice_src: 'Clemco No.8 (spec_sheets)', pattern_mm: 60, pattern_known: false, pattern_note: '패턴 지름 ≈ 0.125×이격(300~450 mm)+오리피스 → 약 51~69 mm. 경험식 단일 출처 — 잠정' },
  };

  // ---------- 결함 × 도구 제거 표 ----------
  // 값 = [제거 능력 0..1, 근거 수준, 근거]. 근거 수준: 'doc' 문서가 그 도구로 그 결함을 다룸 / 'partial' 문서가 일부만(예: loose 한정, 원문 일부 생략) / 'tmp' 문서 없음(추정).
  // 능력 0..1 의 크기는 어느 경우에도 임시(문서에 제거 속도가 없음). 0 = 제거 못 함(추정 포함).
  const DOC = {
    PSPC: 'IMO MSC.215(82) Annex1 Table1 3.1~3.3: 연삭으로 비드·스패터 제거, 손상부 St 3 / Sa 2.5',
    HEM: 'Hempel PSPC 해설: 동력공구 연삭은 맞대기 이음부·소규모 손상부 허용(St 3), 넓은 부위는 Sa 2.5 블라스팅',
    ABSH: 'ABS GN 2017 §3.5: 스크레이퍼·치핑 해머·치즐은 loose(들뜬) 것 제거 (원문 일부 생략), 와이어 브러싱은 광택화로 표면 악화 가능',
    ABSP: 'ABS GN 2017 §3.4: 동력공구(와이어 브러시·치핑 해머·스케일러·니들건·그라인더)는 용접부·가장자리·국소 보수에만 (능력 수치 없음)',
    ISO: 'ISO 8501-3:2001 표 1: 스패터 P2↑ 제거, 비드 P2 불규칙부·P3 전체 다듬음, 슬래그 전 등급 없음 (도구 규정 없음)',
  };
  const ID = ['grinder', 'scraper', 'wire', 'needle', 'hammer', 'blast'];
  const NOD = '문서에 이 도구의 능력 기술 없음 — 추정';
  const MATRIX = {
    spatter: { name: '스패터', g: [1, 'doc', DOC.PSPC + ' / ' + DOC.ISO], s: [0.6, 'partial', DOC.ABSH], w: [0.12, 'tmp', NOD], n: [0.5, 'tmp', DOC.ABSP], h: [0.8, 'partial', DOC.ABSH], b: [0.35, 'tmp', NOD] },
    slag: { name: '슬래그', g: [0.6, 'tmp', DOC.ISO + ' (도구 미지정)'], s: [0.6, 'partial', DOC.ABSH], w: [0.25, 'tmp', NOD], n: [0.7, 'tmp', DOC.ABSP], h: [1, 'partial', DOC.ABSH], b: [0.6, 'tmp', NOD] },
    bead: { name: '비드(용접금속) 높이', g: [1, 'doc', DOC.PSPC + ' / ' + DOC.ISO + ' 1.2 dressed'], s: [0, 'tmp', '용접금속은 스크레이퍼로 깎이지 않음(추정)'], w: [0, 'tmp', '와이어 브러시는 높이를 못 줄임(추정)'], n: [0, 'tmp', NOD], h: [0, 'tmp', NOD], b: [0, 'tmp', '블라스팅은 높이를 거의 안 바꿈(추정, 거칠기만 부여)'] },
    rust: { name: '녹·스케일', g: [0.8, 'doc', DOC.HEM], s: [0.3, 'partial', DOC.ABSH], w: [0.8, 'doc', DOC.ABSP + ' / ' + DOC.HEM], n: [0.8, 'doc', DOC.HEM], h: [0.35, 'partial', DOC.ABSH], b: [1, 'doc', DOC.PSPC + ' (Sa 2.5)'] },
    paint: { name: '도막·프라이머(손상부)', g: [0.8, 'doc', DOC.HEM], s: [0.4, 'partial', DOC.ABSH], w: [0.5, 'tmp', NOD], n: [0.6, 'tmp', DOC.HEM + ' (동력공구 일반)'], h: [0.5, 'tmp', NOD], b: [1, 'doc', DOC.PSPC + ' (손상 숍프라이머·용접부 Sa 2.5)'] },
    white: { name: '백색 녹', g: [0.8, 'tmp', NOD], s: [0.5, 'tmp', NOD], w: [0.8, 'tmp', NOD], n: [0.6, 'tmp', NOD], h: [0.4, 'tmp', NOD], b: [1, 'tmp', NOD] },
  };
  const KEY = { grinder: 'g', scraper: 's', wire: 'w', needle: 'n', hammer: 'h', blast: 'b' };
  // 도구별 인수 (Kind 0=모재 위 녹 요철, 1 스패터, 2 슬래그, 3 비드, 4 백색 녹)
  function factors(id) { const k = KEY[id], f = {}; for (const d in MATRIX) f[d] = MATRIX[d][k][0]; f.byKind = [f.rust, f.spatter, f.slag, f.bead, f.white]; return f; }
  const FX = Object.fromEntries(ID.map(id => [id, factors(id)]));

  // 회전 직사각형 영역 순회: u = 진행 방향, v = 직각 방향
  function region(cx, cy, ang, hu, hv, fn) {
    const c = Math.cos(ang), s = Math.sin(ang), ex = Math.abs(c) * hu + Math.abs(s) * hv, ey = Math.abs(s) * hu + Math.abs(c) * hv;
    const x0 = Math.max(0, ((cx - ex) * PX) | 0), x1 = Math.min(W - 1, Math.ceil((cx + ex) * PX));
    const y0 = Math.max(0, ((cy - ey) * PX) | 0), y1 = Math.min(H - 1, Math.ceil((cy + ey) * PX));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) / PX - cx, dy = (y + 0.5) / PX - cy;
      const u = dx * c + dy * s, v = -dx * s + dy * c;
      if (u > -hu && u < hu && v > -hv && v < hv) fn(y * W + x, u, v, x, y);
    }
    S.markDirty(x0, y0, x1 + 1, y1 + 1);
  }
  const h1 = (n, seed) => S.hash2(n | 0, 17, seed);

  // 공용: 깎여서 F가 기저 근처로 내려오면 오염 색 피복이 빠르게 걷힘
  function bareCheck(i, a, speed) { if (S.F[i] < 0.05 && S.Sc[i] > 0) { S.Sc[i] = Math.max(0, S.Sc[i] - speed * a); if (S.Sc[i] === 0) S.Kind[i] = 0; } }
  const rem = (i, f) => { const F = S.F; const d = Math.min(F[i], f); F[i] -= d; return d; };

  // 그라인더 접촉 호: 디스크(반지름 R)가 sin(tilt) 로 기울어 림 쪽 눌림 깊이 press 안에서 평면과 닿음.
  // 접촉점 P(스트로크 위치) 기준 u = 진행 방향. 디스크 중심은 접촉 뒤쪽(-u)에 있고 림 앞끝이 진행 방향을 향함 (방향은 미확인 → 임시).
  function grinderGeom() {
    const ph = PHYS.grinder, R = ph.disc_mm / 2, sa = Math.sin(ph.tilt_deg * Math.PI / 180), w = ph.press_mm / sa;
    const chord = 2 * Math.sqrt(Math.max(0, R * R - (R - w) * (R - w)));
    return { R, sa, w, chord, ring: ph.ring_mm, press: ph.press_mm, cu: -(R - w / 2) };
  }
  function crescent(g) {          // (u, v) 다각형: 바깥 호 + 안쪽 호
    const out = [], tO = Math.acos((g.R - g.w) / g.R), rin = g.R - g.ring, c = (g.R - g.w) / rin;
    for (let k = 0; k <= 24; k++) { const t = -tO + 2 * tO * k / 24; out.push([g.cu + g.R * Math.cos(t), g.R * Math.sin(t)]); }
    if (c < 1) { const tI = Math.acos(c); for (let k = 24; k >= 0; k--) { const t = -tI + 2 * tI * k / 24; out.push([g.cu + rin * Math.cos(t), rin * Math.sin(t)]); } }
    return out;
  }

  const T = {};
  T.PHYS = PHYS; T.MATRIX = MATRIX; T.DOC = DOC; T.FX = FX; T.KEY = KEY; T.ID = ID;
  T.fx = () => {};   // 외부에서 (kind, xmm, ymm, n, ang, vol) 콜백 지정

  T.list = [
    { id: 'grinder', name: '그라인더', phys: PHYS.grinder,
      shape() { const g = grinderGeom(); return { kind: 'disc', u: g.w, v: g.chord, R: g.R, cu: g.cu, poly: crescent(g), label: `Ø${PHYS.grinder.disc_mm} 디스크 · 접촉 호 ${g.chord.toFixed(0)} mm` }; },
      apply(dt, p, st) {
        const g = grinderGeom(), P = p.pressure, fx = FX.grinder; let vol = 0;
        const { F, Hb, Pol, Ht } = S, hu = g.w / 2 + 0.6, hv = g.chord / 2 + 0.6;
        region(p.x, p.y, p.ang, hu, hv, (i, u, v, x, y) => {
          const a = u - g.cu, r = Math.sqrt(a * a + v * v);          // a = 디스크 중심에서 진행 방향 거리
          if (r > g.R || r < g.R - g.ring || a < g.R - g.w) return;
          const pen = g.press - (g.R - a) * g.sa; if (pen <= 0) return;
          const w = sm(pen / g.press * 1.6) * sm((r - (g.R - g.ring)) / 1.0) * sm((g.R - r) / 0.7), ak = w * dt * P; if (ak <= 0) return;
          const f = F[i];
          if (f > 0) { const kd = S.Kind[i], m = fx.byKind[kd] || 0; vol += rem(i, ak * (2.0 + 2.5 * f) * m); }
          bareCheck(i, ak * fx.byKind[S.Kind[i]], 14);
          if (S.Rt[i] > 0) S.Rt[i] = Math.max(0, S.Rt[i] - ak * 3 * fx.rust);
          if (S.Pt[i] > 0) S.Pt[i] = Math.max(0, S.Pt[i] - ak * 8 * fx.paint);
          if (F[i] < 0.1) {
            Pol[i] = Math.min(1, Pol[i] + ak * 1.6);
            let hb = Hb[i] * (1 - Math.min(1, ak * 2.2));
            hb += (h1(Math.floor(r * 4), 3) - 0.5) * ak * 0.12;     // 결: 디스크 중심에 동심인 호(0.25 mm 간격)
            Hb[i] = clamp(hb, -0.07, 0.07);
          }
          Ht[i] = Math.min(0.3, Ht[i] + ak * 0.35 * w);              // ISO 8501-3: 강한 연삭 압력은 열영향부를 만듦
        });
        st.vol = (st.vol || 0) + vol; T.fx(st.sparks ? 'spark' : 'dust', p.x, p.y, vol * 90 + dt * 40 * P, p.ang, vol);
      } },

    { id: 'scraper', name: '스크레이퍼', phys: PHYS.scraper,
      shape() { return { kind: 'rect', u: PHYS.scraper.thick_mm, v: PHYS.scraper.blade_mm }; },
      apply(dt, p, st) {
        const hu = PHYS.scraper.thick_mm / 2, hv = PHYS.scraper.blade_mm / 2, P = p.pressure, fx = FX.scraper; let vol = 0;
        const { F, Hb, Rt, Pol } = S, blade = 0.04;
        region(p.x, p.y, p.ang, hu, hv, (i, u, v) => {
          const w = sm((hu - Math.abs(u)) / 0.8) * sm((hv - Math.abs(v)) / 0.8), a = w * dt * P;
          if (a <= 0) return;
          const f = F[i], m = fx.byKind[S.Kind[i]] || 0;
          if (f > blade && m > 0) { const d = Math.min(f - blade, a * 10 * m); F[i] = f - d; vol += d; }
          bareCheck(i, a * m, 18);
          if (Rt[i] > 0) Rt[i] = Math.max(0, Rt[i] - a * 4 * fx.rust);
          if (S.Pt[i] > 0) S.Pt[i] = Math.max(0, S.Pt[i] - a * 1.4 * fx.paint);
          if (F[i] <= blade + 0.001) { Pol[i] = Math.min(1, Pol[i] + a * 0.35); Hb[i] = clamp(Hb[i] * (1 - Math.min(1, a * 0.8)) + (h1(Math.floor(v * 2), 5) - 0.5) * a * 0.05, -0.07, 0.07); }
        });
        T.fx('shaving', p.x, p.y, vol * 70, p.ang, vol);
      } },

    { id: 'wire', name: '와이어 브러시', phys: PHYS.wire,
      shape() { return { kind: 'ellipse', u: PHYS.wire.patch_mm[0], v: PHYS.wire.patch_mm[1] }; },
      apply(dt, p, st) {
        const hu = PHYS.wire.patch_mm[0] / 2, hv = PHYS.wire.patch_mm[1] / 2, P = p.pressure, fx = FX.wire; let vol = 0;
        const { F, Hb, Sc, Rt, Pol } = S;
        region(p.x, p.y, p.ang, hu, hv, (i, u, v) => {
          const q = (u / hu) ** 2 + (v / hv) ** 2; if (q >= 1) return;
          const w = sm((1 - q) * 3), a = w * dt * P;
          if (Rt[i] > 0) { vol += Math.min(Rt[i], a * 3 * fx.rust) * 0.1; Rt[i] = Math.max(0, Rt[i] - a * 3 * fx.rust); }
          const f = F[i], m = fx.byKind[S.Kind[i]] || 0; if (f > 0.06 && m > 0) { const d = Math.min(f - 0.05, a * 0.45 * m); F[i] = f - d; vol += d; }
          bareCheck(i, a * m, 3);
          if (S.Pt[i] > 0) S.Pt[i] = Math.max(0, S.Pt[i] - a * 1.6 * fx.paint);
          if (F[i] < 0.1) { Pol[i] = Math.min(1, Pol[i] + a * 0.5); Hb[i] = clamp(Hb[i] + (h1(Math.floor(v * 5) + Math.floor(u * 2), 7) - 0.5) * a * 0.1, -0.07, 0.07); }   // ABS: 와이어 브러싱은 광택화(polishing)로 표면을 악화시킬 수 있음
        });
        T.fx('dust', p.x, p.y, vol * 60 + 2 * dt, p.ang, vol);
      } },

    { id: 'needle', name: '니들 스케일러', phys: PHYS.needle,
      shape() { return { kind: 'ellipse', u: PHYS.needle.bundle_mm, v: PHYS.needle.bundle_mm }; },
      apply(dt, p, st) {
        // 바늘은 표면 굴곡에 맞춰 각자 움직이므로, 타격마다 바늘 위치를 다발 원 안에서 새로 뽑는다 (고정 배열의 점무늬가 남지 않게).
        const ph = PHYS.needle, fx = FX.needle; st.acc = (st.acc || 0) + dt * ph.bpm / 60 * p.pressure; let vol = 0;
        const { F, Hb, Sc, Rt, Pt, Pol } = S, reach = ph.bundle_mm / 2, R = ph.needle_dia_mm * 0.45, gain = 0.45;   // gain 은 임시
        const off = { rust: 0, paint: 0, scale: 0 };                // 떨어져 나간 양 → 파편 색과 개수
        let strikes = 0;
        while (st.acc >= 1 && strikes < 4) {
          st.acc -= 1; strikes++;
          for (let n = 0; n < ph.n; n++) {
            const rr = reach * Math.sqrt(Math.random()), th = Math.random() * Math.PI * 2;
            region(p.x + rr * Math.cos(th), p.y + rr * Math.sin(th), Math.random() * Math.PI, R, R * (0.6 + Math.random() * 0.4), (i, u, v) => {
              const q = Math.sqrt(u * u + v * v) / R; if (q >= 1) return;
              const w = (1 - q * q) * gain, f = F[i], m = fx.byKind[S.Kind[i]] || 0;
              if (f > 0 && m > 0) { const d = Math.min(f, 0.32 * w * m); F[i] = f - d; vol += d; off.scale += d; }
              if (m > 0 && Sc[i] > 0) { const d = Math.min(Sc[i], 0.5 * w * m); Sc[i] -= d; off.scale += d; if (Sc[i] === 0) S.Kind[i] = 0; }
              if (Rt[i] > 0) { const d = Math.min(Rt[i], 0.6 * w * fx.rust); Rt[i] -= d; off.rust += d; }
              if (Pt[i] > 0) { const d = Math.min(Pt[i], 0.7 * w * fx.paint); Pt[i] -= d; off.paint += d; }
              if (F[i] < 0.1) { Hb[i] = clamp(Hb[i] + (Math.random() - 0.62) * 0.03 * w, -0.09, 0.07); Pol[i] = Math.min(1, Pol[i] + 0.02 * w); }   // 거친 표면
            });
          }
        }
        if (!strikes) return;
        const flakes = v => Math.min(5, v / 8) + (v > 2 ? 1 : 0);
        T.fx('rustflake', p.x, p.y, flakes(off.rust), p.ang);
        T.fx('paintflake', p.x, p.y, flakes(off.paint), p.ang);
        T.fx('scaleflake', p.x, p.y, flakes(off.scale), p.ang);
        if (off.rust + off.paint + off.scale > 0.5) T.fx('smoke', p.x, p.y, 1, p.ang);
      } },

    { id: 'hammer', name: '치핑 해머', phys: PHYS.hammer,
      shape() { return { kind: 'ellipse', u: PHYS.hammer.tip_mm, v: PHYS.hammer.tip_mm }; },
      apply(dt, p, st) {
        const ph = PHYS.hammer, fx = FX.hammer; st.acc = (st.acc || 0) + dt * ph.hz * p.pressure; if (st.acc < 1) return;
        st.acc -= 1; const R = ph.tip_mm / 2 + 1.5; let vol = 0;
        const { F, Hb, Sc, Rt, Pol } = S, seed = (Math.random() * 1e6) | 0;
        region(p.x, p.y, 0, R, R, (i, u, v, x, y) => {
          const r = Math.sqrt(u * u + v * v), rag = 0.65 + 0.7 * S.vnoise(x / 5, y / 5, seed);
          const q = r / (R * rag * 0.8); if (q >= 1) return;
          const w = 1 - q * q, f = F[i], m = fx.byKind[S.Kind[i]] || 0;
          if (f > 0 && m > 0) { const d = Math.min(f, 2.2 * w * m); F[i] = f - d; vol += d; }
          if (m > 0) { Sc[i] = Math.max(0, Sc[i] - 1.2 * w * m); if (Sc[i] === 0) S.Kind[i] = 0; }
          Rt[i] = Math.max(0, Rt[i] - 1.2 * w * fx.rust);
          S.Pt[i] = Math.max(0, S.Pt[i] - 1.2 * w * fx.paint);
          Hb[i] = clamp(Hb[i] - 0.1 * w * (1 - q), -0.14, 0.07);       // 타격 자국(모든 재질에 남음)
          if (q > 0.7) Hb[i] = Math.min(0.12, Hb[i] + 0.04);       // 충격 테두리 융기
        });
        T.fx('chip', p.x, p.y, 10 + vol * 120, p.ang, vol);
      } },

    { id: 'blast', name: '블라스팅', phys: PHYS.blast,
      shape() { return { kind: 'ellipse', u: PHYS.blast.pattern_mm, v: PHYS.blast.pattern_mm }; },
      apply(dt, p, st) {
        const ph = PHYS.blast, fx = FX.blast, sig = ph.pattern_mm / 4.5, n = Math.min(400, Math.round(8000 * dt * p.pressure)); let vol = 0;
        const { F, Hb, Sc, Rt, Pol, Bl } = S, R = 0.8;
        for (let k = 0; k < n; k++) {
          const g1 = Math.sqrt(-2 * Math.log(1 - Math.random())) * sig, th = Math.random() * Math.PI * 2;
          const cx = p.x + Math.cos(th) * g1, cy = p.y + Math.sin(th) * g1;
          if (cx < 0 || cy < 0 || cx > S.WMM || cy > S.HMM) continue;
          region(cx, cy, 0, R, R, (i, u, v) => {
            const q = Math.sqrt(u * u + v * v) / R; if (q >= 1) return;
            const w = 1 - q * q, f = F[i], m = fx.byKind[S.Kind[i]] || 0;
            if (f > 0 && m > 0) { const d = Math.min(f, 0.14 * w * m); F[i] = f - d; vol += d; }
            if (m > 0) { Sc[i] = Math.max(0, Sc[i] - 0.35 * w * m); if (Sc[i] === 0) S.Kind[i] = 0; }
            if (Rt[i] > 0) Rt[i] = Math.max(0, Rt[i] - 0.5 * w * fx.rust);
            S.Pt[i] = Math.max(0, S.Pt[i] - 0.4 * w * fx.paint);
            Bl[i] = Math.min(1, Bl[i] + 0.14 * w);
            Hb[i] = clamp(Hb[i] - 0.008 * w * (0.3 + Math.random()), -0.1, 0.07);
            Pol[i] = Math.max(0, Pol[i] - 0.05 * w);
          });
        }
        T.fx('mist', p.x, p.y, 40 * p.pressure, p.ang, vol);
      } },
  ];
  window.Tools = T;
})();

