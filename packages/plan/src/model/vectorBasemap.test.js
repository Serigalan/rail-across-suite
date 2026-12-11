import { describe, it, expect } from 'vitest'
import { fromGeojsonVt } from '@maplibre/vt-pbf'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { wgs84ToUTM } from '@rail-across/core/geometry'
import { drawingArea, makeTransform } from './planExport'
import { lighter, tileLoader, tilesFor, vectorBasemapItems, VECTOR_LOOK, zoomFor } from './vectorBasemap'

// One tile of zoom 14 near Cologne, its features in tile units (0 … 4096).
const TILE = { z: 14, x: 8529, y: 5487 }
const tileLonLat = (u, v) => {
  const n = 2 ** TILE.z
  const lon = (TILE.x + u / 4096) / n * 360 - 180
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (TILE.y + v / 4096) / n))) * 180 / Math.PI
  return [lon, lat]
}
const bytes = fromGeojsonVt({
  building: { features: [{ type: 3, tags: {}, geometry: [[[2000, 2000], [2100, 2000], [2100, 2100], [2000, 2100], [2000, 2000]]] }] },
  transportation: { features: [
    { type: 2, tags: { class: 'primary' }, geometry: [[[0, 2048], [4096, 2048]]] },
    { type: 2, tags: { class: 'rail' }, geometry: [[[0, 1000], [4096, 1000]]] },
  ] },
  waterway: { features: [{ type: 2, tags: { class: 'river' }, geometry: [[[2048, 0], [2048, 4096]]] }] },
})
// Settlement and places: a residential area, a cemetery (not drawn), a town, a village, a neighbourhood and a country (not named).
const placeBytes = fromGeojsonVt({
  landuse: { features: [
    { type: 3, tags: { class: 'residential' }, geometry: [[[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]]] },
    { type: 3, tags: { class: 'cemetery' }, geometry: [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]] },
  ] },
  place: { features: [
    { type: 1, tags: { class: 'town', name: 'Hürth', 'name:de': 'Hürth' }, geometry: [[2048, 2048]] },
    { type: 1, tags: { class: 'village', name: 'Fischenich' }, geometry: [[1000, 1000]] },
    { type: 1, tags: { class: 'neighbourhood', name: 'Agnesviertel' }, geometry: [[3000, 3000]] },
    { type: 1, tags: { class: 'country', name: 'Deutschland' }, geometry: [[2500, 2500]] },
  ] },
})
const loadPlaces = async () => new VectorTile(new Pbf(placeBytes))
const load = async () => new VectorTile(new Pbf(bytes))

const ZONE = 25832
const { easting: e, northing: n } = wgs84ToUTM(tileLonLat(2048, 2048), ZONE)
const page = { pageW: 970, pageH: 297, scaleDen: 1000, reserve: 0 }
const sheet = { center: { e, n }, rotDeg: 0, transform: makeTransform({ e, n }, 970, 297, 1000, 0, 0) }

describe('the vector backdrop', () => {
  it('takes zoom 14, the one with the buildings, up to 1:5000, 13 beyond, and the tiles a ground covers', () => {
    expect([500, 1000, 5000, 10000].map(zoomFor)).toEqual([14, 14, 14, 13])
    const [lon, lat] = tileLonLat(2048, 2048)
    expect(tilesFor([[lon, lat], [lon, lat]], 14)).toEqual([TILE])
  })

  it('draws the buildings as light red areas, the rivers as blue lines and the roads as grey ones, in that order — a railway not as a road', async () => {
    const items = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load, rails: false })
    expect(items.length).toBeGreaterThan(0)
    expect(items.length % 3).toBe(0)
    // Each tile the sheet covers is the same here: per tile one building, one river, one road.
    const per = items.length / 3
    expect(items.slice(0, per).every(i => i.fill === VECTOR_LOOK.building.fill)).toBe(true)
    expect(items.slice(per, 2 * per).every(i => i.stroke === VECTOR_LOOK.river.stroke && i.fill === null)).toBe(true)
    expect(items.slice(2 * per).every(i => i.stroke === VECTOR_LOOK.road.stroke && i.width === 0.5)).toBe(true)
    // The building of the tile at the sheet's centre: 100 of 4096 units of a tile some 1540 m wide,
    // so some 38 m square — 38 mm at 1:1000 —, around the middle of the drawing.
    const area = drawingArea(970, 297, 0)
    const [cx, cy] = [area.x + area.w / 2, area.y + area.h / 2]
    const corners = (i) => i.d.filter(c => c[0] !== 'Z').map(c => [c[1], c[2]])
    const middle = items.filter(i => i.fill).find(i => corners(i).every(([x, y]) => Math.hypot(x - cx, y - cy) < 40))
    expect(middle).toBeTruthy()
    const xs = corners(middle).map(([x]) => x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(33)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(43)
  })

  it('draws the settlement areas as the buildings in the overviews, not on the site plans', async () => {
    const at = (scaleDen) => ({ ...sheet, transform: makeTransform({ e, n }, 970, 297, scaleDen, 0, 0) })
    const overview = await vectorBasemapItems({ sheet: at(10000), zone: ZONE, ...page, scaleDen: 10000, load: loadPlaces })
    const areas = overview.filter(i => i.type === 'path')
    expect(areas.length).toBeGreaterThan(0)
    expect(areas.every(i => i.fill === VECTOR_LOOK.building.fill && i.stroke === null)).toBe(true)
    const site = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load: loadPlaces })
    expect(site.filter(i => i.type === 'path')).toEqual([])
  })

  it('names the places, once each, bigger the bigger the place; the neighbourhoods only on the site plans', async () => {
    const names = (items) => items.filter(i => i.type === 'text').map(i => i.parts[0].t)
    const at = (scaleDen) => ({ ...sheet, transform: makeTransform({ e, n }, 970, 297, scaleDen, 0, 0) })
    const overview = await vectorBasemapItems({ sheet: at(10000), zone: ZONE, ...page, scaleDen: 10000, load: loadPlaces })
    expect(names(overview)).toEqual(['Hürth', 'Fischenich'])
    const [town, village] = overview.filter(i => i.type === 'text')
    expect(town.size).toBeGreaterThan(village.size)
    expect(town.prio).toBeGreaterThan(5)
    const site = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load: loadPlaces })
    expect(names(site)).toContain('Agnesviertel')
  })

  it('reads the TileJSON once and each tile once, however many sheets want it', async () => {
    const asked = []
    const fetchImpl = async (url) => {
      asked.push(url)
      if (url.endsWith('/planet')) return { ok: true, json: async () => ({ tiles: ['https://t/{z}/{x}/{y}.pbf'] }) }
      return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
    }
    const loadTile = tileLoader(fetchImpl)
    await Promise.all([loadTile(TILE), loadTile(TILE), loadTile({ ...TILE, x: TILE.x + 1 })])
    expect(asked).toEqual(['https://tiles.openfreemap.org/planet', 'https://t/14/8529/5487.pbf', 'https://t/14/8530/5487.pbf'])
  })
})

