// 현재 공구의 '정하는 곳' (개발 서버 tablet-relay). 대시보드·태블릿은 각자 공구를 바꾸고 tool_change 로 알리지만,
// 어느 것이 맞는지는 여기서 정해 다시 모두에게 알린다. 실물 실행 중에는 수퍼바이저 팔이 펜으로 칸을 누른 것(source tablet)만 따른다.
export interface ToolState { toolId: string; insp?: string }
export interface ToolMsg { source?: string; toolId?: string; insp?: string }

/** 공구 바꿈 요청을 받아들일지. 받아들이면 새 공구, 아니면 지금 공구를 그대로 돌려줌 (accepted=false 면 모두에게 다시 알려 바로잡는다) */
export function decideTool(current: ToolState | null, msg: ToolMsg, realRunning: boolean): { accepted: boolean; tool: ToolState | null } {
  if (!msg.toolId) return { accepted: false, tool: current };
  if (realRunning && msg.source !== "tablet" && msg.source !== "relay") return { accepted: false, tool: current };
  return { accepted: true, tool: { toolId: msg.toolId, insp: msg.insp } };
}
