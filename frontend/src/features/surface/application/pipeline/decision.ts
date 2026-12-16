// 작업 판단 규칙 (수퍼바이저 nodes/decision/node.py 에 해당): 결함 종류 → 맡길 공구, 공구가 닿으면 떨어지는지, 보호·마스킹 영역.
import { WIPER_TOOL_ID, wipeEfficacy } from "../../../tooling/domain/wiperState";
import type { ActiveDefect } from "./types";

/**
 * 결함 종류별로 실제로 떼어 낼 수 있는 도구 (조선소 표면처리 관행 기준).
 * - 스패터: 니들 스케일러로 치핑(붙은 알갱이를 쳐서 떼어 냄) 또는 그라인더. 융착이라 블라스트로는 안 떨어짐
 * - 슬래그: 니들 치핑. 단단히 붙은 것은 그라인더
 * - 덧살·러그 자국: 그라인더로만 평탄화
 * - 마킹: 그라인더 또는 블라스트
 * - 백청: 와이어브러시 또는 블라스트
 * - 기름: 용제 탈지 (T1 롤식 용제 와이퍼로 국부 처리)
 */
export const TOOLS_FOR_DEFECT: Record<string, string[]> = {
  spatter: ["01_needle_scaler", "02_disc_grinder"],
  slag: ["01_needle_scaler", "02_disc_grinder"],
  excess_weld: ["02_disc_grinder"],
  lug_mark: ["02_disc_grinder"],
  marking: ["02_disc_grinder", "04_blasting_nozzle"],
  white_rust: ["03_power_wire_brush", "04_blasting_nozzle"],
  oil: ["09_solvent_wiper"],
  no_work: [],
};

/**
 * 위 TOOLS_FOR_DEFECT는 '공정에서 이 결함을 어느 공구에 맡기나'(계획용)이고,
 * 이 표는 '공구가 닿으면 실제로 떨어지나'(물리용)이다. 공구는 닿은 곳을 이 표대로 깎기만 하고,
 * 어디를 어떤 공구로 갈지는 공정 계획이 정한다. 잘못 고른 공구도 실제와 같은 결과가 나온다.
 *   1    닿으면 제거
 *   0.35 일부만 (여러 번 지나가야 제거)
 *   0    안 떨어짐 → 보호 영역
 * 표에 없는 공구(진공·롤러·스프레이·검사기)는 결함을 떼지 않는다.
 */
export const PHYSICAL_REMOVAL: Record<string, Record<string, number>> = {
  //               니들 스케일러          그라인더             와이어 브러시             블라스트
  slag:        { "01_needle_scaler": 1,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 0.35 },
  spatter:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },    // 융착
  excess_weld: { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  lug_mark:    { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  marking:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 1 },
  white_rust:  { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 1,    "04_blasting_nozzle": 1 },
  oil:         { "01_needle_scaler": 0,    "02_disc_grinder": 0, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0, "09_solvent_wiper": 1 }, // 용제 탈지만 (와이퍼는 새 천 비율만큼)
};

/**
 * 몇 번 '지나가야' 한꺼번에 떨어지는 조합. 그 전까지는 아무 변화가 없다 (붙어 있다가 N번째에 툭 떨어짐).
 * 한 번 지나감 = 공구가 결함 범위에 들어왔다가 나가는 것 (머물러 있는 동안은 한 번)
 */
export const PASSES_TO_REMOVE: Record<string, Record<string, number>> = {};

/** 작업 금지(마스킹 테이프) 영역: 어떤 공구도 건드리지 않는다 */
const MASK_CLASSES = new Set(["no_work"]);

/** 공구가 이 결함에 닿았을 때 떨어지는 정도 (0~1). 표에 없는 결함 종류는 그라인더·블라스트만 1 */
export function removalFactor(cls: string, toolId: string): number {
  if (MASK_CLASSES.has(cls)) return 0;
  const row = PHYSICAL_REMOVAL[cls];
  if (!row) return toolId === "02_disc_grinder" || toolId === "04_blasting_nozzle" ? 1 : 0;
  // 와이퍼: 새 천·용제 상태만큼만 닦인다 (천이 떨어지면 0)
  if (toolId === WIPER_TOOL_ID) return (row[toolId] ?? 0) * wipeEfficacy();
  return row[toolId] ?? 0;
}

export function canToolRemove(cls: string, toolId: string): boolean {
  return removalFactor(cls, toolId) > 0;
}

/** 작업 금지(마스킹) 영역 상자(판 mm). 렌더러가 이 안은 전혀 건드리지 않는다 */
export function maskBoxes(defects: ActiveDefect[]): Array<[number, number, number, number]> {
  return defects.filter((d) => MASK_CLASSES.has(d.cls)).map((d) => d.boxMm);
}

/** 이 도구로 떨어지지 않는, 아직 남은 결함의 상자(판 mm). 도구 자국이 결함 픽셀을 지우지 않게 보호 */
/** 칠하는 공구: 남은 결함 위로도 도막이 덮인다 (결함은 높이로 남아 도막 위로 볼록하게 보임, 2026-12-14) */
const COATING_TOOLS = new Set(["06_pressure_fed_stripe_brush", "07_airless_spray_gun"]);

export function protectedDefectBoxes(defects: ActiveDefect[], toolId: string): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  if (COATING_TOOLS.has(toolId)) return out;
  for (const d of defects) {
    if (d.removed || MASK_CLASSES.has(d.cls)) continue;
    // 못 떼는 결함, 그리고 N번 지나가야 떨어지는 결함(아직 안 떨어짐)은 결함 픽셀을 그대로 둔다
    if (!canToolRemove(d.cls, toolId) || PASSES_TO_REMOVE[d.cls]?.[toolId]) out.push(d.boxMm);
  }
  return out;
}

export function mapDefectToTool(cls: string): string {
  switch (cls) {
    case "oil":
      return "09_solvent_wiper";
    case "slag":
      return "01_needle_scaler";
    case "spatter":
    case "excess_weld":
    case "lug_mark":
    case "marking":
      return "02_disc_grinder";
    case "white_rust":
      return "03_power_wire_brush";
    case "no_work":
      return "mask";
    default:
      return "02_disc_grinder";
  }
}
