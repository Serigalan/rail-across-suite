import { useEffect, useMemo } from 'react'
import { trackLength } from '@rail-across/core/track'
import { METRE, SchematicNet, fitView, useSchematicNet, useSchematicView } from '@rail-across/plan/schematic'
import { labelOf } from '../model/domain.js'
import { BaliseSymbol, DerailerSymbol, DetectionSymbol, SANS, SignalSymbol } from './planSymbols.jsx'
import { isClearanceMarker } from '../model/clearanceMarkers.js'
import { signalSymbolOf, symbolLength } from './symbols.js'

/**
 * The schematic view: the net as @rail-across/plan's schematic view draws it
 * in every tool — the strip of the core's schematic layout, its lines lanes
 * along the longest of them, every switch a 45° connection, the length along
 * the lanes to scale, drawn once to one scale both ways and zoomed as a
 * whole — and on it the signalling in the symbols of a signalling plan
 * (planSymbols.jsx), the stopping places bands under their tracks. It shows,
 * picks and highlights as the site plan does; setting anew is the site
 * plan's. Wheel zooms, a drag moves.
 */

/** From a track to the axis of a symbol beside it [units]. */
const SIDE = 12
/** How far from a symbol a click still picks it [px on the screen]. */
const PICK_PX = 14
/** How near an end of its track an object still stands at that end [m]. */
const END_REACH = 1
/** The zoom an object chosen in a list is shown at, the least: its symbols at their size. */
const CLOSE_ZOOM = 1

/** Which way, on the screen, a side of a track lies: 1 below, -1 above, 0 on it. */
const sideY = (side, dir) => (side === 'left' ? -dir : side === 'right' ? dir : 0)

