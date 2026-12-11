import { useEffect } from 'react'
import { bandRuns, pointAtStation, speedBand } from '@rail-across/core/track'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { useMap } from './MapContext'
import { mapIsLive } from './pick'
import { textFont } from './kmLineLayer'
import { lineWidthTimes } from './style'
import { speedScale } from '@rail-across/plan/colors'

// The speeds of a track in the Lageplan (Trassenbänder): each run of one
// design speed drawn over the track in that speed's colour, its speed written
// once at its middle.

/** How far apart the points of a run lie at most [m], and how many a run has at most. */
const STEP = 5
const MAX_POINTS = 400

const SOURCE = 'bands-speeds-source'
const LABEL_SOURCE = 'bands-speeds-label-source'
const LINE_LAYER = 'bands-speeds-line-layer'
const LABEL_LAYER = 'bands-speeds-label-layer'

/**
 * The runs of a track's speed band (bandRuns: { from, to, v }) as map
 * features: per run with a speed its stretch of the track as a line and a
 * point at its middle carrying the label, both with the speed's colour.
 * `pointAt(s)` gives [lng, lat] at station s, or null.
 */
export function speedFeatures(runs, pointAt) {
  const lines = []
  const labels = []
  // The colours laid over the speeds this track has, each plainly apart.
  const speedColor = speedScale((runs ?? []).map(r => r.v))
  for (const r of runs ?? []) {
    if (!(r.v > 0) || !(r.to > r.from)) continue
    const n = Math.min(MAX_POINTS, Math.max(1, Math.ceil((r.to - r.from) / STEP)))
    const coords = []
    for (let k = 0; k <= n; k++) {
      const p = pointAt(r.from + (r.to - r.from) * k / n)
      if (p) coords.push(p)
    }
    if (coords.length < 2) continue
    const properties = { speed: r.v, color: speedColor(r.v), label: `${r.v} km/h` }
    lines.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: coords } })
    const mid = pointAt((r.from + r.to) / 2)
    if (mid) labels.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: mid } })
  }
  return {
    lines: { type: 'FeatureCollection', features: lines },
    labels: { type: 'FeatureCollection', features: labels },
  }
}

function removeLayers(m) {
  for (const id of [LABEL_LAYER, LINE_LAYER]) if (m.getLayer(id)) m.removeLayer(id)
  for (const id of [LABEL_SOURCE, SOURCE]) if (m.getSource(id)) m.removeSource(id)
}

function addLayers(m) {
  if (!m.getSource(SOURCE)) m.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!m.getSource(LABEL_SOURCE)) m.addSource(LABEL_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  if (!m.getLayer(LINE_LAYER)) {
    m.addLayer({
      id: LINE_LAYER, type: 'line', source: SOURCE,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': lineWidthTimes(3), 'line-opacity': 0.85 },
    })
  }
  if (!m.getLayer(LABEL_LAYER)) {
    m.addLayer({
      id: LABEL_LAYER, type: 'symbol', source: LABEL_SOURCE,
      layout: {
        'text-field': ['get', 'label'], 'text-font': textFont(m), 'text-size': 13,
        'text-offset': [0, -1.1], 'text-anchor': 'bottom', 'text-padding': 2,
      },
      paint: { 'text-color': ['get', 'color'], 'text-halo-color': '#fff', 'text-halo-width': 1.8 },
    })
  }
}

/**
 * The speeds of `track` in the Lageplan while `on`: the runs of its speed
 * band drawn in their colours, each labelled once. Taken off when switched
 * off or when the component asking for it unmounts.
 */
export default function useSpeedsOnMap(track, on) {
  const map = useMap()
  useEffect(() => {
    const m = map?.current
    if (!m || !on || !track) return undefined
    addLayers(m)
    const pointAt = (s) => {
      const p = pointAtStation(track, s)
      return p ? utmToWgs84(p.utm.easting, p.utm.northing, track.epsg) : null
    }
    const { lines, labels } = speedFeatures(bandRuns(speedBand(track.elements ?? [])), pointAt)
    m.getSource(SOURCE)?.setData(lines)
    m.getSource(LABEL_SOURCE)?.setData(labels)
    return () => { if (mapIsLive(map, m)) removeLayers(m) }
  }, [map, track, on])
}
