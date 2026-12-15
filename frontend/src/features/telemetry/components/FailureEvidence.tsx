/**
 * 불합격 회차 근거 패널: "이 회차가 왜 통과하지 못했나" 를 글 + 그림으로 보여 준다.
 *  1. 머리: 회차 · 시각 · 불합격 칩
 *  2. 이유 목록: 불합격 항목마다 "잰 값 — 기준" + 차이 + 남은 결함 비율
 *  3. 작업 전/후 비교 (가운데 손잡이를 끌거나 ←/→ 키). 사진이 없으면 같은 씨앗으로 자리 그림을 만들고,
 *     작업 후 그림에 남은 결함 자리를 빨간 상자 + 번호로, 작업 전 그림에 원래 결함을 주황 상자로 표시한다.
 * Esc 키는 앱의 비상 정지 단축키라 여기서 쓰지 않는다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttemptRec, CheckItemDef, CheckResult, StageRec } from "../cellAttemptTypes";
import "../failureEvidence.css";

export interface FailureEvidenceProps {
  cellId: string;
  stage: StageRec;
  attempt: AttemptRec;
  demo: boolean;
}

// ------------------------------------------------------------ 숫자 · 기준 읽기
interface Gap {
  text: string;
}

const UNIT_RE = /^\s*(mg\/m²|µm|um|mm|°C|%|곳|점)/;
const fmt = (v: number) => String(Math.round(v * 10) / 10);
const numOf = (s: string) => Number(s.replace("½", ".5"));

/** 잰 값 글에서 비교할 수 (예: "3/7 (42.9%)" → 42.9, "3/10점" + % 기준 → 30, "Rz 25 µm" → 25) */
function valueNum(value: string, pctThreshold: boolean): number | undefined {
  const pm = value.match(/\((\d+(?:\.\d+)?)\s*%\)/);
  if (pm && pctThreshold) return Number(pm[1]);
  const fr = value.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (fr && pctThreshold && Number(fr[2]) > 0) return (Number(fr[1]) / Number(fr[2])) * 100;
  const m = value.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : undefined;
}

/** 기준 글에서 방향·한계 (≤ / ≥ / a ~ b / "0곳") */
function parseThreshold(th: string): { min?: number; max?: number; unit: string } | null {
  const unitAfter = (rest: string) => rest.match(UNIT_RE)?.[1] ?? "";
  const range = th.match(/(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)(.*)$/);
  if (range) return { min: Number(range[1]), max: Number(range[2]), unit: unitAfter(range[3]) };
  const le = th.match(/≤\s*(\d+(?:\.\d+)?)(.*)$/);
  if (le) return { max: Number(le[1]), unit: unitAfter(le[2]) };
  const ge = th.match(/≥\s*(\d+(?:\.\d+)?)(.*)$/);
  if (ge) return { min: Number(ge[1]), unit: unitAfter(ge[2]) };
  const zero = th.match(/^\s*0\s*(곳|점)/);
  if (zero) return { max: 0, unit: zero[1] };
  return null;
}

/** 기준과의 차이 한 줄. 숫자로 못 읽으면 null */
function gapOf(item: CheckItemDef, res: CheckResult): Gap | null {
  if (!res.value) return null;
  // 청정도 (Sa 2 vs Sa 2½) 는 등급 비교
  const saV = res.value.match(/Sa\s*(\d½?)/), saT = item.threshold.match(/Sa\s*(\d½?)/);
  if (saV && saT) {
    const d = numOf(saT[1]) - numOf(saV[1]);
    return d > 0 ? { text: `기준보다 ${d === 0.5 ? "½" : fmt(d)} 등급 낮음` } : null;
  }
  const t = parseThreshold(item.threshold);
  if (!t) return null;
  const v = valueNum(res.value, t.unit === "%");
  if (v === undefined) return null;
  const u = t.unit === "um" ? "µm" : t.unit;
  const sp = u && u !== "%" && u !== "곳" && u !== "점" ? " " : "";
  if (t.max !== undefined && v > t.max) {
    return { text: `기준보다 ${fmt(v - t.max)}${sp}${u} ${u === "°C" || item.key === "humidity" ? "높음" : "많음"}` };
  }
  if (t.min !== undefined && v < t.min) {
    return { text: `기준보다 ${fmt(t.min - v)}${sp}${u} ${u === "°C" ? "낮음" : "부족"}` };
  }
  return null;
}

