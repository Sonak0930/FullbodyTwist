/**
 * 롤식 용제 와이핑 공구(#9, 국부 탈지)의 소모품 상태.
 * 물리 시뮬레이션은 하지 않는다: 닦은 거리만큼 천이 풀리고 용제가 줄며,
 * "새 천이 닿은 비율"(fresh)로 닦이는 정도와 번짐을 정한다.
 *   - 천이 남아 있으면 이동한 만큼 새 천이 공급되어 fresh = 공급 비율(기본 1)
 *   - 천이 떨어지면 fresh = 0: 쓰던 천으로 문지르기만 해서 닦이지 않고 번진다
 *   - 용제가 떨어지면 마른 천이라 닦이는 정도가 크게 떨어진다
 */
export const WIPER_TOOL_ID = "09_solvent_wiper";

export interface WiperState {
  /** 남은 새 천 길이 (mm) */
  clothMm: number;
  clothTotalMm: number;
  /** 남은 용제 (mL) */
  solventMl: number;
  solventTotalMl: number;
  /** 닦는 거리 1 mm당 풀려 나오는 천 길이 (mm). 1 = 닿는 면이 항상 새 천 */
  feedRatio: number;
  /** 닦는 거리 1 mm당 쓰는 용제 (mL) */
  solventPerMm: number;
  /** 패드가 누르는 힘의 상한 (N) */
  forceLimitN: number;
  /** 최근 획에서 새 천이 닿은 비율 (0~1) */
  fresh: number;
  /** 지금까지 풀려 나간 천 길이 (mm): 롤 회전 표시용 */
  fedMm: number;
  /** 닦은 총 거리 (mm) */
  wipedMm: number;
}

function initial(): WiperState {
  return {
    clothMm: 6000,
    clothTotalMm: 6000,
    solventMl: 80,
    solventTotalMl: 80,
    feedRatio: 1,
    solventPerMm: 0.012,
    forceLimitN: 15,
    fresh: 1,
    fedMm: 0,
    wipedMm: 0,
  };
}

const state: WiperState = initial();

export function getWiperState(): WiperState {
  return state;
}

/** 새 롤·새 용제로 채운다 (작업 초기화 때) */
export function refillWiper(): void {
  const keep = { feedRatio: state.feedRatio, forceLimitN: state.forceLimitN };
  Object.assign(state, initial(), keep);
}

export function setWiperParams(p: Partial<Pick<WiperState, "feedRatio" | "forceLimitN" | "clothMm" | "solventMl">>): void {
  if (p.feedRatio !== undefined) state.feedRatio = Math.max(0, Math.min(1.5, p.feedRatio));
  if (p.forceLimitN !== undefined) state.forceLimitN = Math.max(1, Math.min(40, p.forceLimitN));
  if (p.clothMm !== undefined) state.clothMm = Math.max(0, Math.min(state.clothTotalMm, p.clothMm));
  if (p.solventMl !== undefined) state.solventMl = Math.max(0, Math.min(state.solventTotalMl, p.solventMl));
}

/**
 * 판에 닿은 채 lenMm만큼 닦았다: 천·용제를 쓰고, 이 획이 기름을 닦아 내는 정도(0~1)를 돌려준다.
 * 1이면 한 번에 닦이고, 낮을수록 여러 번 지나가야 하며 번짐이 남는다.
 */
export function consumeWipe(lenMm: number): number {
  if (lenMm > 0) {
    const want = lenMm * state.feedRatio;
    const fed = Math.min(state.clothMm, want);
    state.clothMm -= fed;
    state.fedMm += fed;
    state.wipedMm += lenMm;
    state.fresh = Math.max(0, Math.min(1, fed / lenMm));
    state.solventMl = Math.max(0, state.solventMl - lenMm * state.solventPerMm);
  }
  return wipeEfficacy();
}

/** 지금 상태에서 닦이는 정도 (0~1) */
export function wipeEfficacy(): number {
  const wet = state.solventMl > 0 ? 1 : 0.25;
  const f = state.fresh * wet;
  return f >= 0.95 ? 1 : f;
}
