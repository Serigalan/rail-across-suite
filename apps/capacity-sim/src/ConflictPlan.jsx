import { useMemo } from 'react'
import { METRE, SchematicNet, fitView, useSchematicNet, useSchematicView } from '@rail-across/plan/schematic'
import { areaColor, BINDING_COLOR, rateColor, RATE_CLASSES, resourceStretches } from './plan.js'
import { percent } from './study.js'

/**
 * The schematic plans of the Kapazitäts-Sim: the variant's net as
 * @rail-across/plan's schematic view draws it in every tool — as the
 * Signalling-Tool's, one scale both ways, every switch a 45° connection,
 * zoomed as a whole — in a box of a fixed aspect ratio, and on it what the
 * sim marks: on a stretch's plan (decision 0013) the conflict areas coloured
 * by how many trains hold them and the binding elements of the critical
 * chain, each with its number; on a station's sketch its tracks and track
 * sections coloured by how much of the period they are held. The marks and
 * the places' names keep their size on the screen. A plan shows what it
 * marks first; the wheel zooms about the pointer, a drag moves it.
 */

/** The box's width to its height. */
const ASPECT = 3
/** The box before it is measured [px]. */
const SIZE = { w: 1000, h: 1000 / ASPECT }
/** The row of the places' names above the strip [px]. */
const TOP = 24
/** How much of the marks' width is added on either side, fitting them. */
const MARGIN = 0.15

/** A stretch's plan: its conflict areas and the binding elements of its critical chain. */
export default function ConflictPlan({ record, stations, marks, t }) {
  const lines = [
    ...marks.areas.flatMap(a => a.stretches.map((s, j) => ({ key: `${a.key}-${j}`, stretch: s, color: areaColor(a.trains), className: 'cap-plan-area', title: t('area_title', { n: a.trains }) }))),
    ...marks.binding.flatMap(b => b.stretches.map((s, j) => ({ key: `b-${b.after}-${j}`, stretch: s, color: BINDING_COLOR, className: 'cap-plan-binding' }))),
  ]
  const numbers = [...new Map(marks.binding.map(b => [b.n, b])).values()].filter(b => b.stretches[0]).map(b => ({ n: b.n, stretch: b.stretches[0], color: BINDING_COLOR }))
  const legend = [
    ...[2, 3, 4].map(n => ({ color: areaColor(n), label: t(n >= 4 ? 'legend_area_more' : 'legend_area_n', { n }) })),
    { color: BINDING_COLOR, label: t('legend_binding') },
  ]
  return <PlanBox record={record} stations={stations} lines={lines} numbers={numbers} legend={legend} t={t} />
}

/**
 * A station's sketch: its tracks and track sections (stationOccupancy's
 * resources) coloured by how much of the period each is held, its name over
 * it in their title.
 */
export function StationPlan({ record, stations, held, label, language, t }) {
  const lines = held.flatMap(r => resourceStretches(r.resource, record).map((s, j) => ({
    key: `${r.resource}-${j}`, stretch: s, color: rateColor(r.rate), className: 'cap-plan-area',
    title: `${label(r.resource)}: ${percent(r.rate, language)} · ${t('stretch_trains', { n: r.trains.length })}`,
  })))
  const legend = RATE_CLASSES.map(c => ({ color: c.color, label: t(c.label) }))
  return <PlanBox record={record} stations={stations} lines={lines} numbers={[]} legend={legend} t={t} />
}

/**
 * The box of a plan: the net, and on it `lines` — [{ key, stretch, color,
 * className, title? }] stretches of track — and `numbers` — [{ n, stretch,
 * color }] a number in a circle over the middle of a stretch —, fitted to
 * what they reach; under it the legend.
 */
function PlanBox({ record, stations, lines, numbers, legend, t }) {
  const schema = useSchematicNet({ tracks: record?.tracks, switches: record?.switches, platforms: record?.platforms, endMarks: record?.endMarks })
  const { layout, laneSpan, place } = schema
  // What the marks reach along the strip, fitted with a margin; the whole strip where there are none.
  const reach = lines.map(l => l.stretch)
  const reachKey = reach.map(s => `${s.trackId}:${s.lo}-${s.hi}`).join('|')
  const fit = useMemo(() => {
    if (!layout) return null
    const xs = reach.flatMap(s => [layout.stationX(s.trackId, s.lo), layout.stationX(s.trackId, s.hi)]).filter(Number.isFinite)
    if (!xs.length) return layout.extent
    const [a, b] = [Math.min(...xs), Math.max(...xs)]
    const m = Math.max((b - a) * MARGIN, 100)
    return [a - m, b + m]
    // the marks as they read, not the array they are on each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, reachKey])
  const { ref, view, handlers } = useSchematicView({
    layout,
    fit: (size) => (fit ? fitView(size, fit, laneSpan, { padX: 40, padY: 40, top: TOP }) : null),
    fitKey: fit?.join('|'),
    initial: SIZE,
  })
  if (!layout || !place || !view) return <p className="ui-muted">{t('plan_none')}</p>

  const { z, tx, ty } = view
  // In the drawing's units, inside the group that zooms them; on the screen, for what keeps its size.
  const pts = (list) => list.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * METRE).toFixed(1)},${y.toFixed(1)}`).join('')
  const sx = (x) => tx + x * METRE * z
  const sy = (y) => ty + y * z
  const lineOf = (s) => place.stretch(s.trackId, s.lo, s.hi)
  // The places' names above the lanes, where the strip has a track of theirs.
  const names = (stations ?? []).filter(s => s.kind !== 'end').map(s => {
    const tr = s.tracks[0] ?? (s.platforms[0] && { id: s.platforms[0].trackId, at: s.platforms[0].at })
    const p = tr && place.at(tr.id, tr.at ?? (tr.length ?? 0) / 2)
    return p ? { name: s.name, x: sx(p.x) } : null
  }).filter(Boolean)

  return (
    <div className="cap-plan">
      <div ref={ref} className="schema cap-plan-box" style={{ aspectRatio: ASPECT }} {...handlers}>
        <svg className="schema-svg" role="img" aria-label={t('plan')} style={{ '--schema-zoom': z }}>
          <g transform={`translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${z})`}>
            <SchematicNet net={schema} />
            {lines.map(l => (
              <path key={l.key} d={pts(lineOf(l.stretch))} className={l.className} stroke={l.color}>
                {l.title && <title>{l.title}</title>}
              </path>
            ))}
          </g>
          {numbers.map(b => {
            const p = place.at(b.stretch.trackId, (b.stretch.lo + b.stretch.hi) / 2)
            if (!p) return null
            return (
              <g key={`n-${b.n}`} transform={`translate(${sx(p.x).toFixed(1)},${(sy(p.y) - 14).toFixed(1)})`}>
                <circle r={8} fill={b.color} />
                <text textAnchor="middle" dy={4} fill="#fff" fontSize={10} fontWeight={600}>{b.n}</text>
              </g>
            )
          })}
          {names.map((n, i) => <text key={i} x={n.x} y={14} textAnchor="middle" className="cap-plan-name">{n.name}</text>)}
        </svg>
      </div>
      <div className="cap-plan-legend">
        {legend.map(l => <span key={l.label}><i style={{ background: l.color }} />{l.label}</span>)}
        <span className="ui-muted">{t('plan_hint')}</span>
      </div>
    </div>
  )
}
