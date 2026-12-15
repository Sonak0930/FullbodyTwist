/**
 * 칸 작업 화면의 가운데: 공정 묶음(① 표면처리 ② 청소 ③ 도장 ④ 검사)을 한 번에 하나씩 세로 카드로 보여 준다.
 * - 카드 1장 = 단계 1개. 이름 · 재작업 배지(↻ N회) · 상태 아이콘 · ›. 카드 사이는 ↓ 로 이어진다.
 * - 결함이 없어 건너뛴 단계(작업 0회, 지나간 단계)는 흐리게 "해당 없음".
 * - 머메이드 흐름도는 CellDetailView 의 "전체 흐름" 버튼으로 따로 연다.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, Check, ChevronLeft, ChevronRight, CircleDashed, Loader2, Minus, X } from "lucide-react";
import type { CellAttemptData, StageRec } from "../cellAttemptTypes";
import "../stageCardList.css";

const GROUPS = ["① 표면처리", "② 청소", "③ 도장", "④ 검사"];
const GROUP_TITLE: Record<string, string> = { "① 표면처리": "표면처리", "② 청소": "청소", "③ 도장": "도장", "④ 검사": "검사" };

type Look = "done" | "active" | "problem" | "handoff" | "skip" | "wait";

function lookOf(st: StageRec, laterStarted: boolean): Look {
  if (st.handoff?.status === "requested") return "handoff";
  if (st.state === "active") return "active";
  if (st.state === "problem") return "problem";
  if (st.state === "done" || st.state === "repeat") return "done";
  // 아직 아무 기록이 없는데 뒤 단계가 이미 시작됨 = 결함 없어 건너뜀
  return laterStarted ? "skip" : "wait";
}

const LOOK_LABEL: Record<Look, string> = {
  done: "완료", active: "진행 중", problem: "불합격", handoff: "관리자 확인", skip: "해당 없음", wait: "대기",
};

function Icon({ look }: { look: Look }) {
  const p = { size: 18, strokeWidth: 2.6 };
  switch (look) {
    case "done": return <Check {...p} />;
    case "active": return <Loader2 {...p} className="scl-spin" />;
    case "problem": return <X {...p} />;
    case "handoff": return <AlertTriangle {...p} />;
    case "skip": return <Minus {...p} />;
    default: return <CircleDashed {...p} />;
  }
}

export function StageCardList({
  data,
  selectedStage,
  onPickStage,
  showGroup,
}: {
  data: CellAttemptData;
  selectedStage: string | null;
  onPickStage: (stage: string | null) => void;
  /** 밖(단계 줄)에서 묶음을 누르면 그 묶음으로 넘긴다. name = "표면처리" 등, n = 누를 때마다 바뀌는 값 */
  showGroup?: { name: string; n: number } | null;
}): JSX.Element {
  const looks = useMemo(() => {
    const lastStarted = data.stages.reduce((m, s, i) => (s.attempts.length > 0 || s.state !== "pending" ? i : m), -1);
    return new Map(data.stages.map((s, i) => [s.stage, lookOf(s, i < lastStarted)] as const));
  }, [data.stages]);

  const groups = GROUPS.filter((g) => data.stages.some((s) => s.group === g));
  // 처음 보일 묶음: 선택된 단계 → 진행 중 → 처음
  const initial = useMemo(() => {
    const sel = data.stages.find((s) => s.stage === selectedStage);
    const act = data.stages.find((s) => s.state === "active");
    return (sel ?? act ?? data.stages[0])?.group ?? groups[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [group, setGroup] = useState(initial);
  // 다른 묶음의 단계가 밖에서 골라지면 그 묶음으로 넘어간다
  useEffect(() => {
    const sel = data.stages.find((s) => s.stage === selectedStage);
    if (sel) setGroup(sel.group);
  }, [selectedStage, data.stages]);

  useEffect(() => {
    if (!showGroup) return;
    const g = GROUPS.find((x) => (GROUP_TITLE[x] ?? x) === showGroup.name);
    if (g) setGroup(g);
  }, [showGroup]);

  const gi = Math.max(0, groups.indexOf(group));
  const stages = data.stages.filter((s) => s.group === group);
  const go = (d: number) => setGroup(groups[(gi + d + groups.length) % groups.length]);

  return (
    <div className="scl">
      <div className="scl-nav">
        <button type="button" onClick={() => go(-1)} aria-label="이전 공정 묶음"><ChevronLeft size={20} /></button>
        <h2>{GROUP_TITLE[group] ?? group}</h2>
        <button type="button" onClick={() => go(1)} aria-label="다음 공정 묶음"><ChevronRight size={20} /></button>
      </div>
      <div className="scl-tabs" role="tablist">
        {groups.map((g) => (
          <button key={g} type="button" role="tab" aria-selected={g === group} className={g === group ? "on" : ""} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <ol className="scl-list">
        {stages.map((s, i) => {
          const look = looks.get(s.stage) ?? "wait";
          const reworks = Math.max(0, s.attempts.length - 1);
          return (
            <li key={s.stage}>
              <button
                type="button"
                className={`scl-card ${look} ${selectedStage === s.stage ? "sel" : ""}`}
                onClick={() => onPickStage(selectedStage === s.stage ? null : s.stage)}
              >
                <span className="scl-name">{s.name}</span>
                {reworks > 0 && <span className="scl-rework" title={`재작업 ${reworks}번`}>↻ {s.attempts.length}회</span>}
                <span className="scl-state">{LOOK_LABEL[look]}</span>
                <span className={`scl-ico ${look}`}><Icon look={look} /></span>
                <ChevronRight size={18} className="scl-go" />
              </button>
              {i < stages.length - 1 && <ArrowDown size={16} className="scl-arrow" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
