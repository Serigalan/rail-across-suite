import { useEffect, useMemo, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { pointAtStation } from '@rail-across/core/track'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { lineWidthTimes } from './style'
import { PALETTE } from '../styles/palette'
import { useMap } from './MapContext'
import usePreview from './usePreview'

const LAYERS = [{
  sourceId: 'ride-route-source',
  layer: {
    id: 'ride-route-layer', type: 'line',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': PALETTE.mapSelected, 'line-width': lineWidthTimes(3), 'line-opacity': 0.35 },
  },
}, {
  sourceId: 'ride-focus-source',
  layer: {
    id: 'ride-focus-layer', type: 'line',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': PALETTE.danger, 'line-width': lineWidthTimes(5), 'line-opacity': 0.85 },
  },
}, {
  sourceId: 'ride-cursor-source',
  layer: {
    id: 'ride-cursor-layer', type: 'circle',
    paint: { 'circle-radius': 7, 'circle-color': PALETTE.white, 'circle-stroke-color': PALETTE.mapSelected, 'circle-stroke-width': 3 },
  },
}]

/** How far apart the points of a drawn stretch lie at most [m], and how many a piece gets at most. */
const SPACING = 10
const MAX_POINTS = 400

/** The line of a track from station a to b, in WGS84. */
function stretch(track, a, b) {
  const n = Math.min(MAX_POINTS, Math.max(2, Math.ceil(Math.abs(b - a) / SPACING) + 1))
  const out = []
  for (let i = 0; i < n; i++) {
    const p = pointAtStation(track, a + (b - a) * i / (n - 1))
    if (p) out.push(utmToWgs84(p.utm.easting, p.utm.northing, track.epsg))
  }
  return out
}

/** The lines of the part of a way from way station `from` to `to`: one per piece it touches. */
function lines(route, offsets, tracksById, from = 0, to = Infinity) {
  const out = []
  route.pieces.forEach((p, k) => {
    const o = offsets[k] ?? 0
    const len = Math.abs(p.end - p.start)
    const a = Math.max(from, o), b = Math.min(to, o + len)
    const track = tracksById.get(p.trackId)
    if (!track || b <= a) return
    const dir = p.end >= p.start ? 1 : -1
    const line = stretch(track, p.start + dir * (a - o), p.start + dir * (b - o))
    if (line.length > 1) out.push(line)
  })
  return out
}

/** The point [lng, lat] of way station `x`, or null beyond the way. */
function pointOf(route, offsets, tracksById, x) {
  for (let k = route.pieces.length - 1; k >= 0; k--) {
    const o = offsets[k] ?? 0
    if (x + 1e-9 < o) continue
    const p = route.pieces[k]
    const track = tracksById.get(p.trackId)
    const len = Math.abs(p.end - p.start)
    if (!track || x - o > len + 1e-6) return null
    const at = pointAtStation(track, p.start + (p.end >= p.start ? 1 : -1) * (x - o))
    return at ? utmToWgs84(at.utm.easting, at.utm.northing, track.epsg) : null
  }
  return null
}

/**
 * A way of the physical figures on the map while its diagrams are open: the
 * way drawn broad in the colour of a selection, the stretch of a finding in
 * red over it, and the map taken there — to the finding, or the whole way;
 * `cursor` the way station the pointer is over in the diagrams, a ring there.
 */
export default function useRideOnMap(route, offsets, focus, tracksById, cursor = null) {
  const map = useMap()
  const preview = usePreview(LAYERS, { legend: false })
  const routeLines = useMemo(() => (route ? lines(route, offsets ?? [0], tracksById) : []), [route, offsets, tracksById])
  const focusLines = useMemo(
    () => (route && focus?.from != null ? lines(route, offsets ?? [0], tracksById, focus.from, Math.max(focus.to, focus.from + 1)) : []),
    [route, offsets, tracksById, focus])
  const zoomed = useRef(null)
  useEffect(() => {
    if (!routeLines.length) { preview.clear(); return }
    preview.set('ride-route-source', { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: routeLines } })
    preview.set('ride-focus-source', focusLines.length
      ? { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: focusLines } }
      : null)
    // to what is shown, once for each way and finding
    const key = `${route?.index}|${focus?.key ?? ''}`
    const m = map?.current
    if (!m || zoomed.current === key) return
    zoomed.current = key
    const coords = (focusLines.length ? focusLines : routeLines).flat()
    if (!coords.length) return
    const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]))
    m.fitBounds(bounds, { padding: 80, maxZoom: focusLines.length ? 17 : 16 })
  }, [preview, map, route, focus, routeLines, focusLines])
  // the place under the pointer, moved as it moves
  useEffect(() => {
    const at = route && cursor != null ? pointOf(route, offsets ?? [0], tracksById, cursor) : null
    preview.set('ride-cursor-source', at ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } } : null)
  }, [preview, route, offsets, tracksById, cursor])
}
