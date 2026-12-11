import { useEffect, useRef, useState } from 'react'
import { findBasemap } from '@rail-across/basemaps'
import { barrierLine, boundsOf, pathLines, stretch } from './model/net.js'
import { EMISSION_CLASSES, USE_COLORS, lngLatOf } from './model/look.js'

/**
 * The plan: the net on the basemap (the suite's, as the other tools have
 * them), every track a line; over it, once computed, the emission at the rail
 * in the colours of its level, for the day or the night; the noise barriers of
 * the civil layer beside their tracks; the way of the direction chosen; the
 * receivers as dots in the colour of their use, ringed red where the level
 * passes the limit. A click chooses the receiver nearest it; while points are
 * being set, it gives the place clicked.
 */

/** How far from a receiver a click still takes it [px]. */
const PICK_PX = 14
/** The style without a map: the plan on the page's own ground. */
const PLAIN = { version: 8, sources: {}, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': 'rgba(0,0,0,0)' } }] }
export const NO_BASEMAP = 'none'
export const DEFAULT_BASEMAP = 'positron'
const styleOf = (id) => (id === NO_BASEMAP ? PLAIN : findBasemap(id)?.style ?? PLAIN)

const BARRIER_COLOR = '#2f8f5b'

const classOf = (level) => {
  let k = -1
  EMISSION_CLASSES.forEach(([from], i) => { if (level != null && level >= from) k = i })
  return k
}

const EMPTY = { type: 'FeatureCollection', features: [] }
const line = (coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } })
const point = (coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } })
const collection = (features) => ({ type: 'FeatureCollection', features })

/** The emission as lines: neighbouring stretches of a track in one class joined. */
function emissionLines(lines, emission, period) {
  const out = []
  let run = null
  const flush = () => {
    if (run) {
      const coords = stretch(lines, run.trackId, run.from, run.to)
      if (coords.length >= 2) out.push(line(coords, { color: EMISSION_CLASSES[run.k][1] }))
    }
    run = null
  }
  for (const e of emission ?? []) {
    const k = classOf(e[period])
    if (k < 0) { flush(); continue }
    if (run && run.trackId === e.trackId && run.k === k && Math.abs(run.to - e.from) < 1e-6) run.to = e.to
    else { flush(); run = { trackId: e.trackId, from: e.from, to: e.to, k } }
  }
  flush()
  return collection(out)
}

function sourcesOf({ lines, receivers, barriers, barrierOffset, result, period, way, selection, levels }) {
  const tracks = collection([...lines.values()].map(t => line(t.points.map(p => p.ll), { id: t.id })))
  const emission = result ? emissionLines(lines, result.emission, period) : EMPTY
  const walls = collection((barriers ?? []).map(b => line(barrierLine(lines, b, barrierOffset), { id: b.id })).filter(f => f.geometry.coordinates.length >= 2))
  const route = collection(pathLines(lines, way).map(c => line(c)))
  const dots = collection(receivers.map(r => [r, lngLatOf(r)]).filter(([, ll]) => ll).map(([r, ll]) => {
    const level = levels?.get(r.id)
    const over = level && level[period] != null && level.limit ? level[period] > level.limit[period] : false
    return point(ll, { id: r.id, color: USE_COLORS[r.use] ?? '#888', selected: selection === r.id ? 1 : 0, over: over ? 1 : 0 })
  }))
  return { tracks, emission, walls, route, dots }
}

