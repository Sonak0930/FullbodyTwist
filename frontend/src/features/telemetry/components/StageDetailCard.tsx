/**
 * 선택한 작업(흐름도에서 누른 단계, 안 눌렀으면 지금 단계)의 진행률 + 회차별 결과.
 * 막대 = 처음 결함 중 지금까지 없앤 비율, 세로 선 = 합격선. 불합격이 몇 번 났는지도 보인다.
 */
import { fmtNum, stageName, type BInspection, type BStage } from "../api/backendClient";

interface Props {
  stage: string | null;
  isCurrent: boolean;
  stages: BStage[];
  insp: BInspection[];
  curAttempt: number | null;
  curTool: string | null;
}

export function StageDetailCard({ stage, isCurrent, stages, insp, curAttempt, curTool }: Props) {
  if (!stage) {
    return (
      <div className="panel ctl-sdc">
        <h3>선택한 작업</h3>
        <p className="text-muted">흐름도에서 작업을 누르면 진행률과 실패 횟수가 보여요.</p>
      </div>
    );
  }
  const st = stages.find((x) => x.stage === stage);
  const rows = insp.filter((i) => i.stage === stage).sort((a, b) => a.attempt - b.attempt);
  const fails = rows.filter((r) => !r.passed).length;
  const lastAttempt = rows.length ? rows[rows.length - 1].attempt : 0;
  const working = st?.state === "진행중" && (curAttempt ?? 1) > lastAttempt;
  const ratio = st ? (st.state === "끝남" ? 1 : st.total_sec ? Math.min(1, st.done_sec / st.total_sec) : 0) : 0;
  const tag = st?.state === "끝남" ? "끝남" : st?.state === "진행중" ? "지금 진행 중" : "대기";

  return (
    <div className="panel ctl-sdc">
      <div className="ctl-sdc-head">
        <h3>
          {isCurrent ? "지금 작업" : "선택한 작업"} · {stageName(stage)}
        </h3>
        <span className={`ctl-sdc-tag ${st?.state === "끝남" ? "ok" : st?.state === "진행중" ? "now" : ""}`}>{tag}</span>
      </div>
      <div className="ctl-sdc-meta">
        {fails > 0 ? <b className="bad">불합격 {fails}번</b> : <span>불합격 없음</span>}
        {isCurrent && curTool && <span> · 도구: {curTool}</span>}
        {st?.total_sec ? <span> · 단계 진행 {Math.round(ratio * 100)}%</span> : null}
      </div>
      <div className="ctl-sdc-note">막대 = 처음 결함 중 지금까지 없앤 비율 · <i className="ctl-sdc-mark" /> 합격선</div>

      {rows.length === 0 && !working && <p className="text-muted">아직 검사 기록이 없어요.</p>}
      {rows.map((r) => {
        const removed = r.left_pct != null ? Math.max(0, Math.min(100, 100 - r.left_pct)) : r.left_count === 0 ? 100 : null;
        const need = 100 - (r.pass_percentage ?? 10);
        const gap = removed != null ? Math.max(0, need - removed) : null;
        return (
          <div key={r.insp_id} className={`ctl-sdc-row ${r.passed ? "ok" : "fail"}`}>
            <span className="ctl-sdc-n">{r.attempt}회차</span>
            <div className="ctl-sdc-main">
              <div className="ctl-sdc-line">
                <strong>{removed != null ? `${fmtNum(removed)}% 제거` : "-"}</strong>
                <span>{r.passed ? "합격선 통과" : gap != null ? `합격선 ${fmtNum(need)}%에 ${fmtNum(gap)}%p 모자람` : "불합격"}</span>
                <em>
                  결함 {r.found_count ?? "-"}→{r.left_count ?? "-"}개
                </em>
              </div>
              <div className="ctl-sdc-bar">
                <i style={{ width: `${removed ?? 0}%` }} />
                <b style={{ left: `${need}%` }} />
              </div>
            </div>
            <span className={`ctl-sdc-pill ${r.passed ? "ok" : "fail"}`}>{r.passed ? "합격" : "불합격"}</span>
          </div>
        );
      })}
      {working && (
        <div className="ctl-sdc-row now">
          <span className="ctl-sdc-n">{curAttempt ?? lastAttempt + 1}회차</span>
          <div className="ctl-sdc-main">
            <div className="ctl-sdc-line">
              <strong>작업 중</strong>
              <span>지난 기록 시간 기준 {Math.round(ratio * 100)}%</span>
            </div>
            <div className="ctl-sdc-bar">
              <i style={{ width: `${ratio * 100}%` }} />
            </div>
          </div>
          <span className="ctl-sdc-pill now">진행 중</span>
        </div>
      )}
    </div>
  );
}
