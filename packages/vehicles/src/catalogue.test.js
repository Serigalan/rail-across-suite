import { afterEach, describe, expect, it, vi } from 'vitest'
import { vehicleApi, withKept } from './catalogue.js'

describe('the vehicle catalogue\'s client', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends a DELETE as JSON, an empty object, as the server takes nothing else', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await vehicleApi.remove('v1')
    const [, init] = fetch.mock.calls[0]
    expect(init.method).toBe('DELETE')
    expect(init.headers['content-type']).toBe('application/json')
    expect(init.body).toBe('{}')
  })
})

describe('the vehicles as committed in this browser (decision 0017)', () => {
  it('lays a committed change over the server\'s vehicle and lists one new here on its own', () => {
    const own = [{ key: 'v1', source: 'suite', vehicle: { name: 'Alt' }, notes: [], id: 'v1', version: 2, mayEdit: true }]
    const kept = [
      { id: 'v1', version: 2, value: { name: 'Neu' } },
      { id: 'new-1', isNew: true, version: null, value: { name: 'Ganz neu' } },
    ]
    const entries = withKept(own, kept)
    expect(entries[0]).toMatchObject({ key: 'v1', version: 2, kept: true, vehicle: { name: 'Neu' } })
    expect(entries[1]).toMatchObject({ key: 'new-1', id: 'new-1', isNew: true, kept: true, mayEdit: true, vehicle: { name: 'Ganz neu' } })
    expect(withKept(own, [])).toEqual(own)
  })
})
