import { describe, expect, it } from 'vitest'
import { timetableChanges, withKept } from './kept.js'

const tt = (id, name, trains, extra = {}) => ({ id, name, version: 3, mayEdit: true, data: { trains, ...extra } })

describe('the timetables as committed in this browser (decision 0017)', () => {
  it('lays what is committed over the server\'s, marked kept, by name', () => {
    const server = [tt('b', 'B-Fahrplan', [{ id: 't1' }]), tt('a', 'A-Fahrplan', [])]
    const kept = [{ id: 'b', version: 3, value: { name: 'B neu', data: { trains: [{ id: 't1' }, { id: 't2' }] } } }]
    const list = withKept(server, kept)
    expect(list.map(x => x.name)).toEqual(['A-Fahrplan', 'B neu'])
    expect(list[1]).toMatchObject({ id: 'b', version: 3, kept: true, mayEdit: true })
    expect(list[1].data.trains).toHaveLength(2)
    expect(list[0].kept).toBeUndefined()
  })

  it('counts a train added, removed or changed, another name and another dispatch one each', () => {
    const before = { name: 'F', data: { trains: [{ id: 't1', d: 1 }, { id: 't2' }] } }
    expect(timetableChanges(before, structuredClone(before))).toBe(0)
    expect(timetableChanges(before, { name: 'G', data: { trains: [{ id: 't1', d: 2 }, { id: 't3' }], dispatch: { mode: 'x' } } })).toBe(5)
    expect(timetableChanges(null, before)).toBe(0)
  })

  it('counts nothing where only the order of the fields differs, as the server gives a point back', () => {
    const editor = { name: 'F', data: { trains: [{ id: 't1', number: '1', points: [{ id: 'p', trackId: null, stop: true, dwell: 60 }] }], dispatch: { a: 1, b: 2 } } }
    const server = { name: 'F', data: { dispatch: { b: 2, a: 1 }, trains: [{ number: '1', id: 't1', points: [{ id: 'p', stop: true, dwell: 60, trackId: null }] }] } }
    expect(timetableChanges(server, editor)).toBe(0)
    expect(timetableChanges(server, { ...editor, data: { ...editor.data, trains: [{ ...editor.data.trains[0], points: [{ id: 'p', trackId: null, stop: false, dwell: 60 }] }] } })).toBe(1)
  })
})
