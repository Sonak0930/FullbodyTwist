/**
 * 배 옆모습 아이콘 + 지금 작업 칸 위치 (2026-12-15).
 * 작업 위치 카드의 "배 길이 막대"(f-pos)와 파란 칸 이름 글자를 대신한다.
 * 컨테이너선(KCS) 모양을 단순화한 아이콘: 선미 쪽 거주구·굴뚝, 갑판 위 컨테이너, 구상선수.
 * 좌현(P)은 밖에서 보면 선수가 왼쪽이라 좌우를 뒤집는다. 점의 높이 = 칸 높이(z).
 */
const X_AP = -6, LEN = 244.5; // 칸 x 범위 (선미 끝 ~ 선수 끝, m)
const Z_DECK = 23.5; // 갑판 높이 (m)
const IX0 = 6, IX1 = 234; // 아이콘에서 선미 끝 ~ 선수 끝
const KEEL = 34, DECK = 15;

const HULL =
  "M6,15 L4,15 L5,24 Q7,31 16,34 L214,34 Q222,34 226,31.5 Q231,31 231.5,28 Q231,25.5 227,25 L234,13 L229,15 Z";
const CONTAINERS = [44, 60, 76, 92, 108, 124, 140, 156, 172, 188, 204].map((x, i) => (
  <rect key={x} x={x} y={i === 10 ? 11 : 8} width={14} height={i === 10 ? 4 : 7} rx={0.6} />
));

export function ShipSideIcon({ side, x, z }: { side: "P" | "S"; x: [number, number] | null; z: number | null }) {
  const r = x ? Math.min(1, Math.max(0, ((x[0] + x[1]) / 2 - X_AP) / LEN)) : null;
  const cx = r == null ? null : IX0 + r * (IX1 - IX0);
  const cy = z == null ? 24 : KEEL - (Math.min(Z_DECK, Math.max(0, z)) / Z_DECK) * (KEEL - DECK);
  return (
    <svg className="ship-side-icon" viewBox="0 0 240 38" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <g transform={side === "P" ? "translate(240,0) scale(-1,1)" : undefined}>
        <g className="ssi-box">{CONTAINERS}</g>
        {/* 선미 거주구 + 굴뚝 */}
        <path className="ssi-house" d="M24,15 L24,3 L37,3 L37,15 Z M22,3 L39,3 L39,1.5 L22,1.5 Z" />
        <path className="ssi-house" d="M12,15 L13.5,5 L19,5 L19,15 Z" />
        <path className="ssi-hull" d={HULL} />
        <line className="ssi-water" x1={0} y1={27} x2={240} y2={27} />
        {cx != null && (
          <g>
            <line className="ssi-mark-line" x1={cx} y1={0} x2={cx} y2={37} />
            <circle className="ssi-pulse" cx={cx} cy={cy} r={4} />
            <rect className="ssi-dot" x={cx - 3} y={cy - 3} width={6} height={6} rx={1.2} />
          </g>
        )}
      </g>
    </svg>
  );
}
