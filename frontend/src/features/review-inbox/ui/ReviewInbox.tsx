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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, ChevronDown, MessageCircleQuestion, X } from "lucide-react";
import { BackendClient, stageName } from "../../telemetry";
import { demoScenarioClient } from "../../telemetry/api/demoScenario";
import { askAboutReview, reviewThreadId, useQaSession } from "../../qa-report";
import { useRetryOutcomes, type Retry } from "../application/retryOutcome";
import "./review-inbox.css";

const POLL_MS = 3000;
const OVERDUE_MIN = 10; // 이 시간(분)을 넘기면 "오래 방치"로 표시
// 알림 센터 배경의 반짝이는 별 (패널 안 위치: %, 크기: px, 깜빡임 시작 지연: s)
const STARS = [
  { x: 7, y: 9, s: 2, d: 0 },
  { x: 88, y: 6, s: 1.5, d: 1.2 },
  { x: 62, y: 15, s: 1, d: 2.4 },
  { x: 17, y: 30, s: 1.5, d: 0.6 },
  { x: 93, y: 36, s: 2, d: 1.8 },
  { x: 41, y: 24, s: 1, d: 3 },
  { x: 76, y: 52, s: 1.5, d: 2.7 },
  { x: 9, y: 66, s: 1, d: 0.9 },
  { x: 84, y: 82, s: 1.5, d: 1.5 },
];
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

