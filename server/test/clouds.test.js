import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setup, signIn } from './helpers.js'
import { bytesSource, makeLas } from '@rail-across/pointcloud/test/pointCloudFixture.js'
import { loadPointCloudModule, thinFile } from '@rail-across/pointcloud/src/native.js'
import { decodeCloudSegment } from '@rail-across/pointcloud/src/tiles.js'
import { CONTAINER_TYPE, isContainer, openContainer } from '@rail-across/core/document'
import { unzipSync } from 'fflate'
import { createRequire } from 'node:module'

let ctx, root
afterEach(async () => {
  await ctx?.app.close()
  ctx?.db.close()
  if (root) rmSync(root, { recursive: true, force: true })
  ctx = root = null
})

// A small delivery with colour: 3000 points over 40 × 6 m.
const LAS = makeLas(Array.from({ length: 3000 }, (_, k) => ({
  x: 4470000 + (k % 400) * 0.1, y: 5332000 + Math.floor(k / 400) * 0.8, z: 530 + (k % 7) * 0.3,
  intensity: (k * 37) % 65536, red: (k % 256) << 8, green: 128 << 8, blue: 0,
})), { offset: [4470000, 5332000, 500], format: 3 })

async function start() {
  root = mkdtempSync(join(tmpdir(), 'olt-clouds-'))
  ctx = await setup({ cloudRoot: root })
  const max = await signIn(ctx.app, 'max')
  const ada = await signIn(ctx.app, 'ada')
  const { project } = (await ada('POST', '/api/projects', { title: 'P' })).json()
  const maxId = (await ada('GET', '/api/admin/users')).json().users.find(u => u.login === 'max').id
  return { max, ada, project, maxId }
}

const meta = (extra = {}) => ({
  name: 'Wolke', fileName: 'wolke.las', fileSize: LAS.length, format: 'las', crs: 5678, heightEpsg: 7837,
  pointCount: 3000, rgb: true, ...extra,
})

/** One piece of the upload, as the browser sends it. */
const piece = (user, url, offset, bytes, sum = createHash('sha256').update(bytes).digest('hex')) => ctx.app.inject({
  method: 'PUT', url: `${url}/raw?offset=${offset}`, cookies: { ra_session: user.token },
  headers: { 'content-type': 'application/octet-stream', 'x-olt-upload': '1', 'x-olt-sha256': sum },
  payload: Buffer.from(bytes),
})

async function upload(user, project, bytes = LAS, step = 20000, extra = {}) {
  const res = await user('POST', `/api/projects/${project.id}/clouds`, meta({ fileSize: bytes.length, ...extra }))
  expect(res.statusCode).toBe(201)
  const { cloud } = res.json()
  const url = `/api/projects/${project.id}/clouds/${cloud.id}`
  for (let at = 0; at < bytes.length; at += step) {
    const r = await piece(user, url, at, bytes.subarray(at, at + step))
    expect(r.statusCode, r.body).toBe(200)
  }
  return { cloud, url }
}

/** A cloud's row as the server keeps it. */
const row = (id) => ctx.db.prepare('SELECT * FROM point_cloud WHERE id = ?').get(id)
/** A test route of the server, as the admin of the test. */
const test = async (url, payload = {}) => (await ctx.app.inject({ method: 'POST', url, payload })).json()

