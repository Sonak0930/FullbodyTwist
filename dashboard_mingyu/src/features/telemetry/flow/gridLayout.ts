/**
 * 작업 흐름도 격자 배치 (팀 Mermaid 에디터의 '격자 정렬' 과 같은 방식).
 * - 판단 칸은 왼쪽 한 줄(척추)로 위에서 아래로, "판단 → 작업 → (점선) 다시 판단" 인 작업 칸은 그 줄 오른쪽 같은 높이에 둔다.
 * - Mermaid 는 코드를 읽는 데만 쓰고, 그림은 여기서 직접 SVG 로 만든다 (그래서 ELK 레이아웃 패키지가 필요 없다).
 * - 색은 텔레메트리 어두운 화면에 맞춘 팔레트. 칸 종류는 코드의 classDef 이름(process·decision·…)으로 정한다.
 * - 칸 모양의 id 는 mermaid 와 같게 flowchart-<칸이름>-0 으로 둬서 FlowChartPanel 이 칸을 찾아 칠할 수 있다.
 */

interface Palette {
  fill: string;
  stroke: string;
  color: string;
}

const PALETTE: Record<string, Palette> = {
  process: { fill: "#10273d", stroke: "#3b82b6", color: "#d6ebfa" },
  decision: { fill: "#0d1219", stroke: "#4f86ad", color: "#d6ebfa" },
  inspection: { fill: "#0e2a2b", stroke: "#3aa89c", color: "#c4efe9" },
  gate: { fill: "#0c1f21", stroke: "#3aa89c", color: "#c4efe9" },
  wait: { fill: "#2a2212", stroke: "#c9a86a", color: "#f3e2bb" },
  finish: { fill: "#10281b", stroke: "#10b981", color: "#c9f2dd" },
};
const FALLBACK: Palette = { fill: "#131a24", stroke: "#2c384d", color: "#f1f5f9" };

const EDGE = "#7d8ca1";
const LABEL_BG = "#0d1219";
const LABEL_TEXT = "#b4c0d0";
const LABEL_YES = "#86efac"; // 'Yes' 갈래: 일을 해야 하는 쪽
const LABEL_NO = "#cbd5e1";
const SUB_FILL = "rgba(19, 26, 36, 0.55)";
const SUB_STROKE = "#2c384d";
const SUB_HEAD = "rgba(44, 56, 77, 0.45)";
const SUB_TITLE = "#c3cfdd";

const FONT_FAMILY = `"IBM Plex Sans KR", "Pretendard", system-ui, -apple-system, sans-serif`;

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Mermaid {
  initialize: (cfg: any) => void;
  mermaidAPI: { getDiagramFromText: (code: string) => Promise<any> };
}

