import { describe, expect, it } from 'vitest'
import { nativeReady } from '../native/index.js'
import { noiseDefaults, noiseStudy } from './index.js'

// The noise study through the core's module (crates/noise holds the values
// themselves): the face hands the store's tracks across and gets the levels back.
const track = {
  id: 't1', epsg: 25832,
  elements: [{ elementType: 'straight', length: 2000, bearing: 90, startNode: [500000, 5700000], endNode: [502000, 5700000] }],
}
const run = { group: 'freight', pieces: [{ trackId: 't1', start: 0, end: 2000 }], positions: [0, 2000], speeds: [100 / 3.6, 100 / 3.6], trainLength: 750, day: 16, night: 16 }
const receiver = (id, north) => ({ id, use: 'apartmentBuilding', position: [501000, 5700000 + north], epsg: 25832 })

describe.skipIf(!nativeReady())('noise', () => {
  it('proposes the assumptions', () => {
    const { settings, groups } = noiseDefaults()
    expect(groups).toEqual(['regional', 'longDistance', 'freight'])
    expect(settings.baseLevel).toBe(51)
    expect(settings.freight.discBrakes).toBe(10)
    expect(settings.limits.commercial).toEqual({ day: 69, night: 59 })
  })

  it('hears the trains at the receivers, nothing behind a barrier', () => {
    const barrier = { id: 'b1', at: { anchor: 'station', trackId: 't1', startStation: 0, endStation: 2000, side: 'left' } }
    const answer = noiseStudy([track], [run], [receiver('n', 30), receiver('s', -30)], [barrier], {})
    expect(answer.emission[0]).toMatchObject({ trackId: 't1', from: 0, to: 5 })
    // 51 + 6.6 (block brakes) + 8.8 (750 m), one train an hour by day, two by night
    expect(answer.emission[0].day).toBeCloseTo(66.4, 1)
    expect(answer.emission[0].night).toBeCloseTo(69.4, 1)
    const [north, south] = answer.receivers
    expect(north.day).toBeNull()
    expect(south.day).toBeGreaterThan(60)
    expect(south.limit).toEqual({ day: 59, night: 49 })
    expect(south.groups.freight.night).toBe(south.night)
  })
})
