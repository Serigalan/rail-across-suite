import { useMemo } from 'react'
import { METRE, SchematicNet, fitView, useSchematicNet, useSchematicView } from '@rail-across/plan/schematic'
import { areaColor, BINDING_COLOR } from './plan.js'

/**
 * The schematic plan of a stretch (decision 0014): the variant's net as
 * @rail-across/plan's schematic view draws it in every tool — as the
 * Signalling-Tool's, one scale both ways, every switch a 45° connection,
 * zoomed as a whole — in a box of a fixed aspect ratio, and on it the
 * conflict areas coloured by how many trains hold them and the binding
 * elements of the critical chain, each with its number. The marks and the
 * places' names keep their size on the screen. It shows the stretch's areas
 * first; the wheel zooms about the pointer, a drag moves it.
 */

/** The box's width to its height. */
const ASPECT = 3
/** The box before it is measured [px]. */
const SIZE = { w: 1000, h: 1000 / ASPECT }
/** The row of the places' names above the strip [px]. */
const TOP = 24
/** How much of the areas' width is added on either side, fitting them. */
const MARGIN = 0.15

export default function ConflictPlan({ record, stations, marks, t }) {
  const schema = useSchematicNet({ tracks: record?.tracks, switches: record?.switches, platforms: record?.platforms, endMarks: record?.endMarks })
  const { layout, laneSpan, place } = schema
  // What the areas reach along the strip, fitted with a margin; the whole strip where there are none.
  const fit = useMemo(() => {
    if (!layout) return null
    const xs = [...marks.areas, ...marks.binding].flatMap(m => m.stretches)
      .flatMap(s => [layout.stationX(s.trackId, s.lo), layout.stationX(s.trackId, s.hi)]).filter(Number.isFinite)
    if (!xs.length) return layout.extent
    const [a, b] = [Math.min(...xs), Math.max(...xs)]
    const m = Math.max((b - a) * MARGIN, 100)
    return [a - m, b + m]
  }, [layout, marks])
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
            {marks.areas.flatMap(a => a.stretches.map((s, j) => (
              <path key={`${a.key}-${j}`} d={pts(lineOf(s))} className="cap-plan-area" stroke={areaColor(a.trains)}>
                <title>{t('area_title', { n: a.trains })}</title>
              </path>
            )))}
            {marks.binding.flatMap(b => b.stretches.map((s, j) => (
              <path key={`b-${b.after}-${j}`} d={pts(lineOf(s))} className="cap-plan-binding" stroke={BINDING_COLOR} />
            )))}
          </g>
          {[...new Map(marks.binding.map(b => [b.n, b])).values()].map(b => {
            const s = b.stretches[0]
            const p = s && place.at(s.trackId, (s.lo + s.hi) / 2)
            if (!p) return null
            return (
              <g key={`n-${b.n}`} transform={`translate(${sx(p.x).toFixed(1)},${(sy(p.y) - 14).toFixed(1)})`}>
                <circle r={8} fill={BINDING_COLOR} />
                <text textAnchor="middle" dy={4} fill="#fff" fontSize={10} fontWeight={600}>{b.n}</text>
              </g>
            )
          })}
          {names.map((n, i) => <text key={i} x={n.x} y={14} textAnchor="middle" className="cap-plan-name">{n.name}</text>)}
        </svg>
      </div>
      <div className="cap-plan-legend">
        {[2, 3, 4].map(n => <span key={n}><i style={{ background: areaColor(n) }} />{t(n >= 4 ? 'legend_area_more' : 'legend_area_n', { n })}</span>)}
        <span><i style={{ background: BINDING_COLOR }} />{t('legend_binding')}</span>
        <span className="ui-muted">{t('plan_hint')}</span>
      </div>
    </div>
  )
}
