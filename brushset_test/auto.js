// Drives the degreasing tools and the six surface tool models. Every surface change is produced by
// that tool's shape() and apply() implementation at the visible contact point.
(function () {
  const S = window.Surf;
  const line = (from, to, step, fn) => {
    const out = [];
    for (let v = from; v <= to + 0.001; v += step) out.push(fn(v));
    if (out.length && out[out.length - 1][0] !== fn(to)[0]) out.push(fn(to));
    return out;
  };
  const yc = x => 100 + 1.1 * Math.sin(x / 31) + 0.5 * Math.sin(x / 9 + 1);
  const xv = y => 225 + 0.9 * Math.sin(y / 17);
  const hw = S.DIM.bead_hw_mm;
  const scan = [45, 100, 155].map(y => [[25, y], [275, y]]);
  // 남은 결함 판정 (픽셀 단위)
  const slag = i => S.Kind[i] === 2 && S.Sc[i] > 0.15;
  const spatter = i => S.Kind[i] === 1 && S.Sc[i] > 0.15 && S.F[i] > 0.05;
  const rust = i => S.Rt[i] > 0.12;
  const white = i => S.Kind[i] === 4 && S.Sc[i] > 0.15 && S.F[i] > 0.065;
  const oily = i => S.Oil[i] > 0.05;
  const rinseNeeded = i => S.Dis[i] > 0.05 || S.Oil[i] > 0.05;
  const count = target => { let n = 0; for (let i = 0; i < S.N; i += 3) if (target(i)) n++; return n; };

  // 결함이 있는 칸만 골라 줄 단위 왕복 경로를 만든다. round 마다 위치를 조금 어긋나게 해 틈을 없앤다.
  function sweep({ across, along, target, minHits = 3 }, round) {
    const P = S.PXMM, shift = (round * 0.37) % 1, paths = [];
    for (let row = 0, y0 = -shift * across; y0 < S.HMM; row++, y0 += across) {
      const hit = [];
      for (let x0 = -shift * along; x0 < S.WMM; x0 += along) {
        let n = 0;
        for (let y = Math.max(0, (y0 * P) | 0); y < Math.min(S.H, (y0 + across) * P) && n < minHits; y += 2)
          for (let x = Math.max(0, (x0 * P) | 0); x < Math.min(S.W, (x0 + along) * P) && n < minHits; x += 2)
            if (target(y * S.W + x)) n++;
        if (n >= minHits) hit.push([Math.min(S.WMM, Math.max(0, x0 + along / 2)), Math.min(S.HMM, Math.max(0, y0 + across / 2))]);
      }
      if (row % 2) hit.reverse();
      for (const p of hit) paths.push({ x: p[0], y: p[1], ang: row % 2 ? Math.PI : 0 });
    }
    return paths;
  }

  const stages = [
    // 탈지가 먼저: UV 검사 → 용제 헝겊으로 녹이기 → 청수 노즐 헹굼 → UV 확인
    { tool: 'uv', name: 'UV 램프로 유분 찾기', seconds: 2.0, step: 5, paths: scan },
    { tool: 'wet_rag', name: '용제 헝겊으로 유분 녹이기', across: 30, along: 8, dt: 0.25, batch: 1, rounds: 5, target: oily },
    { tool: 'nozzle', name: '청수 노즐로 헹굼', across: 110, along: 6, dt: 0.2, batch: 1, rounds: 6, target: rinseNeeded },
    { tool: 'uv', name: 'UV 램프로 잔류 유분 확인', seconds: 2.0, step: 5, paths: scan },
    // 수공구: 고정 좌표가 아니라 작업 시점에 남아 있는 결함을 찾아 훑고, 거의 없어질 때까지 반복한다.
    // across = 한 줄의 폭, along = 타격/이동 간격 (mm), dt = 한 지점 접촉 시간 (s), batch = 화면 갱신 한 번에 처리할 지점 수
    // ms = 1× 속도에서 화면 갱신 간격, lead = 단계 시작 전에 멈춰 제거 대상을 보여 주는 시간 (ms). minHits = 이만큼 대상 표본이 있어야 방문
    // scrub = 한 지점에서 앞뒤로 문지르는 동작을 나누는 수, reach = 문지르는 거리 (mm)
    { tool: 'hammer', name: '치핑 해머 · 슬래그 타격 제거', across: 4, along: 4, dt: 0.34, batch: 1, ms: 60, lead: 1500, rounds: 10,
      target: i => slag(i) },
    { tool: 'scraper', name: '스크레이퍼 · 들뜬 스패터·잔여 슬래그 긁기', across: 40, along: 1.2, dt: 0.12, batch: 1, ms: 100, lead: 1500, rounds: 5,
      target: i => slag(i) || spatter(i) },
    { tool: 'wire', name: '와이어 브러시 · 녹·백색 녹 정리', across: 30, along: 6, dt: 0.22, batch: 1, ms: 100, lead: 1500, rounds: 5,
      target: i => rust(i) || white(i) },
    { tool: 'needle', name: '니들 스케일러 · 남은 녹·슬래그·스패터 처리', across: 8, along: 5, dt: 0.12, batch: 1, ms: 280, lead: 1500, minHits: 1, rounds: 5, scrub: 8, reach: 6,
      target: i => rust(i) || white(i) || slag(i) || spatter(i) },
    // Parallel overlapping strokes cover the full measured bead width.
    { tool: 'grinder', name: '그라인더 · 수평·수직 비드와 끝단을 겹침 스트로크로 연마', seconds: 64.0,
      paths: [
        ...[-12, -4, 4, 12].map(o => line(3, 297, 3, x => [x, yc(x) + o])),
        ...[-12, -4, 4, 12].map(o => line(3, 100, 3, y => [xv(y) + o, y])),
      ] },
    // Overlapping nozzle passes form a broad, soft-edged repair band around the T seam.
    // The blast head remains the original 60 mm circular footprint.
    { tool: 'blast', name: '블라스팅 · 용접부와 보수 띠를 겹침 패스로 최종 처리', seconds: 30.0,
      paths: [
        ...[-30, 0, 30].map(o => line(24, 276, 8, x => [x, yc(x) + o])),
        ...[-30, 0, 30].map(o => line(3, 100, 8, y => [xv(y) + o, y])),
      ] },
  ];
  let active = false, generation = 0, speed = 1;
  function cancel() { generation++; active = false; }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const pathLength = path => path.slice(1).reduce((d, p, i) => d + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);

  async function run(api, onProgress, getSpeed = () => speed) {
    if (active || !S.ready) return;
    active = true;
    const runId = ++generation;
    try {
      for (let index = 0; index < stages.length; index++) {
        const stage = stages[index];
        if (runId !== generation) return;
        const selected = api.selectTool(stage.tool), shape = selected.shape();
        const progress = (name, part) => onProgress(name, (index + Math.min(1, part)) / stages.length, selected, shape);
        progress(stage.name, 0);
        const toolState = { sparks: false };
        if (stage.target) {
          const initial = count(stage.target);
          for (let round = 0; round < stage.rounds; round++) {
            const left = initial ? count(stage.target) / initial : 0;
            if (left < 0.005) break;
            const points = sweep(stage, round);
            if (!points.length) break;
            if (round === 0 && stage.lead) {
              api.moveCursor(points[0].x, points[0].y, false);
              await wait(stage.lead / Math.max(0.25, getSpeed()));
            }
            for (let k = 0; k < points.length; k++) {
              if (runId !== generation) return;
              const p = points[k];
              if (stage.scrub) {                       // 공구 축 방향으로 밀었다 당기며 연속으로 두드림
                for (let s = 1; s <= stage.scrub; s++) {
                  if (runId !== generation) return;
                  const d = Math.sin(s / stage.scrub * Math.PI * 2) * stage.reach;
                  const x = p.x - d * 0.87, y = p.y - d * 0.5;
                  api.moveCursor(x, y, true);
                  selected.apply(stage.dt / stage.scrub, { x, y, pressure: 1, ang: p.ang }, toolState);
                  progress(`${stage.name} (${round + 1}회차 · 남은 대상 ${Math.round(left * 100)}%)`, (round + k / points.length) / stage.rounds);
                  await wait(stage.ms / stage.scrub / Math.max(0.25, getSpeed()));
                }
                continue;
              }
              selected.apply(stage.dt, { x: p.x, y: p.y, pressure: 1, ang: p.ang }, toolState);
              if (k % stage.batch === 0) {
                api.moveCursor(p.x, p.y, true);
                progress(`${stage.name} (${round + 1}회차 · 남은 대상 ${Math.round(left * 100)}%)`, (round + k / points.length) / stage.rounds);
                await wait((stage.ms || 28) / Math.max(0.25, getSpeed()));
              }
            }
          }
          continue;
        }
        let travelled = 0;
        const stageLength = stage.paths.reduce((n, p) => n + pathLength(p), 0);
        for (const path of stage.paths) {
          if (runId !== generation) return;
          const length = pathLength(path), duration = stage.seconds * length / stageLength;
          for (let leg = 0; leg < path.length - 1; leg++) {
            const [x0, y0] = path[leg], [x1, y1] = path[leg + 1];
            const distance = Math.hypot(x1 - x0, y1 - y0), count = Math.max(2, Math.ceil(distance / (stage.step || 2.5)));
            for (let step = 0; step <= count; step++) {
              if (runId !== generation) return;
              const t = step / count, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
              const ang = Math.atan2(y1 - y0, x1 - x0);
              api.moveCursor(x, y, true);
              selected.apply(duration / (path.length - 1) / count, { x, y, pressure: 1, ang }, toolState);
              progress(stage.name, (travelled + length * (leg + t) / (path.length - 1)) / stageLength);
              await wait(28 / Math.max(0.25, getSpeed()));
            }
          }
          travelled += length;
        }
      }
      api.moveCursor(null, null, false);
      onProgress('완료 · 탈지 → 기계 표면처리 → 블라스팅 종료', 1, null, null);
    } finally {
      if (runId === generation) { active = false; api.moveCursor(null, null, false); }
    }
  }

  window.AutoPrep = { run, cancel, setSpeed(value) { speed = value; }, get active() { return active; } };
})();