describe('uploading a point cloud (AP 13.2)', () => {
  it('goes in pieces, each checked, resumable where it stopped, then queued', async () => {
    const { ada, project } = await start()
    const { cloud } = (await ada('POST', `/api/projects/${project.id}/clouds`, meta())).json()
    expect(cloud).toMatchObject({ status: 'uploading', received: 0, crs: 5678, rgb: true })
    const url = `/api/projects/${project.id}/clouds/${cloud.id}`
    const a = LAS.subarray(0, 50000), b = LAS.subarray(50000)
    expect((await piece(ada, url, 0, a, 'f'.repeat(64))).json()).toMatchObject({ error: 'chunk_corrupt' })
    expect((await piece(ada, url, 50000, b)).json()).toMatchObject({ error: 'chunk_offset', received: 0 })
    expect((await piece(ada, url, 0, a)).json()).toEqual({ received: 50000 })
    expect((await piece(ada, url, 0, a)).json()).toEqual({ received: 50000 })     // sent twice: taken as done
    expect((await ada('POST', `${url}/complete`)).json()).toMatchObject({ error: 'cloud_incomplete', received: 50000 })
    // The list tells a reloaded page where to go on.
    expect((await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]).toMatchObject({ received: 50000 })
    expect((await piece(ada, url, 50000, b)).json()).toEqual({ received: LAS.length })
    const done = (await ada('POST', `${url}/complete`)).json().cloud
    expect(done.status).toBe('queued')
    expect(row(cloud.id).sha256).toBe(createHash('sha256').update(LAS).digest('hex'))
    expect(readFileSync(join(root, project.id, cloud.id, 'raw.part')).equals(Buffer.from(LAS))).toBe(true)
  })

  it('a piece needs the upload header, or it is refused like any request that is not JSON', async () => {
    const { ada, project } = await start()
    const { cloud } = (await ada('POST', `/api/projects/${project.id}/clouds`, meta())).json()
    const res = await ctx.app.inject({
      method: 'PUT', url: `/api/projects/${project.id}/clouds/${cloud.id}/raw?offset=0`, cookies: { ra_session: ada.token },
      headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(LAS.subarray(0, 10)),
    })
    expect(res.statusCode).toBe(415)
  })

  it('checks the project\'s quota and the disk before a byte is sent', async () => {
    const { ada, project } = await start()
    const res = await ada('POST', `/api/projects/${project.id}/clouds`, meta({ fileSize: 20 * 1024 ** 3, pointCount: 2e9 }))
    expect(res.statusCode).toBe(507)
    expect(res.json()).toMatchObject({ error: 'cloud_quota' })
  })
})

describe('rights (decision 203)', () => {
  it('members see the clouds, only the admin and holders of the right change them; others are told nothing is there', async () => {
    const { max, ada, project, maxId } = await start()
    const { url } = await upload(ada, project)
    expect((await max('GET', `/api/projects/${project.id}/clouds`)).statusCode).toBe(404)
    await ada('POST', `/api/projects/${project.id}/members`, { userId: maxId })
    const list = (await max('GET', `/api/projects/${project.id}/clouds`)).json()
    expect(list).toMatchObject({ mayEdit: false, clouds: [expect.objectContaining({ name: 'Wolke' })] })
    expect((await max('POST', `/api/projects/${project.id}/clouds`, meta())).json()).toMatchObject({ error: 'clouds_not_allowed' })
    expect((await max('DELETE', url)).statusCode).toBe(403)
    await ada('PATCH', `/api/admin/users/${maxId}`, { canEditClouds: true })
    expect((await max('POST', `/api/projects/${project.id}/clouds`, meta())).statusCode).toBe(201)
    expect((await max('DELETE', url)).statusCode).toBe(204)
  })
})

