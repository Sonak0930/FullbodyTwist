import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";

/**
 * 작은 선 그래프 (SVG). 마우스를 올리면 세로선 + 그 시각의 값들.
 * 색: 어두운 배경용 범주 팔레트 (색약 구분 검사 통과한 순서). 순서대로만 쓰고 돌려쓰지 않는다.
 */
export const SERIES_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b"];

export interface LineSeries {
  name: string;
  values: (number | null)[];
  color?: string; // 없으면 순서대로 SERIES_COLORS. 필터로 계열이 빠져도 색이 안 바뀌게 하려면 직접 지정
  dash?: boolean; // 점선 (목표 값 등)
}

const colorOf = (s: LineSeries, i: number) => s.color ?? SERIES_COLORS[i];

interface LineChartProps {
  times: string[]; // x 축 (ISO 시각)
  series: LineSeries[];
  unit: string;
  height?: number;
}

function useWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) return [min];
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

export function LineChart({ times, series, unit, height = 180 }: LineChartProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 40, r: 12, t: 8, b: 22 };
  const n = times.length;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v)));
  if (!n || !all.length) return <div className="chart-empty">기록 없음</div>;

  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const ticks = niceTicks(lo, hi);
  lo = Math.min(lo, ticks[0]);
  hi = Math.max(hi, ticks[ticks.length - 1]);
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;

  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  });

  const onMove = (e: MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = n === 1 ? 0 : Math.round((px / rect.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const hhmmss = (t: string) => t.slice(11, 19);
  const tipLeft = hover === null ? 0 : x(hover) > width - 170 ? x(hover) - 160 : x(hover) + 10;

  return (
    <div className="line-chart" ref={wrapRef}>
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s, i) => (
            <span key={s.name}>
              <i
                className={s.dash ? "dash" : undefined}
                style={s.dash ? { borderColor: colorOf(s, i) } : { background: colorOf(s, i) }}
              />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <div style={{ position: "relative" }}>
        <svg width={width} height={height} role="img" aria-label={`${series.map((s) => s.name).join(", ")} (${unit})`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="chart-grid" />
              <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" className="chart-axis">
                {t}
              </text>
            </g>
          ))}
          <text x={pad.l} y={height - 6} className="chart-axis">
            {hhmmss(times[0])}
          </text>
          <text x={width - pad.r} y={height - 6} textAnchor="end" className="chart-axis">
            {hhmmss(times[n - 1])}
          </text>
          {paths.map((d, i) => (
            <path
              key={series[i].name}
              d={d}
              fill="none"
              stroke={colorOf(series[i], i)}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeDasharray={series[i].dash ? "6 4" : undefined}
            />
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="chart-crosshair" />
              {series.map((s, i) => {
                const v = s.values[hover];
                return v === null || v === undefined ? null : (
                  <circle key={s.name} cx={x(hover)} cy={y(v)} r={4} fill={colorOf(s, i)} stroke="var(--panel)" strokeWidth={2} />
                );
              })}
            </g>
          )}
          <rect
            x={pad.l}
            y={pad.t}
            width={iw}
            height={ih}
            fill="transparent"
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
          />
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ left: tipLeft, top: pad.t }}>
            <div className="chart-tip-time">{hhmmss(times[hover])}</div>
            {series.map((s, i) => (
              <div key={s.name} className="chart-tip-row">
                <i style={{ background: colorOf(s, i) }} />
                <span>{s.name}</span>
                <strong>
                  {s.values[hover] ?? "-"} {unit}
                </strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ 펜 궤적 (태블릿 작업 영역 위에서 본 그림)
export interface PenPoint {
  bx: number;
  by: number;
  dz: number;
}

export interface PenTrack {
  name: string;
  color: string;
  dash?: boolean;
  points: (PenPoint | null)[]; // times 와 같은 길이 (없는 시각은 null)
}

interface PenPathChartProps {
  times: string[];
  tracks: PenTrack[]; // 보통 [목표, 실제]
  workW?: number; // 작업 영역 mm
  workH?: number;
  contactMm?: number; // 높이(dz)가 이 값 이하면 '닿음'으로 진하게
}

/** 300×200 mm 작업 영역에 목표·실제 펜 끝 궤적을 겹쳐 그림. 닿은 구간은 진하게, 공중 이동은 흐리게.
 *  마우스를 올리면 가장 가까운 시각의 두 점과 그 사이 거리. */
export function PenPathChart({ times, tracks, workW = 300, workH = 200, contactMm = 1 }: PenPathChartProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = 26;
  const scale = Math.max(0.5, (Math.min(width, 760) - pad * 2) / workW);
  const W = workW * scale + pad * 2;
  const H = workH * scale + pad * 2;
  const sx = (bx: number) => pad + bx * scale;
  const sy = (by: number) => pad + by * scale; // by = 로봇에서 멀어지는 쪽 → 아래로
  const n = times.length;
  if (!n || !tracks.some((t) => t.points.some(Boolean))) return <div className="chart-empty">펜 위치 기록 없음</div>;

  // 닿음/공중이 바뀌거나 점이 빠지면 선을 끊는다
  const pathsOf = (pts: (PenPoint | null)[]) => {
    let touch = "";
    let air = "";
    let prev: PenPoint | null = null;
    let prevTouch = false;
    for (const p of pts) {
      if (!p) {
        prev = null;
        continue;
      }
      const t = p.dz <= contactMm;
      const seg = `${sx(p.bx).toFixed(1)},${sy(p.by).toFixed(1)}`;
      if (prev && t === prevTouch) {
        if (t) touch += `L${seg}`;
        else air += `L${seg}`;
      } else {
        const from = prev ? `M${sx(prev.bx).toFixed(1)},${sy(prev.by).toFixed(1)}L${seg}` : `M${seg}`;
        if (t) touch += from;
        else air += from;
      }
      prev = p;
      prevTouch = t;
    }
    return { touch, air };
  };

  const onMove = (e: MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = (e.clientX - rect.left) / scale;
    const my = (e.clientY - rect.top) / scale;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      for (const tr of tracks) {
        const p = tr.points[i];
        if (!p) continue;
        const d = (p.bx - mx) ** 2 + (p.by - my) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    setHover(best >= 0 && bestD < 15 ** 2 ? best : null);
  };

  const hp = hover === null ? [] : tracks.map((t) => t.points[hover]);
  const both = hp.length === 2 && hp[0] && hp[1];
  const dist = both ? Math.hypot(hp[0]!.bx - hp[1]!.bx, hp[0]!.by - hp[1]!.by) : null;
  const anchor = hp.find(Boolean);
  const tipX = anchor ? (sx(anchor.bx) > W - 200 ? sx(anchor.bx) - 195 : sx(anchor.bx) + 12) : 0;
  const tipY = anchor ? Math.min(sy(anchor.by), H - 110) : 0;
  const gx = Array.from({ length: Math.floor(workW / 50) + 1 }, (_, i) => i * 50);
  const gy = Array.from({ length: Math.floor(workH / 50) + 1 }, (_, i) => i * 50);

  return (
    <div className="line-chart pen-chart" ref={wrapRef}>
      <div className="chart-legend">
        {tracks.map((t) => (
          <span key={t.name}>
            <i className={t.dash ? "dash" : undefined} style={t.dash ? { borderColor: t.color } : { background: t.color }} />
            {t.name}
          </span>
        ))}
        <span className="text-dim">진한 선 = 펜이 닿음 (높이 ≤ {contactMm} mm) · 흐린 선 = 공중 이동</span>
      </div>
      <div style={{ position: "relative", width: W }}>
        <svg width={W} height={H} role="img" aria-label={`펜 끝 궤적: ${tracks.map((t) => t.name).join(", ")} (작업 영역 ${workW}×${workH} mm)`}>
          <rect x={pad} y={pad} width={workW * scale} height={workH * scale} className="pen-area" />
          {gx.map((v) => (
            <g key={`x${v}`}>
              <line x1={sx(v)} x2={sx(v)} y1={pad} y2={pad + workH * scale} className="chart-grid" />
              <text x={sx(v)} y={pad - 8} textAnchor="middle" className="chart-axis">
                {v}
              </text>
            </g>
          ))}
          {gy.map((v) => (
            <g key={`y${v}`}>
              <line x1={pad} x2={pad + workW * scale} y1={sy(v)} y2={sy(v)} className="chart-grid" />
              <text x={pad - 5} y={sy(v) + 3} textAnchor="end" className="chart-axis">
                {v}
              </text>
            </g>
          ))}
          <text x={pad + workW * scale} y={H - 6} textAnchor="end" className="chart-axis">
            bx (mm) → · by (mm) ↓ 로봇에서 멀어지는 쪽
          </text>
          {tracks.map((t) => {
            const { touch, air } = pathsOf(t.points);
            const dash = t.dash ? "6 4" : undefined;
            return (
              <g key={t.name}>
                <path d={air} fill="none" stroke={t.color} strokeOpacity={0.3} strokeWidth={1.5} strokeDasharray={dash} />
                <path d={touch} fill="none" stroke={t.color} strokeWidth={2} strokeLinejoin="round" strokeDasharray={dash} />
              </g>
            );
          })}
          {both && <line x1={sx(hp[0]!.bx)} y1={sy(hp[0]!.by)} x2={sx(hp[1]!.bx)} y2={sy(hp[1]!.by)} className="chart-crosshair" />}
          {hp.map((p, i) =>
            p ? <circle key={tracks[i].name} cx={sx(p.bx)} cy={sy(p.by)} r={5} fill={tracks[i].color} stroke="var(--panel)" strokeWidth={2} /> : null,
          )}
          <rect x={pad} y={pad} width={workW * scale} height={workH * scale} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
        </svg>
        {hover !== null && anchor && (
          <div className="chart-tip" style={{ left: tipX, top: tipY }}>
            <div className="chart-tip-time">{times[hover].slice(11, 19)}</div>
            {tracks.map((t, i) => {
              const p = hp[i];
              return (
                <div key={t.name} className="chart-tip-row">
                  <i style={{ background: t.color }} />
                  <span>{t.name}</span>
                  <strong>{p ? `${p.bx.toFixed(1)}, ${p.by.toFixed(1)} · 높이 ${p.dz.toFixed(1)}` : "-"}</strong>
                </div>
              );
            })}
            {dist !== null && (
              <div className="chart-tip-row">
                <span>평면 차이</span>
                <strong>{dist.toFixed(2)} mm</strong>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
