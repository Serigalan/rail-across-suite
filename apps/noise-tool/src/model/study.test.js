import { describe, expect, it } from 'vitest'
import { noiseDefaults } from '@rail-across/core/noise'
import { nativeReady } from '@rail-across/core/native'
import { BUILT_IN } from '@rail-across/vehicles'
import { domainOf, newReceiver, put, withCount } from './noise.js'
import { runsOf, stopsOf, studyOf, vehicleFor } from './study.js'

// A line 2 km long running east between two boundaries of the planning area,
// its design speed 120 km/h; the study without the simulation module, the
// design speeds standing in.
const record = {
  id: 'p', title: 'P', switches: [], platforms: [],
  tracks: [{
    id: 't1', name: 'Strecke', epsg: 25832,
    elements: [{ elementType: 'straight', length: 2000, bearing: 90, speed: 120, startNode: [500000, 5700000], endNode: [502000, 5700000] }],
  }],
  endMarks: [
    { id: 'e1', kind: 'boundary', trackId: 't1', endpoint: 'BEGIN' },
    { id: 'e2', kind: 'boundary', trackId: 't1', endpoint: 'END' },
  ],
}
const direction = (from, to, counts) => {
  let d = { id: `${from}-${to}`, from: { endMarkId: from }, to: { endMarkId: to }, trains: {} }
  for (const [g, day, night] of counts) d = withCount(withCount(d, g, 'day', day), g, 'night', night)
  return d
}

describe('the runs of the directions', () => {
  it('takes the intercity for the long-distance trains, the high-speed train where the way is faster', () => {
    expect(vehicleFor('longDistance', { longDistance: { vehicle: 'auto' } }, BUILT_IN, 160).name).toBe(BUILT_IN.find(v => v.key === 'osrd:intercity-train').vehicle.name)
    expect(vehicleFor('longDistance', { longDistance: { vehicle: 'auto' } }, BUILT_IN, 250).name).toBe(BUILT_IN.find(v => v.key === 'osrd:high-speed-train').vehicle.name)
    expect(vehicleFor('freight', { freight: { vehicle: 'osrd:freight-train' } }, BUILT_IN, 100).length).toBe(750)
  })

  it('stops a regional train at every station between its ends, the others nowhere', () => {
    const stations = [
      { key: 'A', kind: 'end', end: { kind: 'boundary' }, tracks: [{ id: 't1', at: 0 }] },
      { key: 'M', kind: 'station', tracks: [{ id: 't1', from: 900, to: 1100 }], platforms: [] },
      { key: 'B', kind: 'end', end: { kind: 'buffer_stop' }, tracks: [{ id: 't1', at: 2000 }] },
    ]
    const way = { path: [{ trackId: 't1', start: 0, end: 2000 }], from: stations[0], to: stations[2] }
    expect(stopsOf(way, stations, 'regional', 30)).toEqual([{ offset: 1000, duration: 30 }, { offset: 2000, duration: 0 }])
    expect(stopsOf(way, stations, 'freight', 30)).toEqual([{ offset: 2000, duration: 0 }])
    // over a boundary at its end the train runs on
    expect(stopsOf({ ...way, to: stations[0] }, stations, 'freight', 30)).toEqual([{ offset: 2000 }])
  })

  it('runs each group with trains over the way, the design speeds standing in without the simulation', () => {
    let d = put(domainOf(null), 'directions', direction('e1', 'e2', [['regional', 32, 4], ['freight', 0, 12]]))
    d = put(d, 'directions', direction('e1', 'e1', [['regional', 1, 0]]))
    const { runs, failed } = runsOf(record, d, {}, BUILT_IN, null)
    expect(runs.map(r => [r.group, r.day, r.night, r.trainLength])).toEqual([['regional', 32, 4, 100], ['freight', 0, 12, 750]])
    expect(runs[0].pieces).toEqual([{ trackId: 't1', start: 0, end: 2000 }])
    expect(Math.max(...runs[0].speeds) * 3.6).toBeCloseTo(120, 6)
    expect(failed).toEqual([{ directionId: 'e1-e1', error: 'same_place' }])
  })
})

describe.skipIf(!nativeReady())('the study', () => {
  it('hears the trains at a receiver beside the line', () => {
    let d = put(domainOf(null), 'directions', direction('e1', 'e2', [['freight', 16, 8]]))
    const r = newReceiver('detachedHouse', [501000, 5700030], 25832)
    d = put(d, 'receivers', r)
    const answer = studyOf(record, d, noiseDefaults().settings, BUILT_IN, null)
    expect(answer.simulated).toBe(false)
    expect(answer.runs).toEqual([{ directionId: 'e1-e2', group: 'freight', length: 2000, top: 120 }])
    const [level] = answer.receivers
    expect(level.id).toBe(r.id)
    expect(level.day).toBeGreaterThan(60)
    expect(level.night).toBe(level.day)
    expect(level.limit).toEqual({ day: 59, night: 49 })
  })
})
