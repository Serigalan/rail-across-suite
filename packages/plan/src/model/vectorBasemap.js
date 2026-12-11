import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { utmToWgs84, wgs84ToUTM } from '@rail-across/core/geometry'
import { drawingArea } from './planExport'
import { PRIO, path, text } from './planItems'

// The vector backdrop of a plan: OpenFreeMap's vector tiles (the OpenMapTiles
// schema, OpenStreetMap data) for each sheet's ground, drawn as lines and
// areas of the plan itself — sharp at any zoom, in the PDF and the SVG alike,
// under the tracks and clipped and culled with them: buildings as light red
// areas — in the overviews the settlement areas too —, roads as grey lines,
// rivers and streams as blue lines, the railways black, and the names of the places.

/** OpenFreeMap's TileJSON: it names the current tiles. */
export const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet'

/** How each kind is drawn [mm]. */
export const VECTOR_LOOK = {
  building: { fill: '#f7c1bb', stroke: '#e79a91', width: 0.08 },
  road: { stroke: '#8c8c8c' },
  river: { stroke: '#2f7fd1' },
  // The railways of the map black, never drawn lighter: next to the plan's own tracks they are what counts.
  rail: { stroke: '#000000' },
  // Settlement areas as the buildings, only without an edge.
  settlement: { fill: '#f7c1bb', stroke: null },
  // The places' names black with a white rim, and never drawn lighter: they are to be read.
  place: { color: '#000000', halo: { color: '#ffffff', width: 0.35 } },
}

/** A colour mixed with white by `f` (0 itself, 1 white): the backdrop drawn lighter. */
export function lighter(hex, f) {
  if (!hex || !f) return hex
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return `#${c.map(v => Math.round(v + (255 - v) * f).toString(16).padStart(2, '0')).join('')}`
}

/** The landuse classes that are settlement: housing, trade, industry. */
export const SETTLEMENT = new Set(['residential', 'commercial', 'retail', 'industrial'])

/**
 * The type size of a place's name by its class [mm], and whether bold; the
 * quarters and neighbourhoods only on the site plans (`site`).
 */
export const PLACE_TEXT = {
  city: { size: 4.5, bold: true }, town: { size: 3.6, bold: true }, village: { size: 3.0, bold: true },
  suburb: { size: 2.6, bold: false }, hamlet: { size: 2.4, bold: false },
  quarter: { size: 2.2, bold: false, site: true }, neighbourhood: { size: 2.2, bold: false, site: true },
}

/** Up to this scale a plan is a site plan, its backdrop with quarters and without settlement areas. */
const SITE_SCALE = 2000

/** The pen of a road by its class [mm]; a class not here (rail, ferry, cable car …) is not a road. */
export const ROAD_WIDTH = {
  motorway: 0.6, trunk: 0.55, primary: 0.5, secondary: 0.45, tertiary: 0.4,
  minor: 0.3, service: 0.22, busway: 0.22, raceway: 0.22, track: 0.15, path: 0.12,
}

/**
 * The pen of a railway of the map by its class [mm] — main lines and light
 * rail; a siding, yard or spur (`service`) thinner, a tunnel dashed.
 */
export const RAIL_WIDTH = { rail: 0.3, transit: 0.22 }
const RAIL_SERVICE_WIDTH = 0.15
const RAIL_TUNNEL_DASH = [1.2, 0.8]

/** The pen of a waterway by its class [mm]. */
export const RIVER_WIDTH = { river: 0.6, canal: 0.45, stream: 0.3, ditch: 0.18, drain: 0.18 }

/** The vector tiles have their detail down to zoom 14. */
const MAX_ZOOM = 14
/** At most so many tiles for a sheet; beyond, a coarser zoom. */
const MAX_TILES = 96

/**
 * The zoom for a scale: 14 — the only one with the buildings — up to 1:5000,
 * 13 beyond, where the settlement areas stand for them.
 */
export const zoomFor = (scaleDen) => (scaleDen <= 5000 ? 14 : 13)

