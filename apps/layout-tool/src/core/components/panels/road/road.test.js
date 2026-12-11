import { describe, it, expect, beforeAll } from 'vitest'
import { buildLineTrack, mergeElementEdits, planElementChange, tableParts, tableRows } from '@rail-across/core/commands'
import { bridgeCandidates, bridgeDesign, roadOf } from '@rail-across/core/road'
import {
  currentProject, deleteRoad, deleteTrack, loadRoadBridges, loadRoads, openProject, replaceRoads, reverseRoad, saveRoad, saveRoadBridge, setRoadHeights, undo,
} from '../../../storage'
import { roadFeatures } from '../../../map/roadLayers'
import { routeProfile, trackAsRoute } from '../../../utils/elevation'

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
    key: (i) => [...store.keys()][i] ?? null, get length() { return store.size },
  }
})

const utm = (easting, northing) => ({ easting, northing, zone: 25832 })
const ROAD = '11111111-1111-4111-8111-111111111111'
const TRACK = '22222222-2222-4222-8222-222222222222'

/** A road running east 200 m at 109 m, a track running north under it at 100 m. */
function scene() {
  const road = { ...roadOf(buildLineTrack({ start: utm(600000, 5600000), end: utm(600200, 5600000), id: ROAD, meta: { name: 'K 7' } })),
    heights: [{ station: 0, z: 109 }, { station: 200, z: 109 }] }
  const track = { ...buildLineTrack({ start: utm(600100, 5599900), end: utm(600100, 5600100), id: TRACK }), heights: [{ station: 0, z: 100 }, { station: 200, z: 100 }] }
  openProject({ id: 'roads', tracks: [track], switches: [] })
  saveRoad(road)
  return { road: loadRoads()[0], track }
}

describe('road axes in the store (decision 0027)', () => {
  it('a road is kept with its geometry drawn, its lanes and slopes a new road\'s', () => {
    const { road } = scene()
    expect(road.name).toBe('K 7')
    expect(road.lanes).toHaveLength(2)
    expect(road.elements[0].geometry?.coordinates?.length).toBeGreaterThan(1)
    expect(road.coordinates.length).toBeGreaterThan(1)
    const { surfaces, axis } = roadFeatures([road])
    expect(axis.features).toEqual([expect.objectContaining({ properties: { trackId: ROAD, elementIndex: 0 } })])
    expect(surfaces.features.map(f => f.properties.kind).sort()).toEqual(['border', 'border', 'divider', 'edge', 'edge', 'edgeSurface', 'edgeSurface', 'surface'])
  })

  it('a bridge where it crosses the track, and the road deleted takes it along', () => {
    const { road } = scene()
    const [c] = bridgeCandidates(road, currentProject().tracks)
    expect(c.station).toBeCloseTo(100, 6)
    saveRoadBridge({ id: '33333333-3333-4333-8333-333333333333', roadId: ROAD, station: c.station, over: 'road', trackIds: c.trackIds })
    const d = bridgeDesign(loadRoadBridges()[0], road, currentProject().tracks)
    expect(d.span).toBeCloseTo(7, 6)
    expect(d.thickness).toBe(0.5)
    expect(d.ok).toBe(true)
    deleteRoad(ROAD)
    expect(loadRoads()).toEqual([])
    expect(loadRoadBridges()).toEqual([])
    undo()
    expect(loadRoadBridges()).toHaveLength(1)
  })

  it('a track deleted leaves the bridge without it', () => {
    const { road } = scene()
    saveRoadBridge({ id: '33333333-3333-4333-8333-333333333333', roadId: road.id, station: 100, over: 'road', trackIds: [TRACK] })
    deleteTrack(TRACK)
    expect(loadRoadBridges()[0]?.trackIds ?? []).toEqual([])
  })

  it('the gradient overlay reads a road as a track of one part, and writes its heights alone', () => {
    const { road } = scene()
    const profile = routeProfile(trackAsRoute(road))
    expect(profile.length).toBeCloseTo(200, 6)
    expect(profile.points.map(p => [p.station, p.z, p.trackEnd])).toEqual([[0, 109, 'BEGIN'], [200, 109, 'END']])
    setRoadHeights(ROAD, [{ station: 0, z: 109 }, { station: 100, z: 111, rv: 2000 }, { station: 200, z: 109 }])
    const now = loadRoads()[0]
    expect(now.heights).toHaveLength(3)
    expect(now.elements).toBe(road.elements)
    setRoadHeights(ROAD, [])
    expect(loadRoads()[0].heights).toBeUndefined()
    undo()
    expect(loadRoads()[0].heights[1]).toEqual({ station: 100, z: 111, rv: 2000 })
  })

  it('a road turned round: its elements, gradient, lanes, edges and bridges', () => {
    const { road } = scene()
    saveRoad({ ...loadRoads()[0], heights: [{ station: 0, z: 109 }, { station: 200, z: 111 }],
      lanes: [{ side: 'left', width: 3.5 }, { side: 'right', width: 3 }, { side: 'right', width: 2.5 }], edges: { left: 1.5, right: 1 } })
    saveRoadBridge({ id: '33333333-3333-4333-8333-333333333333', roadId: ROAD, station: 60, over: 'road', trackIds: [TRACK] })
    expect(reverseRoad(ROAD)).toBe(true)
    const now = loadRoads()[0]
    expect(now.elements[0].startNode[0]).toBeCloseTo(road.elements[0].endNode[0], 6)
    expect(now.coordinates[0][0]).toBeCloseTo(road.coordinates.at(-1)[0], 6)
    expect(now.heights.map(h => [h.station, h.z])).toEqual([[0, 111], [200, 109]])
    expect(now.lanes).toEqual([{ side: 'right', width: 3.5 }, { side: 'left', width: 3 }, { side: 'left', width: 2.5 }])
    expect(now.edges).toEqual({ left: 1, right: 1.5 })
    expect(loadRoadBridges()[0].station).toBe(140)
    undo()
    expect(loadRoadBridges()[0].station).toBe(60)
    expect(loadRoads()[0].lanes[0].side).toBe('left')
  })

  it('the element table reads a road as a track and writes a length typed back onto it', () => {
    scene()
    const roads = loadRoads()
    const { parts } = tableParts({ trackId: ROAD, route: null }, roads, [])
    const { rows, elements, length } = tableRows(parts, roads)
    expect(rows).toEqual([expect.objectContaining({ trackId: ROAD, index: 0 })])
    expect(elements[0].length).toBeCloseTo(200, 6)
    expect(length).toBeCloseTo(200, 6)
    const plan = planElementChange(roads, [], ROAD, 0, { length: 150 })
    expect(plan.error).toBeFalsy()
    const merged = mergeElementEdits(loadRoads(), plan.tracks, { changed: [ROAD], reshaped: plan.touchedTrackIds })
    replaceRoads([], merged.filter(r => r.id === ROAD))
    expect(loadRoads()[0].elements[0].length).toBeCloseTo(150, 6)
    expect(loadRoads()[0].lanes).toHaveLength(2)
  })
})