const PASS_KEY = "ri_pass_v1"; // 스와이프로 패스한 요청 (이 탭 세션 동안만 숨김)
function readPassed(): Set<number> {
  try {
    return new Set<number>(JSON.parse(window.sessionStorage.getItem(PASS_KEY) || "[]"));
  } catch {
    return new Set();
  }
}
function writePassed(s: Set<number>) {
  try {
    window.sessionStorage.setItem(PASS_KEY, JSON.stringify([...s]));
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
  const [expanded, setExpanded] = useState<number | null>(null);
  const [swiped, setSwiped] = useState<{ id: number; direction: "left" | "right" } | null>(null);
  const [passed, setPassed] = useState<Set<number>>(() => (demo ? new Set() : readPassed())); // 스와이프로 패스한 요청 (세션 동안 숨김)
  useEffect(() => {
    if (!demo) writePassed(passed);
  }, [passed, demo]);
  const swipeStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const swipedRef = useRef(false); // 이번 터치가 스와이프였는지 (클릭과 구분)
  const [drag, setDrag] = useState<{ id: number; dx: number } | null>(null); // 손 따라 움직이는 중
  const [leaving, setLeaving] = useState<{ id: number; dir: 1 | -1 } | null>(null); // 쓸려 나가는 중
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

  const shown = items.filter((r) => !passed.has(r.review_id)); // 패스한 요청은 개수·목록에서 뺀다
  const overdue = items.filter((r) => waitedMin(r, now) >= OVERDUE_MIN);
  const toast = items.find((r) => !passed.has(r.review_id)) ?? null; // 답할 때까지 남는다 (패스한 것은 제외)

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
    setExpanded(null);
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

  // 스와이프 공통: 손 따라 움직이고, 기준을 넘기면 쓸어 넘겨 패스한다 (패널이 펼쳐지지 않은 간략한 알림에서도 쓴다)
  function swipeMove(id: number, e: { clientX: number; clientY: number }) {
    const start = swipeStart.current;
    if (!start || start.id !== id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!swipedRef.current && Math.abs(dy) > Math.abs(dx)) return; // 세로로 움직이면 스크롤
    if (Math.abs(dx) > 6) {
      swipedRef.current = true;
      setDrag({ id, dx });
    }
  }
  function swipeEnd(id: number, e: { clientX: number; clientY: number }) {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || start.id !== id) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    setDrag(null);
    if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.3) setLeaving({ id, dir: dx < 0 ? -1 : 1 });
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
        <div className={`ri-toast ${waitedMin(toast, now) >= OVERDUE_MIN ? "overdue" : ""}`} role="alert"
          style={
            leaving?.id === toast.review_id
              ? { transform: `translateX(${leaving.dir * 130}%)`, opacity: 0 }
              : drag?.id === toast.review_id
                ? { transform: `translateX(${drag.dx}px)`, transition: "none" }
                : undefined
          }
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && leaving?.id === toast.review_id && e.propertyName === "transform") {
              setPassed((prev) => new Set(prev).add(toast.review_id));
              setLeaving(null);
            }
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) return; // 버튼 누르기는 스와이프가 아니다
            swipeStart.current = { id: toast.review_id, x: e.clientX, y: e.clientY };
            swipedRef.current = false;
          }}
          onPointerMove={(e) => swipeMove(toast.review_id, e)}
          onPointerUp={(e) => swipeEnd(toast.review_id, e)}
          onPointerCancel={() => { swipeStart.current = null; setDrag(null); }}>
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

      {/* 대시보드 오른쪽 알림 패널 */}
      {open && (
        <div className="ri-backdrop ri-center" onClick={() => setOpen(false)}>
          <div className="ri-drawer ri-glass" role="dialog" aria-modal="true" aria-label="ONBI 알림 센터" onClick={(e) => e.stopPropagation()}>
            {STARS.map((st, i) => (
              <span key={i} className="ri-star" aria-hidden="true" style={{ left: `${st.x}%`, top: `${st.y}%`, width: st.s, height: st.s, animationDelay: `${st.d}s` }} />
            ))}
            <div className="ri-drawer-head"><strong><Bell size={18} /> 알림 센터</strong><button type="button" className="ri-x" onClick={() => setOpen(false)} aria-label="알림 센터 닫기"><X size={18} /></button></div>
            <div className="ri-drawer-label">{shown.length ? `확인 요청 ${shown.length}건` : "ONBI 알림"}</div>
            <div className="ri-drawer-list">
            {demo && expanded !== null && <p className="ri-muted">DEMO 시연이에요. 답은 화면 재생에만 반영되고 로봇은 움직이지 않아요.</p>}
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
                {expanded !== null && <input className="ri-who" type="text" placeholder="답하는 사람" value={who} onChange={(e) => setWho(e.target.value)} />}
                <div className="ri-list">
                  {shown.map((r) => {
                    const m = waitedMin(r, now);
                    const late = m >= OVERDUE_MIN;
                    const thread = qa.threads.find((t) => t.id === reviewThreadId(r.review_id));
                    const askBusy = thread?.pending != null;
                    return (
                      <div key={r.review_id} className={`ri-item ri-glass-card ${late ? "ri-tone-warn overdue" : "ri-tone-red"} ${expanded === r.review_id ? "ri-item-expanded" : ""}`}
                        style={
                          leaving?.id === r.review_id
                            ? { transform: `translateX(${leaving.dir * 130}%)`, opacity: 0, transition: "transform 0.28s ease, opacity 0.28s ease" }
                            : drag?.id === r.review_id
                              ? { transform: `translateX(${drag.dx}px)`, transition: "none" }
                              : undefined
                        }
                        onTransitionEnd={(e) => {
                          // 쓸려 나가는 애니메이션이 끝나면 패스 처리 (제자리로 돌아오는 경우는 leaving 이 없다)
                          if (e.target === e.currentTarget && leaving?.id === r.review_id && e.propertyName === "transform") {
                            setPassed((prev) => new Set(prev).add(r.review_id));
                            setLeaving(null);
                            setExpanded(null);
                          }
                        }}
                        onPointerDown={(e) => { swipeStart.current = { id: r.review_id, x: e.clientX, y: e.clientY }; swipedRef.current = false; }}
                        onPointerMove={(e) => {
                          const start = swipeStart.current;
                          if (!start || start.id !== r.review_id) return;
                          const dx = e.clientX - start.x;
                          const dy = e.clientY - start.y;
                          if (!swipedRef.current && Math.abs(dy) > Math.abs(dx)) return; // 세로로 움직이면 스크롤
                          if (Math.abs(dx) > 6) {
                            swipedRef.current = true;
                            setDrag({ id: r.review_id, dx });
                          }
                        }}
                        onPointerUp={(e) => {
                          const start = swipeStart.current;
                          swipeStart.current = null;
                          if (!start || start.id !== r.review_id) return;
                          const dx = e.clientX - start.x;
                          const dy = e.clientY - start.y;
                          setDrag(null); // 놓으면 손 따라가기 끝 → 기준을 넘었으면 쓸어 넘기고, 아니면 제자리로
                          if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                            setLeaving({ id: r.review_id, dir: dx < 0 ? -1 : 1 });
                          }
                        }}
                        onPointerCancel={() => { swipeStart.current = null; setDrag(null); }}>
                        <button type="button" className="ri-card-summary" aria-expanded={expanded === r.review_id}
                          onClick={() => {
                            if (swipedRef.current) { swipedRef.current = false; return; } // 스와이프 뒤에 생기는 클릭은 무시
                            setExpanded(expanded === r.review_id ? null : r.review_id);
                            setSwiped(null);
                          }}>
                          <span className="ri-card-top"><strong>확인 요청 {r.review_id}번</strong><time>{new Date(r.requested_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })}</time></span>
                          <span className="ri-card-source"><Bell size={12} /> ONBI · 로봇 확인 요청</span>
                          <span>{r.cell_id ?? `작업 ${r.run_id}`} · {stageName(r.stage)}</span>
                          <span>{r.attempt}회 작업 후 {r.reason || "관리자 확인 필요"}</span>
                          <ChevronDown className="ri-card-chevron" size={15} />
                        </button>
                        {expanded === r.review_id && <>
                        <div className="ri-item-head"><span className={`ri-wait ${late ? "late" : ""}`}>{late ? "⚠ " : ""}{waitedText(m)}</span></div>
                        <div className="ri-muted">
                          처음 {r.found_count ?? "-"} → 남음 {r.left_count ?? "-"}
                          {r.left_pct != null ? ` (${r.left_pct.toFixed(1)}% > 기준 ${r.pass_percentage}%)` : ""}
                        </div>
                        {r.reason && <div>{r.reason}</div>}
                        {swiped?.id === r.review_id && <div className="ri-swipe-choice">{swiped.direction === "left" ? "왼쪽으로 넘김 · 이 칸 중단" : "오른쪽으로 넘김 · 통과 처리"} <button type="button" className="btn btn-xs" disabled={busy !== null} onClick={() => void answer(r, swiped.direction === "left" ? "abort" : "accept", swiped.direction === "left" ? "이 칸 중단" : "통과 처리")}>선택 확정</button></div>}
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
                        </>}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