const lonToX = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z)
const latToY = (lat, z) => {
  const r = lat * Math.PI / 180
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z)
}

/** The tiles {z, x, y} covering lon/lat bounds [[minLon, minLat], [maxLon, maxLat]] at zoom z. */
export function tilesFor([[minLon, minLat], [maxLon, maxLat]], z) {
  const tiles = []
  const [x0, x1] = [lonToX(minLon, z), lonToX(maxLon, z)]
  const [y0, y1] = [latToY(maxLat, z), latToY(minLat, z)]
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push({ z, x, y })
  return tiles
}

/**
 * The ground a sheet shows, as lon/lat bounds: the drawing area turned as the
 * sheet is, its box around the centre (a rectangle's box is the same turned
 * either way).
 */
export function sheetBounds(center, zone, { pageW, pageH, reserve = 0, scaleDen, rotDeg = 0 }) {
  const area = drawingArea(pageW, pageH, reserve)
  const mPerMm = scaleDen / 1000
  const a = rotDeg * Math.PI / 180
  const [w, h] = [area.w / 2 * mPerMm, area.h / 2 * mPerMm]
  const hx = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))
  const hy = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
    .map(([sx, sy]) => utmToWgs84(center.e + sx * hx, center.n + sy * hy, zone))
  return [
    [Math.min(...corners.map(c => c[0])), Math.min(...corners.map(c => c[1]))],
    [Math.max(...corners.map(c => c[0])), Math.max(...corners.map(c => c[1]))],
  ]
}

/**
 * The tile loader of one plan: it reads OpenFreeMap's TileJSON once and each
 * tile once, however many sheets want it. `fetchImpl` stands in for fetch.
 */
export function tileLoader(fetchImpl = fetch, tilejson = OPENFREEMAP_TILEJSON) {
  let template = null
  const tiles = new Map()
  const urlTemplate = () => {
    template ??= fetchImpl(tilejson).then(r => {
      if (!r.ok) throw new Error(`TileJSON ${r.status}`)
      return r.json()
    }).then(j => j.tiles[0])
    return template
  }
  return (tile) => {
    const key = `${tile.z}/${tile.x}/${tile.y}`
    if (!tiles.has(key)) {
      tiles.set(key, urlTemplate()
        .then(t => fetchImpl(t.replace('{z}', tile.z).replace('{x}', tile.x).replace('{y}', tile.y)))
        .then(r => {
          if (!r.ok) throw new Error(`tile ${key} ${r.status}`)
          return r.arrayBuffer()
        })
        .then(buf => new VectorTile(new Pbf(new Uint8Array(buf)))))
    }
    return tiles.get(key)
  }
}

/** The kind and pen of a feature of a tile layer, or null where it is not drawn; `site` for the site plans. */
function lookOf(layerName, props, site, rails) {
  if (layerName === 'building') return { kind: 'building' }
  if (layerName === 'transportation' && RAIL_WIDTH[props.class]) {
    if (!rails) return null
    return {
      kind: 'rail', width: props.service ? RAIL_SERVICE_WIDTH : RAIL_WIDTH[props.class],
      dash: props.brunnel === 'tunnel' ? RAIL_TUNNEL_DASH : null,
    }
  }
  if (layerName === 'landuse') return !site && SETTLEMENT.has(props.class) ? { kind: 'settlement' } : null
  if (layerName === 'place') {
    const look = PLACE_TEXT[props.class]
    return look && props.name && (!look.site || site) ? { kind: 'place', ...look } : null
  }
  if (layerName === 'transportation') {
    const width = ROAD_WIDTH[props.class]
    return width ? { kind: 'road', width } : null
  }
  if (layerName === 'waterway') {
    const width = RIVER_WIDTH[props.class]
    return width ? { kind: 'river', width } : null
  }
  return null
}