describe('the vector backdrop drawn lighter', () => {
  it('mixes every colour with white as far as asked, so the tracks stand out', async () => {
    expect(lighter('#000000', 0.5)).toBe('#808080')
    expect(lighter('#2f7fd1', 0)).toBe('#2f7fd1')
    expect(lighter(null, 0.5)).toBe(null)
    const items = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load, lighten: 0.5 })
    expect(items.some(i => i.fill === lighter(VECTOR_LOOK.building.fill, 0.5))).toBe(true)
    expect(items.some(i => i.stroke === lighter(VECTOR_LOOK.road.stroke, 0.5))).toBe(true)
    expect(items.some(i => i.stroke === VECTOR_LOOK.road.stroke)).toBe(false)
  })
})

describe('the places named on the backdrop', () => {
  it('in black with a white rim, never drawn lighter — in the SVG the rim under the letters', async () => {
    const { renderSvg } = await import('./planSvg')
    const at = { ...sheet, transform: makeTransform({ e, n }, 970, 297, 10000, 0, 0) }
    const items = await vectorBasemapItems({ sheet: at, zone: ZONE, ...page, scaleDen: 10000, load: loadPlaces, lighten: 0.8 })
    const names = items.filter(i => i.type === 'text')
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(i => i.color === '#000000' && i.halo.color === '#ffffff' && i.halo.width > 0)).toBe(true)
    const svg = renderSvg({ pageW: 970, pageH: 297, sheets: [{ items: names }] })
    expect(svg).toContain('stroke="#ffffff" stroke-width="0.7" stroke-linejoin="round" paint-order="stroke"')
  })
})

describe('the railways of the map', () => {
  const railBytes = fromGeojsonVt({
    transportation: { features: [
      { type: 2, tags: { class: 'rail', subclass: 'rail' }, geometry: [[[0, 2048], [4096, 2048]]] },
      { type: 2, tags: { class: 'rail', service: 'siding' }, geometry: [[[0, 2100], [4096, 2100]]] },
      { type: 2, tags: { class: 'transit', brunnel: 'tunnel' }, geometry: [[[0, 2200], [4096, 2200]]] },
      { type: 2, tags: { class: 'primary' }, geometry: [[[2048, 0], [2048, 4096]]] },
    ] },
  })
  const loadRails = async () => new VectorTile(new Pbf(railBytes))

  it('are black over the roads, never drawn lighter, a siding thinner, a tunnel dashed — and can be left out', async () => {
    const items = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load: loadRails, lighten: 0.8 })
    const rails = items.filter(i => i.stroke === '#000000')
    expect(rails.length).toBeGreaterThan(0)
    expect(new Set(rails.map(i => i.width))).toEqual(new Set([0.3, 0.15, 0.22]))
    expect(rails.find(i => i.width === 0.22).dash).toEqual([1.2, 0.8])
    // Over the roads, which are drawn lighter.
    const lastRoad = items.map(i => i.stroke).lastIndexOf(lighter(VECTOR_LOOK.road.stroke, 0.8))
    expect(lastRoad).toBeGreaterThan(-1)
    expect(items.indexOf(rails[0])).toBeGreaterThan(lastRoad)
    const without = await vectorBasemapItems({ sheet, zone: ZONE, ...page, load: loadRails, rails: false })
    expect(without.some(i => i.stroke === '#000000')).toBe(false)
  })
})
