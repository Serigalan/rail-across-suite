import { describe, expect, it } from 'vitest'
import { isNewKeptId, keptKey, keptOf, newKeptId } from './kept.js'

describe('what is committed of the things without revisions', () => {
  it('keys a thing by its kind and id; one new here has an id of its own until the server gives it one', () => {
    expect(keptKey('timetable', 't1')).toBe('timetable:t1')
    const id = newKeptId()
    expect(isNewKeptId(id)).toBe(true)
    expect(newKeptId()).not.toBe(id)
    expect(isNewKeptId('3f2a')).toBe(false)
  })

  it('reads nothing where the browser keeps nothing', async () => {
    expect(await keptOf('vehicle')).toEqual([])
  })
})