// ------------------------------------------------------------ 결함 모양 · 이름
type DefectKind = "rust" | "dust" | "salt" | "oil" | "pinhole" | "thick" | "weld" | "unblast" | "env" | "generic";

/** 항목 key 로 바로 정하는 모양 */
const KEY_KIND: Record<string, DefectKind> = {
  rust: "rust", sa: "rust", coverage_pct: "unblast", roughness_um: "unblast",
  humidity: "env", dT: "env", surface_temp_c: "env",
  bead_height: "weld", edge_r: "weld", grind_depth: "weld", base_damage: "weld",
  clean: "dust", abrasive: "dust", dust_grade: "dust", contam: "dust", other: "dust",
  oil: "oil", nacl: "salt", pinhole: "pinhole", blister: "pinhole",
  wft: "thick", layers: "thick", sag: "thick", holiday: "thick", over: "thick", appearance: "thick",
  dft_avg: "thick", dft_min: "thick", below_ndft: "thick", rework_dft: "thick",
};

function defectKind(key: string, label: string): DefectKind {
  if (KEY_KIND[key]) return KEY_KIND[key];
  const s = `${key} ${label}`.toLowerCase();
  if (/rust|녹|slag|슬래그|청정/.test(s)) return "rust";
  if (/spatter|스패터|bead|비드|edge|모서리|연삭/.test(s)) return "weld";
  if (/dust|분진|먼지|이물|연마재/.test(s)) return "dust";
  if (/salt|염분|chlor|염화/.test(s)) return "salt";
  if (/oil|유분|기름|grease/.test(s)) return "oil";
  if (/pin|핀홀|holiday/.test(s)) return "pinhole";
  if (/dft|두께|thick|wft|도막|미달/.test(s)) return "thick";
  return "generic";
}

/** 표시 이름 (번호 설명 줄) */
const KEY_CAPTION: Record<string, string> = {
  rust: "고착 녹 잔류", sa: "청정도 미달 (녹·흑피)", coverage_pct: "미블라스팅 구역", roughness_um: "조도 부족 구역",
  humidity: "결로 위험 구역", dT: "결로 위험 구역", surface_temp_c: "표면 온도 이탈 구역",
  bead_height: "비드 돌출", edge_r: "날카로운 모서리", grind_depth: "과연삭 자국", base_damage: "모재 긁힘",
  clean: "이물", abrasive: "그릿 잔류", dust_grade: "분진 잔류", contam: "오염", other: "테이프 자국",
  oil: "유분 잔류", nacl: "염분 검출 지점", pinhole: "핀홀", blister: "들뜸·기포",
  wft: "습막 얇은 곳", layers: "도장 층 부족 구역", sag: "흘러내림", holiday: "미도장부", over: "과도막",
  appearance: "색 얼룩", dft_avg: "DFT 미달 구역", dft_min: "DFT 최소 미달 지점", below_ndft: "기준 미달 측정점",
  rework_dft: "재작업부 DFT 미달",
};

