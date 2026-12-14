import { useState } from "react";
import { Download, FileText, MessageSquare, Send, Trash2 } from "lucide-react";
import type {
  DataSourceMode,
  LLMEngineMode,
  ProgressData,
  QAMessage,
  ReportResult,
  ResultsData,
} from "../types";
import { FastAPIClient, OllamaClient } from "../api/client";
import { getDemoImageDataUri, getDemoQaAnswer, getDemoReport } from "../api/mockData";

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
  const [messages, setMessages] = useState<QAMessage[]>(() => {
    if (dataSource !== "demo" || !progress || !results) return [];
    const q = QUICK_PROMPTS[0];
    const res = getDemoQaAnswer(q, progress, results);
    return [
      { role: "user", content: `${q} (데모 예시)`, image_ids: [] },
      { role: "assistant", content: res.answer, image_ids: res.image_ids },
    ];
  });
  const [input, setInput] = useState("");
  const [qaBusy, setQaBusy] = useState(false);

  const [focus, setFocus] = useState("");
  const [report, setReport] = useState<ReportResult | null>(null);
  const [repBusy, setRepBusy] = useState(false);

  const apiClient = new FastAPIClient(fastapiUrl);

  function resolveImageSrc(imageId: string): string {
    if (dataSource === "demo") return getDemoImageDataUri(imageId);
    return apiClient.getImageUrl(imageId);
  }

  async function sendQuestion(text: string) {
    const q = text.trim();
    if (!q || qaBusy) return;
    const nextHistory: QAMessage[] = [...messages, { role: "user", content: q, image_ids: [] }];
    setMessages(nextHistory);
    setInput("");
    setQaBusy(true);

    try {
      let answer = "";
      let image_ids: string[] = [];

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
        const res = await apiClient.postQa(
          q,
          nextHistory.slice(-6).map(({ role, content }) => ({ role, content }))
        );
        answer = res.answer;
        image_ids = res.image_ids;
      }

      setMessages((prev) => [...prev, { role: "assistant", content: answer, image_ids }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `질의 처리 중 오류가 발생했습니다: ${err instanceof Error ? err.message : String(err)}`,
          image_ids: [],
        },
      ]);
    } finally {
      setQaBusy(false);
    }
  }

  async function handleGenerateReport() {
    if (repBusy) return;
    setRepBusy(true);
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
      } else {
        setReport(await apiClient.postReport(focus));
      }
    } catch (err) {
      setReport({
        report: `보고서 생성 오류: ${err instanceof Error ? err.message : String(err)}`,
        image_ids: [],
        generated_at: "-",
      });
    } finally {
      setRepBusy(false);
    }
  }

  function handleDownloadMd() {
    if (!report?.report) return;
    const blob = new Blob([report.report], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `coating_report_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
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
              : "FastAPI · POST /qa"}
          </span>
        </div>

        <div className="quick-chips">
          {QUICK_PROMPTS.map((qp) => (
            <button key={qp} type="button" className="btn btn-xs btn-ghost" onClick={() => void sendQuestion(qp)}>
              {qp}
            </button>
          ))}
        </div>

        <div className="chat-scroll">
          {messages.length === 0 ? (
            <div className="chat-empty">
              공정 진행률, 재작업 이력, 환경 센서 게이트, 검사 이미지 근거에 대해 질문해 보세요.
            </div>
          ) : (
            messages.map((m, idx) => (
              <div key={idx} className={`chat-bubble chat-${m.role}`}>
                <div className="chat-role">{m.role === "user" ? "작업자" : "관제 AI"}</div>
                <div className="chat-body">{m.content}</div>
                {m.image_ids.length > 0 && (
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
            onClick={() => setMessages([])}
            title="대화 기록 비우기"
          >
            <Trash2 size={14} />
          </button>
        </form>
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
          <input
            type="text"
            placeholder="중점 확인 항목 (선택: 예 - 스트라이프 코팅 및 재작업)"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
          />
          <button type="button" className="btn btn-primary" onClick={() => void handleGenerateReport()} disabled={repBusy}>
            {repBusy ? "보고서 작성 중..." : "보고서 생성"}
          </button>
        </div>

        <div className="report-preview">
          {report ? (
            <>
              <pre className="report-md">{report.report}</pre>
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
              &apos;보고서 생성&apos; 버튼을 누르면 현재 관제·검사 결과 JSON 기반의 마크다운 보고서를 작성합니다.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