describe('preparing a cloud (AP 13.3) and serving it (AP 13.5)', () => {
  it('makes five levels in the file\'s plane, drops the raw file, and serves index, ranges and collections', async () => {
    const { ada, project } = await start()
    const { cloud, url } = await upload(ada, project)
    await ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const ready = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]
    expect(ready).toMatchObject({ status: 'ready', rgb: true, crs: 5678, points: expect.any(Number) })
    expect(ready.levels.map(l => l.level)).toEqual([0, 1, 2, 3, 4])
    expect(ready.levels[0].points).toBe(3000)
    expect(existsSync(join(root, project.id, cloud.id, 'raw.part'))).toBe(false)

    const index = (await ada('GET', `${url}/L1/index`)).json()
    expect(index).toMatchObject({ version: 3, level: 1, crs: 5678, sourceCrs: 5678, heightEpsg: 7837, rgb: true, name: 'Wolke' })
    const file = readFileSync(join(root, project.id, cloud.id, 'tiles-L1.bin'))
    const segs = index.tiles.flatMap(t => t[2]).slice(0, 5)

    const ranged = await ctx.app.inject({
      method: 'GET', url: `${url}/L1/tiles`, cookies: { ra_session: ada.token },
      headers: { range: `bytes=${segs[1][0]}-${segs[1][0] + segs[1][1] - 1}` },
    })
    expect(ranged.statusCode).toBe(206)
    expect(ranged.headers['content-range']).toBe(`bytes ${segs[1][0]}-${segs[1][0] + segs[1][1] - 1}/${file.length}`)
    expect(ranged.rawPayload.equals(file.subarray(segs[1][0], segs[1][0] + segs[1][1]))).toBe(true)
    expect(ranged.headers.etag).toBeTruthy()

    const many = await ada('POST', `${url}/L1/ranges`, { ranges: segs.map(s => [s[0], s[1]]) })
    expect(many.statusCode).toBe(200)
    expect(many.rawPayload.equals(Buffer.concat(segs.map(s => file.subarray(s[0], s[0] + s[1]))))).toBe(true)
    // A segment decoded from the answer carries its colour.
    const seg = decodeCloudSegment(index, new Uint8Array(many.rawPayload.subarray(0, segs[0][1])), segs[0][2])
    expect(seg.r).toHaveLength(segs[0][2])

    expect((await ada('POST', `${url}/L1/ranges`, { ranges: Array(65).fill([0, 1]) })).statusCode).toBe(422)
    expect((await ada('GET', `${url}/L7/index`)).statusCode).toBe(404)
  })

  it('keeps an export file beside the levels: the points thinned to 5 mm voxels, as LAZ, served as a download', async () => {
    const { ada, max, project, maxId } = await start()
    // Pairs 2 mm apart, the pairs 10 cm apart: one point of each pair is kept.
    const pairs = makeLas(Array.from({ length: 2000 }, (_, k) => ({
      x: 4470000.0002 + Math.floor(k / 2) * 0.1 + (k % 2) * 0.002, y: 5332000.0002, z: 530.0002,
      intensity: k, red: 0, green: 0, blue: 0,
    })), { offset: [4470000, 5332000, 500], format: 3 })
    const { cloud, url } = await upload(ada, project, pairs)
    await ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const ready = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]
    const file = readFileSync(join(root, project.id, cloud.id, 'export.laz'))
    expect(ready.export).toEqual({ points: 1000, bytes: file.length, voxel: 0.005, pointFormat: 3, encoding: 'laz' })
    expect(ready.compressed).toBe(false)
    expect(ready.exportVoxel).toBe(0.005)
    expect(ready.levels[0].points).toBe(2000)
    expect(ready.bytes).toBe(ready.levels.reduce((s, l) => s + l.bytes, 0) + file.length)
    expect(existsSync(join(root, project.id, cloud.id, 'export.laz.part'))).toBe(false)
    // A LAZ file: LAS 1.2, format 3 with the compression bit, 1000 points.
    expect(file.subarray(0, 4).toString()).toBe('LASF')
    expect(file[104]).toBe(3 | 0x80)
    expect(file.readUInt32LE(107)).toBe(1000)

    // Every member may download it, whole or in a range; who is not one is told nothing is there.
    expect((await max('GET', `${url}/export`)).statusCode).toBe(404)
    await ada('POST', `/api/projects/${project.id}/members`, { userId: maxId })
    const whole = await max('GET', `${url}/export`)
    expect(whole.statusCode).toBe(200)
    expect(whole.headers['content-type']).toBe('application/vnd.laszip')
    expect(whole.headers['content-disposition']).toBe('attachment; filename="Wolke.laz"')
    expect(whole.rawPayload.equals(file)).toBe(true)
    const part = await ctx.app.inject({ method: 'GET', url: `${url}/export`, cookies: { ra_session: max.token }, headers: { range: 'bytes=100-199' } })
    expect(part.statusCode).toBe(206)
    expect(part.headers['content-range']).toBe(`bytes 100-199/${file.length}`)
    expect(part.rawPayload.equals(file.subarray(100, 200))).toBe(true)

    // A cloud prepared before there were export files has none.
    ctx.db.prepare("UPDATE point_cloud SET export = '' WHERE id = ?").run(cloud.id)
    expect((await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0].export).toBe(null)
    expect((await ada('GET', `${url}/export`)).json()).toMatchObject({ error: 'no_export' })
  })

  it('keeps the export file at the resolution chosen: a coarser voxel, or every point', async () => {
    const { ada, project } = await start()
    // Points 2 mm apart in a row of 20 cm.
    const row = makeLas(Array.from({ length: 100 }, (_, k) => ({
      x: 4470000.0002 + k * 0.002, y: 5332000.0002, z: 530.0002, intensity: k, red: 0, green: 0, blue: 0,
    })), { offset: [4470000, 5332000, 500], format: 3 })
    for (const [exportVoxel, points] of [[0.01, 20], [null, 100]]) {
      const { cloud, url } = await upload(ada, project, row, 20000, { exportVoxel })
      await ada('POST', `${url}/complete`)
      expect(await ctx.app.runJobs()).toBe(1)
      const ready = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds.find(c => c.id === cloud.id)
      expect(ready).toMatchObject({ exportVoxel, export: { points, voxel: exportVoxel } })
    }
    for (const exportVoxel of [0.0005, 2, 'x', -1]) {
      const res = await ada('POST', `/api/projects/${project.id}/clouds`, meta({ exportVoxel }))
      expect(res.json(), String(exportVoxel)).toMatchObject({ error: 'cloud_export_voxel' })
    }
  })

  it('keeps a file thinned before it was sent as it came: its export file, carried by the container', async () => {
    const { ada, project } = await start()
    // As the browser does it: the delivery thinned to 5 mm by the module, packed as LAZ.
    const require = createRequire(import.meta.url)
    await loadPointCloudModule(readFileSync(require.resolve('@rail-across/pointcloud/wasm/rail_across_pointcloud.wasm')))
    const pairs = makeLas(Array.from({ length: 2000 }, (_, k) => ({
      x: 4470000.0002 + Math.floor(k / 2) * 0.1 + (k % 2) * 0.002, y: 5332000.0002, z: 530.0002, intensity: k, red: 0, green: 0, blue: 0,
    })), { offset: [4470000, 5332000, 500], format: 3 })
    const thinned = thinFile({ source: bytesSource(pairs), voxel: 0.005 })
    expect(thinned).toMatchObject({ points: 1000, voxel: 0.005, pointFormat: 3 })
    const laz = new Uint8Array(await thinned.blob.arrayBuffer())
    expect(laz[104]).toBe(3 | 0x80)

    const body = { fileName: 'wolke.laz', format: 'laz', pointCount: 1000, rgb: false, thinned: true, exportVoxel: 0.005 }
    expect((await ada('POST', `/api/projects/${project.id}/clouds`, meta({ ...body, format: 'las', fileSize: laz.length }))).json())
      .toMatchObject({ error: 'cloud_thinned' })
    const { cloud, url } = await upload(ada, project, laz, 20000, body)
    await ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const ready = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]
    expect(ready).toMatchObject({ status: 'ready', exportAsUploaded: true, exportVoxel: 0.005, export: { points: 1000, bytes: laz.length, voxel: 0.005, pointFormat: 3, encoding: 'laz' } })
    expect(ready.levels[0].points).toBe(1000)
    // The file sent, byte for byte; no raw file beside it.
    expect(readFileSync(join(root, project.id, cloud.id, 'export.laz')).equals(Buffer.from(laz))).toBe(true)
    expect(existsSync(join(root, project.id, cloud.id, 'raw.part'))).toBe(false)
    const asked = (await ada('POST', `/api/projects/${project.id}/container`, { file: { format: 'rail-across', version: '1.0' } })).json().container
    expect(await ctx.app.runJobs('containers')).toBe(1)
    const res = await ada('GET', `/api/projects/${project.id}/container/${asked.id}/file`)
    const read = await openContainer(new Blob([new Uint8Array(res.rawPayload)]))
    const slice = await read.slice(`clouds/${cloud.id}/cloud.laz`)
    expect(Buffer.from(await slice.arrayBuffer()).equals(Buffer.from(laz))).toBe(true)

    // Thinned and saved compressed: the file sent made Draco.
    const second = await upload(ada, project, laz, 20000, { ...body, compressed: true })
    await ada('POST', `${second.url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const draco = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds.find(c => c.id === second.cloud.id)
    expect(draco).toMatchObject({ exportAsUploaded: true, compressed: true, export: { points: 1000, encoding: 'draco' } })
    expect(existsSync(join(root, project.id, second.cloud.id, 'export.laz'))).toBe(false)
  })

  it('a file that cannot be read fails with the reason, and can be started again', async () => {
    const { ada, project } = await start()
    const junk = new Uint8Array(5000).fill(7)
    const { cloud, url } = await upload(ada, project, junk)
    await ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const failed = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]
    expect(failed).toMatchObject({ status: 'failed', error: expect.stringContaining('not a LAS file') })
    expect(existsSync(join(root, project.id, cloud.id, 'raw.part'))).toBe(true)
    expect((await ada('POST', `${url}/retry`)).json().cloud).toMatchObject({ status: 'queued', error: null })
  })

  it('a job that was running when the service stopped is queued again', async () => {
    const { ada, project } = await start()
    const { url, cloud } = await upload(ada, project)
    await ada('POST', `${url}/complete`)
    const { job } = await test('/api/__test/clouds/claim')
    expect(job).toMatchObject({ cloudId: cloud.id })
    await test(`/api/__test/clouds/${cloud.id}/status`, { status: 'processing', progress: 0.4 })
    expect(ctx.db.prepare('SELECT status FROM cloud_job WHERE id = ?').pluck().get(job.id)).toBe('running')
    await test('/api/__test/requeue')
    expect(ctx.db.prepare('SELECT status FROM cloud_job WHERE id = ?').pluck().get(job.id)).toBe('queued')
    expect(row(cloud.id)).toMatchObject({ status: 'queued', progress: null })
    expect((await test('/api/__test/clouds/claim')).job).toMatchObject({ id: job.id })
  })
})

describe('the admin\'s view of the disk (AP 13.16)', () => {
  it('says how much is free and what each project takes', async () => {
    const { ada, max, project } = await start()
    await upload(ada, project)
    const res = (await ada('GET', '/api/admin/clouds')).json()
    expect(res.disk.free).toBeGreaterThan(0)
    expect(res.projects[0]).toMatchObject({ project_id: project.id, clouds: 1 })
    expect((await max('GET', '/api/admin/clouds')).statusCode).toBe(403)
  })
})

/** Google's own Draco decoder (three.js ships it), to check the parts with what others read them with. */
async function googleDraco() {
  // three.js is the layout tool's: resolved from there, its decoder beside its build.
  const require = createRequire(join(import.meta.dirname, '../../apps/layout-tool/package.json'))
  const dir = join(require.resolve('three'), '../../examples/jsm/libs/draco/')
  const wrapper = readFileSync(join(dir, 'draco_wasm_wrapper.js'), 'utf8')
  const Module = new Function('require', '__dirname', `${wrapper}; return DracoDecoderModule`)(require, dir)
  const m = await Module({ wasmBinary: readFileSync(join(dir, 'draco_decoder.wasm')) })
  return (bytes) => {
    const decoder = new m.Decoder(), buffer = new m.DecoderBuffer(), pc = new m.PointCloud()
    buffer.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length), bytes.length)
    const status = decoder.DecodeBufferToPointCloud(buffer, pc)
    if (!status.ok()) throw new Error(status.error_msg())
    const values = (kind, Array_, get) => {
      const id = decoder.GetAttributeId(pc, kind)
      if (id < 0) return null
      const a = decoder.GetAttribute(pc, id), out = new Array_()
      decoder[get](pc, a, out)
      return { type: a.data_type(), components: a.num_components(), values: Array.from({ length: out.size() }, (_, i) => out.GetValue(i)) }
    }
    const meta = decoder.GetMetadata(pc), q = new m.MetadataQuerier()
    return {
      points: pc.num_points(),
      position: values(m.POSITION, m.DracoInt32Array, 'GetAttributeInt32ForAllPoints'),
      intensity: values(m.GENERIC, m.DracoUInt8Array, 'GetAttributeUInt8ForAllPoints'),
      color: values(m.COLOR, m.DracoUInt8Array, 'GetAttributeUInt8ForAllPoints'),
      generator: q.GetStringEntry(meta, 'generator'),
      unit: q.GetDoubleEntry(meta, 'unit'),
      intensityShift: q.GetIntEntry(meta, 'intensityShift'),
    }
  }
}

describe('the container with the project\'s point clouds', () => {
  const file = { format: 'rail-across', version: '1.0', infra: { projects: [] } }
  const shift = [1, 0, 0, 0.25, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

  async function readyWithTransform(extra = {}) {
    const s = await start()
    const { cloud, url } = await upload(s.ada, s.project, LAS, 20000, extra)
    await s.ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    expect((await s.ada('POST', `${url}/transforms`, { matrix: shift, crs: 5678 })).statusCode).toBe(201)
    const exportFile = readFileSync(join(root, s.project.id, cloud.id, extra.compressed ? 'export.drc' : 'export.laz'))
    return { ...s, cloud, url, exportFile }
  }

  /** As the browser does it: ask for it, ask after it until the jobs made it, fetch it. */
  async function fetchContainer(user, project) {
    const asked = await user('POST', `/api/projects/${project.id}/container`, { file })
    expect(asked.statusCode, asked.body).toBe(202)
    const url = `/api/projects/${project.id}/container/${asked.json().container.id}`
    expect(asked.json().container).toMatchObject({ status: 'queued', progress: null, bytes: null, clouds: 1 })
    // Not to be fetched before it is made.
    expect((await user('GET', `${url}/file`)).json()).toMatchObject({ error: 'container_not_ready', status: 'queued' })
    expect(await ctx.app.runJobs('containers')).toBe(1)
    const { container } = (await user('GET', url)).json()
    expect(container).toMatchObject({ status: 'ready', progress: 1, error: null })
    const res = await user('GET', `${url}/file?name=${encodeURIComponent('Strecke – Ist')}`)
    expect(res.statusCode).toBe(200)
    expect(res.rawPayload.length).toBe(container.bytes)
    return { container, url, res, bytes: new Uint8Array(res.rawPayload) }
  }

  it('carries each cloud\'s export file as LAZ, stored, beside the file the browser made', async () => {
    const { ada, max, maxId, project, cloud, exportFile } = await readyWithTransform()
    const { container, url, res, bytes } = await fetchContainer(ada, project)
    expect(container).toMatchObject({ clouds: 1, encoding: 'laz' })
    expect(existsSync(join(root, project.id, cloud.id, 'export.drc'))).toBe(false)
    expect(res.headers['content-type']).toBe(CONTAINER_TYPE)
    expect(res.headers['content-disposition']).toBe(`attachment; filename="Strecke _ Ist.railacross"; filename*=UTF-8''Strecke%20%E2%80%93%20Ist.railacross`)
    // mimetype first, stored, without an extra field: the media type at byte 38.
    expect(isContainer(bytes)).toBe(true)
    expect(bytes[8] | (bytes[9] << 8)).toBe(0)
    expect(bytes[28] | (bytes[29] << 8)).toBe(0)
    const entries = unzipSync(bytes)
    expect(Object.keys(entries)).toEqual(['mimetype', 'project.json', `clouds/${cloud.id}/cloud.laz`, 'clouds.json'])
    expect(JSON.parse(Buffer.from(entries['project.json']).toString())).toEqual(file)

    const read = await openContainer(new Blob([bytes]))
    expect(JSON.parse(read.text)).toEqual(file)
    expect(read.clouds).toMatchObject({
      format: 'rail-across-clouds', version: '1.0',
      clouds: [{
        id: cloud.id, name: 'Wolke', crs: 5678, heightEpsg: 7837, rgb: true, points: 3000, voxel: 0.005, encoding: 'laz',
        files: [{ path: `clouds/${cloud.id}/cloud.laz`, bytes: exportFile.length, points: 3000 }],
        transform: { matrix: shift, crs: 5678 },
        source: { name: 'wolke.las', format: 'las', size: LAS.length },
      }],
    })
    const slice = await read.slice(`clouds/${cloud.id}/cloud.laz`)
    expect(Buffer.from(await slice.arrayBuffer()).equals(exportFile)).toBe(true)

    // Fetched in ranges too; only by the project's members; gone once swept, or never made.
    const part = await ctx.app.inject({ method: 'GET', url: `${url}/file`, cookies: { ra_session: ada.token }, headers: { range: 'bytes=0-99' } })
    expect(part.statusCode).toBe(206)
    expect(part.rawPayload.equals(Buffer.from(bytes.subarray(0, 100)))).toBe(true)
    expect((await max('POST', `/api/projects/${project.id}/container`, { file })).statusCode).toBe(404)
    expect((await max('GET', url)).statusCode).toBe(404)
    expect((await max('GET', `${url}/file`)).statusCode).toBe(404)
    await ada('POST', `/api/projects/${project.id}/members`, { userId: maxId })
    expect((await max('GET', `${url}/file`)).statusCode).toBe(200)
    expect((await ada('GET', `/api/projects/${project.id}/container/${'0'.repeat(32)}`)).statusCode).toBe(404)
    expect((await ada('GET', `/api/projects/${project.id}/container/..%2F..%2Fx/file`)).statusCode).toBe(404)
    // What is not a file rail-across-1.0, or a cloud not ready, is refused.
    expect((await ada('POST', `/api/projects/${project.id}/container`, { file: { format: 'x' } })).json()).toMatchObject({ error: 'container_file' })
    expect((await ada('POST', `/api/projects/${project.id}/container`, { file, clouds: ['nope'] })).json()).toMatchObject({ error: 'container_clouds' })
    // Asked for none, it carries none; a cloud gone before it is made is left out.
    const none = (await ada('POST', `/api/projects/${project.id}/container`, { file, clouds: [] })).json().container
    expect(none.clouds).toBe(0)
    const later = (await ada('POST', `/api/projects/${project.id}/container`, { file })).json().container
    expect(later.clouds).toBe(1)
    expect((await ada('DELETE', `/api/projects/${project.id}/clouds/${cloud.id}`)).statusCode).toBe(204)
    expect(await ctx.app.runJobs('containers')).toBe(2)
    for (const c of [none, later]) {
      const done = (await ada('GET', `/api/projects/${project.id}/container/${c.id}`)).json().container
      expect(done).toMatchObject({ status: 'ready', clouds: 0 })
    }
    // A day later, row and file are swept away by the next one asked for.
    ctx.db.prepare("UPDATE project_container SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(container.id)
    await ada('POST', `/api/projects/${project.id}/container`, { file })
    expect((await ada('GET', url)).statusCode).toBe(404)
    expect(existsSync(join(root, '.containers', `${project.id}-${container.id}.railacross`))).toBe(false)
  })

  it('a container being made when the jobs stopped is made again; one that cannot be made says why', async () => {
    const { ada, project, cloud } = await readyWithTransform()
    const { container } = (await ada('POST', `/api/projects/${project.id}/container`, { file })).json()
    const url = `/api/projects/${project.id}/container/${container.id}`
    ctx.db.prepare("UPDATE project_container SET status = 'running', progress = 0.4 WHERE id = ?").run(container.id)
    expect((await ada('GET', url)).json().container).toMatchObject({ status: 'running', progress: 0.4 })
    await test('/api/__test/requeue')
    expect((await ada('GET', url)).json().container).toMatchObject({ status: 'queued', progress: null })
    // The export file lost underneath: the container fails, with the reason.
    rmSync(join(root, project.id, cloud.id, 'export.laz'))
    expect(await ctx.app.runJobs('containers')).toBe(1)
    const failed = (await ada('GET', url)).json().container
    expect(failed).toMatchObject({ status: 'failed', error: expect.stringContaining('No such file') })
    expect((await ada('GET', `${url}/file`)).json()).toMatchObject({ error: 'container_not_ready', status: 'failed' })
    expect(ctx.db.prepare('SELECT file FROM project_container WHERE id = ?').pluck().get(container.id)).toBe('')
  })

  it('a cloud uploaded to be saved compressed keeps its export file as Draco that Google\'s decoder reads, goes so into the container, and comes back into a new project as it was', async () => {
    const { ada, project, cloud, url: cloudUrl, exportFile } = await readyWithTransform({ compressed: true })
    const before = (await ada('GET', `/api/projects/${project.id}/clouds`)).json().clouds[0]
    const layout = { origin: [4470000, 5332000, 530], unit: 0.001, intensityShift: 8, colorShift: 8, rgb: true }
    expect(before).toMatchObject({ compressed: true, export: { points: 3000, voxel: 0.005, encoding: 'draco', bytes: exportFile.length, parts: [{ bytes: exportFile.length, points: 3000 }], draco: layout } })
    expect(before.bytes).toBe(before.levels.reduce((s, l) => s + l.bytes, 0) + exportFile.length)
    expect(existsSync(join(root, project.id, cloud.id, 'export.laz'))).toBe(false)
    // Downloaded alone, a part is a Draco file.
    const alone = await ada('GET', `${cloudUrl}/export`)
    expect(alone.headers['content-type']).toBe('application/octet-stream')
    expect(alone.headers['content-disposition']).toBe('attachment; filename="Wolke.drc"')
    expect(alone.rawPayload.equals(exportFile)).toBe(true)

    const { container, bytes } = await fetchContainer(ada, project)
    expect(container).toMatchObject({ clouds: 1, encoding: 'draco' })
    const read = await openContainer(new Blob([bytes]))
    const [entry] = read.clouds.clouds
    expect(entry).toMatchObject({ encoding: 'draco', points: 3000, files: [{ path: `clouds/${cloud.id}/part-0001.drc`, points: 3000 }] })
    expect(entry.draco).toEqual(layout)
    const drc = new Uint8Array(await (await read.slice(entry.files[0].path)).arrayBuffer())
    expect(drc.length).toBe(entry.files[0].bytes)
    expect(Buffer.from(drc).equals(exportFile)).toBe(true)

    // Google's decoder: positions in whole millimetres from the origin, intensity and colour as bytes, the layout in the metadata.
    const decoded = (await googleDraco())(drc)
    expect(decoded).toMatchObject({ points: 3000, generator: 'Rail-Across-Suite', unit: 0.001, intensityShift: 8 })
    expect(decoded.position).toMatchObject({ components: 3 })
    expect(decoded.intensity).toMatchObject({ components: 1 })
    expect(decoded.color).toMatchObject({ components: 3 })
    const xs = decoded.position.values.filter((_, i) => i % 3 === 0), zs = decoded.position.values.filter((_, i) => i % 3 === 2)
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 39900])
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([0, 1800])
    expect(new Set(decoded.color.values.filter((_, i) => i % 3 === 1))).toEqual(new Set([128]))

    // Into a new project, as the start page does it: the parts back to back, with their layout and the transformation.
    const { project: q } = (await ada('POST', '/api/projects', { title: 'Q' })).json()
    const body = {
      name: entry.name, fileName: 'Wolke.drc', fileSize: drc.length, format: 'draco', crs: entry.crs, heightEpsg: entry.heightEpsg,
      pointCount: entry.points, rgb: entry.rgb, parts: entry.files.map(f => f.bytes), draco: entry.draco, transform: entry.transform,
      compressed: true,
    }
    expect((await ada('POST', `/api/projects/${q.id}/clouds`, { ...body, draco: undefined })).json()).toMatchObject({ error: 'cloud_draco' })
    expect((await ada('POST', `/api/projects/${q.id}/clouds`, { ...body, parts: [drc.length - 1] })).json()).toMatchObject({ error: 'cloud_draco' })
    expect((await ada('POST', `/api/projects/${q.id}/clouds`, { ...body, format: 'las' })).json()).toMatchObject({ error: 'cloud_draco' })
    expect((await ada('POST', `/api/projects/${q.id}/clouds`, { ...body, transform: { matrix: [1], crs: 5678 } })).json()).toMatchObject({ error: 'transform_matrix' })
    const made = await ada('POST', `/api/projects/${q.id}/clouds`, body)
    expect(made.statusCode, made.body).toBe(201)
    const url = `/api/projects/${q.id}/clouds/${made.json().cloud.id}`
    expect((await piece(ada, url, 0, drc)).statusCode).toBe(200)
    await ada('POST', `${url}/complete`)
    expect(await ctx.app.runJobs()).toBe(1)
    const back = (await ada('GET', `/api/projects/${q.id}/clouds`)).json().clouds[0]
    expect(back).toMatchObject({ status: 'ready', rgb: true, compressed: true, export: { points: 3000, voxel: 0.005, encoding: 'draco' }, transform: { matrix: shift, crs: 5678 } })
    expect(back.levels[0].points).toBe(3000)
    expect(back.file).toMatchObject({ name: 'Wolke.drc', format: 'draco' })
    // To the millimetre where it was.
    for (const k of ['minE', 'minN', 'minZ', 'maxE', 'maxN', 'maxZ']) expect(Math.abs(back.bounds[k] - before.bounds[k])).toBeLessThan(0.0011)
    expect(existsSync(join(root, q.id, back.id, 'raw.laz.part'))).toBe(false)
    expect(JSON.parse(row(back.id).import_info)).toEqual({ asExport: true, transform: { matrix: shift, crs: 5678 }, from: 'draco' })
    expect(back.exportAsUploaded).toBe(true)
  })
})
