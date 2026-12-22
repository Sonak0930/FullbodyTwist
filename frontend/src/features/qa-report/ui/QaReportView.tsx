import "./qa-report.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, MessageSquare, RotateCcw, Send, Trash2 } from "lucide-react";
import type { DataSourceMode, LLMEngineMode } from "../../../shared/domain/types";
import type { ProgressData, ResultsData } from "../../telemetry";
import type { QAMessage, ReportResult } from "../domain/types";
import { FastAPIClient, OllamaClient } from "../../../shared/infrastructure/apiClient";
import { getDemoImageDataUri, getDemoQaAnswer, getDemoReport } from "../infrastructure/demoQa";
import { BackendClient, todayIso, type BProgress } from "../../telemetry";
import { deleteThread, getConv, getQa, newThread, selectConv, setQa, updateConv, useQaSession } from "../application/qaSession";

function callsText(calls: QAMessage["calls"]): string {
  return (calls ?? [])
    .map((c) => `${c.name}(${Object.entries(c.args).map(([k, v]) => `${k}=${String(v)}`).join(", ")})`)
    .join(" → ");
}

interface QaReportViewProps {
  dataSource: DataSourceMode;
  llmEngine: LLMEngineMode;
  fastapiUrl: string;
  ollamaUrl: string;
  ollamaModel: string;
  progress: ProgressData | null;
  results: ResultsData | null;
}

const QUICK_PROMPTS = [
  "현재 전체 진행 상황 요약해줘",
  "불합격·재작업 이력 알려줘",
  "환경 조건 이상 여부 확인해줘",
];

