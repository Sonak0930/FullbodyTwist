/**
 * 관리자 확인 요청 알림 (로봇이 사람에게 묻는 창구).
 * - 왼쪽 메뉴 '알림함': 답 대기 건수를 빨간 숫자로 계속 보여 준다. 누르면 화면 가운데에 크게 뜬다.
 * - 재작업 지시는 결과(통과 · 또 미달 · 멈춤)가 나오면 오른쪽 아래 말풍선과 팝업에 알린다 (retryOutcome).
 * - 새 요청이 오면 어느 탭에 있든 화면 가운데에 바로 뜬다. 답하지 않고 닫으면 오른쪽 아래 말풍선이 답할 때까지 남는다.
 * - OVERDUE_MIN 분 넘게 답이 없는 요청은 빨갛게 표시한다.
 * 백엔드 GET /reviews?status=waiting, POST /reviews/{id} 를 그대로 쓴다.
 * DEMO 모드(demo)는 백엔드 대신 재생 시나리오(demoScenario)에 묻고 답한다: 로봇·DB 와는 무관하다.
 * 답은 DB 에 저장되고, 펜을 들고 기다리던 슈퍼바이저가 1초 안에 읽어 이어서 움직인다 (--wait-review).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, MessageCircleQuestion, X } from "lucide-react";
import { BackendClient, stageName } from "../../telemetry";
import { demoScenarioClient } from "../../telemetry/api/demoScenario";
import { askAboutReview, reviewThreadId, useQaSession } from "../../qa-report";
import { useRetryOutcomes, type Retry } from "../application/retryOutcome";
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

export function ReviewInbox({ baseUrl, demo = false }: { baseUrl: string; demo?: boolean }) {
  const client = useMemo<Pick<BackendClient, "get" | "post">>(() => (demo ? demoScenarioClient : new BackendClient(baseUrl)), [baseUrl, demo]);
  const [items, setItems] = useState<Review[]>([]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<Set<number>>(() => (demo ? new Set() : readSeen()));
  const [now, setNow] = useState(Date.now());
  const [who, setWho] = useState("");
  const [retryOpen, setRetryOpen] = useState<number | null>(null);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [askId, setAskId] = useState<number | null>(null);
  const [askText, setAskText] = useState("");
  const qa = useQaSession(); // 질문·답은 QA 리포트의 "확인 요청 N번" 대화에 쌓인다

  // 왼쪽 메뉴에 놓인 자리(#ri-nav-slot)를 찾는다
  useEffect(() => {
    setSlot(document.getElementById("ri-nav-slot"));
  }, []);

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

  const { retries, dismiss } = useRetryOutcomes(client, items, !demo);
  const news = retries.filter((r) => r.outcome && !r.dismissed); // 아직 확인 안 한 재작업 결과
  const working = retries.filter((r) => !r.outcome);

  const shown = items;
  const overdue = items.filter((r) => waitedMin(r, now) >= OVERDUE_MIN);
  const toast = items[0] ?? null; // 답할 때까지 남는다

  // 새 요청: 바로 가운데 팝업
  useEffect(() => {
    const fresh = items.filter((r) => !seen.has(r.review_id));
    if (!fresh.length) return;
    const next = new Set(seen);
    fresh.forEach((r) => next.add(r.review_id));
    setSeen(next);
    if (!demo) writeSeen(next);
    setMsg(null);
    setOpen(true);
  }, [items, seen, demo]);

  async function answer(r: Review, ans: Answer, label: string, note?: string) {
    let retryCount: number | undefined;
    if (ans === "retry") {
      retryCount = Number(counts[r.review_id] ?? "1");
      if (!Number.isInteger(retryCount) || retryCount < 1 || retryCount > 20) {
        setMsg({ ok: false, text: "재작업 횟수는 1~20 사이의 정수로 넣어 주세요." });
        return;
      }
      label = `재작업 ${retryCount}회`;
    }
    setBusy(r.review_id);
    try {
      await client.post(`/reviews/${r.review_id}`, {
        answer: ans,
        answered_by: who.trim() || null,
        ...(note ? { note } : {}),
        ...(retryCount !== undefined ? { retry_count: retryCount } : {}),
      });
      setMsg({ ok: true, text: `${r.review_id}번에 '${label}' 답을 보냈어요. ${demo ? "시연 재생이 이어져요." : ans === "abort" ? "이 칸 작업을 끝내요." : "로봇이 곧 이어서 움직여요."}` });
      setRetryOpen(null);
      void load();
    } catch (e) {
      const t = e instanceof Error ? e.message : String(e);
      setMsg({ ok: false, text: t.includes("409") ? "이미 답한 요청이에요." : `보내기 실패: ${t}` });
    } finally {
      setBusy(null);
    }
  }

  const title = (r: Review) => `${r.cell_id ?? `작업 ${r.run_id}`} · ${stageName(r.stage)} · ${r.attempt}회 작업`;

  const resultTitle = (r: Retry) =>
    r.outcome?.kind === "ok" ? "재작업 완료" : r.outcome?.kind === "failed" ? "재작업 결과: 기준 미달" : "재작업이 멈췄어요";
  const where = (r: Retry) => `${r.review_id}번 · ${r.cell_id ?? `작업 ${r.run_id}`} · ${stageName(r.stage)}`;

  // 이 요청에 대해 QA(LLM)에게 궁금한 점을 묻는다 (답은 참고용, 로봇엔 영향 없음). 요청마다 따로 된 대화에 저장된다
  function ask(r: Review) {
    const q = askText.trim();
    if (!q) return;
    setAskText("");
    void askAboutReview({
      baseUrl,
      reviewId: r.review_id,
      title: `확인 요청 ${r.review_id}번 · ${title(r)}`,
      question: q,
    });
  }

  const navButton = (
    <button
      type="button"
      className={`tab-btn ri-nav ${open ? "active" : ""} ${overdue.length ? "overdue" : ""}`}
      onClick={() => setOpen((o) => !o)}
      title={shown.length ? `관리자 확인 대기 ${shown.length}건` : "관리자 확인 요청 없음"}
    >
      <Bell size={14} /> 알림함
      {shown.length > 0 && <span className="ri-badge">{shown.length}</span>}
    </button>
  );

  return (
    <>
      {slot && createPortal(navButton, slot)}

      {/* 오른쪽 아래: 아직 답하지 않은 요청 */}
      {!open && (toast || news.length > 0) && (
        <div className="ri-toasts">
          {news.map((r) => (
            <div key={r.review_id} className={`ri-toast ${r.outcome!.kind}`} role="status">
              <div className="ri-toast-head">
                <strong>{resultTitle(r)}</strong>
                <button type="button" className="ri-x" onClick={() => dismiss(r.review_id)} aria-label="알림 닫기">
                  <X size={14} />
                </button>
              </div>
              <div className="ri-toast-body">{where(r)}</div>
              <div className="ri-muted">{r.outcome!.text}</div>
            </div>
          ))}
          {toast && (
        <div className={`ri-toast ${waitedMin(toast, now) >= OVERDUE_MIN ? "overdue" : ""}`} role="alert">
          <div className="ri-toast-head">
            <strong>로봇이 확인을 요청했어요</strong>
          </div>
          <div className="ri-toast-body">{title(toast)}</div>
          {toast.reason && <div className="ri-muted">{toast.reason}</div>}
          <div className="ri-toast-actions">
            <button type="button" className="btn btn-xs btn-primary" onClick={() => setOpen(true)}>
              답하기
            </button>
            {shown.length > 1 && <span className="ri-muted">대기 {shown.length}건</span>}
          </div>
        </div>
          )}
        </div>
      )}

      {/* 화면 가운데 팝업: 둥근 모서리 · 리퀴드 글래스 (색은 기존 패널 색 그대로) */}
      {open && (
        <div className="ri-backdrop" onClick={() => setOpen(false)}>
          <div className="ri-modal ri-liquid" role="dialog" aria-label="관리자 확인 요청" onClick={(e) => e.stopPropagation()}>
            <div className="ri-panel-head">
              <strong className="ri-modal-title">로봇이 멈추고 기다려요 · 확인 요청 {shown.length}건</strong>
              <button type="button" className="ri-x" onClick={() => setOpen(false)} aria-label="닫기">
                <X size={18} />
              </button>
            </div>
            {demo && <p className="ri-muted">DEMO 시연이에요. 답은 화면 재생에만 반영되고 로봇은 움직이지 않아요.</p>}
            {err && <p className="ri-err">상태를 못 받았어요: {err}</p>}
            {msg && <p className={msg.ok ? "ri-ok" : "ri-err"}>{msg.text}</p>}
            {news.map((r) => (
              <div key={r.review_id} className={`ri-result ${r.outcome!.kind}`}>
                <div>
                  <strong>{resultTitle(r)}</strong> · {where(r)}
                  <div className="ri-muted">{r.outcome!.text}</div>
                </div>
                <button type="button" className="btn btn-xs" onClick={() => dismiss(r.review_id)}>
                  확인
                </button>
              </div>
            ))}
            {working.map((r) => (
              <p key={r.review_id} className="ri-muted">
                {where(r)} · 재작업 {r.retry_count}회 지시 · {demo || r.picked ? "진행 중" : "로봇이 아직 답을 읽지 않았어요"}
              </p>
            ))}
            {shown.length === 0 ? (
              <p className="ri-muted">확인할 요청이 없어요.</p>
            ) : (
              <>
                <input className="ri-who" type="text" placeholder="답하는 사람" value={who} onChange={(e) => setWho(e.target.value)} />
                <div className="ri-list">
                  {shown.map((r) => {
                    const m = waitedMin(r, now);
                    const late = m >= OVERDUE_MIN;
                    const thread = qa.threads.find((t) => t.id === reviewThreadId(r.review_id));
                    const askBusy = thread?.pending != null;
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
                        <div className="ri-actions">
                          <button
                            type="button"
                            className={`btn btn-xs btn-primary ${retryOpen === r.review_id ? "active" : ""}`}
                            disabled={busy !== null}
                            onClick={() => setRetryOpen(retryOpen === r.review_id ? null : r.review_id)}
                          >
                            재작업
                          </button>
                          <button type="button" className="btn btn-xs btn-accent" disabled={busy !== null} onClick={() => void answer(r, "accept", "통과 처리")}>
                            통과 처리
                          </button>
                          <button type="button" className="btn btn-xs btn-danger" disabled={busy !== null} onClick={() => void answer(r, "abort", "이 칸 중단")}>
                            이 칸 중단
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs"
                            disabled={busy !== null}
                            title="사람이 손으로 마무리했으니 다음 단계로 넘어갑니다"
                            onClick={() => void answer(r, "accept", "직접 처리했음", "관리자가 직접 처리")}
                          >
                            직접 처리했음
                          </button>
                          {!demo && (
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => setAskId(askId === r.review_id ? null : r.review_id)}
                            >
                              <MessageCircleQuestion size={12} /> 질문하기
                            </button>
                          )}
                        </div>
                        {retryOpen === r.review_id && (
                          <div className="ri-retry">
                            <span>몇 번 더 작업할까요?</span>
                            <input
                              className="ri-count"
                              type="number"
                              min={1}
                              max={20}
                              step={1}
                              autoFocus
                              value={counts[r.review_id] ?? "1"}
                              onChange={(e) => setCounts((c) => ({ ...c, [r.review_id]: e.target.value }))}
                              onKeyDown={(e) => { if (e.key === "Enter") void answer(r, "retry", "재작업"); }}
                              aria-label="재작업 횟수"
                            />
                            <span className="ri-muted">회</span>
                            <button type="button" className="btn btn-xs btn-primary" disabled={busy !== null} onClick={() => void answer(r, "retry", "재작업")}>
                              재작업 보내기
                            </button>
                            <button type="button" className="btn btn-xs" onClick={() => setRetryOpen(null)}>
                              취소
                            </button>
                          </div>
                        )}
                        {!demo && askId === r.review_id && (
                          <div className="ri-ask">
                            <div className="ri-ask-row">
                              <input
                                type="text"
                                placeholder="이 요청에 대해 궁금한 점 (예: 왜 기준 미달이야?)"
                                value={askText}
                                onChange={(e) => setAskText(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") ask(r); }}
                              />
                              <button type="button" className="btn btn-xs btn-primary" disabled={askBusy || !askText.trim()} onClick={() => ask(r)}>
                                {askBusy ? "묻는 중…" : "묻기"}
                              </button>
                            </div>
                            {thread && thread.messages.length > 0 && (
                              <div className="ri-qa">
                                {thread.messages.slice(-2).map((m, i) => (
                                  <div key={i} className={m.role === "user" ? "ri-muted" : ""}>
                                    {m.role === "user" ? `Q. ${m.content}` : m.content}
                                  </div>
                                ))}
                                {askBusy && <div className="ri-muted">답을 쓰는 중…</div>}
                                <div className="ri-muted">이 대화는 QA 리포트 탭에 "확인 요청 {r.review_id}번"으로 저장돼요.</div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