const circled = (n: number) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`);

// ------------------------------------------------------------ 씨앗 난수
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/** mulberry32 */
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------ 결함 배치
const CW = 360;
const CH = 210;
/** 그림 가로 = 실제 판 600 mm 로 본다 (크기 글용) */
const MM_PER_PX = 600 / CW;
const MAX_MARKERS = 12;

interface Defect {
  x: number;
  y: number;
  r: number;
  k: number;
  kind: DefectKind;
  /** 상자 반폭·반높이 */
  hw: number;
  hh: number;
  /** 남은 결함이면 번호 (1부터), 작업으로 없어진 결함이면 0 */
  n: number;
  itemKey: string;
  caption: string;
}

interface FailRow {
  item: CheckItemDef;
  res: CheckResult;
  kind: DefectKind;
  gap: Gap | null;
  isDefect: boolean;
  pct?: number;
  /** 이 항목에 붙은 번호들 */
  nums: number[];
}

function boxOf(kind: DefectKind, r: number) {
  if (kind === "pinhole") return { hw: 7, hh: 7 };
  if (kind === "dust" || kind === "salt") return { hw: r * 1.4 + 3, hh: r * 1.4 + 3 };
  if (kind === "weld") return { hw: r * 1.8 + 3, hh: r * 0.8 + 4 };
  return { hw: r * 1.6 + 3, hh: r * 1.25 + 3 };
}

function sizeText(d: Defect): string {
  if (d.kind === "pinhole") return `Ø ${(0.4 + d.k * 0.8).toFixed(1)} mm`;
  const w = Math.max(1, Math.round((d.hw * 2 - 6) * MM_PER_PX));
  const h = Math.max(1, Math.round((d.hh * 2 - 6) * MM_PER_PX));
  return `${w}×${h} mm`;
}

/** 불합격 항목 → 결함 자리 (같은 씨앗 → 같은 자리, 겹치지 않게) */
function layoutDefects(seed: string, rows: FailRow[]): Defect[] {
  const out: Defect[] = [];
  let num = 0;
  const place = (r: () => number, kind: DefectKind, base: Omit<Defect, "x" | "y" | "r" | "k" | "hw" | "hh" | "kind">) => {
    const rad = kind === "pinhole" ? 2 + r() * 1.5 : 5 + r() * 9;
    const { hw, hh } = boxOf(kind, rad);
    let best = { x: CW / 2, y: CH / 2 };
    for (let t = 0; t < 60; t++) {
      const x = hw + 6 + r() * (CW - 2 * hw - 12);
      const y = hh + 24 + r() * (CH - 2 * hh - 30); // 위쪽은 "작업 전/후" 글자 자리
      best = { x, y };
      const clash = out.some((o) => Math.abs(o.x - x) < o.hw + hw + 14 && Math.abs(o.y - y) < o.hh + hh + 12);
      if (!clash) break;
    }
    out.push({ ...base, ...best, r: rad, k: r(), kind, hw, hh });
  };
  for (const row of rows) {
    const r = rng(hashStr(`${seed}|${row.item.key}`));
    let remain: number;
    let total: number;
    if (row.isDefect) {
      remain = Math.max(1, Math.min(8, row.res.left ?? 1));
      total = Math.max(remain, Math.min(remain + 8, row.res.found ?? remain));
    } else {
      remain = 2 + Math.floor(r() * 3);
      total = remain;
    }
    const cap = row.item.key === "left" ? row.item.label : KEY_CAPTION[row.item.key] ?? row.item.label;
    for (let i = 0; i < remain && num < MAX_MARKERS; i++) {
      num++;
      row.nums.push(num);
      place(r, row.kind, { n: num, itemKey: row.item.key, caption: cap });
    }
    for (let i = remain; i < total; i++) place(r, row.kind, { n: 0, itemKey: row.item.key, caption: cap });
  }
  return out;
}

// ------------------------------------------------------------ 본체
export function FailureEvidence(props: FailureEvidenceProps): JSX.Element {
  const { cellId, stage, attempt, demo } = props;
  const seed = `${cellId}|${stage.stage}|${attempt.attempt}`;

  const { rows, defects } = useMemo(() => {
    const defs = new Map(stage.items.map((it) => [it.key, it]));
    const keys = Object.keys(attempt.checks).filter((k) => attempt.checks[k]?.mark === "fail");
    // 단계 항목 순서대로, 모르는 항목은 뒤에
    keys.sort((a, b) => {
      const ia = stage.items.findIndex((it) => it.key === a), ib = stage.items.findIndex((it) => it.key === b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const list: FailRow[] = keys.map((k) => {
      const item = defs.get(k) ?? { key: k, label: k, threshold: "-" };
      const res = attempt.checks[k];
      const isDefect = res.found != null && res.left != null && res.found > 0;
      return {
        item,
        res,
        kind: defectKind(item.key, item.label),
        gap: gapOf(item, res),
        isDefect,
        pct: isDefect ? Math.round(((res.left ?? 0) / (res.found ?? 1)) * 1000) / 10 : undefined,
        nums: [],
      };
    });
    // layoutDefects 가 각 줄의 nums(번호)를 채운다
    return { rows: list, defects: layoutDefects(seed, list) };
  }, [seed, stage.items, attempt.checks]);
  const remaining = defects.filter((d) => d.n > 0);
  const plateKind = rows[0]?.kind ?? "generic";
  const hasImg = !!(attempt.images?.before || attempt.images?.after);
  const lastFailStep = [...attempt.steps].reverse().find((s) => s.decision === "아니오" && s.reason);

  return (
    <section className="fev" aria-label={`${stage.name} ${attempt.attempt}회차 불합격 근거`}>
      <header className="fev-head">
        <strong>
          {attempt.attempt}회차 · {attempt.start}–{attempt.end ?? "…"}
        </strong>
        <span className="fev-chip">불합격</span>
      </header>

      <h5 className="fev-h">왜 통과하지 못했나</h5>
      {rows.length === 0 ? (
        <p className="fev-none">
          불합격 항목 기록 없음{lastFailStep ? ` · ${lastFailStep.reason}` : ""}
        </p>
      ) : (
        <ul className="fev-reasons">
          {rows.map((row) => (
            <li key={row.item.key} className="fev-reason">
              <div className="fev-line">
                <span className="fev-nums" aria-hidden="true">
                  {row.nums.map(circled).join("")}
                </span>
                <b>{row.item.label}</b>:{" "}
                <span className="fev-val">{row.res.value ?? "-"}</span>
                <span className="fev-th">
                  {" "}— 기준 <span className="fev-crit">{row.item.threshold}</span>
                </span>
              </div>
              {row.gap && <div className="fev-gap">{row.gap.text}</div>}
              {row.isDefect && (
                <div className="fev-left">
                  결함 {row.res.found}개 중 <b>{row.res.left}개</b> 남음 ({row.pct}%)
                </div>
              )}
              {row.res.reason && <div className="fev-why">{row.res.reason}</div>}
            </li>
          ))}
        </ul>
      )}

      <h5 className="fev-h">작업 전 · 후</h5>
      <CompareSlider
        seed={seed}
        plateKind={plateKind}
        defects={defects}
        before={attempt.images?.before}
        after={attempt.images?.after}
      />
      {remaining.length > 0 && (
        <ol className="fev-caps">
          {remaining.map((d) => (
            <li key={d.n}>
              <span className="fev-cap-n">{circled(d.n)}</span> {d.caption} <em>({sizeText(d)})</em>
            </li>
          ))}
        </ol>
      )}
      {hasImg && remaining.length > 0 && (
        <p className="fev-note">번호는 사진 위 위치가 아니라 남은 결함 목록입니다 (백엔드에 결함 좌표가 없음)</p>
      )}
      {demo && !hasImg && <p className="fev-note fev-demo">예시 그림 (백엔드에 사진 주소가 없어 만든 그림)</p>}
    </section>
  );
}

// ------------------------------------------------------------ 작업 전/후 비교 슬라이더
function CompareSlider(props: { seed: string; plateKind: DefectKind; defects: Defect[]; before?: string; after?: string }) {
  const [pos, setPos] = useState(50);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const setFromX = useCallback((clientX: number) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  }, []);

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    setFromX(e.clientX);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setFromX(e.clientX);
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  // ←/→ 5%, Shift 면 20%, Home/End 끝까지 (Esc 는 쓰지 않음)
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 20 : 5;
    let v: number | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") v = pos - step;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") v = pos + step;
    else if (e.key === "Home") v = 0;
    else if (e.key === "End") v = 100;
    if (v != null) {
      e.preventDefault();
      setPos(Math.max(0, Math.min(100, v)));
    }
  };

  return (
    <div ref={boxRef} className="fev-cmp" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className="fev-cmp-layer">
        {props.before ? (
          <img src={props.before} alt="작업 전" draggable={false} />
        ) : (
          <>
            <PlateCanvas seed={props.seed} plateKind={props.plateKind} defects={props.defects} phase="before" />
            <MarkerOverlay defects={props.defects} phase="before" />
          </>
        )}
      </div>
      <div className="fev-cmp-layer" style={{ clipPath: `inset(0 0 0 ${pos}%)` }}>
        {props.after ? (
          <img src={props.after} alt="작업 후" draggable={false} />
        ) : (
          <>
            <PlateCanvas seed={props.seed} plateKind={props.plateKind} defects={props.defects} phase="after" />
            <MarkerOverlay defects={props.defects} phase="after" />
          </>
        )}
      </div>
      <span className="fev-cmp-lbl l">작업 전</span>
      <span className="fev-cmp-lbl r">작업 후</span>
      <div className="fev-cmp-line" style={{ left: `${pos}%` }}>
        <div
          className="fev-cmp-handle"
          role="slider"
          tabIndex={0}
          aria-label="작업 전·후 비교 위치"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`작업 후 ${Math.round(100 - pos)}% 보임`}
          onKeyDown={onKey}
        >
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ 표시 (SVG, 그림과 같은 좌표)
function MarkerOverlay({ defects, phase }: { defects: Defect[]; phase: "before" | "after" }) {
  const list = phase === "after" ? defects.filter((d) => d.n > 0) : defects;
  const showText = phase === "after" && list.length <= 4;
  return (
    <svg className={`fev-ov fev-ov-${phase}`} viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {list.map((d, i) => {
        const x0 = d.x - d.hw, y0 = d.y - d.hh, w = d.hw * 2, h = d.hh * 2;
        if (phase === "before") {
          return (
            <rect
              key={i}
              className={d.n > 0 ? "fev-box-amber" : "fev-box-amber gone"}
              x={x0}
              y={y0}
              width={w}
              height={h}
              rx={4}
            />
          );
        }
        // 번호 표 자리: 상자 오른쪽 위 → 넘치면 왼쪽 / 아래
        let tx = x0 + w + 12, ty = y0 - 9;
        let ax = x0 + w, ay = y0;
        if (tx > CW - 10) { tx = x0 - 12; ax = x0; }
        if (ty < 22) { ty = y0 + h + 10; ay = y0 + h; }
        const txtLeft = tx < CW / 2 ? false : true;
        return (
          <g key={i} className="fev-mk">
            <rect className="fev-box-red" x={x0} y={y0} width={w} height={h} rx={4} />
            <line className="fev-lead" x1={ax} y1={ay} x2={tx} y2={ty} />
            <circle className="fev-tag" cx={tx} cy={ty} r={6.5} />
            <text className="fev-tag-n" x={tx} y={ty + 0.5}>
              {d.n}
            </text>
            {showText && (
              <text className="fev-tag-t" x={txtLeft ? tx - 9 : tx + 9} y={ty + 0.5} textAnchor={txtLeft ? "end" : "start"}>
                {d.caption}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------ 자리 그림 (캔버스)
function PlateCanvas(props: { seed: string; plateKind: DefectKind; defects: Defect[]; phase: "before" | "after" }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { seed, plateKind, defects, phase } = props;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = CW * dpr;
    cv.height = CH * dpr;
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPlate(g, rng(hashStr(seed + "|tex")), phase, plateKind);
    const list = phase === "after" ? defects.filter((d) => d.n > 0) : defects;
    for (const d of list) drawDefect(g, d, phase === "after" ? 0.9 : 1);
  }, [seed, plateKind, defects, phase]);

  return <canvas ref={ref} className="fev-cv" aria-label={phase === "before" ? "작업 전 예시 그림" : "작업 후 예시 그림"} />;
}

function drawPlate(g: CanvasRenderingContext2D, r: () => number, phase: "before" | "after", kind: DefectKind) {
  const coated = phase === "after" && (kind === "thick" || kind === "pinhole");
  const grd = g.createLinearGradient(0, 0, CW, CH);
  if (coated) {
    grd.addColorStop(0, "#6f8a80");
    grd.addColorStop(1, "#58706a");
  } else if (phase === "after") {
    grd.addColorStop(0, "#9aa6b2");
    grd.addColorStop(1, "#7d8996");
  } else {
    grd.addColorStop(0, "#6b7480");
    grd.addColorStop(1, "#4f5864");
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, CW, CH);
  for (let i = 0; i < 160; i++) {
    const y = r() * CH;
    g.strokeStyle = `rgba(255,255,255,${0.02 + r() * 0.05})`;
    g.lineWidth = 0.5 + r();
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(CW, y + (r() - 0.5) * 3);
    g.stroke();
  }
  const blot = phase === "before" ? 0.12 : 0.05;
  for (let i = 0; i < 18; i++) {
    const x = r() * CW, y = r() * CH, rad = 20 + r() * 50;
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(20,25,32,${blot})`);
    rg.addColorStop(1, "rgba(20,25,32,0)");
    g.fillStyle = rg;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  if (phase === "after" && !coated) {
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${r() < 0.5 ? "255,255,255" : "30,35,45"},${0.06 + r() * 0.08})`;
      g.fillRect(r() * CW, r() * CH, 1, 1);
    }
  }
}

function drawDefect(g: CanvasRenderingContext2D, d: Defect, alpha: number) {
  g.save();
  g.globalAlpha = alpha;
  const { x, y, r, k } = d;
  switch (d.kind) {
    case "rust":
    case "generic": {
      const rg = g.createRadialGradient(x, y, 0, x, y, r * 1.6);
      rg.addColorStop(0, "rgba(120,52,18,0.95)");
      rg.addColorStop(0.5, "rgba(168,84,30,0.7)");
      rg.addColorStop(1, "rgba(168,84,30,0)");
      g.fillStyle = rg;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r * (0.9 + k * 0.3), 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(90,35,10,0.8)";
      for (let i = 0; i < 5; i++) {
        const a = k * 7 + i * 1.3;
        g.fillRect(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, 2, 2);
      }
      break;
    }
    case "dust": {
      g.fillStyle = "rgba(205,200,188,0.85)";
      for (let i = 0; i < 16; i++) {
        const a = k * 13 + i * 2.39;
        const rr = (r * 1.3 * ((i * 37) % 10)) / 10;
        g.beginPath();
        g.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 0.8 + ((i * 7) % 3) * 0.5, 0, Math.PI * 2);
        g.fill();
      }
      break;
    }
    case "salt": {
      g.fillStyle = "rgba(245,250,255,0.9)";
      g.shadowColor = "rgba(255,255,255,0.8)";
      g.shadowBlur = 3;
      for (let i = 0; i < 7; i++) {
        const a = k * 11 + i * 1.05;
        const cx = x + Math.cos(a) * r * 0.8, cy = y + Math.sin(a) * r * 0.8, s = 1.5 + ((i * 5) % 3);
        g.beginPath();
        g.moveTo(cx, cy - s);
        g.lineTo(cx + s, cy);
        g.lineTo(cx, cy + s);
        g.lineTo(cx - s, cy);
        g.closePath();
        g.fill();
      }
      break;
    }
    case "oil": {
      const rg = g.createRadialGradient(x, y, 0, x, y, r * 1.6);
      rg.addColorStop(0, "rgba(40,30,20,0.55)");
      rg.addColorStop(0.45, "rgba(120,80,200,0.35)");
      rg.addColorStop(0.7, "rgba(60,200,180,0.3)");
      rg.addColorStop(1, "rgba(220,200,60,0)");
      g.fillStyle = rg;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r * 1.2, 0, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "pinhole": {
      g.fillStyle = "rgba(10,10,14,0.95)";
      g.strokeStyle = "rgba(220,230,240,0.5)";
      g.lineWidth = 0.8;
      g.beginPath();
      g.arc(x, y, 1.4 + k * 1.4, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      break;
    }
    case "thick": {
      // 도막 얇은 곳: 밑바탕이 비치는 얼룩 + 붉은 기
      const rg = g.createRadialGradient(x, y, 0, x, y, r * 1.6);
      rg.addColorStop(0, "rgba(160,150,150,0.8)");
      rg.addColorStop(0.6, "rgba(190,110,100,0.35)");
      rg.addColorStop(1, "rgba(150,160,170,0)");
      g.fillStyle = rg;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r * 1.25, 0, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "weld": {
      // 용접 비드·모서리: 가로로 길쭉한 볼록 띠
      const lg = g.createLinearGradient(x, y - r * 0.8, x, y + r * 0.8);
      lg.addColorStop(0, "rgba(220,225,232,0.85)");
      lg.addColorStop(0.5, "rgba(120,128,140,0.9)");
      lg.addColorStop(1, "rgba(40,45,55,0.9)");
      g.fillStyle = lg;
      g.beginPath();
      g.ellipse(x, y, r * 1.8, r * 0.8, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "rgba(30,34,42,0.6)";
      g.lineWidth = 0.7;
      for (let i = -3; i <= 3; i++) {
        g.beginPath();
        g.arc(x + i * r * 0.45, y, r * 0.55, -1.1, 1.1);
        g.stroke();
      }
      break;
    }
    case "unblast": {
      // 블라스팅 안 된 흑피: 검푸른 얼룩
      const rg = g.createRadialGradient(x, y, 0, x, y, r * 1.6);
      rg.addColorStop(0, "rgba(28,36,52,0.95)");
      rg.addColorStop(0.7, "rgba(45,58,80,0.7)");
      rg.addColorStop(1, "rgba(45,58,80,0)");
      g.fillStyle = rg;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r * 1.25, 0, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "env": {
      // 결로: 작은 물방울
      for (let i = 0; i < 10; i++) {
        const a = k * 9 + i * 2.1;
        const rr = (r * 1.2 * ((i * 31) % 10)) / 10;
        const cx = x + Math.cos(a) * rr * 1.3, cy = y + Math.sin(a) * rr, s = 1.2 + ((i * 3) % 3) * 0.6;
        g.fillStyle = "rgba(125,211,252,0.55)";
        g.beginPath();
        g.arc(cx, cy, s, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.8)";
        g.fillRect(cx - s * 0.4, cy - s * 0.5, 0.8, 0.8);
      }
      break;
    }
  }
  g.restore();
}
