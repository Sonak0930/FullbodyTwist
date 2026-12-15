// DEMO 모드 QA 답변 · 보고서 · 검사 이미지 (서버 없이 동작)
import type { ProgressData, ResultsData } from "../../telemetry";
import type { ReportResult } from "../domain/types";

export function getDemoImageDataUri(imageId: string): string {
  const safe = imageId.replace(/[<>&"]/g, "");
  const isRework = safe.includes("rework") || safe.includes("b4");
  const accent = isRework ? "#f59e0b" : "#10b981";
  const label = isRework ? "재작업 후 합격 (R = 2.2 mm)" : "CAM-2 / INS 검사 완료";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="200" viewBox="0 0 520 200">
    <rect width="520" height="200" rx="8" fill="#0f172a"/>
    <rect x="14" y="14" width="234" height="172" rx="6" fill="#1e293b" stroke="#334155"/>
    <rect x="272" y="14" width="234" height="172" rx="6" fill="#1e293b" stroke="#334155"/>
    <text x="26" y="34" fill="#cbd5e1" font-size="12" font-family="sans-serif">작업 전 (Before CAM-1/CAM-2)</text>
    <text x="284" y="34" fill="#cbd5e1" font-size="12" font-family="sans-serif">작업 후 검증 (After · INS)</text>
    <line x1="28" y1="100" x2="234" y2="100" stroke="#94a3b8" stroke-width="6" stroke-dasharray="8 4"/>
    <circle cx="98" cy="100" r="22" fill="#b45309" fill-opacity="0.55" stroke="#f59e0b"/>
    <line x1="284" y1="100" x2="492" y2="100" stroke="#64748b" stroke-width="8"/>
    <rect x="284" y="156" width="210" height="22" rx="4" fill="#0f172a"/>
    <text x="292" y="171" fill="${accent}" font-size="11" font-family="sans-serif">${safe} · ${label}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getDemoQaAnswer(
  question: string,
  progress: ProgressData,
  results: ResultsData
): { answer: string; image_ids: string[] } {
  const q = question.trim();
  const env = progress.environment;
  if (/환경|온도|습도|이슬점|게이트|BE|D0/i.test(q)) {
    return {
      answer:
        `현재 **INS-1 온습도 센서 · CAM-4 열화상 카메라** 측정값은 대기 **${env.temperature_c}℃**, 상대습도 **${env.humidity_rh}% RH**, ` +
        `강판 **${env.steel_temp_c}℃**, 이슬점 **${env.dew_point_c}℃**입니다.\n\n` +
        `- **BE(블라스팅 환경)** 및 **D0(도장 환경)** 게이트 기준(\`RH ≤ 85%\`, \`강판 ≥ 이슬점 + 3℃\`): **${env.gate_ok ? "허용 (Pass)" : "대기 (Hold)"}**`,
      image_ids: [],
    };
  }
  if (/불합격|재작업|실패|오류|이력|E4|E5|라운딩|B4/i.test(q)) {
    const reworks = results.inspections.filter((i) => i.rework_count > 0 || !i.passed);
    if (!reworks.length) {
      return { answer: "조회된 검사 기록 중 불합격 또는 재작업(E5) 이력이 없습니다.", image_ids: [] };
    }
    const lines = reworks.map(
      (i) => `- **${i.process}**: ${i.score}% (기준 ${i.threshold}%, 재작업 ${i.rework_count}회, 최종 ${i.passed ? "합격" : "진행/미달"})`
    );
    return {
      answer: `조회된 재작업(E5) 및 기준 확인 항목입니다:\n\n${lines.join("\n")}`,
      image_ids: reworks.map((i) => i.image_id).filter(Boolean),
    };
  }
  const doneCount = progress.processes.filter((p) => p.progress >= 100).length;
  const lastImg = [...results.inspections].reverse().find((i) => i.image_id)?.image_id;
  return {
    answer:
      `흐름도 기준 **4대 공정 · 15개 노드 (B1~E4·E5)** 전체 진행률은 **${progress.overall_progress.toFixed(1)}%**, 현재 활성 공정은 **${progress.current_step}** (FSM: \`${progress.fsm_state}\`)입니다.\n\n` +
      `- 완료 노드: ${doneCount} / ${progress.processes.length}개 (BE·B6·Q1·C1·C2·D0 통과)\n` +
      `- 검사 기록: ${results.inspections.length}건 · 예정 검사: E1(표면) → E2(90/10 · NDFT 320 μm) → E3(결함) → E4·E5(품질 판정)`,
    image_ids: lastImg ? [lastImg] : [],
  };
}

export function getDemoReport(progress: ProgressData, results: ResultsData, focus = ""): ReportResult {
  const env = progress.environment;
  const rows = results.inspections
    .map(
      (i) =>
        `| ${i.no} | ${i.process} | ${i.score.toFixed(1)}% | ${i.threshold.toFixed(1)}% | ${i.passed ? "합격" : "미달"} | ${i.rework_count}회 |`
    )
    .join("\n");
  const focusNote = focus.trim() ? `\n> **중점 확인 항목**: ${focus.trim()}\n` : "";
  return {
    report:
      `# 선박 보호도장 Physical AI 공정 관제 보고서 (흐름도 15단계)\n\n` +
      `- **생성 시각**: ${new Date().toLocaleString("ko-KR")}\n` +
      `- **전체 진행률**: ${progress.overall_progress.toFixed(1)}% (4대 공정 · 15개 노드 B1~E4·E5)\n` +
      `- **활성 공정 / FSM**: ${progress.current_step} / \`${progress.fsm_state}\`\n` +
      `${focusNote}\n` +
      `## 1. 환경 게이트 조건 (BE · D0 / INS-1 · CAM-4)\n` +
      `- 대기 ${env.temperature_c}℃ · 상대습도 ${env.humidity_rh}% RH (≤ 85%) · 강판 ${env.steel_temp_c}℃ · 이슬점 ${env.dew_point_c}℃ (강판 ≥ 이슬점 + 3℃)\n` +
      `- 판정: **${env.gate_ok ? "작업 허용 (Pass)" : "작업 대기 (Hold)"}**\n\n` +
      `## 2. 공정별 검사·계측 결과 (CAM-1~4 · INS-1~5)\n` +
      `| No | 공정·노드 | 점수 | 기준 | 판정 | 재작업 |\n|---:|---|---:|---:|:---:|---:|\n${rows}\n\n` +
      `## 3. 종합 소견\nB4 모서리 라운딩에서 3회 연삭(R = 2.2 mm ≥ 2 mm) 검증을 완료했고, B6·Q1(Sa 2.5, 조도 52 μm)·C1(분진 등급 1)·C2(NaCl 18 mg/m², UV 유분 0건)를 거쳐 D1 층별 도장을 수행 중입니다. 후속 E1~E4·E5에서 INS-5 90/10(NDFT 320 μm) 및 비스듬 조명 결함 판별을 진행합니다.`,
    image_ids: results.inspections.map((i) => i.image_id).filter(Boolean).slice(0, 2),
    generated_at: new Date().toLocaleString("ko-KR"),
  };
}
