/**
 * 재작업 지시의 결과 알림.
 * 백엔드에 '결과' 칸이 따로 없어서 이미 있는 기록으로 판정한다:
 *  - 같은 작업·단계에 새 확인 요청이 생김 → 또 기준 미달
 *  - 요청 뒤 회차(attempt)의 검사가 합격 → 완료
 *  - 작업이 통과가 아닌 끝(중단·실패·환경대기) → 멈춤
 *  - 그 밖 → 아직 진행 중 (답 상태가 answered 면 로봇이 아직 답을 안 읽은 것)
 * 이 화면에서 '답 대기'로 본 요청만 지켜본다 (지난 기록이 한꺼번에 뜨지 않게).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BackendClient } from "../../telemetry";

const POLL_MS = 3000;
const KEY = "ri_watch_v1";

export interface Watched {
  review_id: number;
  run_id: number;
  cell_id: string | null;
  stage: string;
  attempt: number;
}

export interface Outcome {
  kind: "ok" | "failed" | "stopped";
  text: string;
}

export interface Retry extends Watched {
  retry_count: number | null;
  /** 로봇(슈퍼바이저)이 답을 읽었는가 */
  picked: boolean;
  outcome?: Outcome;
  dismissed?: boolean;
}

interface ReviewRow extends Watched {
  status: "waiting" | "answered" | "done";
  answer: "retry" | "accept" | "abort" | null;
  retry_count: number | null;
}
interface ResultRow { stage: string; attempt: number; passed: number | boolean }

export function judge(w: Watched, reviews: ReviewRow[], results: ResultRow[], runResult: string | undefined): Outcome | undefined {
  const again = reviews.find((r) => r.run_id === w.run_id && r.stage === w.stage && r.review_id > w.review_id);
  if (again) return { kind: "failed", text: `또 기준에 못 미쳤어요. 새 확인 요청 ${again.review_id}번에 답해 주세요.` };
  const pass = results.find((r) => r.stage === w.stage && r.attempt > w.attempt && Boolean(r.passed));
  if (pass) return { kind: "ok", text: `${pass.attempt}회차 검사를 통과했어요.` };
  if (runResult === "중단" || runResult === "실패" || runResult === "환경대기")
    return { kind: "stopped", text: `검사를 통과하기 전에 작업이 멈췄어요 (${runResult}).` };
  return undefined;
}

interface Store { waiting: Watched[]; retries: Retry[] }

function read(persist: boolean): Store {
  if (persist) {
    try {
      const s = JSON.parse(window.sessionStorage.getItem(KEY) || "null") as Store | null;
      if (s && Array.isArray(s.waiting) && Array.isArray(s.retries)) return s;
    } catch {
      /* 저장소를 못 읽으면 빈 상태로 */
    }
  }
  return { waiting: [], retries: [] };
}

/**
 * @param waiting 지금 답 대기 중인 요청
 * @param persist 새로고침해도 이어서 지켜볼지 (DEMO 는 새로고침하면 처음부터라 끔)
 */
export function useRetryOutcomes(client: Pick<BackendClient, "get">, waiting: Watched[], persist: boolean) {
  const store = useRef<Store | null>(null);
  if (!store.current) store.current = read(persist);
  const [retries, setRetries] = useState<Retry[]>(store.current.retries);

  const save = useCallback(
    (next: Store) => {
      store.current = next;
      setRetries(next.retries);
      if (!persist) return;
      try {
        window.sessionStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* 저장 못 해도 화면은 동작 */
      }
    },
    [persist],
  );

  // 답 대기로 본 요청은 기억해 둔다
  useEffect(() => {
    const s = store.current!;
    const known = new Set([...s.waiting, ...s.retries].map((w) => w.review_id));
    const fresh = waiting
      .filter((w) => !known.has(w.review_id))
      .map(({ review_id, run_id, cell_id, stage, attempt }) => ({ review_id, run_id, cell_id, stage, attempt }));
    if (fresh.length) save({ ...s, waiting: [...s.waiting, ...fresh] });
  }, [waiting, save]);

  useEffect(() => {
    let alive = true;
    let busy = false;
    async function check() {
      const start = store.current!;
      const open = [...start.waiting, ...start.retries.filter((r) => !r.outcome)];
      if (busy || !open.length) return;
      busy = true;
      try {
        const found = new Map<number, Retry | null>(); // null = 재작업이 아님 → 그만 지켜봄
        for (const runId of new Set(open.map((w) => w.run_id))) {
          const [rv, rs, pg] = await Promise.all([
            client.get<{ items: ReviewRow[] }>("/reviews", { status: "all", run_id: runId }),
            client.get<{ items: ResultRow[] }>("/results", { run_id: runId }),
            client.get<{ runs: { run_id: number; result: string }[] }>("/progress", { run_id: runId }),
          ]);
          const runResult = pg.runs.find((r) => r.run_id === runId)?.result;
          for (const w of open.filter((x) => x.run_id === runId)) {
            const row = rv.items.find((r) => r.review_id === w.review_id && r.stage === w.stage);
            if (!row || row.status === "waiting") continue;
            found.set(
              w.review_id,
              row.answer === "retry"
                ? { ...w, retry_count: row.retry_count, picked: row.status === "done", outcome: judge(w, rv.items, rs.items, runResult) }
                : null,
            );
          }
        }
        if (!alive || !found.size) return;
        const now = store.current!; // 기다리는 사이에 바뀌었을 수 있다 (알림 닫기 등)
        const merged = new Map(now.retries.map((r) => [r.review_id, r]));
        for (const [id, r] of found) if (r) merged.set(id, { ...r, dismissed: merged.get(id)?.dismissed });
        save({ waiting: now.waiting.filter((w) => !found.has(w.review_id)), retries: [...merged.values()] });
      } catch {
        /* 못 받으면 다음 번에 다시 (연결 오류는 알림함이 따로 알린다) */
      } finally {
        busy = false;
      }
    }
    void check();
    const id = window.setInterval(() => void check(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client, save]);

  const dismiss = useCallback(
    (reviewId: number) => {
      const s = store.current!;
      save({ ...s, retries: s.retries.map((r) => (r.review_id === reviewId ? { ...r, dismissed: true } : r)) });
    },
    [save],
  );

  return { retries, dismiss };
}
