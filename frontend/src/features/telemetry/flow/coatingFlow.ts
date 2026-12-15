/**
 * 보호도장 작업 흐름도 (Mermaid) + 백엔드 상태 → 흐름도 칸 매핑.
 *
 * 흐름도 코드 원본: 팀 '보호도장 작업 흐름도' Mermaid 에디터 (보호도장_작업흐름.mmd).
 * 원본을 고치면 아래 FLOW_MMD 도 같이 바꾼다. 칸 이름(B1, B1a …)이 바뀌면 STAGE_FLOW 도 고친다.
 */
import type { BStatus } from "../api/backendClient";

export const FLOW_MMD = `%%{init: {"layout": "elk", "elk": {"nodePlacementStrategy": "LINEAR_SEGMENTS"}, "flowchart": {"curve": "linear", "nodeSpacing": 40, "rankSpacing": 45, "wrappingWidth": 400}}}%%
flowchart TD
    S([작업 시작]) --> A["환경 인식 및 작업량 산출<br/>YOLO · OpenCV"]
    A --> B1

    subgraph P1["① 표면처리 · Surface Preparation"]
        B1{"슬래그 존재?"}
        B1 -->|Yes| B1a["슬래그 치핑 및 박리<br/>도구: 치핑 해머 · 니들 스케일러<br/>경로: 면형 반복 작업"]
        B1a -.->|재인식 및 검사| B1
        B1 -->|No| B2{"스패터 존재?"}
        B2 -->|Yes| B2a["스패터 긁기 및 국소 연삭<br/>도구: 스크레이퍼 · 그라인더<br/>경로: 점형 국소 작업"]
        B2a -.->|재인식 및 검사| B2
        B2 -->|No| B3{"비드 정리 필요?"}
        B3 -->|Yes| B3a["용접 비드 돌출부 연삭<br/>도구: 디스크 그라인더<br/>경로: 선형 추종 작업"]
        B3a -.->|재인식 및 검사| B3
        B3 -->|No| B4{"날카로운 모서리 존재?"}
        B4 -->|Yes| B4a["모서리 라운딩<br/>기준: R ≥ 2 mm 또는 3회 연삭<br/>도구: 그라인더 · 에지 툴<br/>경로: 선형 추종 작업"]
        B4a -.->|재인식 및 검사| B4
        B4 -->|No| B5{"숍 프라이머 손상 · 녹 존재?"}
        B5 -->|Yes| B5a["손상 프라이머 및 녹 국부 전처리<br/>용접 열영향부 · 번스루 → 파워 브러시 (선형 추종)<br/>평판부 고착 녹 → 디스크 샌더 (면형 반복)"]
        B5a -.->|재인식 및 검사| B5
        B5 -->|No| BE{"블라스팅 환경 조건 충족?<br/>RH ≤ 85% · 강판 ≥ 이슬점 + 3℃"}
        BE -->|No| BEa["작업 대기 · 제습 / 가열"]
        BEa -.-> BE
        BE -->|Yes| B6["블라스팅 · 조도 형성<br/>도구: 블라스팅 노즐<br/>경로: 면형 래스터 작업"]
        B6 --> Q1{"검사: 청정도 · 조도 충족?<br/>Sa 2.5 · 조도 30–75 μm"}
        Q1 -.->|No · 재블라스팅| B6
    end

    Q1 -->|Yes| C1

    subgraph P2["② 청소 · Cleaning"]
        C1{"연마재 · 분진 잔류?<br/>기준: 분진 등급 ≤ 1"}
        C1 -->|Yes| C1a["연마재 및 분진 제거<br/>도구: 진공 흡입 노즐 · 에어 블로<br/>경로: 상부→하부 면형 작업"]
        C1a -.->|재인식 및 검사| C1
        C1 -->|No| C2{"유분 · 염분 오염 존재?<br/>기준: NaCl ≤ 50 mg/m² · 유분 없음"}
        C2 -->|Yes| C2a["표면 오염물 제거<br/>유분: 용제 와이핑 / 염분: 담수(고압) 세척<br/>진공 재흡입 · 경로: 오염 영역 국소 작업"]
        C2a -.->|재인식 및 검사| C2
    end

    C2 -->|No| D0

    subgraph P3["③ 도장 · Coating Application"]
        D0{"도장 환경 조건 충족?<br/>RH ≤ 85% · 강판 ≥ 이슬점 + 3℃"}
        D0 -->|No| D0a["작업 대기 · 제습 / 가열"]
        D0a -.-> D0
        D0 -->|Yes| D1{"남은 도장 층 있음?<br/>최소 스트라이프 2회 · 스프레이 2회"}
        D1 -->|Yes| D1a["층별 도장 · 스트라이프 코팅 → 스프레이 도장<br/>스트라이프: 모서리 · 용접부 · 스캘럽 · 슬롯 (붓 · 롤러, 선형 추종)<br/>스프레이: 프라이머 및 일반 도장 (에어리스 스프레이 · 롤러, 면형 래스터)"]
        D1a -.->|경화 후 다음 층| D1
    end

    D1 -->|No| E1

    subgraph P4["④ 검사 및 후속 조치 · Inspection & Follow-up"]
        E1["표면 상태 확인<br/>외관 · 미도장부 · 오염"]
        E1 --> E2["도막 두께 측정<br/>DFT · 90/10 규칙"]
        E2 --> E3["도장 결함 판별<br/>핀홀 · 흘러내림 · 들뜸 · 과도막"]
        E3 --> E4{"품질 판정 합격?"}
        E4 -->|No| E5["미달 영역 재작업<br/>국소 연마 → 터치업 도장<br/>경로: 점형 · 면형 국소 작업"]
        E5 -.->|재검사| E4
    end

    E4 -->|Yes| M([작업 완료])

    classDef process fill:#eaf2fa,stroke:#7599bd,color:#173b67
    classDef decision fill:#ffffff,stroke:#7599bd,color:#173b67
    classDef inspection fill:#eaf4f3,stroke:#75a6a0,color:#285f59
    classDef gate fill:#f4faf9,stroke:#75a6a0,color:#285f59
    classDef wait fill:#fdf6e9,stroke:#c9a86a,color:#6b4f1d
    classDef finish fill:#e8f3e9,stroke:#83ac89,color:#315c36

    class A,B1a,B2a,B3a,B4a,B5a,B6,C1a,C2a,D1a,E5 process
    class B1,B2,B3,B4,B5,C1,C2,D1 decision
    class E1,E2,E3 inspection
    class Q1,BE,D0,E4 gate
    class D0a,BEa wait
    class S,M finish

    style P1 fill:#f7f9fc,stroke:#b9cbe0,stroke-dasharray:4 3,color:#173b67
    style P2 fill:#f7f9fc,stroke:#b9cbe0,stroke-dasharray:4 3,color:#173b67
    style P3 fill:#f7f9fc,stroke:#b9cbe0,stroke-dasharray:4 3,color:#173b67
    style P4 fill:#f7f9fc,stroke:#b9cbe0,stroke-dasharray:4 3,color:#173b67
`;

