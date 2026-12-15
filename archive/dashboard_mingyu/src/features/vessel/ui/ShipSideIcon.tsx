/**
 * 배 옆모습 아이콘 + 지금 작업 칸 위치 (2026-12-15).
 * 작업 위치 카드의 "배 길이 막대"(f-pos)와 파란 칸 이름 글자를 대신한다.
 * 우리 배 = 멤브레인형 LNG 운반선 (kcs_sim/ship_topside.js와 같은 배치, AP 기준 m):
 *  선미 거주구·연돌(기관실 x 10–35.6 위), 트렁크 갑판(x 38–189, 높이 23.5 m)과 화물창 4개의 액체·가스 돔,
 *  앞쪽 벤트 마스트, 선수루(갑판 19 → 23.5 m), 앞 마스트, 구상선수. 컨테이너 없음.
 * 좌현(P)은 밖에서 보면 선수가 왼쪽이라 좌우를 뒤집는다. 점의 높이 = 칸 높이(z).
 */
const X_AP = -6, LEN = 244.5; // 칸 x 범위 (선미 끝 ~ 선수 끝, m)
const SX = 228 / LEN; // 아이콘 단위 / m (길이)
const SZ = 0.84; // 아이콘 단위 / m (높이)
const ix = (x: number) => 6 + (x - X_AP) * SX;
const iy = (z: number) => 34 - z * SZ;
const KEEL = iy(0), DECK = iy(19), TRUNK = iy(23.5);

const f = (n: number) => n.toFixed(1);
// 선체: 선미 트랜섬 → 갑판(19 m) → 선수루(23.5 m) → 선수 → 구상선수 → 용골
const HULL =
  `M${f(ix(-6))},${f(DECK)} L${f(ix(176))},${f(DECK)} L${f(ix(189))},${f(TRUNK)} L234,${f(TRUNK - 0.8)} ` +
  `L227,25 Q231,25.5 231.5,28 Q231,31 226,31.5 Q222,34 214,34 L16,${f(KEEL)} Q7,31 5,24 Z`;
// 트렁크 갑판 (화물창 위로 솟은 상자)
const TRUNK_D = `M${f(ix(38))},${f(DECK)} L${f(ix(38))},${f(TRUNK)} L${f(ix(189))},${f(TRUNK)} L${f(ix(189))},${f(DECK)} Z`;
// 거주구 (기관실 위, 7층쯤) + 브리지 날개 + 연돌
const HOUSE = `M${f(ix(13))},${f(DECK)} L${f(ix(13))},${f(iy(36))} L${f(ix(34))},${f(iy(36))} L${f(ix(34))},${f(DECK)} Z ` +
  `M${f(ix(12))},${f(iy(36))} L${f(ix(35.5))},${f(iy(36))} L${f(ix(35.5))},${f(iy(37.5))} L${f(ix(12))},${f(iy(37.5))} Z`;
const FUNNEL = `M${f(ix(3))},${f(DECK)} L${f(ix(5))},${f(iy(37))} L${f(ix(11))},${f(iy(37))} L${f(ix(11))},${f(DECK)} Z`;
// 화물창 4개 가운데의 액체 돔(큰 것)·가스 돔(작은 것)
const TANKS: [number, number][] = [[38, 72.8], [75.2, 116.8], [119.2, 160.8], [163.2, 206]];
const DOMES = TANKS.map(([a, b]) => {
  const c = (a + b) / 2;
  return `M${f(ix(c - 4))},${f(TRUNK)} L${f(ix(c - 3.4))},${f(iy(27))} L${f(ix(c + 0.6))},${f(iy(27))} L${f(ix(c + 1.2))},${f(TRUNK)} Z ` +
    `M${f(ix(c + 2.5))},${f(TRUNK)} L${f(ix(c + 2.5))},${f(iy(25.8))} L${f(ix(c + 5))},${f(iy(25.8))} L${f(ix(c + 5))},${f(TRUNK)} Z`;
}).join(" ");

export function ShipSideIcon({ side, x, z }: { side: "P" | "S"; x: [number, number] | null; z: number | null }) {
  const r = x ? Math.min(1, Math.max(0, ((x[0] + x[1]) / 2 - X_AP) / LEN)) : null;
  const cx = r == null ? null : ix(X_AP + r * LEN);
  const cy = iy(z == null ? 12 : Math.min(23.5, Math.max(0, z)));
  return (
    <svg className="ship-side-icon" viewBox="0 0 240 38" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <g transform={side === "P" ? "translate(240,0) scale(-1,1)" : undefined}>
        <path className="ssi-house" d={FUNNEL} />
        <path className="ssi-house" d={HOUSE} />
        {/* 앞 벤트 마스트 · 선수 마스트 */}
        <line className="ssi-mast" x1={ix(186)} y1={TRUNK} x2={ix(186)} y2={iy(36)} />
        <line className="ssi-mast" x1={ix(226)} y1={TRUNK} x2={ix(226)} y2={iy(31)} />
        <path className="ssi-dome" d={DOMES} />
        <path className="ssi-trunk" d={TRUNK_D} />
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