export default function SchematicView({ net, platforms, domain, selection, highlight, pending, onPick, fitKey, focus, t }) {
  const schema = useSchematicNet({ tracks: net.tracks, switches: net.switches, platforms, endMarks: net.endMarks })
  const { layout, laneY, laneSpan, strip, place, switchesAt } = schema
  // The whole strip in view, both ways: when it is first there, and again on asking.
  const { ref, size, view, setView, handlers } = useSchematicView({
    layout,
    fit: (sz) => (layout ? fitView(sz, layout.extent, laneSpan) : null),
    fitKey,
    onClick: (x, y) => {
      const hit = pickAt(x, y)
      onPick?.(hit ? { collection: hit.collection, id: hit.id } : null)
    },
  })
  const measured = size != null

  // An object chosen in a list is brought into view, close enough to tell it
  // from its neighbours; what reaches further — a way — as a whole.
  useEffect(() => {
    if (!layout || !measured || !focus) return
    if (focus.fit) {
      const xs = focus.fit.map(loc => layout.stationX(loc.trackId, loc.station)).filter(x => x != null)
      if (!xs.length) return
      setView(fitView(size, [Math.min(...xs), Math.max(...xs)], laneSpan, { padX: 160 }))
      return
    }
    const at = focus.at
    if (at?.anchor !== 'station') return
    const x = layout.stationX(at.trackId, at.station)
    if (x == null) return
    setView(v => {
      const z = Math.max(v?.z ?? CLOSE_ZOOM, CLOSE_ZOOM)
      const lane = layout.sectionOfTrack.get(at.trackId)?.lane
      return { z, tx: size.w / 2 - x * METRE * z, ty: size.h / 2 - (lane != null ? laneY(lane) : 0) * z }
    })
    // Only a new focus moves the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  // Every object of the domain where the strip has its track: its point, its side, which way it acts.
  const marks = useMemo(() => {
    if (!place) return []
    const out = []
    const put = (collection, obj, loc, extra = {}) => {
      if (loc?.anchor !== 'station') return
      const p = place.at(loc.trackId, loc.station)
      if (!p) return
      const sy = sideY(loc.side, p.dir)
      // Along x the way it acts: with the stationing (up) or against it.
      const ax = (loc.direction === 'down' ? -1 : 1) * p.dir
      // At an end of its track: which way along x is out of it; 0 elsewhere.
      const track = layout.trackById.get(loc.trackId)
      const end = !track ? 0 : loc.station >= trackLength(track) - END_REACH ? p.dir : loc.station <= END_REACH ? -p.dir : 0
      out.push({ collection, obj, x: p.x, y: p.y, sy, ax, angle: p.angle, end, ...extra })
    }
    // A clearance marker is the site plan's alone.
    for (const s of domain.collections.signals.filter(x => !isClearanceMarker(x))) put('signals', s, s.at, { symbol: signalSymbolOf(s) })
    for (const d of domain.collections.detectionPoints) put('detectionPoints', d, d.at)
    for (const b of domain.collections.balises) put('balises', b, b.at)
    for (const e of domain.collections.switchElements) if (e.derailer) put('switchElements', e, e.derailer.at)
    return out
  }, [domain, layout, place])

  if (!view || !layout || !strip) return <div ref={ref} className="schema" />
  const { z } = view
  // In the drawing's units; the group they are drawn in zooms them.
  const X = (x) => x * METRE
  const Y = (y) => y
  const pts = (list) => list.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('')
  const isSel = (collection, id) => (selection?.collection === collection && selection.id === id) || !!highlight?.ids?.includes(id)

  /**
   * Where a mark's symbol is drawn on the screen: on its track, a signal beside
   * it on its side — a virtual one, which has no side, on the track, its circle
   * about its point.
   */
  const symbolAt = (mk) => {
    if (mk.symbol?.kind === 'virtual') return [X(mk.x) - (mk.ax * symbolLength(mk.symbol)) / 2, Y(mk.y)]
    if (mk.collection === 'signals') return [X(mk.x), Y(mk.y) + (mk.sy || 1) * SIDE]
    return [X(mk.x), Y(mk.y)]
  }
  /** What a click picks: in the drawing's units, within PICK_PX on the screen. */
  const pickAt = (qx, qy) => {
    const px = (qx - view.tx) / z, py = (qy - view.ty) / z
    const reach = PICK_PX / z
    let best = null
    for (const mk of marks) {
      const [sx, sy] = symbolAt(mk)
      // A signal is picked along its whole symbol, not only at its foot.
      const len = mk.symbol ? symbolLength(mk.symbol) : 0
      const cx = sx + (mk.ax * len) / 2
      const d = Math.max(0, Math.abs(px - cx) - len / 2) + Math.abs(py - sy)
      if (d < reach && (!best || d < best.d)) best = { d, collection: mk.collection, id: mk.obj.id }
    }
    if (best) return best
    for (const it of switchesAt) {
      const d = Math.hypot(px - X(it.x), py - Y(laneY(it.node.lane)))
      if (d < reach && (!best || d < best.d)) best = { d, collection: 'switches', id: it.node.sw.switchId }
    }
    if (best) return best
    // A stopping place along its band.
    for (const h of domain.collections.stoppingPlaces) {
      const line = place.stretch(h.at.trackId, h.at.startStation, h.at.endStation).map(([x, y]) => [X(x), Y(y)])
      for (let i = 1; i < line.length; i++) {
        const d = toSegment(px, py, line[i - 1], line[i])
        if (d < (PICK_PX / 2 + 2) / z && (!best || d < best.d)) best = { d, collection: 'stoppingPlaces', id: h.id }
      }
    }
    return best
  }

  return (
    <div ref={ref} className="schema" {...handlers}>
      <svg className="schema-svg" role="img" aria-label={t('view_schema')} style={{ '--schema-zoom': z }}>
        <g transform={`translate(${view.tx.toFixed(1)} ${view.ty.toFixed(1)}) scale(${z})`}>
          <g className="schema-places">
            {domain.collections.stoppingPlaces.map(h => {
              const line = place.stretch(h.at.trackId, h.at.startStation, h.at.endStation)
              return line.length > 1
                ? <path key={h.id} d={pts(line)} className={`schema-place${isSel('stoppingPlaces', h.id) ? ' is-selected' : ''}`} />
                : null
            })}
          </g>
          <Highlight highlight={highlight} strip={strip} place={place} pts={pts} />
          <SchematicNet net={schema} isSwitchSelected={(id) => isSel('switches', id)} />
          <g className="schema-marks">
            {marks.map(mk => (
              <Mark key={`${mk.collection}:${mk.obj.id}`} mk={mk} at={symbolAt(mk)} sel={isSel(mk.collection, mk.obj.id)} drafted={!!pending?.has(mk.obj.id)} t={t} />
            ))}
          </g>
        </g>
      </svg>
    </div>
  )
}

/** Distance of a point from a segment [px]. */
function toSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  const k = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy))
}