/** 백엔드 단계(stage) → 흐름도 칸. judge = 판단, work = 작업, env/wait = 환경 확인/대기, inspect = 검사 칸 */
interface StageNodes {
  judge: string;
  work: string;
  env?: string;
  wait?: string;
  inspect?: string;
}

export const STAGE_FLOW: Record<string, StageNodes> = {
  B1_slag: { judge: "B1", work: "B1a" },
  B2_spatter: { judge: "B2", work: "B2a" },
  B3_bead: { judge: "B3", work: "B3a" },
  B4_edge: { judge: "B4", work: "B4a" },
  B5_primer_rust: { judge: "B5", work: "B5a" },
  BE_blast_env: { judge: "BE", env: "BE", wait: "BEa", work: "BE" },
  B6_blast: { judge: "B6", work: "B6", inspect: "Q1" },
  Q1_blast_check: { judge: "Q1", work: "B6", inspect: "Q1" },
  C1_dust: { judge: "C1", work: "C1a" },
  C2_oil_salt: { judge: "C2", work: "C2a" },
  D0_paint_env: { judge: "D0", env: "D0", wait: "D0a", work: "D0" },
  D1_coat: { judge: "D1", work: "D1a" },
  E1_surface: { judge: "E1", work: "E1" },
  E2_dft: { judge: "E2", work: "E2" },
  E3_defect: { judge: "E3", work: "E3" },
  E4_judge: { judge: "E4", work: "E5" },
};
const STAGE_ORDER = Object.keys(STAGE_FLOW);