export function QaReportView({
  dataSource,
  llmEngine,
  fastapiUrl,
  ollamaUrl,
  ollamaModel,
  progress,
  results,
}: QaReportViewProps) {
  /** 데모 모드: 빈 화면 대신 예시 질의응답 1건을 미리 보여준다 (검수 14번) */
  // 예시는 백엔드에 대화 기록으로 보내지 않는다 (ok: false)
  // 대화·보고서는 화면 밖 세션 저장소에 둔다 (탭을 옮기거나 화면이 다시 그려져도, 새로고침해도 남음)
  const qa = useQaSession();
  const conv = getConv(qa, qa.active); // 지금 보는 대화 (일반 또는 확인 요청별)
  const messages = conv.messages;
  const qaBusy = conv.pending !== null;
  const interrupted = conv.interrupted;
  const report = qa.report;
  const repBusy = qa.reportPending;
  const [input, setInput] = useState("");
  const chatRef = useRef<HTMLDivElement | null>(null);

  // 처음 쓰는 데모 화면: 빈 화면 대신 예시 1건 (백엔드에 대화 기록으로 보내지 않게 ok: false)
  useEffect(() => {
    if (getQa().messages.length || getQa().threads.length || dataSource !== "demo" || !progress || !results) return;
    const q = QUICK_PROMPTS[0];
    const res = getDemoQaAnswer(q, progress, results);
    setQa(() => ({
      messages: [
        { role: "user", content: `${q} (데모 예시)`, image_ids: [], ok: false },
        { role: "assistant", content: res.answer, image_ids: res.image_ids, ok: false },
      ],
    }));
    // 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 새 질문·답이 붙으면 대화창 맨 아래로
  useEffect(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, qaBusy]);

  const [focus, setFocus] = useState("");
  const setReport = (r: ReportResult) => setQa(() => ({ report: r, reportInterrupted: false }));

  const apiClient = new FastAPIClient(fastapiUrl);
  // 우리 백엔드(Gemini)로 묻는 경우: LIVE 모드 + 엔진 FastAPI
  const useBackend = llmEngine === "fastapi" && dataSource === "fastapi";
  const backend = useMemo(() => new BackendClient(fastapiUrl), [fastapiUrl]);
  const [repDay, setRepDay] = useState(todayIso);
  const [repRuns, setRepRuns] = useState<BProgress["runs"]>([]);
  const [repRun, setRepRun] = useState<number | "">("");
  const [showFacts, setShowFacts] = useState(false);

  useEffect(() => {
    if (!useBackend) return;
    let alive = true;
    backend
      .get<BProgress>("/progress", { date: repDay })
      .then((p) => alive && setRepRuns(p.runs))
      .catch(() => alive && setRepRuns([]));
    setRepRun("");
    return () => {
      alive = false;
    };
  }, [useBackend, backend, repDay]);

  function resolveImageSrc(imageId: string): string {
    if (dataSource === "demo") return getDemoImageDataUri(imageId);
    return apiClient.getImageUrl(imageId);
  }

  async function sendQuestion(text: string) {
    const q = text.trim();
    const cid = getQa().active; // 이 질문이 속한 대화 (답이 오기 전에 다른 대화로 옮겨도 여기에 쌓인다)
    if (!q || getConv(getQa(), cid).pending !== null) return;
    // 앞선 대화는 저장소에서 바로 읽는다 (이 화면이 다시 그려졌어도 같은 대화)
    const before = getConv(getQa(), cid).messages;
    const nextHistory: QAMessage[] = [...before, { role: "user", content: q, image_ids: [] }];
    setQa((s) => updateConv(s, cid, () => ({ messages: nextHistory, pending: q, interrupted: null })));
    setInput("");

    try {
      let answer = "";
      let image_ids: string[] = [];
      let calls: QAMessage["calls"] = [];
      let evidence: QAMessage["evidence"];
      let ok = true;

      if (llmEngine === "ollama") {
        if (!progress || !results) {
          answer = "관제·검사 데이터를 불러오지 못해 로컬 Ollama 질의를 실행할 수 없습니다.";
        } else {
          const ollama = new OllamaClient(ollamaUrl, ollamaModel);
          const res = await ollama.askQa(
            q,
            progress,
            results,
            nextHistory.slice(-6).map(({ role, content }) => ({ role, content }))
          );
          answer = res.answer;
          image_ids = res.image_ids;
        }
      } else if (dataSource === "demo" && progress && results) {
        const res = getDemoQaAnswer(q, progress, results);
        answer = res.answer;
        image_ids = res.image_ids;
      } else {
        // 지금 질문은 question 으로 따로 가니 history 에는 앞선 대화만. 실패한 질문·답은 뺀다
        const res = await apiClient.postQa(
          q,
          before
            .filter((m) => m.ok !== false)
            .slice(-10)
            .map(({ role, content }) => ({ role, content }))
        );
        answer = res.answer;
        image_ids = res.image_ids;
        calls = res.calls;
        evidence = res.evidence;
        ok = res.ok;
      }

      // 답은 저장소에 넣는다: 그사이 다른 탭에 가 있거나 이 화면이 다시 그려졌어도 대화에 남는다
      setQa((s) =>
        updateConv(s, cid, (c) => {
          const prev = c.messages;
          const base = ok ? prev : prev.map((m, i) => (i === prev.length - 1 ? { ...m, ok: false } : m));
          return { messages: [...base, { role: "assistant", content: answer, image_ids, calls, evidence, ok }], pending: null };
        })
      );
    } catch (err) {
      setQa((s) =>
        updateConv(s, cid, (c) => ({
          messages: [
            ...c.messages,
            {
              role: "assistant",
              content: `질의 처리 중 오류가 발생했습니다: ${err instanceof Error ? err.message : String(err)}`,
              image_ids: [],
              ok: false,
            },
          ],
          pending: null,
        }))
      );
    }
  }

  // 끊긴 질문 다시 묻기: 대화에 남아 있는 그 질문 줄을 빼고 다시 보낸다
  function retryInterrupted() {
    const q = getQa().active === null ? getQa().interrupted : null; // 끊김 표시는 일반 대화에만
    if (!q) return;
    setQa((s) => {
      const m = s.messages;
      const last = m[m.length - 1];
      return { interrupted: null, messages: last && last.role === "user" && last.content === q ? m.slice(0, -1) : m };
    });
    void sendQuestion(q);
  }

  async function handleGenerateReport() {
    if (getQa().reportPending) return;
    setQa(() => ({ reportPending: true, reportInterrupted: false }));
    try {
      if (llmEngine === "ollama") {
        if (!progress || !results) {
          setReport({
            report: "관제 데이터가 없어 로컬 보고서를 생성할 수 없습니다.",
            image_ids: [],
            generated_at: "-",
          });
        } else {
          const ollama = new OllamaClient(ollamaUrl, ollamaModel);
          setReport(await ollama.generateReport(progress, results, focus));
        }
      } else if (dataSource === "demo" && progress && results) {
        setReport(getDemoReport(progress, results, focus));
      } else if (useBackend) {
        setShowFacts(false);
        setReport(await apiClient.postReport(repRun === "" ? { date: repDay } : { run_id: repRun }));
      } else {
        setReport(await apiClient.postReport({ focus }));
      }
    } catch (err) {
      setReport({
        report: `보고서 생성 오류: ${err instanceof Error ? err.message : String(err)}`,
        image_ids: [],
        generated_at: "-",
      });
    } finally {
      setQa(() => ({ reportPending: false }));
    }
  }

  function handleDownloadMd() {
    if (!report?.report) return;
    const blob = new Blob([report.report], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = report.title
      ? `${report.title}.md`
      : `coating_report_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="qa-layout">
      <section className="panel qa-card">
        <div className="block-head">
          <h3>
            <MessageSquare size={16} /> 작업 결과 질의응답 (Q&A)
          </h3>
          <span className="badge badge-info">
            {llmEngine === "ollama"
              ? `로컬 Ollama · ${ollamaModel} (읽기 전용 JSON)`
              : useBackend
                ? "FastAPI · POST /qa (AI · DB 조회)"
                : "FastAPI · POST /qa (DEMO 모드: 예시 답)"}
          </span>
        </div>

        <div className="qa-body">
        <nav className="qa-convs" aria-label="대화 목록">
          <button type="button" className="qa-conv qa-conv-new" onClick={() => newThread()} title="확인 요청과 상관없이 궁금한 걸 새로 물어보기">
            + 새 대화
          </button>
          <button type="button" className={`qa-conv ${qa.active === null ? "active" : ""}`} onClick={() => selectConv(null)}>
            일반 대화
          </button>
          {qa.threads.map((t) => (
            <div key={t.id} className={`qa-conv-row ${qa.active === t.id ? "active" : ""}`}>
              <button type="button" className="qa-conv" onClick={() => selectConv(t.id)} title={t.title}>
                {t.title}
                {t.pending !== null && <span className="qa-conv-dot" aria-label="답을 기다리는 중" />}
              </button>
              <button
                type="button"
                className="qa-conv-x"
                onClick={() => deleteThread(t.id)}
                disabled={t.pending !== null}
                title="이 대화 지우기"
                aria-label="이 대화 지우기"
              >
                ×
              </button>
            </div>
          ))}
        </nav>
        <div className="qa-main">
        <div className="quick-chips">
          {QUICK_PROMPTS.map((qp) => (
            <button key={qp} type="button" className="btn btn-xs btn-ghost" onClick={() => void sendQuestion(qp)}>
              {qp}
            </button>
          ))}
        </div>

        <div className="chat-scroll" ref={chatRef}>
          {messages.length === 0 ? (
            <div className="chat-empty">
              공정 진행률, 재작업 이력, 환경 센서 게이트, 검사 이미지 근거에 대해 질문해 보세요.
            </div>
          ) : (
            messages.map((m, idx) => (
              <div key={idx} className={`chat-bubble chat-${m.role}`}>
                <div className="chat-role">{m.role === "user" ? "작업자" : "관제 AI"}</div>
                <div className="chat-body">{m.content}</div>
                {m.calls && m.calls.length > 0 && <div className="chat-calls">조회한 기록: {callsText(m.calls)}</div>}
                {m.evidence && m.evidence.length > 0 ? (
                  <div className="evidence-grid" aria-label="근거 사진">
                    {m.evidence.map((p) => (
                      <figure key={p.image_id} className="evidence-item">
                        <a href={apiClient.evidenceUrl(p.url)} target="_blank" rel="noreferrer">
                          <img src={apiClient.evidenceUrl(p.url)} alt={`사진 #${p.image_id} ${p.stage_name} ${p.kind_name}`} loading="lazy" />
                        </a>
                        <figcaption>
                          <b>#{p.image_id}</b> 작업 {p.run_id} · {p.stage_name}
                          {p.attempt ? ` ${p.attempt}회차` : ""} · {p.kind_name}
                          <span className="evidence-path" title="DB 에 저장된 경로">{p.path}</span>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : m.image_ids.length > 0 && (
                  <div className="evidence-grid">
                    {m.image_ids.map((id) => (
                      <figure key={id} className="evidence-item">
                        <img src={resolveImageSrc(id)} alt={id} />
                        <figcaption>{id}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {interrupted && !qaBusy && (
            <div className="chat-bubble chat-assistant chat-pending" role="status">
              <div className="chat-role">관제 AI</div>
              <div className="chat-body">
                답을 받기 전에 페이지가 새로 열려서 '{interrupted}' 의 답을 못 받았어요.{" "}
                <button type="button" className="btn btn-xs btn-primary" onClick={retryInterrupted}>
                  <RotateCcw size={12} /> 다시 묻기
                </button>{" "}
                <button type="button" className="btn btn-xs btn-ghost" onClick={() => setQa(() => ({ interrupted: null }))}>
                  닫기
                </button>
              </div>
            </div>
          )}
          {qaBusy && (
            <div className="chat-bubble chat-assistant chat-pending" aria-live="polite">
              <div className="chat-role">관제 AI</div>
              <div className="chat-body">
                {useBackend ? "기록을 찾아보고 답을 쓰는 중이에요… (보통 10~60초, 다른 탭에 다녀와도 돼요)" : "답을 만드는 중이에요…"}
              </div>
            </div>
          )}
        </div>

        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
        >
          <input
            type="text"
            placeholder="질문 입력 (예: 2번 공정 재작업 원인과 최종 검사 점수는?)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={qaBusy}
          />
          <button type="submit" className="btn btn-primary" disabled={qaBusy || !input.trim()}>
            <Send size={14} /> {qaBusy ? "생성 중..." : "전송"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setQa((s) => updateConv(s, s.active, () => ({ messages: [], interrupted: null })))}
            disabled={qaBusy}
            title="대화 기록 비우기 (답을 기다리는 중에는 못 비움)"
          >
            <Trash2 size={14} />
          </button>
        </form>
        </div>
        </div>
      </section>

      <section className="panel report-card">
        <div className="block-head">
          <h3>
            <FileText size={16} /> 작업 보고서 생성
          </h3>
          {report && (
            <button type="button" className="btn btn-xs btn-accent" onClick={handleDownloadMd}>
              <Download size={12} /> .md 저장
            </button>
          )}
        </div>

        <div className="report-controls">
          {useBackend ? (
            <>
              <input type="date" value={repDay} onChange={(e) => e.target.value && setRepDay(e.target.value)} />
              <select value={repRun} onChange={(e) => setRepRun(e.target.value === "" ? "" : Number(e.target.value))}>
                <option value="">이 날짜 전체 ({repRuns.length}개 작업)</option>
                {repRuns.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    작업 {r.run_id} · {r.cell_id ?? "-"} · {r.result}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <input
              type="text"
              placeholder="중점 확인 항목 (선택: 예 - 스트라이프 코팅 및 재작업)"
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
            />
          )}
          <button type="button" className="btn btn-primary" onClick={() => void handleGenerateReport()} disabled={repBusy}>
            {repBusy ? "보고서 작성 중..." : "보고서 생성"}
          </button>
        </div>

        <div className="report-preview">
          {qa.reportInterrupted && !repBusy && (
            <div className="alert-banner">
              <span>보고서를 쓰는 중에 페이지가 새로 열려서 끊겼어요. '보고서 생성'을 다시 눌러 주세요.</span>
            </div>
          )}
          {report ? (
            <>
              {report.title && <h4 className="report-title">{report.title}</h4>}
              {report.used_llm === false && (
                <div className="alert-banner">
                  <span>AI 모델을 못 불러서 기록만 정리했어요. ({report.llm_error ?? "이유 모름"})</span>
                </div>
              )}
              <pre className="report-md">{report.report}</pre>
              {report.facts && (
                <div className="raw-toggle">
                  <button type="button" className="btn btn-xs btn-ghost" onClick={() => setShowFacts((v) => !v)}>
                    {showFacts ? "근거 숨기기" : `근거로 쓴 기록 보기 (작업 ${(report.run_ids ?? []).join(", ")})`}
                  </button>
                  {showFacts && <pre className="report-facts">{report.facts}</pre>}
                </div>
              )}
              {report.image_ids.length > 0 && (
                <div className="evidence-grid">
                  {report.image_ids.map((id) => (
                    <figure key={id} className="evidence-item">
                      <img src={resolveImageSrc(id)} alt={id} />
                      <figcaption>{id}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="chat-empty">
              {useBackend
                ? "날짜(또는 작업 하나)를 고르고 '보고서 생성'을 누르면 백엔드가 DB 기록으로 Gemini 보고서를 써요. 수십 초 걸릴 수 있어요."
                : "'보고서 생성' 버튼을 누르면 현재 관제·검사 결과 JSON 기반의 마크다운 보고서를 작성합니다."}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