interface GNode {
  id: string;
  lines: string[];
  shape: "diamond" | "stadium" | "rect";
  w: number;
  h: number;
  pal: Palette;
  cx?: number;
  cy?: number;
}
interface GEdge {
  from: string;
  to: string;
  text: string;
  dotted: boolean;
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const plain = (s: string) =>
  String(s || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ");

export async function buildGridSvg(mermaid: Mermaid, source: string): Promise<string> {
  // %%{init}%% 줄은 ELK 용이라 읽을 때는 뺀다
  const code = source.replace(/^%%\{init:.*\}%%\s*\n/, "");
  const diag = await mermaid.mermaidAPI.getDiagramFromText(code);
  const db = diag.db;
  if (!db || !db.getVertices) throw new Error("흐름도 코드를 읽지 못했어요 (flowchart 만 가능)");
  const vmap = db.getVertices();
  const verts: any[] = vmap instanceof Map ? [...vmap.values()] : Object.values(vmap);
  const edges: GEdge[] = (db.getEdges() || []).map((e: any) => ({
    from: e.start,
    to: e.end,
    text: String(e.text || "").trim(),
    dotted: e.stroke === "dotted",
  }));
  const subs: any[] = (db.getSubGraphs() || []).slice();

  // 가독성: 첫 줄(칸 이름)은 굵고 크게, 나머지(도구·경로·기준)는 작고 흐리게
  const FS = 14; // 칸 이름
  const DFS = 12; // 설명 줄
  const LH = 19;
  const DLH = 16.5;
  const LFS = 12;
  const cv = document.createElement("canvas").getContext("2d")!;
  const tw = (s: string, fs: number, bold = false) => {
    cv.font = `${bold ? "600 " : ""}${fs}px ${FONT_FAMILY}`;
    return cv.measureText(s).width;
  };
  const lineW = (l: string, i: number) => (i === 0 ? tw(l, FS, true) : tw(l, DFS));
  const blockH = (n: number) => LH + Math.max(0, n - 1) * DLH;

  // 칸
  const N: Record<string, GNode> = {};
  const subIds = new Set(subs.map((s) => s.id));
  verts.forEach((v) => {
    if (subIds.has(v.id)) return;
    const lines = plain(v.text != null && v.text !== "" ? v.text : v.id).split("\n");
    const tW = Math.max(...lines.map(lineW), 10);
    const tH = blockH(lines.length);
    const shape: GNode["shape"] = v.type === "diamond" ? "diamond" : v.type === "stadium" || v.type === "round" ? "stadium" : "rect";
    let w: number;
    let h: number;
    if (shape === "diamond") {
      h = tH * 2 + 14;
      w = Math.max((tW * h) / (h - tH) + 24, 120);
    } else if (shape === "stadium") {
      w = tW + 44;
      h = tH + 16;
    } else {
      w = tW + 32;
      h = tH + 22;
    }
    const cls = ((v.classes || []) as string[]).find((c) => PALETTE[c]);
    N[v.id] = { id: v.id, lines, shape, w, h, pal: cls ? PALETTE[cls] : FALLBACK };
  });
  const ids = Object.keys(N);

  // 옆 칸: 판단 --> 작업, 작업 -.-> 다시 판단 (작업 칸은 판단 칸 오른쪽에 둔다)
  const side: Record<string, string> = {};
  const sideOf: Record<string, string> = {};
  edges.forEach((e) => {
    if (e.dotted || !N[e.from] || !N[e.to]) return;
    if (sideOf[e.from] || side[e.from]) return;
    const back = edges.find((b) => b.dotted && b.from === e.to && b.to === e.from);
    const leaf = !edges.some((o) => o.from === e.to && o.to !== e.from) && !edges.some((o) => !o.dotted && o.to === e.to && o.from !== e.from);
    if (back && leaf && !sideOf[e.to] && !side[e.to]) {
      side[e.from] = e.to;
      sideOf[e.to] = e.from;
    }
  });

  // 척추 순서: 실선을 따라
  const incoming: Record<string, number> = {};
  edges.forEach((e) => {
    if (!e.dotted) incoming[e.to] = (incoming[e.to] || 0) + 1;
  });
  const spine: string[] = [];
  const seen = new Set<string>();
  const walk = (start: string) => {
    let cur: string | null = start;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      spine.push(cur);
      const c: string = cur;
      const nxt = edges.find((e) => !e.dotted && e.from === c && !sideOf[e.to] && !seen.has(e.to) && N[e.to]);
      cur = nxt ? nxt.to : null;
    }
  };
  ids.filter((id) => !incoming[id] && !sideOf[id]).forEach(walk);
  ids.filter((id) => !sideOf[id]).forEach(walk);
  const rowOf: Record<string, number> = {};
  spine.forEach((id, i) => {
    rowOf[id] = i;
  });

  const subOfRow = spine.map((id) => {
    let best: any = null;
    subs.forEach((s) => {
      if ((s.nodes || []).includes(id) && (!best || (s.nodes || []).length < best.nodes.length)) best = s;
    });
    return best;
  });

  // 위치
  const M = 24;
  const GAPX = 110;
  const ROWGAP = 46;
  const SUBTOP = 38;
  const SUBPAD = 18;
  const spineW = Math.max(...spine.map((id) => N[id].w), 120);
  const sideW = Math.max(0, ...Object.values(side).map((id) => N[id].w));
  const anySub = subs.length > 0;
  const left = M + (anySub ? SUBPAD : 0);
  const spineCx = left + spineW / 2;
  const sideCx = left + spineW + GAPX + sideW / 2;
  const rightEdge = sideW ? sideCx + sideW / 2 : spineCx + spineW / 2 + 60;
  let y = M;
  spine.forEach((id, i) => {
    const sg = subOfRow[i];
    const prev = i ? subOfRow[i - 1] : null;
    if (sg && sg !== prev) y += (prev ? SUBPAD : 0) + SUBTOP;
    else if (!sg && prev) y += SUBPAD;
    const sh = side[id] ? N[side[id]].h : 0;
    const h = Math.max(N[id].h, sh + 8);
    N[id].cx = spineCx;
    N[id].cy = y + h / 2;
    if (side[id]) {
      const s = N[side[id]];
      s.cx = sideCx;
      s.cy = y + h / 2;
    }
    y += h + ROWGAP;
  });
  const H = y - ROWGAP + M + (subOfRow[subOfRow.length - 1] ? SUBPAD : 0);
  const W = rightEdge + M + (anySub ? SUBPAD : 0) + 40;

  const out: string[] = [];
  // 단계 상자
  subs.forEach((s) => {
    const rows = spine.map((_, i) => i).filter((i) => (s.nodes || []).includes(spine[i]));
    if (!rows.length) return;
    const r0 = Math.min(...rows);
    const r1 = Math.max(...rows);
    const f = spine[r0];
    const top = N[f].cy! - Math.max(N[f].h, side[f] ? N[side[f]].h + 8 : 0) / 2 - SUBTOP + 6;
    const bl = spine[r1];
    const bot = N[bl].cy! + Math.max(N[bl].h, side[bl] ? N[side[bl]].h + 8 : 0) / 2 + SUBPAD - 4;
    const x0 = M;
    const x1 = rightEdge + SUBPAD + 40;
    // 단계 이름은 위쪽 띠에 크게: "① 표면처리 · Surface Preparation" → 한글 이름 굵게, 영문은 흐리게
    const [ko, en] = plain(s.title || s.id).split(" · ");
    out.push(
      `<g class="cluster" id="${esc(s.id)}"><rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}" rx="10" fill="${SUB_FILL}" stroke="${SUB_STROKE}"/>` +
        `<path d="M${x0} ${top + 10} a10 10 0 0 1 10 -10 H${x1 - 10} a10 10 0 0 1 10 10 V${top + 28} H${x0} Z" fill="${SUB_HEAD}"/>` +
        `<text x="${x0 + 14}" y="${top + 19}" font-size="14" font-weight="700" fill="${SUB_TITLE}">${esc(ko)}` +
        (en ? `<tspan font-size="${LFS}" font-weight="400" fill="#6b7a90" dx="8">${esc(en)}</tspan>` : "") +
        `</text></g>`,
    );
  });

  // 선
  const paths: string[] = [];
  const labels: string[] = [];
  const dEdge = (n: GNode, dy: number, dir: number) =>
    n.shape === "diamond" ? n.cx! + dir * (n.w / 2) * (1 - Math.min(0.95, Math.abs(dy) / (n.h / 2))) : n.cx! + (dir * n.w) / 2;
  const lab = (x: number, yy: number, t: string, anchor?: "start" | "end") => {
    if (!t) return;
    const yes = /^yes$/i.test(t);
    const no = /^no$/i.test(t);
    const shown = yes ? "예" : no ? "아니오" : t;
    const color = yes ? LABEL_YES : no ? LABEL_NO : LABEL_TEXT;
    const w = tw(shown, LFS) + (yes || no ? 14 : 8);
    const ax = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    labels.push(
      `<g class="edgeLabel"><rect x="${ax}" y="${yy - 9}" width="${w}" height="17" rx="${yes || no ? 8.5 : 3}" fill="${LABEL_BG}" opacity="0.95"` +
        (yes || no ? ` stroke="${color}" stroke-opacity="0.45"` : "") +
        `/><text x="${ax + w / 2}" y="${yy + 3.5}" text-anchor="middle" font-size="${LFS}"${yes || no ? ' font-weight="600"' : ""} fill="${color}">${esc(shown)}</text></g>`,
    );
  };
  const counter: Record<string, number> = {};
  const path = (e: GEdge, d: string) => {
    const k = `${e.from}_${e.to}`;
    const idx = (counter[k] = counter[k] ?? 0);
    counter[k]++;
    paths.push(
      `<path id="L_${esc(k)}_${idx}" class="flowchart-link LS-${esc(e.from)} LE-${esc(e.to)}" d="${d}" fill="none" stroke="${EDGE}" stroke-width="${e.dotted ? 1.2 : 1.6}"${e.dotted ? ' stroke-dasharray="4 4" stroke-opacity="0.75"' : ""} marker-end="url(#gArrow)"/>`,
    );
  };
  let loopLane = 0;
  edges.forEach((e) => {
    const a = N[e.from];
    const b = N[e.to];
    if (!a || !b || a.cx == null || b.cx == null) return;
    if (side[e.from] === e.to && !e.dotted) {
      const dy = Math.min(9, a.h / 4);
      const y0 = a.cy! + dy;
      const x0 = dEdge(a, dy, 1);
      const x1 = b.cx - b.w / 2;
      path(e, `M${x0} ${y0} L${x1} ${y0}`);
      lab((x0 + x1) / 2, y0 + 12, e.text);
      return;
    }
    if (sideOf[e.from] === e.to && e.dotted) {
      const dy = -Math.min(9, b.h / 4);
      const y0 = b.cy! + dy;
      const x0 = a.cx - a.w / 2;
      const x1 = dEdge(b, dy, 1);
      path(e, `M${x0} ${y0} L${x1} ${y0}`);
      lab((x0 + x1) / 2, y0 - 12, e.text);
      return;
    }
    const ra = rowOf[e.from];
    const rb = rowOf[e.to];
    if (ra != null && rb === ra + 1) {
      const y0 = a.cy! + a.h / 2;
      const y1 = b.cy! - b.h / 2;
      path(e, `M${a.cx} ${y0} L${b.cx} ${y1}`);
      lab(a.cx - 10, y0 + 13, e.text, "end");
      return;
    }
    // 나머지 선은 척추 오른쪽으로 돌아서 간다
    loopLane++;
    const lx = spineCx + spineW / 2 + 24 + (loopLane % 3) * 14;
    const x0 = dEdge(a, 0, 1);
    const x1 = dEdge(b, 0, 1);
    path(e, `M${x0} ${a.cy} L${lx} ${a.cy} L${lx} ${b.cy} L${x1} ${b.cy}`);
    lab(lx + 6, (a.cy! + b.cy!) / 2, e.text, "start");
  });

  // 칸
  const nodesOut: string[] = [];
  ids.forEach((id) => {
    const n = N[id];
    if (n.cx == null) return;
    const cx = n.cx;
    const cy = n.cy!;
    let shape: string;
    if (n.shape === "diamond")
      shape = `<polygon points="${cx},${cy - n.h / 2} ${cx + n.w / 2},${cy} ${cx},${cy + n.h / 2} ${cx - n.w / 2},${cy}"`;
    else shape = `<rect x="${cx - n.w / 2}" y="${cy - n.h / 2}" width="${n.w}" height="${n.h}" rx="${n.shape === "stadium" ? n.h / 2 : 4}"`;
    shape += ` fill="${n.pal.fill}" stroke="${n.pal.stroke}" stroke-width="1.2"/>`;
    const t0 = cy - blockH(n.lines.length) / 2 + LH / 2 + 5;
    const txt =
      `<text text-anchor="middle" font-size="${FS}" fill="${n.pal.color}">` +
      n.lines
        .map((l, i) =>
          i === 0
            ? `<tspan class="t-title" x="${cx}" y="${t0}" font-weight="600">${esc(l)}</tspan>`
            : `<tspan class="t-sub" x="${cx}" y="${t0 + LH - 1 + (i - 1) * DLH}" font-size="${DFS}" fill-opacity="0.72">${esc(l)}</tspan>`,
        )
        .join("") +
      "</text>";
    nodesOut.push(`<g class="node" id="flowchart-${esc(id)}-0">${shape}${txt}</g>`);
  });

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(W)} ${Math.ceil(H)}" width="${Math.ceil(W)}" height="${Math.ceil(H)}" style="max-width:none;font-family:${esc(FONT_FAMILY)}">` +
    `<defs><marker id="gArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${EDGE}"/></marker></defs>` +
    out.join("") +
    `<g class="edgePaths">${paths.join("")}</g>` +
    labels.join("") +
    nodesOut.join("") +
    "</svg>"
  );
}
