/**
 * 관리자 확인 요청 알림 (로봇이 사람에게 묻는 창구).
 * - 오른쪽 위 종 아이콘: 답 대기 건수를 빨간 숫자로 계속 보여 준다.
 * - 새 요청이 오면 오른쪽 아래에 메신저처럼 말풍선이 뜬다. 닫아도 종 아이콘 목록에서 다시 열 수 있다.
 * - OVERDUE_MIN 분 넘게 답이 없는 요청은 빨갛게 표시한다.
 * 백엔드 GET /reviews?status=waiting, POST /reviews/{id} 를 그대로 쓴다 (답은 저장만, 로봇은 슈퍼바이저가 움직임).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, X } from "lucide-react";
import { BackendClient, stageName } from "../../telemetry";
import "./review-inbox.css";

const POLL_MS = 3000;
const OVERDUE_MIN = 10; // 이 시간(분)을 넘기면 "오래 방치"로 표시
const SEEN_KEY = "ri_seen_v1";

interface Review {
  review_id: number;
  run_id: number;
  cell_id: string | null;
  stage: string;
  attempt: number;
  found_count: number | null;
  left_count: number | null;
  left_pct: number | null;
  pass_percentage: number;
  reason: string | null;
  requested_at: string;
}

type Answer = "retry" | "accept" | "abort";

function readSeen(): Set<number> {
  try {
    return new Set<number>(JSON.parse(window.sessionStorage.getItem(SEEN_KEY) || "[]"));
  } catch {
    return new Set();
  }
}
function writeSeen(s: Set<number>) {
  try {
    window.sessionStorage.setItem(SEEN_KEY, JSON.stringify([...s]));
  } catch {
    /* 저장 못 해도 화면은 동작 */
  }
}

function waitedMin(r: Review, now: number): number {
  const t = new Date(r.requested_at).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : 0;
}
const waitedText = (m: number) => (m < 1 ? "방금" : m < 60 ? `${m}분째 대기` : `${Math.floor(m / 60)}시간 ${m % 60}분째 대기`);

export function ReviewInbox({ baseUrl }: { baseUrl: string }) {
  const client = useMemo(() => new BackendClient(baseUrl), [baseUrl]);
  const [items, setItems] = useState<Review[]>([]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<Set<number>>(readSeen);
  const [now, setNow] = useState(Date.now());
  const [who, setWho] = useState("");
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await client.get<{ items: Review[] }>("/reviews", { status: "waiting" });
      setItems(r.items);
      setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setNow(Date.now());
  }, [client]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const overdue = items.filter((r) => waitedMin(r, now) >= OVERDUE_MIN);
  const toast = items.find((r) => !seen.has(r.review_id)) ?? null;

  function dismissToast(id: number) {
    const next = new Set(seen).add(id);
    setSeen(next);
    writeSeen(next);
  }

  async function answer(r: Review, ans: Answer, label: string) {
    setBusy(r.review_id);
    try {
      await client.post(`/reviews/${r.review_id}`, {
        answer: ans,
        answered_by: who.trim() || null,
        note: notes[r.review_id]?.trim() || null,
      });
      setMsg({ ok: true, text: `${r.review_id}번에 '${label}' 답을 보냈어요.` });
      dismissToast(r.review_id);
      void load();
    } catch (e) {
      const t = e instanceof Error ? e.message : String(e);
      setMsg({ ok: false, text: t.includes("409") ? "이미 답한 요청이에요." : `보내기 실패: ${t}` });
    } finally {
      setBusy(null);
    }
  }

  const title = (r: Review) => `${r.cell_id ?? `작업 ${r.run_id}`} · ${stageName(r.stage)} · ${r.attempt}회 작업`;

  return (
    <>
      {/* 오른쪽 위: 종 아이콘 + 대기 건수 */}
      <button
        type="button"
        className={`ri-bell ${overdue.length ? "overdue" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title={items.length ? `관리자 확인 대기 ${items.length}건` : "관리자 확인 요청 없음"}
        aria-label={`관리자 확인 대기 ${items.length}건`}
      >
        <Bell size={16} />
        {items.length > 0 && <span className="ri-badge">{items.length}</span>}
      </button>

      {/* 오른쪽 아래: 새 요청 말풍선 (닫아도 목록에 남아 있다) */}
      {toast && !open && (
        <div className={`ri-toast ${waitedMin(toast, now) >= OVERDUE_MIN ? "overdue" : ""}`} role="alert">
          <div className="ri-toast-head">
            <strong>로봇이 확인을 요청했어요</strong>
            <button type="button" className="ri-x" onClick={() => dismissToast(toast.review_id)} aria-label="알림 닫기">
              <X size={14} />
            </button>
          </div>
          <div className="ri-toast-body">{title(toast)}</div>
          {toast.reason && <div className="ri-muted">{toast.reason}</div>}
          <div className="ri-toast-actions">
            <button type="button" className="btn btn-xs btn-primary" onClick={() => { dismissToast(toast.review_id); setOpen(true); }}>
              답하기
            </button>
            {items.length > 1 && <span className="ri-muted">대기 {items.length}건</span>}
          </div>
        </div>
      )}

      {/* 목록 패널 */}
      {open && (
        <div className="ri-panel" role="dialog" aria-label="관리자 확인 요청">
          <div className="ri-panel-head">
            <strong>관리자 확인 요청 {items.length}건</strong>
            <button type="button" className="ri-x" onClick={() => setOpen(false)} aria-label="닫기">
              <X size={14} />
            </button>
          </div>
          {err && <p className="ri-err">상태를 못 받았어요: {err}</p>}
          {msg && <p className={msg.ok ? "ri-ok" : "ri-err"}>{msg.text}</p>}
          {items.length === 0 ? (
            <p className="ri-muted">확인할 요청이 없어요.</p>
          ) : (
            <>
              <input className="ri-who" type="text" placeholder="답하는 사람" value={who} onChange={(e) => setWho(e.target.value)} />
              <div className="ri-list">
                {items.map((r) => {
                  const m = waitedMin(r, now);
                  const late = m >= OVERDUE_MIN;
                  return (
                    <div key={r.review_id} className={`ri-item ${late ? "overdue" : ""}`}>
                      <div className="ri-item-head">
                        <strong>
                          {r.review_id}번 · {title(r)}
                        </strong>
                        <span className={`ri-wait ${late ? "late" : ""}`}>{late ? "⚠ " : ""}{waitedText(m)}</span>
                      </div>
                      <div className="ri-muted">
                        처음 {r.found_count ?? "-"} → 남음 {r.left_count ?? "-"}
                        {r.left_pct != null ? ` (${r.left_pct.toFixed(1)}% > 기준 ${r.pass_percentage}%)` : ""}
                      </div>
                      {r.reason && <div>{r.reason}</div>}
                      <input
                        type="text"
                        placeholder="메모"
                        value={notes[r.review_id] ?? ""}
                        onChange={(e) => setNotes((n) => ({ ...n, [r.review_id]: e.target.value }))}
                      />
                      <div className="ri-actions">
                        <button type="button" className="btn btn-xs btn-primary" disabled={busy !== null} onClick={() => void answer(r, "retry", "재작업")}>
                          재작업
                        </button>
                        <button type="button" className="btn btn-xs btn-accent" disabled={busy !== null} onClick={() => void answer(r, "accept", "통과 처리")}>
                          통과 처리
                        </button>
                        <button type="button" className="btn btn-xs btn-danger" disabled={busy !== null} onClick={() => void answer(r, "abort", "이 칸 중단")}>
                          이 칸 중단
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