/** The lines (as arrays of [lon, lat]) of a GeoJSON geometry, polygon rings closed. */
function linesOf(geometry) {
  const { type, coordinates: c } = geometry
  if (type === 'LineString') return [c]
  if (type === 'MultiLineString' || type === 'Polygon') return c
  if (type === 'MultiPolygon') return c.flat()
  return []
}

/**
 * The backdrop of a sheet as plan items: settlement areas (the overviews),
 * buildings, rivers, roads, then the places' names — each projected from
 * lon/lat into the tracks' plane (zone) and onto the sheet. `load(tile)`
 * gives a VectorTile (tileLoader); `language` picks the names (name:de …);
 * `lighten` (0 … 1) draws the lines and areas that much nearer white, the
 * names and railways not; `rails` false leaves the railways out.
 */
export async function vectorBasemapItems({
  sheet, zone, scaleDen, pageW, pageH, reserve = 0, load, language = 'de', lighten = 0, rails = true,
}) {
  const penOf = (kind) => {
    const l = VECTOR_LOOK[kind]
    if (kind === 'place' || kind === 'rail') return l
    return { ...l, fill: lighter(l.fill, lighten) ?? null, stroke: lighter(l.stroke, lighten) ?? null }
  }
  const pens = Object.fromEntries(Object.keys(VECTOR_LOOK).map(k => [k, penOf(k)]))
  const site = scaleDen <= SITE_SCALE
  const bounds = sheetBounds(sheet.center, zone, { pageW, pageH, reserve, scaleDen, rotDeg: sheet.rotDeg })
  let z = Math.min(MAX_ZOOM, zoomFor(scaleDen))
  let tiles = tilesFor(bounds, z)
  while (tiles.length > MAX_TILES && z > 0) tiles = tilesFor(bounds, --z)

  const toPage = ([lon, lat]) => {
    const { easting, northing } = wgs84ToUTM([lon, lat], zone)
    return sheet.transform(easting, northing)
  }
  const toCmds = (line, close) => {
    const cmds = line.map((p, i) => {
      const [x, y] = toPage(p)
      return [i ? 'L' : 'M', x, y]
    })
    if (close) cmds.push(['Z'])
    return cmds
  }

  const groups = { settlement: [], building: [], river: [], road: [], rail: [], place: [] }
  const named = new Set()
  const loaded = await Promise.all(tiles.map(tile => load(tile).then(vt => ({ tile, vt }))))
  for (const { tile, vt } of loaded) {
    for (const layerName of ['landuse', 'building', 'waterway', 'transportation', 'place']) {
      const layer = vt.layers[layerName]
      if (!layer) continue
      for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i)
        const look = lookOf(layerName, feature.properties, site, rails)
        if (!look) continue
        const geometry = feature.toGeoJSON(tile.x, tile.y, tile.z).geometry
        if (look.kind === 'place') {
          // A place near a tile's edge comes in both tiles: named once.
          const props = feature.properties
          const name = props[`name:${language}`] || props.name
          if (geometry.type !== 'Point' || named.has(`${props.class}:${name}`)) continue
          named.add(`${props.class}:${name}`)
          const [x, y] = toPage(geometry.coordinates)
          groups.place.push(text(x, y, [{ t: name }], {
            size: look.size, bold: look.bold, align: 'center', color: pens.place.color, halo: pens.place.halo, prio: PRIO.place,
          }))
        } else if (look.kind === 'building' || look.kind === 'settlement') {
          const d = linesOf(geometry).flatMap(ring => toCmds(ring, true))
          if (d.length) groups[look.kind].push(path(d, { fill: pens[look.kind].fill, stroke: pens[look.kind].stroke, width: pens[look.kind].width }))
        } else {
          for (const line of linesOf(geometry)) {
            if (line.length < 2) continue
            groups[look.kind].push(path(toCmds(line, false), { stroke: pens[look.kind].stroke, width: look.width, dash: look.dash ?? null }))
          }
        }
      }
    }
  }
  return [...groups.settlement, ...groups.building, ...groups.river, ...groups.road, ...groups.rail, ...groups.place]
}
