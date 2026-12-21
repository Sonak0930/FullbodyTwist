/**
 * 비상 정지를 팔까지 보내고, 팔 쪽에서 난 비상 정지(F4 등)를 화면이 알아채게 한다.
 *
 * 보내기 (대시보드 E-STOP · ESC): 두 길로 같은 event_id 를 보낸다. 둘 중 하나만 닿아도 팔이 멈춘다.
 *   1) 로봇 연결 서버 직접   POST /api/robot/estop        (vite 프록시 → 8770)
 *   2) 백엔드               POST {fastapi}/estop          (백엔드가 8770 으로 넘기고 DB 에 남김. LIVE 일 때만)
 *   로봇 서버(robot_link.py)는 event_id 가 같으면 한 번만 기록한다.
 *
 * 받기: GET /api/robot/estop_log 를 짧게 폴링해서 대시보드가 보내지 않은 비상 정지(F4, 시뮬레이터 버튼)를 찾는다.
 */
import { FastAPIClient } from "./apiClient";

export interface RobotEstopEvent {
  seq: number;
  id: string;
  t: string;
  active: boolean;
  source: string;
  who: string | null;
  msg: string;
}

export interface RobotEstopLog {
  ok: boolean;
  estop: boolean;
  estop_msg: string;
  seq: number;
  events: RobotEstopEvent[];
}

export function newEventId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID().replace(/-/g, "");
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

async function postJson(url: string, body: unknown, timeoutMs = 4000): Promise<Record<string, unknown> | null> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    return (await r.json().catch(() => ({}))) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface EstopSendResult {
  /** 로봇 서버(8770)가 받았는지: 직접 또는 백엔드를 거쳐 */
  robot: boolean;
  /** 로봇 서버가 한 일 (토크 끔 / 프로그램에 정지 신호) */
  done: string[];
  /** 백엔드 기록 결과: null = 백엔드에 안 보냄(DEMO), false = 실패 */
  logged: boolean | null;
}

/** 대시보드 비상 정지(active=true) 또는 해제(false). 팔이 어떤 상태든 항상 로봇 서버까지 보낸다 (R13). */
export async function sendEstop(active: boolean, opts: { fastapiUrl?: string | null; eventId?: string } = {}): Promise<EstopSendResult> {
  const id = opts.eventId ?? newEventId();
  const direct = postJson(active ? "/api/robot/estop" : "/api/robot/estop_clear", { id, source: "dashboard" });
  const viaBackend = opts.fastapiUrl
    ? new FastAPIClient(opts.fastapiUrl).postEmergencyStop(active, id)
    : Promise.resolve(null);
  const [d, b] = await Promise.all([direct, viaBackend]);
  const done = (Array.isArray(d?.done) ? (d?.done as string[]) : []).concat(
    !d && b && b.robot && Array.isArray((b.robot as Record<string, unknown>).done) ? ((b.robot as Record<string, unknown>).done as string[]) : []
  );
  return { robot: Boolean(d) || Boolean(b?.robot_delivered), done, logged: opts.fastapiUrl ? Boolean(b) : null };
}

export async function fetchEstopLog(): Promise<RobotEstopLog | null> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), 5000); // 3D 화면이 무거우면 응답 처리가 늦어질 수 있어 넉넉히
  try {
    const r = await fetch("/api/robot/estop_log", { signal: ctl.signal, cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as RobotEstopLog;
    return d && Array.isArray(d.events) ? d : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** 비상 정지 기록 한 줄을 화면 문구로 */
export function describeEvent(e: RobotEstopEvent): string {
  const who = e.who ? ` · ${e.who}` : "";
  return `${e.msg || e.source}${who}`;
}
