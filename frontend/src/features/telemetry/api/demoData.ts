// DEMO 모드용 가짜 텔레메트리 (2초마다 tick 이 1씩 올라간다).
// 공정 목록은 앱 공용 PROCESS_SPECS(흐름도 15개 노드)를 그대로 쓴다.
import { PROCESS_SPECS } from "../../../api/mockData";
import type { ProgressData, ResultsData } from "../types";

export function getDemoProgress(tick: number): ProgressData {
  const step11Pct = Math.min(98, 62 + ((tick * 3) % 34));
  const rh = Math.round((54.0 + 1.6 * Math.sin(tick * 0.25)) * 10) / 10;
  const temp = Math.round((21.4 + 0.3 * Math.cos(tick * 0.2)) * 10) / 10;
  const dew = 11.6;
  const steel = Math.round((temp + 1.4) * 10) / 10;

  const processes = PROCESS_SPECS.map((s) => {
    const progress = s.no <= 10 ? 100 : s.no === 11 ? step11Pct : 0;
    const status = s.no <= 10 ? "완료" : s.no === 11 ? "진행 중" : "대기";
    return {
      no: s.no,
      name: `${s.node} ${s.name}`,
      progress,
      status,
      target_criteria: s.criteria,
    };
  });
  const overall = Math.round((processes.reduce((a, b) => a + b.progress, 0) / processes.length) * 10) / 10;

  return {
    overall_progress: overall,
    current_step: "11. D1 층별 도장 (T7 스트라이프 롤러 → T8 에어리스 스프레이)",
    fsm_state: step11Pct < 92 ? "Execution" : "Inspection",
    environment: {
      temperature_c: temp,
      humidity_rh: rh,
      steel_temp_c: steel,
      dew_point_c: dew,
      gate_ok: rh <= 85 && steel >= dew + 3,
    },
    processes,
    raw: { demo_mode: true, tick, flowchart_nodes: 15 },
  };
}

