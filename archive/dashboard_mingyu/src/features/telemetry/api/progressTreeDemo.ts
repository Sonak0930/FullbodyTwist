// DEMO 모드용 진행률 트리 가짜 데이터 (LIVE 와 같은 모양: runs / items / reviews)
import { DEFAULT_PASS_PERCENTAGE, MAX_ATTEMPTS } from "../stages";
import type { Rec } from "./progressTree";

// DEMO: LIVE 와 같은 모양의 runs / items / reviews
export function demoTreeRaw() {
  const stages = ["B1_slag", "B2_spatter", "B3_bead", "B5_primer_rust", "B6_blast", "Q1_blast_check"];
  const runs: Rec[] = [], items: Rec[] = [], reviews: Rec[] = [];
  const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}`;
  let id = 60;
  [12, 13].forEach((d, di) => {
    for (let k = 0; k < (di ? 3 : 5); k++) {
      id += 1;
      const start = `${day(d)}T00:${String(10 + k * 7).padStart(2, "0")}:00`;
      const cut = d === 12 && k === 3;
      const live = d === 13 && k === 2;
      const use = stages.slice(0, 3 + ((id + k) % 3));
      let passedStages = 0, rework = 0;
      use.forEach((st, si) => {
        if (live && si > 1) return;
        const tries = cut && si === 1 ? MAX_ATTEMPTS : 1 + ((id + si) % 3);
        let left = 10 + ((id * 7 + si * 3) % 20);
        const found = left;
        for (let a = 1; a <= tries; a++) {
          const stuck = cut && si === 1;            // 중단된 작업: 끝까지 기준을 못 넘긴 단계
          left = stuck ? Math.max(Math.ceil(found * 0.2), Math.round(left * 0.8)) : a === tries ? Math.floor(found * 0.06) : Math.max(1, Math.round(left * 0.5));
          const lp = Math.round((left / found) * 1000) / 10;
          items.push({ run_id: id, stage: st, attempt: a, t: `${start.slice(0, 14)}${String(10 + si * 9 + a * 2).padStart(2, "0")}:00`, found_count: found, left_count: left, left_pct: lp, pass_percentage: DEFAULT_PASS_PERCENTAGE, passed: lp <= 10 ? 1 : 0 });
        }
        rework += tries - 1;
        if (!(cut && si === 1)) passedStages += 1;
        if (cut && si === 1) reviews.push({ review_id: id, run_id: id, stage: st, attempt: MAX_ATTEMPTS, reason: `${MAX_ATTEMPTS}회 넘게 불합격`, status: "done", answer: "abort", answered_by: "관리자" });
      });
      runs.push({
        run_id: id, cell_id: `S-c${40 + (k % 2)}-r0${3 + (k >> 1)}`, started_at: start,
        ended_at: live ? null : `${start.slice(0, 14)}59:00`, result: live ? "진행중" : cut ? "중단" : "통과",
        stages_total: use.length, stages_passed: passedStages, rework_count: rework, stages: use.map((s) => ({ stage: s })),
      });
    }
  });
  return { runs: { runs }, items: { items }, reviews: { items: reviews } };
}

