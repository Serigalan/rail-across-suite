import { useEffect, useMemo, useRef, useState } from 'react'
import { schematicLayout, schematicPlacer, schematicStrip } from '@rail-across/core/schematic'
import { bufferStopStations, trackLength } from '@rail-across/core/track'

/**
 * The schematic view of a net on the screen, as every tool shows it: the
 * strip of the core's schematic layout drawn once to one scale both ways — a
 * metre along the lanes one unit (METRE), two lanes GAP apart, every symbol
 * and text its size — and shown zoomed as a whole: zoomed out, all of it is
 * smaller together, its 45° connections and its proportions as they are.
 * The Signalling-Tool draws its signalling on it, the Kapazitäts-Sim its
 * conflict areas.
 */

/** A metre along the lanes, in the drawing's units — a pixel each at a zoom of 1. */
export const METRE = 1
/** Spacing of two lanes [units]. */
export const GAP = 52
/** The legs of a switch's triangle [units]. */
export const LEG = 10
/** How far from the reference a track may lie and still be drawn [m]. */
export const CORRIDOR = 1000
const MIN_ZOOM = 0.002
const MAX_ZOOM = 20
/** A zoom within what the view allows. */
export const zoomed = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/**
 * The net laid out, its strip and where things go on it:
 * { layout, laneY, laneSpan, strip, place, buffers, switchesAt } — null
 * pieces where nothing can be drawn. `buffers` the buffer stops at their
 * faces, the track running on behind them to its end; `switchesAt` the
 * strip's items that stand for a switch.
 *
 * @param {object} net  { tracks, switches, platforms, endMarks }
 */
export function useSchematicNet({ tracks, switches, platforms, endMarks }) {
  const layout = useMemo(() => ((tracks ?? []).length
    ? schematicLayout({ tracks, switches: switches ?? [], platforms: platforms ?? [], corridor: CORRIDOR })
    : null), [tracks, switches, platforms])
  // The lanes in use, closed up: neighbouring tracks are one gap apart, the lanes about y = 0.
  const { laneY, laneSpan } = useMemo(() => {
    if (!layout) return { laneY: () => 0, laneSpan: 0 }
    const used = new Set()
    for (const st of layout.strands) {
      if (st.lane != null && !st.connector) for (const sc of st.sections) if (sc.lane != null) used.add(sc.lane)
    }
    for (const n of layout.nodes) if (n.lane != null) used.add(n.lane)
    const lanes = [...used].sort((a, b) => a - b)
    return {
      laneY: (lane) => {
        let rank = lanes.indexOf(lane)
        if (rank < 0) rank = lanes.filter(l => l < lane).length - 0.5
        return -(rank - (lanes.length - 1) / 2) * GAP
      },
      laneSpan: Math.max(lanes.length - 1, 0) * GAP,
    }
  }, [layout])
  // Drawn once to its scale: zooming shows it larger or smaller, it does not lay it out anew.
  const strip = useMemo(() => (layout
    ? schematicStrip(layout, {
      laneY, dxOf: (dy) => Math.abs(dy) / METRE, leg: LEG, gap: GAP,
      sizes: { trackLabel: 5, switchAbove: 8, switchBelow: 16, platformNear: 0.3, platformFar: 0.55 },
    })
    : null), [layout, laneY])
  const place = useMemo(() => (strip ? schematicPlacer(layout, strip) : null), [layout, strip])
  const buffers = useMemo(() => {
    if (!place) return []
    return (endMarks ?? []).filter(m => m.kind === 'buffer_stop').map(m => {
      const track = layout.trackById.get(m.trackId)
      if (!track) return null
      const end = m.endpoint === 'END'
      const length = trackLength(track)
      let face = end ? length : 0
      try { face = bufferStopStations(length, m).face } catch { /* without the core's module: at the end */ }
      const p = place.at(m.trackId, face)
      return p ? { id: m.id, x: p.x, y: p.y, out: (end ? 1 : -1) * p.dir, angle: p.angle } : null
    }).filter(Boolean)
  }, [endMarks, layout, place])
  const switchesAt = useMemo(() => (strip
    ? strip.items.filter(i => (i.kind === 'switch' || i.kind === 'dot' || (i.kind === 'label' && i.switch)) && i.node)
    : []), [strip])
  return { layout, laneY, laneSpan, strip, place, buffers, switchesAt }
}