function addLayers(map) {
  for (const id of ['tracks', 'emission', 'walls', 'route', 'dots']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY })
  }
  if (map.getLayer('tracks')) return
  map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#1c7ed6', 'line-width': 9, 'line-opacity': 0.35 }, layout: { 'line-cap': 'round', 'line-join': 'round' } })
  map.addLayer({ id: 'tracks', type: 'line', source: 'tracks', paint: { 'line-color': '#2a2d3a', 'line-width': 2 }, layout: { 'line-cap': 'round' } })
  map.addLayer({ id: 'emission', type: 'line', source: 'emission', paint: { 'line-color': ['get', 'color'], 'line-width': 6, 'line-opacity': 0.85 }, layout: { 'line-cap': 'butt' } })
  map.addLayer({ id: 'walls', type: 'line', source: 'walls', paint: { 'line-color': BARRIER_COLOR, 'line-width': 3.5, 'line-dasharray': [3, 1] } })
  map.addLayer({
    id: 'dots', type: 'circle', source: 'dots',
    paint: {
      'circle-radius': ['case', ['==', ['get', 'selected'], 1], 9, 6.5],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': ['case', ['==', ['get', 'over'], 1], '#e03131', '#ffffff'],
      'circle-stroke-width': ['case', ['==', ['get', 'over'], 1], 3.5, 2],
    },
  })
}

export default function PlanView({ basemap, fitKey, picking, onSelect, onPick, onMap, ...shown }) {
  const box = useRef(null)
  const map = useRef(null)
  const [ready, setReady] = useState(false)
  // Whether the style is there to draw onto: from its `style.load` on — isStyleLoaded() waits for the basemap's tiles too.
  const styled = useRef(false)
  const handlers = useRef({})
  handlers.current = { onSelect, onPick, picking }
  const data = useRef(null)
  data.current = sourcesOf(shown)
  const lines = shown.lines

  const draw = () => {
    const m = map.current
    if (!m || !styled.current) return
    addLayers(m)
    for (const [id, d] of Object.entries(data.current)) m.getSource(id)?.setData(d)
  }

  // The map, once: north up, no tilt — until the 3D view turns it.
  useEffect(() => {
    let gone = false
    import('./maplibre.js').then(({ default: maplibregl }) => {
      if (gone || !box.current) return
      const m = new maplibregl.Map({ container: box.current, style: styleOf(basemap), attributionControl: { compact: true }, dragRotate: false, maxPitch: 0 })
      m.touchZoomRotate.disableRotation()
      map.current = m
      m.on('style.load', () => { styled.current = true; draw(); setReady(true) })
      m.on('click', (e) => {
        const h = handlers.current
        if (h.picking) { h.onPick([e.lngLat.lng, e.lngLat.lat]); return }
        const around = [[e.point.x - PICK_PX / 2, e.point.y - PICK_PX / 2], [e.point.x + PICK_PX / 2, e.point.y + PICK_PX / 2]]
        const [dot] = m.queryRenderedFeatures(around, { layers: ['dots'] })
        h.onSelect(dot ? dot.properties.id : null)
      })
      m.on('mousemove', (e) => {
        if (handlers.current.picking) { m.getCanvas().style.cursor = 'crosshair'; return }
        const around = [[e.point.x - PICK_PX / 2, e.point.y - PICK_PX / 2], [e.point.x + PICK_PX / 2, e.point.y + PICK_PX / 2]]
        m.getCanvas().style.cursor = m.queryRenderedFeatures(around, { layers: ['dots'] }).length ? 'pointer' : ''
      })
    })
    return () => { gone = true; map.current?.remove(); map.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The map to the editor, for its 3D view (decision 0018).
  useEffect(() => {
    onMap?.(ready ? map.current : null)
    return () => onMap?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  // Another basemap: the plan's layers again on the new style.
  useEffect(() => {
    if (!map.current) return
    styled.current = false
    map.current.setStyle(styleOf(basemap))
  }, [basemap])

  // What there is to show, drawn anew on every change.
  useEffect(() => { if (ready) draw() })

  // The whole net in view: when the tool opens, and when asked.
  useEffect(() => {
    const b = boundsOf(lines)
    if (ready && b) map.current.fitBounds(b, { padding: 60, duration: 0, maxZoom: 17 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitKey])

  return <div className="plan"><div ref={box} className="plan-map" /></div>
}
