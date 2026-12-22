/**
 * 사이드바 '상태' 칸의 FSM · 환경 값.
 *  - DEMO: 녹화 시나리오의 지금 시점 (환경은 DEMO 데이터)
 *  - LIVE: 백엔드 GET /status = 슈퍼바이저·장치가 보낸 마지막 값 (/progress 에는 FSM·환경이 없다)
 */
import { useEffect, useState } from "react";
import { BackendClient } from "../features/telemetry";
import { scenarioFsm } from "../features/telemetry/api/demoScenario";

export interface MachineStatus {
  fsm: string;
  env: { ok: boolean | null; humidity: number | null; temp: number | null };
}

interface StatusBody {
  run: { result: string } | null;
  current_step: { node: string } | null;
  env: { temp_c: number; humidity: number; ok: number | boolean } | null;
}

const NO_ENV = { ok: null, humidity: null, temp: null };
const POLL_MS = 1000;

function fromStatus(s: StatusBody): MachineStatus {
  const node = s.current_step?.node;
  const fsm = !s.run
    ? "Idle"
    : s.run.result === "확인대기" || s.run.result === "환경대기"
      ? s.run.result
      : node === "작업"
        ? "Execution"
        : node === "검사"
          ? "Inspection"
          : (node ?? s.run.result);
  return { fsm, env: s.env ? { ok: Boolean(s.env.ok), humidity: s.env.humidity, temp: s.env.temp_c } : NO_ENV };
}

export function useMachineStatus(demo: boolean, baseUrl: string, demoEnv: MachineStatus["env"]): MachineStatus {
  const [live, setLive] = useState<MachineStatus>({ fsm: "Idle", env: NO_ENV });
  const [demoFsm, setDemoFsm] = useState(scenarioFsm);

  useEffect(() => {
    let alive = true;
    const client = new BackendClient(baseUrl);
    const pull = () => {
      if (demo) return setDemoFsm(scenarioFsm());
      void client
        .get<StatusBody>("/status")
        .then((s) => alive && setLive(fromStatus(s)))
        .catch(() => alive && setLive({ fsm: "연결 끊김", env: NO_ENV }));
    };
    pull();
    const id = window.setInterval(pull, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [demo, baseUrl]);

  return demo ? { fsm: demoFsm, env: demoEnv } : live;
}
