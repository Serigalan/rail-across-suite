import { describe, it, expect } from 'vitest'
import { localImportBytes, preparedShare, prepareContainerClouds } from './localCloudImport.js'

// A container's clouds as openContainer gives them: what clouds.json says, and each file as a slice.
const container = (clouds) => ({
  clouds: { format: 'rail-across-clouds', clouds },
  slice: async (path) => new Blob([path]),
})
const laz = { name: 'Fahrt', encoding: 'laz', crs: 25832, heightEpsg: 7837, rgb: true, points: 1000, voxel: 0.005, files: [{ path: 'clouds/a/cloud.laz', bytes: 18 }] }
const drc = {
  name: 'Gepackt', encoding: 'draco', crs: 25832, heightEpsg: 7837, rgb: false, points: 3000, voxel: 0.005,
  draco: { origin: [1, 2, 3], unit: 0.001 }, transform: { matrix: Array.from({ length: 16 }, (_, k) => (k % 5 ? 0 : 1)), crs: 25832 },
  files: [{ path: 'clouds/b/part-0001.drc', bytes: 22 }, { path: 'clouds/b/part-0002.drc', bytes: 22 }],
}

/** The router and the worker faked: what each was asked. */
function fakes({ refuse = {}, fail = null, room = null } = {}) {
  const calls = []
  let n = 0
  const client = {
    createCloud: async (projectId, body) => {
      calls.push(['create', body.name, body])
      if (refuse[body.name]) throw Object.assign(new Error(refuse[body.name]), { code: refuse[body.name] })
      return { cloud: { id: `c${++n}`, name: body.name } }
    },
    cloudReady: async (projectId, id, ready) => { calls.push(['ready', id, ready]) },
    addCloudTransform: async (projectId, id, body) => { calls.push(['transform', id, body]) },
    deleteCloud: async (projectId, id) => { calls.push(['delete', id]) },
  }
  const prepare = async (blob, { cloud, levels, draco }, { onProgress }) => {
    calls.push(['prepare', cloud.id, { size: blob.size, levels, draco }])
    if (draco) onProgress({ phase: 'draco', share: 1 })
    onProgress({ bytes: 50, totalBytes: 100 })
    if (fail === cloud.name) throw new Error('the worker failed')
    return { points: 900 }
  }
  return { calls, deps: { client, prepare, space: async () => room } }
}

describe('a container\'s clouds in the local version', () => {
  it('prepares each in this browser and reports it ready; a Draco cloud with its parts and its transformation', async () => {
    const { calls, deps } = fakes()
    const progress = []
    const r = await prepareContainerClouds({ projectId: 'p1', container: container([laz, drc]), deps, onProgress: (p) => progress.push(p) })
    expect(r).toEqual({ taken: ['Fahrt', 'Gepackt'], tooBig: [], noRoom: [] })
    // Made as a LAZ file — nothing the router refuses in the browser (no draco, parts, transform).
    const created = calls.filter(c => c[0] === 'create').map(c => c[2])
    expect(created[1]).toEqual({ name: 'Gepackt', fileName: 'Gepackt.laz', fileSize: 44, format: 'laz', crs: 25832, heightEpsg: 7837, pointCount: 3000, rgb: false })
    expect(calls.filter(c => c[0] === 'prepare').map(c => c[2])).toEqual([
      { size: 18, levels: [1, 2, 3, 4], draco: undefined },
      { size: 44, levels: [1, 2, 3, 4], draco: { parts: [22, 22], layout: drc.draco } },
    ])
    expect(calls.filter(c => c[0] === 'ready').map(c => c[1])).toEqual(['c1', 'c2'])
    expect(calls.filter(c => c[0] === 'transform')).toEqual([['transform', 'c2', drc.transform]])
    expect(progress.at(-1)).toMatchObject({ index: 1, count: 2, name: 'Gepackt' })
    expect(progress.at(-1).share).toBeCloseTo(0.6, 9)
  })

  it('leaves out a cloud too big for the local version, or for the room the browser has', async () => {
    const tooBig = fakes({ refuse: { Fahrt: 'cloud_local_limit' } })
    expect(await prepareContainerClouds({ projectId: 'p1', container: container([laz, drc]), deps: tooBig.deps }))
      .toEqual({ taken: ['Gepackt'], tooBig: ['Fahrt'], noRoom: [] })
    // 3000 points of Draco: 4 bytes a point for the levels, 3 for the LAZ file on the way.
    expect(localImportBytes(drc)).toBe(21000)
    const tight = fakes({ room: 20000 })
    expect(await prepareContainerClouds({ projectId: 'p1', container: container([laz, drc]), deps: tight.deps }))
      .toEqual({ taken: ['Fahrt'], tooBig: [], noRoom: ['Gepackt'] })
    expect(tight.calls.filter(c => c[0] === 'create')).toHaveLength(1)
  })

  it('deletes a cloud whose preparation fails, and says why', async () => {
    const { calls, deps } = fakes({ fail: 'Fahrt' })
    await expect(prepareContainerClouds({ projectId: 'p1', container: container([laz, drc]), deps })).rejects.toThrow('the worker failed')
    expect(calls.filter(c => c[0] === 'delete')).toEqual([['delete', 'c1']])
    expect(calls.some(c => c[0] === 'create' && c[1] === 'Gepackt')).toBe(false)
  })

  it('counts the LAZ file made of Draco parts as a fifth of the way', () => {
    expect(preparedShare({ bytes: 25, totalBytes: 100 }, false)).toBe(0.25)
    expect(preparedShare({ phase: 'draco', share: 0.5 }, true)).toBeCloseTo(0.1, 9)
    expect(preparedShare({ bytes: 50, totalBytes: 100 }, true)).toBeCloseTo(0.6, 9)
  })
})
