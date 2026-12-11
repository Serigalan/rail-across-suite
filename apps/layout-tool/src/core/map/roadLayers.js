import { offsetEdgeCoords } from '@rail-across/core/track'
import { bridgeDesign, laneLines, roadLength } from '@rail-across/core/road'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { FILTER_NONE } from './pick'
import { PALETTE } from '../styles/palette'

/**
 * The road axes on the map (decision 0027): the carriageway as a grey band
 * between its outer lanes, the edges beyond it lighter, the lines between
 * the lanes dashed, the axis itself — one line per element, picked as a
 * track's element is (`trackId` the road's id) —, and the bridges where a
 * road crosses tracks, by their outline.
 */

const SOURCE = 'roads-source'
const AXIS_SOURCE = 'roads-axis-source'
/** One line per element of a road's axis: properties { trackId (the road's id), elementIndex }. */
export const ROADS_AXIS_LAYER = 'roads-axis-layer'
/** The road or element under the cursor; its filter belongs to whoever picks. */
export const ROADS_HOVER_LAYER = 'roads-hover-layer'
/** What a panel has picked of the roads; its filter belongs to the open panel. */
export const ROADS_SELECTED_LAYER = 'roads-selected-layer'
const EMPTY = { type: 'FeatureCollection', features: [] }

const ROAD_COLORS = { surface: PALETTE.roadSurface, edge: PALETTE.roadEdge, line: PALETTE.white, axis: PALETTE.roadAxis, hover: PALETTE.roadHover, selected: PALETTE.roadSelected, bridge: PALETTE.roadBridge }

/** A band between two offsets along the whole road, as a polygon ring in WGS 84; null where it cannot be drawn. */
function band(road, length, a, b) {
  if (Math.abs(a - b) < 1e-3) return null
  const one = offsetEdgeCoords(road, 0, length, a)
  const two = offsetEdgeCoords(road, 0, length, b)
  if (!one?.length || !two?.length) return null
  return [[...one, ...[...two].reverse(), one[0]]]
}

/** The roads as features: surfaces and lines, and the axis by element. */
export function roadFeatures(roads) {
  const features = []
  const axis = []
  for (const road of roads ?? []) {
    const length = roadLength(road)
    if (!(length > 0)) continue
    const lines = laneLines(road)
    const lanes = lines.filter(l => l.kind === 'lane').map(l => l.offset)
    const left = Math.min(0, ...lanes)
    const right = Math.max(0, ...lanes)
    const outer = (side) => lines.find(l => l.kind === 'edge' && l.side === side)?.offset
    const props = { roadId: road.id }
    const carriageway = band(road, length, left, right)
    if (carriageway) features.push({ type: 'Feature', properties: { ...props, kind: 'surface' }, geometry: { type: 'Polygon', coordinates: carriageway } })
    for (const [side, from] of [['left', left], ['right', right]]) {
      const to = outer(side)
      const ring = to != null ? band(road, length, from, to) : null
      if (ring) features.push({ type: 'Feature', properties: { ...props, kind: 'edgeSurface' }, geometry: { type: 'Polygon', coordinates: ring } })
    }
    for (const l of lines) {
      const coords = offsetEdgeCoords(road, 0, length, l.offset)
      if (!coords?.length) continue
      // A lane's outer line inside the carriageway parts two lanes: dashed.
      const kind = l.kind === 'edge' ? 'edge' : (l.offset === left || l.offset === right ? 'border' : 'divider')
      features.push({ type: 'Feature', properties: { ...props, kind }, geometry: { type: 'LineString', coordinates: coords } })
    }
    // Lanes either side of the axis meet there: the axis parts them.
    if (left < 0 && right > 0) {
      const coords = offsetEdgeCoords(road, 0, length, 0)
      if (coords?.length) features.push({ type: 'Feature', properties: { ...props, kind: 'divider' }, geometry: { type: 'LineString', coordinates: coords } })
    }
    ;(road.elements ?? []).forEach((el, i) => {
      const coords = el.renderCoords ?? el.geometry?.coordinates
      if (coords?.length >= 2) axis.push({ type: 'Feature', properties: { trackId: road.id, elementIndex: i }, geometry: { type: 'LineString', coordinates: coords } })
    })
  }
  return { surfaces: { type: 'FeatureCollection', features }, axis: { type: 'FeatureCollection', features: axis } }
}

