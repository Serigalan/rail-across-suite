import { useI18n } from '../../locales/i18nContext'
import { PALETTE } from '../../styles/palette'

const W = 320
const H = 150
const PAD = { l: 34, r: 6, t: 8, b: 20 }

/**
 * One cross section of the earthwork, looking along the stationing: the
 * ground, the design (formation and slopes) and the areas between them —
 * fill and cut in their colours.
 */
export default function RoadSectionChart({ section }) {
  const { num } = useI18n()
  const { design, ground } = section
  const all = [...design, ...ground]
  const o0 = Math.min(...design.map(p => p[0])) - 3, o1 = Math.max(...design.map(p => p[0])) + 3
  const inside = all.filter(p => p[0] >= o0 && p[0] <= o1)
  let z0 = Math.min(...inside.map(p => p[1])), z1 = Math.max(...inside.map(p => p[1]))
  if (z1 - z0 < 2) { z0 -= 1; z1 += 1 }
  // The same scale across and up, where the box allows: a slope looks as steep as it is.
  const sx = (W - PAD.l - PAD.r) / (o1 - o0), sz = (H - PAD.t - PAD.b) / (z1 - z0)
  const k = Math.min(sx, sz)
  const x = (o) => PAD.l + (o - o0) * sx
  const y = (z) => H - PAD.b - (z - z0) * (sx === k ? k : sz)
  const line = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(' ')
  const groundIn = ground.filter(p => p[0] >= o0 && p[0] <= o1)
  // The area between design and ground, as one polygon: the design out, the ground back.
  const between = [...design, ...[...ground.filter(p => p[0] > design[0][0] && p[0] < design[design.length - 1][0])].reverse()]
  const kind = section.fill >= section.cut ? 'fill' : 'cut'
  return (
    <svg className="road-section" viewBox={`0 0 ${W} ${H}`} width="100%" role="img">
      <path d={`${line(between)} Z`} fill={kind === 'fill' ? PALETTE.earthworkFill : PALETTE.earthworkCut} fillOpacity={0.35} stroke="none" />
      <path d={line(groundIn)} fill="none" stroke={PALETTE.roadGround} strokeWidth={1.5} />
      <path d={line(design)} fill="none" stroke={PALETTE.roadAxis} strokeWidth={2} />
      <text x={PAD.l - 3} y={PAD.t + 9} textAnchor="end" fontSize={9} fill="currentColor">{num(z1, { digits: 1 })}</text>
      <text x={PAD.l - 3} y={H - PAD.b} textAnchor="end" fontSize={9} fill="currentColor">{num(z0, { digits: 1 })}</text>
      <text x={PAD.l} y={H - 5} fontSize={9} fill="currentColor">{num(o0, { digits: 0 })} m</text>
      <text x={W - PAD.r} y={H - 5} textAnchor="end" fontSize={9} fill="currentColor">{num(o1, { digits: 0 })} m</text>
    </svg>
  )
}
