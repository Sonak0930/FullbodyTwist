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

export interface QaSession {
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

const EMPTY: QaSession = { messages: [], pending: null, interrupted: null, report: null, reportPending: false, reportInterrupted: false };

function read(): QaSession {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<QaSession>;
      return {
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
    state = { ...other, pending: state.pending, reportPending: state.reportPending, interrupted: state.interrupted, reportInterrupted: state.reportInterrupted };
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
