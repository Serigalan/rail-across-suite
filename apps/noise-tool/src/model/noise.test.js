import { describe, expect, it } from 'vitest'
import { checkNoise, countOf, domainOf, newDirection, newReceiver, put, recordOf, reverseOf, totalOf, withCount, without } from './noise.js'

const halle = { id: 'p1', key: 'p1', kind: 'station', pointId: 'p1', name: 'Halle' }
const end = { id: 'e1', key: 'e1', kind: 'end', pointId: null, name: 'Ende', end: { kind: 'boundary', markId: 'e1' } }

describe('the layer noise', () => {
  it('is empty in a record without it, and goes into the record as it is', () => {
    const d = domainOf({ tracks: [] })
    expect(d.collections).toEqual({ directions: [], receivers: [] })
    const bare = { id: 'x' }
    // a layer that holds nothing leaves the record as it is: opening the tool is no change
    expect(recordOf(bare, d)).toBe(bare)
    const filled = put(d, 'receivers', newReceiver('commercial', [1, 2], 25832))
    expect(recordOf(bare, filled).noise).toBe(filled)
    expect(recordOf({ id: 'x', noise: filled }, d)).toEqual(bare)
  })

  it('names a station by its point and an end by its mark, and counts its trains by group and period', () => {
    const d = newDirection(halle, end)
    expect(d.from).toEqual({ operationalPointId: 'p1' })
    expect(d.to).toEqual({ endMarkId: 'e1' })
    const busy = withCount(withCount(d, 'regional', 'day', 32), 'freight', 'night', 12)
    expect(countOf(busy, 'regional', 'day')).toBe(32)
    expect(totalOf(busy, 'night')).toBe(12)
    expect(countOf(withCount(busy, 'freight', 'night', -3), 'freight', 'night')).toBe(0)
    const back = reverseOf(busy)
    expect(back.from).toEqual(busy.to)
    expect(back.id).not.toBe(busy.id)
    expect(back.trains).toEqual(busy.trains)
  })

  it('puts, replaces and removes objects', () => {
    const r = newReceiver('apartmentBuilding', [706000.12345, 5711000.98765], 25832)
    expect(r.position).toEqual([706000.123, 5711000.988])
    let d = put(domainOf(null), 'receivers', r)
    d = put(d, 'receivers', { ...r, use: 'commercial' })
    expect(d.collections.receivers).toHaveLength(1)
    expect(d.collections.receivers[0].use).toBe('commercial')
    expect(without(d, 'receivers', r.id).collections.receivers).toEqual([])
  })

  it('finds a direction to itself, one naming a place the net lacks, one without trains', () => {
    const ok = withCount(newDirection(halle, end), 'regional', 'day', 1)
    const self = withCount(newDirection(halle, halle), 'regional', 'day', 1)
    const lost = withCount({ ...newDirection(halle, end), to: { endMarkId: 'gone' } }, 'regional', 'day', 1)
    const idle = newDirection(halle, end)
    let d = domainOf(null)
    for (const x of [ok, self, lost, idle]) d = put(d, 'directions', x)
    const { errors, warnings } = checkNoise(d, [halle, end])
    expect(errors.map(f => [f.id, f.code])).toEqual([[self.id, 'same_place'], [lost.id, 'place_missing']])
    expect(warnings.map(f => [f.id, f.code])).toEqual([[idle.id, 'no_trains']])
  })
})
