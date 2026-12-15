/**
 * QA 대화 세션 저장소 (화면 밖에 둔다).
 * - 질문을 보내고 다른 탭·기능으로 가도, QA 화면이 다시 그려져도 답은 여기로 들어온다.
 * - 대화·보고서는 브라우저(localStorage)에 저장 → 새로고침·창을 닫았다 열어도 남는다. 지우기 버튼으로만 지운다.
 * - 답을 받기 전에 페이지가 새로 열리면 그 요청은 끊기므로, 끊긴 질문을 표시하고 '다시 묻기'를 띄운다.
 */
import { useSyncExternalStore } from "react";
import type { QAMessage, ReportResult } from "../domain/types";

const KEY = "hull_qa_session_v2";
const OLD_CHAT_KEY = "hull_qa_chat_v1"; // 예전 버전(브라우저 탭 동안만 저장)의 대화
const MAX_MESSAGES = 300;

/** 확인 요청 하나에 대한 질문·답 (일반 대화와 따로 쌓인다) */
export interface QaThread {
  id: string; // 예: review-5
  title: string;
  messages: QAMessage[];
  pending: string | null;
  updated: number;
}

/** 대화 하나의 내용 (일반 대화 또는 thread) */
export interface Conv {
  messages: QAMessage[];
  pending: string | null;
  interrupted: string | null;
}

export interface QaSession {
  /** 확인 요청별 대화 목록 */
  threads: QaThread[];
  /** 지금 보는 대화: null 이면 일반 대화, 아니면 thread id */
  active: string | null;
  messages: QAMessage[];
  /** 답을 기다리는 질문 (없으면 null) */
  pending: string | null;
  /** 답을 받기 전에 페이지가 새로 열려 끊긴 질문 */
  interrupted: string | null;
  report: ReportResult | null;
  reportPending: boolean;
  /** 보고서 작성 중에 페이지가 새로 열려 끊김 */
  reportInterrupted: boolean;
}

const EMPTY: QaSession = { threads: [], active: null, messages: [], pending: null, interrupted: null, report: null, reportPending: false, reportInterrupted: false };

function read(): QaSession {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<QaSession>;
      const threads = (Array.isArray(v.threads) ? v.threads : []).map((t) => ({ ...t, pending: null }));
      return {
        threads,
        active: v.active && threads.some((t) => t.id === v.active) ? v.active : null,
        messages: Array.isArray(v.messages) ? v.messages : [],
        // 저장돼 있던 '기다리는 중'은 이전 페이지의 요청이라 이미 끊겼다
        pending: null,
        interrupted: v.pending ?? v.interrupted ?? null,
        report: v.report ?? null,
        reportPending: false,
        reportInterrupted: !!(v.reportPending || v.reportInterrupted),
      };
    }
    const old = window.sessionStorage.getItem(OLD_CHAT_KEY);
    const msgs = old ? (JSON.parse(old) as unknown) : null;
    if (Array.isArray(msgs)) return { ...EMPTY, messages: msgs as QAMessage[] };
  } catch {
    // 저장된 게 깨졌으면 새로 시작
  }
  return { ...EMPTY };
}

let state: QaSession = read();
const listeners = new Set<() => void>();

function write() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 저장 공간이 없으면 이 페이지 안에서만 유지
  }
}

export function getQa(): QaSession {
  return state;
}

export function setQa(fn: (s: QaSession) => Partial<QaSession>) {
  const next = { ...state, ...fn(state) };
  if (next.messages.length > MAX_MESSAGES) next.messages = next.messages.slice(-MAX_MESSAGES);
  state = next;
  write();
  listeners.forEach((l) => l());
}

// 같은 대시보드를 브라우저 창 두 개로 열었을 때: 다른 창에서 바뀐 대화도 반영 (기다리는 중 표시는 이 창 것 유지)
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const other = read();
    state = { ...other, threads: other.threads.map((t) => ({ ...t, pending: state.threads.find((x) => x.id === t.id)?.pending ?? null })), pending: state.pending, reportPending: state.reportPending, interrupted: state.interrupted, reportInterrupted: state.reportInterrupted };
    listeners.forEach((l) => l());
  });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useQaSession(): QaSession {
  return useSyncExternalStore(subscribe, getQa, getQa);
}

// ---------------------------------------------------------------- 대화 여러 개 (일반 + 확인 요청별)

export function getConv(s: QaSession, id: string | null): Conv {
  if (id === null) return { messages: s.messages, pending: s.pending, interrupted: s.interrupted };
  const t = s.threads.find((x) => x.id === id);
  return { messages: t?.messages ?? [], pending: t?.pending ?? null, interrupted: null };
}

/** 대화 하나만 고친다. id 가 null 이면 일반 대화. 없는 thread 면 아무것도 안 바꾼다 */
export function updateConv(s: QaSession, id: string | null, fn: (c: Conv) => Partial<Conv>): Partial<QaSession> {
  if (id === null) return fn(getConv(s, null));
  if (!s.threads.some((t) => t.id === id)) return {};
  return {
    threads: s.threads.map((t) => {
      if (t.id !== id) return t;
      const p = fn({ messages: t.messages, pending: t.pending, interrupted: null });
      const msgs = (p.messages ?? t.messages).slice(-MAX_MESSAGES);
      // 새로 연 대화는 첫 질문으로 이름을 붙인다
      const firstQ = t.title === NEW_TITLE ? msgs.find((m) => m.role === "user")?.content : undefined;
      return {
        ...t,
        title: firstQ ? (firstQ.length > 18 ? `${firstQ.slice(0, 18)}…` : firstQ) : t.title,
        messages: msgs,
        pending: p.pending === undefined ? t.pending : p.pending,
        updated: Date.now(),
      };
    }),
  };
}

/** 확인 요청 대화를 만든다 (이미 있으면 제목만 맞춘다) */
export function ensureThread(id: string, title: string) {
  setQa((s) =>
    s.threads.some((t) => t.id === id)
      ? {}
      : { threads: [{ id, title, messages: [], pending: null, updated: Date.now() }, ...s.threads] }
  );
}

const NEW_TITLE = "새 대화";

/** 궁금한 걸 따로 물어볼 새 대화를 열고 그 대화로 간다 (확인 요청과 상관없는 대화) */
export function newThread(): string {
  const id = `chat-${Date.now()}`;
  setQa((s) => ({ threads: [{ id, title: NEW_TITLE, messages: [], pending: null, updated: Date.now() }, ...s.threads], active: id }));
  return id;
}

export function selectConv(id: string | null) {
  setQa(() => ({ active: id }));
}

export function deleteThread(id: string) {
  setQa((s) => ({ threads: s.threads.filter((t) => t.id !== id), active: s.active === id ? null : s.active }));
}