/** The road bridges as polygons, their outline worked out on their road and the tracks. */
function bridgeFeatures(project) {
  const roads = new Map((project?.roads ?? []).map(r => [r.id, r]))
  const out = []
  for (const b of project?.roadBridges ?? []) {
    const road = roads.get(b.roadId)
    if (!road) continue
    const d = bridgeDesign(b, road, project.tracks ?? [])
    if (d.error) continue
    const ring = d.outline.map(([e, n]) => utmToWgs84(e, n, road.epsg))
    out.push({ type: 'Feature', properties: { kind: 'bridge', bridgeId: b.id }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } })
  }
  return out
}

/** Draw the project's road axes, adding the sources and layers the first time (or after another basemap). */
export function renderRoadsOnMap(map, project) {
  if (!map?.getStyle?.()) return
  if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'geojson', data: EMPTY })
  if (!map.getSource(AXIS_SOURCE)) map.addSource(AXIS_SOURCE, { type: 'geojson', data: EMPTY })
  if (!map.getLayer(ROADS_AXIS_LAYER)) {
    const of = (kind) => ['==', ['get', 'kind'], kind]
    const width = (a, b) => ['interpolate', ['linear'], ['zoom'], 14, a, 19, b]
    map.addLayer({ id: 'roads-surface', type: 'fill', source: SOURCE, filter: of('surface'), paint: { 'fill-color': ROAD_COLORS.surface, 'fill-opacity': 0.55 } })
    map.addLayer({ id: 'roads-edge-surface', type: 'fill', source: SOURCE, filter: of('edgeSurface'), paint: { 'fill-color': ROAD_COLORS.edge, 'fill-opacity': 0.45 } })
    map.addLayer({ id: 'roads-border', type: 'line', source: SOURCE, filter: of('border'), paint: { 'line-color': ROAD_COLORS.line, 'line-width': width(0.5, 2) } })
    map.addLayer({ id: 'roads-divider', type: 'line', source: SOURCE, filter: of('divider'), paint: { 'line-color': ROAD_COLORS.line, 'line-width': width(0.5, 2), 'line-dasharray': [4, 4] } })
    map.addLayer({ id: 'roads-edge', type: 'line', source: SOURCE, filter: of('edge'), paint: { 'line-color': ROAD_COLORS.edge, 'line-width': 1 } })
    map.addLayer({ id: 'roads-bridge', type: 'fill', source: SOURCE, filter: of('bridge'), paint: { 'fill-color': ROAD_COLORS.bridge, 'fill-opacity': 0.35 } })
    map.addLayer({ id: 'roads-bridge-edge', type: 'line', source: SOURCE, filter: of('bridge'), paint: { 'line-color': ROAD_COLORS.bridge, 'line-width': 2 } })
    map.addLayer({ id: ROADS_AXIS_LAYER, type: 'line', source: AXIS_SOURCE, paint: { 'line-color': ROAD_COLORS.axis, 'line-width': 2, 'line-dasharray': [6, 2, 1, 2] } })
    map.addLayer({ id: ROADS_HOVER_LAYER, type: 'line', source: AXIS_SOURCE, filter: FILTER_NONE, paint: { 'line-color': ROAD_COLORS.hover, 'line-width': 6, 'line-opacity': 0.7 } })
    map.addLayer({ id: ROADS_SELECTED_LAYER, type: 'line', source: AXIS_SOURCE, filter: FILTER_NONE, paint: { 'line-color': ROAD_COLORS.selected, 'line-width': 5 } })
  }
  const { surfaces, axis } = roadFeatures(project?.roads)
  surfaces.features.push(...bridgeFeatures(project))
  map.getSource(SOURCE).setData(surfaces)
  map.getSource(AXIS_SOURCE).setData(axis)
}
