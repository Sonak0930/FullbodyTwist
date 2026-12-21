/**
 * 알림함 "질문하기": 확인 요청 하나마다 따로 대화(thread)를 만들어 질문·답을 쌓는다.
 * QA 리포트 탭 왼쪽 목록에 "확인 요청 N번 · …" 으로 나타난다.
 */
import { FastAPIClient } from "../../../shared/infrastructure/apiClient";
import type { QAMessage } from "../domain/types";
import { ensureThread, getQa, getConv, setQa, updateConv } from "./qaSession";

export const reviewThreadId = (reviewId: number) => `review-${reviewId}`;

export async function askAboutReview(opts: {
  baseUrl: string;
  reviewId: number;
  title: string; // 대화 제목
  question: string;
}) {
  const id = reviewThreadId(opts.reviewId);
  const q = opts.question.trim();
  if (!q) return;
  ensureThread(id, opts.title);
  if (getConv(getQa(), id).pending !== null) return; // 답을 기다리는 중
  const before = getConv(getQa(), id).messages;
  setQa((s) => updateConv(s, id, (c) => ({ messages: [...c.messages, { role: "user", content: q, image_ids: [] }], pending: q })));
  try {
    const res = await new FastAPIClient(opts.baseUrl).postQa(
      q, // 그 요청의 검사 기록은 백엔드가 review_id 로 찾아 붙인다
      before.filter((m) => m.ok !== false).slice(-6).map(({ role, content }) => ({ role, content })),
      { review_id: opts.reviewId }
    );
    const answer: QAMessage = { role: "assistant", content: res.answer, image_ids: res.image_ids, calls: res.calls, evidence: res.evidence, ok: res.ok };
    setQa((s) =>
      updateConv(s, id, (c) => ({
        messages: [...(res.ok ? c.messages : c.messages.map((m, i) => (i === c.messages.length - 1 ? { ...m, ok: false } : m))), answer],
        pending: null,
      }))
    );
  } catch (e) {
    setQa((s) =>
      updateConv(s, id, (c) => ({
        messages: [...c.messages, { role: "assistant", content: `질문 실패: ${e instanceof Error ? e.message : String(e)}`, image_ids: [], ok: false }],
        pending: null,
      }))
    );
  }
}