/** What is chosen, under the net: a route's or overlap's tracks, a section's stretches. */
function Highlight({ highlight, strip, place, pts }) {
  if (!highlight) return null
  const runs = new Set(highlight.runs ?? [])
  return (
    <g className="schema-highlight">
      {strip.items.filter(it => it.kind === 'line' && it.trackIds.some(id => runs.has(id))).map((it, i) => (
        <path key={`r${i}`} d={pts(it.pts)} className="schema-run" />
      ))}
      {(highlight.ways ?? []).flatMap((w, i) => w.pieces.map((p, j) => {
        const line = place.stretch(p.trackId, p.from, p.to)
        return line.length > 1 ? <path key={`w${i}-${j}`} d={pts(line)} className={`schema-way${w.strong ? ' is-strong' : ''}`} /> : null
      }))}
      {(highlight.stretches ?? []).map((s, i) => {
        const line = place.stretch(s.trackId, s.from, s.to)
        return line.length > 1 ? <path key={`s${i}`} d={pts(line)} className={`schema-stretch${s.tone ? ` schema-stretch-${s.tone}` : ''}`} /> : null
      })}
    </g>
  )
}

/** One object in its symbol, in the primary colour when chosen or drafted (a preview); a signal's name beyond its screen. */
function Mark({ mk, at: [x, y], sel, drafted, t }) {
  const fg = sel || drafted ? 'var(--color-primary)' : 'var(--plan-mark)'
  const bg = 'var(--ui-surface)'
  const cls = `schema-mark${sel || drafted ? ' is-selected' : ''}${drafted ? ' is-pending' : ''}`
  if (mk.collection === 'signals') {
    const name = mk.obj.name ? labelOf('signals', mk.obj, t) : null
    const len = symbolLength(mk.symbol)
    const virtual = mk.symbol.kind === 'virtual'
    return (
      <g className={cls}>
        <g transform={`translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${mk.ax},1)`}>
          <SignalSymbol symbol={mk.symbol} ax={mk.ax} fg={fg} bg={bg} />
        </g>
        {name && virtual && (
          // A virtual signal on its track, its name along the track: at an end of the track beyond it, elsewhere above it.
          <text transform={`translate(${(x + (mk.ax * len) / 2).toFixed(1)},${y.toFixed(1)}) rotate(${(mk.angle ?? 0).toFixed(1)})`}
            x={mk.end * (len / 2 + 4)} y={mk.end ? 0 : -7} dominantBaseline={mk.end ? 'central' : undefined}
            textAnchor={mk.end > 0 ? 'start' : mk.end < 0 ? 'end' : 'middle'} className="schema-name" style={{ fontFamily: SANS }}>{name}</text>
        )}
        {name && !virtual && (
          // Beyond the screen, turned the way the signal acts, as the symbols' texts are: upright with the signal, its foot below.
          <text transform={`translate(${(x + mk.ax * (len + 7)).toFixed(1)},${y.toFixed(1)}) rotate(${90 * mk.ax})`} textAnchor="middle"
            dominantBaseline="central" className="schema-name" style={{ fontFamily: SANS }}>{name}</text>
        )}
      </g>
    )
  }
  const sy = mk.sy || 1
  // Turned with its track: on a switch's diagonal along it, not along the lanes.
  const turn = mk.angle ? ` rotate(${mk.angle.toFixed(1)})` : ''
  return (
    <g className={cls} transform={`translate(${x.toFixed(1)},${y.toFixed(1)})${turn}`}>
      {mk.collection === 'detectionPoints' && <DetectionSymbol kind={mk.obj.kind} fg={fg} bg={bg} />}
      {mk.collection === 'balises' && <BaliseSymbol balise={mk.obj} sy={sy} fg={fg} bg={bg} />}
      {mk.collection === 'switchElements' && <DerailerSymbol sy={sy} fg={fg} />}
    </g>
  )
}
