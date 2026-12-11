import { STATUS_COLOR } from '@rail-across/core/track'
import { LEG, METRE } from './useSchematic.js'

/**
 * The net of a schematic view, in the drawing's units (useSchematic.js): its
 * tracks in their planning status, the switches' triangles, dots and numbers,
 * the platforms, the buffer stops and the tracks' names where there is room
 * for them. It is drawn inside the group that zooms it; the classes are
 * plan.css's (`.schema-*`).
 *
 * @param {object} props
 * @param {object} props.net           useSchematicNet's
 * @param {Function} [props.isSwitchSelected]  (switchId) → whether the switch is chosen
 */
export default function SchematicNet({ net, isSwitchSelected = () => false }) {
  const { strip, laneY, buffers, switchesAt } = net
  if (!strip) return null
  const pts = (list) => list.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * METRE).toFixed(1)},${y.toFixed(1)}`).join('')
  return (
    <g className="schema-net">
      {strip.items.map((it, i) => {
        if (it.kind === 'line') return <path key={i} d={pts(it.pts)} className="schema-track" style={statusStyle(it.status)} />
        if (it.kind === 'fill') return <path key={i} d={`${pts(it.pts)}Z`} className="schema-wedge" style={statusFill(it.status)} />
        if (it.kind === 'platform') {
          return <rect key={i} x={it.x0 * METRE} y={it.y0} width={Math.max(0, (it.x1 - it.x0) * METRE)} height={it.y1 - it.y0} className="schema-platform" />
        }
        return null
      })}
      {switchesAt.map((it, i) => {
        const sel = isSwitchSelected(it.node.sw.switchId)
        const x = it.x * METRE, y = laneY(it.node.lane)
        if (it.kind === 'dot') return <circle key={`d${i}`} cx={x} cy={y} r={sel ? 4.5 : 2.5} className={`schema-switch${sel ? ' is-selected' : ''}`} />
        if (it.kind === 'switch') {
          // Beyond its triangle, in the angle on the side the branch leaves to.
          return (
            <text key={`s${i}`} x={x + it.sx * (LEG + 4)} y={it.sy > 0 ? y + 11 : y - 4} textAnchor={it.sx > 0 ? 'start' : 'end'}
              className={`schema-switch-label${sel ? ' is-selected' : ''}`}>{it.t}</text>
          )
        }
        return <text key={`l${i}`} x={x} y={it.y} textAnchor="middle" className={`schema-switch-label${sel ? ' is-selected' : ''}`}>{it.t}</text>
      })}
      {buffers.map(b => (
        // A buffer stop: the bar across its track at its face, its two ends turned back towards the trains.
        <path key={b.id} d="M-4,-6 H0 V6 H-4" className="schema-buffer"
          transform={`translate(${(b.x * METRE).toFixed(1)},${b.y.toFixed(1)}) rotate(${b.angle.toFixed(1)}) scale(${b.out},1)`} />
      ))}
      {strip.items.filter(it => it.kind === 'label' && it.track && it.room * METRE > it.t.length * 6.5 + 10).map((it, i) => (
        <text key={`t${i}`} x={it.x * METRE} y={it.y} textAnchor="middle" className="schema-track-label">{it.t}</text>
      ))}
    </g>
  )
}

const statusStyle = (status) => (status && status !== 'existing' ? { stroke: STATUS_COLOR[status] } : undefined)
const statusFill = (status) => (status && status !== 'existing' ? { fill: STATUS_COLOR[status] } : undefined)