export function getDemoResults(tick: number): ResultsData {
  const d1Score = Math.round((89.4 + (tick % 6) * 0.8) * 10) / 10;
  return {
    inspections: [
      { no: 1, process: "B1 슬래그 치핑·박리", score: 98.4, threshold: 95, passed: true, rework_count: 0, image_id: "img_b1_slag", timestamp: "14:01:22" },
      { no: 2, process: "B2 스패터 긁기·국소 연삭", score: 97.6, threshold: 95, passed: true, rework_count: 0, image_id: "img_b2_spatter", timestamp: "14:03:40" },
      { no: 3, process: "B3 비드 덧살 연삭", score: 96.8, threshold: 95, passed: true, rework_count: 0, image_id: "img_b3_bead", timestamp: "14:06:15" },
      { no: 4, process: "B4 모서리 라운딩 (R ≥ 2 mm)", score: 97.2, threshold: 95, passed: true, rework_count: 1, image_id: "img_b4_edge_rework", timestamp: "14:09:48" },
      { no: 5, process: "B5 프라이머 손상·녹 국부 전처리", score: 96.5, threshold: 95, passed: true, rework_count: 0, image_id: "img_b5_rust", timestamp: "14:12:30" },
      { no: 6, process: "BE 블라스팅 환경 확인 (INS-1, CAM-4)", score: 100.0, threshold: 95, passed: true, rework_count: 0, image_id: "img_be_env", timestamp: "14:13:05" },
      { no: 7, process: "B6·Q1 블라스팅 · Sa 2.5 · 조도 52 μm", score: 97.9, threshold: 95, passed: true, rework_count: 0, image_id: "img_b6_q1_blast", timestamp: "14:18:42" },
      { no: 8, process: "C1 연마재·분진 제거 (등급 ≤ 1)", score: 98.1, threshold: 95, passed: true, rework_count: 0, image_id: "img_c1_vacuum", timestamp: "14:21:10" },
      { no: 9, process: "C2 유분·염분 제거 (NaCl ≤ 50 mg/m²)", score: 97.4, threshold: 95, passed: true, rework_count: 0, image_id: "img_c2_oil_salt", timestamp: "14:24:05" },
      { no: 10, process: "D0 도장 환경 확인 (INS-1, CAM-4)", score: 100.0, threshold: 95, passed: true, rework_count: 0, image_id: "img_d0_env", timestamp: "14:24:40" },
      { no: 11, process: "D1 층별 도장 (스트라이프 → 스프레이)", score: d1Score, threshold: 90, passed: d1Score >= 90, rework_count: 0, image_id: "img_d1_coat", timestamp: "14:29:15" },
    ],
    logs: [
      { timestamp: "14:01:22", level: "INFO", process: "B1 슬래그 치핑·박리", fsm_state: "Completed", message: "T2 니들 스케일러 면형 반복 작업 완료 · CAM-1/CAM-2 재인식 미검출" },
      { timestamp: "14:03:40", level: "INFO", process: "B2 스패터 긁기·국소 연삭", fsm_state: "Completed", message: "T3 그라인더 점형 국소 연삭 완료 · CAM-2 스패터 잔존 0건" },
      { timestamp: "14:06:15", level: "INFO", process: "B3 비드 덧살 연삭", fsm_state: "Completed", message: "T3 그라인더 선형 추종 완료 · CAM-3 덧살 높이 허용 범위 내" },
      { timestamp: "14:08:10", level: "WARNING", process: "B4 모서리 라운딩", fsm_state: "Rework", message: "CAM-3 단면 스캔 R=1.7 mm (< 2.0 mm) — T3 그라인더 3차 추가 연삭 진입" },
      { timestamp: "14:09:48", level: "INFO", process: "B4 모서리 라운딩", fsm_state: "Completed", message: "3회 연삭 후 CAM-3 검증 통과 (R = 2.2 mm ≥ 2 mm)" },
      { timestamp: "14:12:30", level: "INFO", process: "B5 프라이머 손상·녹", fsm_state: "Completed", message: "T4 와이어 브러시 선형/면형 전처리 완료 · CAM-2 재인식 미검출" },
      { timestamp: "14:13:05", level: "INFO", process: "BE 블라스팅 환경 확인", fsm_state: "Completed", message: "INS-1 · CAM-4 게이트 통과 (RH 54.0% ≤ 85%, 강판 22.8℃ ≥ 이슬점+3℃)" },
      { timestamp: "14:18:42", level: "INFO", process: "B6·Q1 블라스팅→검사", fsm_state: "Completed", message: "T5 블라스팅 완료 · CAM-2(표준 조명) Sa 2.5, INS-2 조도 52 μm (30–75 μm)" },
      { timestamp: "14:21:10", level: "INFO", process: "C1 연마재·분진 제거", fsm_state: "Completed", message: "T6 진공·에어 노즐 상부→하부 청소 · INS-3 분진량 등급 1 (≤ 1)" },
      { timestamp: "14:24:05", level: "INFO", process: "C2 유분·염분 제거", fsm_state: "Completed", message: "오염 영역 국소 세정 · CAM-2(UV) 유분 0건, INS-4 NaCl 18 mg/m² (≤ 50)" },
      { timestamp: "14:24:40", level: "INFO", process: "D0 도장 환경 확인", fsm_state: "Completed", message: "INS-1 · CAM-4 도장 환경 게이트 통과 (이슬점 차 +11.2℃)" },
      { timestamp: "14:29:15", level: "INFO", process: "D1 층별 도장", fsm_state: "Execution", message: "T7 스트라이프 2회 완료 후 T8 스프레이 면형 래스터 2회 도장 진행 중 (CAM-2 누락 감시)" },
    ],
    raw: { demo_mode: true, tick, phase: "③ 도장", active_node: "D1" },
  };
}