/** 지금 칸이 어떤 상태인지 (색과 글자로 같이 표시) */
export type FlowKind = "start" | "scan" | "judge" | "env" | "wait" | "work" | "inspect" | "review" | "end";

export interface FlowState {
  current: string | null; // 지금 불 들어올 칸
  kind: FlowKind | null;
  done: string[]; // 이미 지난 칸
  stage: string | null;
  attempt: number | null;
  reason: string | null;
  t: string | null;
}

const NODE_KIND: Record<string, FlowKind> = {
  칸확인: "start",
  검출: "scan",
  작업판단: "judge",
  환경검사: "env",
  작업: "work",
  검사: "inspect",
  관리자확인: "review",
  종료: "end",
};

/** /status 응답 → 흐름도 상태. 백엔드 판단 기록(steps)의 마지막 줄(current_step)로 지금 칸을 정한다. */
export function flowStateOf(st: BStatus | null): FlowState {
  const empty: FlowState = { current: null, kind: null, done: [], stage: null, attempt: null, reason: null, t: null };
  const step = st?.current_step;
  if (!st || !step) return empty;

  const kind = NODE_KIND[step.node] ?? null;
  const nodes = step.stage ? STAGE_FLOW[step.stage] : undefined;
  let current: string | null = null;
  switch (kind) {
    case "start":
      current = "S";
      break;
    case "scan":
      current = "A";
      break;
    case "judge":
      current = nodes ? nodes.env ?? nodes.judge : null;
      break;
    case "env":
      // 흐름도에 환경 칸이 있는 단계(블라스팅·도장)만 그 칸. 나머지는 판단 칸에 그대로
      current = nodes ? (step.decision === "아니오" && nodes.wait ? nodes.wait : nodes.env ?? nodes.judge) : null;
      break;
    case "work":
      current = nodes?.work ?? null;
      break;
    case "inspect":
      // 재인식 및 검사는 판단 칸으로 돌아가는 점선. 블라스팅만 따로 검사 칸(Q1)이 있음
      current = nodes ? nodes.inspect ?? nodes.judge : null;
      break;
    case "review":
      current = nodes ? nodes.judge : null;
      break;
    case "end":
      current = "M";
      break;
  }
  const finalKind: FlowKind | null = st.waiting_reviews > 0 && kind !== "end" ? "review" : kind;

  // 지난 칸: 시작·환경인식 + 지금 단계보다 앞 단계 (실제로 작업한 단계면 작업 칸도)
  const done = new Set<string>();
  if (kind && kind !== "start") done.add("S");
  if (kind && kind !== "start" && kind !== "scan") done.add("A");
  const worked = new Set((st.progress?.stages ?? []).filter((s) => s.attempts > 0).map((s) => s.stage));
  const curIdx = step.stage ? STAGE_ORDER.indexOf(step.stage) : kind === "end" ? STAGE_ORDER.length : -1;
  STAGE_ORDER.forEach((sg, i) => {
    if (i >= curIdx) return;
    const n = STAGE_FLOW[sg];
    done.add(n.judge);
    if (n.env) done.add(n.env);
    if (worked.has(sg)) {
      done.add(n.work);
      if (n.inspect) done.add(n.inspect);
    }
  });
  // 같은 단계 안에서 판단은 이미 지남 (작업·검사 중일 때)
  if (nodes && (kind === "work" || kind === "inspect") && current !== nodes.judge) {
    done.add(nodes.env ?? nodes.judge);
    if (nodes.env && kind === "work") done.add(nodes.judge);
  }
  if (current) done.delete(current);

  return { current, kind: finalKind, done: [...done], stage: step.stage, attempt: step.attempt, reason: step.reason, t: step.t };
}

export const KIND_LABEL: Record<FlowKind, string> = {
  start: "작업 시작",
  scan: "환경 인식 · 결함 검출",
  judge: "판단",
  env: "환경 조건 확인",
  wait: "환경 대기",
  work: "작업 중",
  inspect: "재인식 · 검사",
  review: "관리자 확인 대기",
  end: "작업 끝",
};
