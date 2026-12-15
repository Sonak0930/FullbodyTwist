/**
 * 시간순 작업 로그: 로봇의 판단 기록(steps)과 검사 결과(results)를 한 줄기 타임라인으로 합쳐 보여준다.
 * 최신이 위. 검사 불합격은 빨간 배지로, 나머지는 회색으로 조용하게.
 */
import { useEffect, useMemo, useState } from "react";
import { BackendClient, fmtNum, stageName, type BInspection, type BStep } from "../api/backendClient";

interface Item {
  key: string;
  t: string;
  kind: "step" | "insp";
  stage: string | null;
  text: string;
  passed?: boolean;
}

type Filter = "all" | "step" | "insp" | "fail";

export function RunTimeline({ client, runId }: { client: BackendClient; runId: number | null }) {
  const [steps, setSteps] = useState<BStep[]>([]);
  const [insp, setInsp] = useState<BInspection[]>([]);
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    if (runId == null) {
      setSteps([]);
      setInsp([]);
      return;
    }
    let alive = true;
    const pull = () => {
      client
        .get<{ items: BStep[] }>("/steps", { run_id: runId })
        .then((r) => alive && setSteps(r.items))
        .catch(() => undefined);
      client
        .get<{ items: BInspection[] }>("/results", { run_id: runId })
        .then((r) => alive && setInsp(r.items))
        .catch(() => undefined);
    };
    pull();
    const id = window.setInterval(pull, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client, runId]);

  const items = useMemo(() => {
    const a: Item[] = steps.map((s) => ({
      key: `s${s.step_id}`,
      t: s.t,
      kind: "step",
      stage: s.stage,
      text: s.reason || `${s.node}${s.decision ? ` · ${s.decision}` : ""}`,
    }));
    const b: Item[] = insp.map((i) => ({
      key: `i${i.insp_id}`,
      t: i.t,
      kind: "insp",
      stage: i.stage,
      passed: !!i.passed,
      text: `검사 ${i.attempt}회차 · 처음 ${i.found_count ?? "-"} → 남음 ${i.left_count ?? "-"} (${fmtNum(i.left_pct)}%, 기준 ${i.pass_percentage}%)`,
    }));
    return [...a, ...b]
      .filter((x) => (filter === "all" ? true : filter === "fail" ? x.kind === "insp" && !x.passed : x.kind === filter))
      .sort((x, y) => y.t.localeCompare(x.t))
      .slice(0, 150);
  }, [steps, insp, filter]);

  return (
    <div className="panel ctl-timeline">
      <div className="block-head">
        <h3>시간순 작업 로그 {runId != null && <span className="text-muted">· 작업 {runId}</span>}</h3>
        <div className="seg-group">
          {(
            [
              ["all", "전체"],
              ["step", "판단"],
              ["insp", "검사"],
              ["fail", "불합격"],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" className={`seg-btn ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="text-muted">{runId == null ? "작업이 없어요." : "조건에 맞는 기록이 없어요."}</p>
      ) : (
        <ol className="ctl-tl">
          {items.map((it, idx) => (
            <li key={it.key} className={`${it.kind} ${it.kind === "insp" ? (it.passed ? "ok" : "fail") : ""} ${idx < 3 && filter === "all" ? "recent" : ""}`}>
              <span className="ctl-tl-time mono">{it.t.slice(11, 19)}</span>
              <span className="ctl-tl-dot" />
              <div className="ctl-tl-body">
                <div className="ctl-tl-head">
                  <strong>{stageName(it.stage)}</strong>
                  {idx < 3 && filter === "all" && <span className="ctl-tl-now">최근</span>}
                  {it.kind === "insp" && <span className={`lvl-tag ${it.passed ? "" : "lvl-error"}`}>{it.passed ? "합격" : "불합격"}</span>}
                </div>
                <div className="ctl-tl-text">{it.text}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