/**
 * The view that shows a stretch of the strip, x from `xa` to `xb`, and all
 * its lanes in a box of `size`, with `pad` [px] to spare across and along:
 * { z, tx, ty } — the zoom [px/unit] and where the drawing's origin is [px].
 * `top` [px] is kept free above, for what is written there.
 */
export function fitView(size, [xa, xb], laneSpan, { padX = 120, padY = 80, top = 0 } = {}) {
  const h = size.h - top
  const z = zoomed(Math.min((size.w - padX) / Math.max((xb - xa) * METRE, 1), (h - padY) / (laneSpan + 2 * GAP)))
  return { z, tx: size.w / 2 - ((xa + xb) / 2) * METRE * z, ty: top + h / 2 }
}

/**
 * The view of a box: the ref to put on the box, its size once measured, the
 * view, and the handlers that move it — the wheel zooms about the pointer, both ways, and keeps the page
 * from scrolling; a drag moves it; a click that did not move calls
 * `onClick(x, y)` with the point in the box [px]. The view is fitted anew,
 * `fit(size)`, when the box is first measured and whenever the layout or
 * `fitKey` changes.
 *
 * @param {object} o
 * @param {object} o.layout  useSchematicNet's
 * @param {Function} o.fit   (size) → { z, tx, ty }, or null while there is nothing to fit
 * @param {*} o.fitKey
 * @param {Function} [o.onClick]
 * @param {object} [o.initial]  the size before the box is measured, so a first render (or one without a DOM) draws
 */
export function useSchematicView({ layout, fit, fitKey, onClick, initial = null }) {
  const [el, ref] = useState(null)
  const [size, setSize] = useState(initial)
  const [sized, setSized] = useState(false)   // whether the box has been measured
  const [view, setView] = useState(null)
  const drag = useRef(null)
  useEffect(() => {
    if (!el) return undefined
    const measure = () => {
      if (!el.clientWidth) return
      setSize({ w: el.clientWidth, h: el.clientHeight || 600 })
      setSized(true)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [el])
  useEffect(() => {
    if (!size) return
    const v = fit(size)
    if (v) setView(v)
    // The size is read when fitting, not followed.
  }, [layout, fitKey, sized])
  // The wheel, as a listener that may keep the page from scrolling.
  useEffect(() => {
    if (!el) return undefined
    const zoom = (e) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const px = e.clientX - r.left, py = e.clientY - r.top
      const k = Math.exp(-e.deltaY * 0.0015)
      // About the pointer, both ways: what is under it stays there.
      setView(v => {
        if (!v) return v
        const next = zoomed(v.z * k)
        return { z: next, tx: px - ((px - v.tx) / v.z) * next, ty: py - ((py - v.ty) / v.z) * next }
      })
    }
    el.addEventListener('wheel', zoom, { passive: false })
    return () => el.removeEventListener('wheel', zoom)
  }, [el])

  // Before the box is measured (and without a DOM) the view fitted to the size it starts from.
  const shown = view ?? (size ? fit(size) : null)
  const handlers = {
    onPointerDown: (e) => {
      if (!shown) return
      drag.current = { x: e.clientX, y: e.clientY, tx: shown.tx, ty: shown.ty, moved: false }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e) => {
      const d = drag.current
      if (!d) return
      const dx = e.clientX - d.x, dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) < 3) return
      d.moved = true
      setView(v => ({ ...(v ?? shown), tx: d.tx + dx, ty: d.ty + dy }))
    },
    onPointerUp: (e) => {
      const d = drag.current
      drag.current = null
      if (!d || d.moved || !onClick) return
      const r = el.getBoundingClientRect()
      onClick(e.clientX - r.left, e.clientY - r.top)
    },
    onPointerCancel: () => { drag.current = null },
  }
  return { ref, size: sized ? size : null, view: shown, setView, handlers }
}
