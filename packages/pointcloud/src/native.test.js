import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { importLevels, importPointCloud, LAZ_HEAD, lazFromDraco, prepareCloud, readCloudHeader, readFirstPoints, readResolution, detectPlanes } from './native.js'
import { decodeCloudSegment, segmentPlacement } from './tiles.js'
import { E57_FIXTURES, LAZ_PATH, bytesSource, makeLas, memoryWriter, nodeFileSource } from '../test/pointCloudFixture.js'

// The import module (crates/pointcloud-wasm) through its JavaScript face: the
// file read synchronously, the tiles written through the writers, progress
// posted. What it computes is crates/pointcloud's, held by its replay and its
// tests; here how the page talks to it.

/** Every point of a level's tiles, in the plane. */
function pointsOf(index, bytes) {
  const out = []
  for (const [tx, ty, segs] of index.tiles) {
    for (const [at, length, count, z0] of segs) {
      const s = decodeCloudSegment(index, bytes.subarray(at, at + length), count)
      const p = segmentPlacement(index, tx, ty, z0)
      for (let k = 0; k < count; k++) out.push([p.ox + s.x[k] * p.sx, p.oy + s.y[k] * p.sy, p.oz + s.z[k] * p.sz])
    }
  }
  return out
}

const PTS = Array.from({ length: 5000 }, (_, k) => ({
  x: 4470000 + (k % 100) * 0.07, y: 5332000 + Math.floor(k / 100) * 0.09, z: 530 + (k % 13) * 0.1, intensity: (k * 37) % 65536,
}))
const LAS = makeLas(PTS, { offset: [4470000, 5332000, 500] })

describe('the import module', () => {
  it('says how fine a file is and how big its export file would be at each resolution offered', () => {
    // Pairs 2 mm apart, the pairs 1 cm apart, on a grid of 1 mm.
    const pairs = makeLas(Array.from({ length: 4000 }, (_, k) => ({
      x: 4470000.0002 + Math.floor(k / 2) * 0.01 + (k % 2) * 0.002, y: 5332000.0002, z: 530.0002, intensity: 0,
    })), { offset: [4470000, 5332000, 500] })
    const r = readResolution(bytesSource(pairs))
    expect(r).toMatchObject({ sample: 4000, grid: 0.001, duplicates: 0 })
    expect(r.spacing).toBeCloseTo(0.002, 6)
    expect(r.estimates.map(e => e.voxel)).toEqual([null, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05])
    const at = (v) => r.estimates.find(e => e.voxel === v)
    expect(at(null)).toMatchObject({ share: 1, points: 4000 })
    expect(at(0.005)).toMatchObject({ share: 0.5, points: 2000 })
    // As many bytes a point as measured on deliveries: 3.0 as LAZ, 2.75 as Draco at 5 mm.
    expect(at(0.005).laz).toBe(6000)
    expect(at(0.005).draco).toBe(5500)
    expect(at(0.05).points).toBeLessThan(at(0.01).points)
  })

  it('reads the header and the first points of a LAS file', () => {
    const source = bytesSource(LAS)
    const header = readCloudHeader(source)
    expect(header).toMatchObject({ pointCount: 5000, pointFormat: 1, compressed: false })
    expect(header.format).toBeUndefined()
    const first = readFirstPoints(source, 3)
    expect(first).toHaveLength(3)
    expect(first[1].x).toBeCloseTo(PTS[1].x, 3)
    expect(first[2].intensity).toBe(PTS[2].intensity)
  })

  it('imports the original resolution point for point, its tiles through the writer, with progress to the end', () => {
    const writer = memoryWriter()
    const seen = []
    const index = importPointCloud({ source: bytesSource(LAS), writer, original: true, onProgress: p => seen.push(p) })
    expect(index).toMatchObject({ level: 0, resolution: 'original', points: 5000, sourcePoints: 5000 })
    const pts = pointsOf(index, writer.bytes())
    expect(pts).toHaveLength(5000)
    const key = ([x, y, z]) => `${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}`
    expect(new Set(pts.map(key))).toEqual(new Set(PTS.map(p => key([p.x, p.y, p.z]))))
    const last = seen.at(-1)
    expect(last).toMatchObject({ points: 5000, totalPoints: 5000, kept: expect.any(Number) })
    expect(last.bytes).toBe(last.totalBytes)
    // The last tiles are written once the file is read, after its last progress.
    expect(last.bytesWritten).toBeLessThanOrEqual(index.bytes)
  })

  it('thins and converts the voxel levels in one pass, each into its own writer', () => {
    const writers = { 1: memoryWriter(), 3: memoryWriter() }
    const out = importLevels({ source: bytesSource(LAS), levels: [1, 3], writers, sourceCrs: 5678, targetCrs: 25832 })
    expect(Object.keys(out)).toEqual(['1', '3'])
    expect(out[1].points).toBeGreaterThan(out[3].points)
    // Gauss-Krüger zone 4 to UTM 32: the east moves by some 0.3 million metres.
    expect(out[1].bounds.minE).toBeLessThan(4300000)
    expect(pointsOf(out[1], writers[1].bytes())).toHaveLength(out[1].points)
  })

  it('prepares a cloud as the server does, for the browser\'s local version', () => {
    const writers = { 1: memoryWriter(), 2: memoryWriter() }
    const cloud = { id: 'c1', name: 'Fahrt', crs: 25832, heightEpsg: 7837, createdAt: '2026-12-09T10:00:00.000Z', fileName: 'fahrt.las', fileSize: LAS.length, format: 'las' }
    const { indexes, ready } = prepareCloud({ source: bytesSource(LAS), levels: [1, 2], writers, cloud })
    // Each index made whole for the row, in the file's own plane.
    expect(indexes[1]).toMatchObject({ id: 'c1', name: 'Fahrt', crs: 25832, sourceCrs: 25832, heightEpsg: 7837, createdAt: cloud.createdAt })
    expect(indexes[1].file).toMatchObject({ name: 'fahrt.las', size: LAS.length, format: 'las' })
    expect(indexes[1].bounds.minE).toBe(4470000)
    // What the row says of its levels: level 1's points, the bytes of all.
    expect(ready.points).toBe(indexes[1].points)
    expect(ready.bytes).toBe(indexes[1].bytes + indexes[2].bytes)
    expect(ready.levels.map(l => l.level)).toEqual([1, 2])
    expect(ready.levels[0].tiles).toBe(indexes[1].tiles.length)
    expect(pointsOf(indexes[1], writers[1].bytes())).toHaveLength(indexes[1].points)
    expect(() => prepareCloud({ source: bytesSource(LAS), levels: [1], writers, cloud: { id: 'c1' } })).toThrow(/row is incomplete/)
  })

  it('makes a container\'s Draco parts one LAZ file of every point, for the local version to prepare', () => {
    // 4000 points of color_rgb.e57 in ten parts, as the server compresses an export file (test/fixtures/draco).
    const drc = new Uint8Array(readFileSync(new URL('../test/fixtures/draco/color_rgb.drc', import.meta.url)))
    const entry = JSON.parse(readFileSync(new URL('../test/fixtures/draco/color_rgb.json', import.meta.url), 'utf8'))
    const writer = memoryWriter()
    const shares = []
    const r = lazFromDraco({ source: bytesSource(drc), parts: entry.parts.map(p => p.bytes), draco: entry.draco, writer, onProgress: ({ share }) => shares.push(share) })
    expect(r.points).toBe(4000)
    expect(r.head).toHaveLength(LAZ_HEAD)
    expect(shares.at(-1)).toBe(1)
    const body = writer.bytes()
    const laz = new Uint8Array(LAZ_HEAD + body.length)
    laz.set(r.head)
    laz.set(body, LAZ_HEAD)
    expect(laz.length).toBe(r.bytes)
    const source = bytesSource(laz)
    expect(readCloudHeader(source)).toMatchObject({ pointCount: 4000, compressed: true, rgb: true })
    const cloud = { id: 'c1', name: 'Wolke', crs: 25832, heightEpsg: 7837, createdAt: '2026-12-11T10:00:00.000Z', fileName: 'Wolke.laz', fileSize: laz.length, format: 'laz' }
    const { ready } = prepareCloud({ source, levels: [1], writers: { 1: memoryWriter() }, cloud })
    expect(ready.points).toBeGreaterThan(0)
    expect(() => lazFromDraco({ source: bytesSource(drc), parts: [1, 2], draco: entry.draco, writer })).toThrow(/parts do not make up/)
  })

  it('reads E57 as well, told apart by its first bytes', () => {
    const source = bytesSource(new Uint8Array(readFileSync(`${E57_FIXTURES}scaled_pose.e57`)))
    expect(readCloudHeader(source)).toMatchObject({ format: 'e57', pointCount: 30000 })
    const index = importPointCloud({ source, writer: memoryWriter(), original: true })
    expect(index.points).toBe(28507)
  })

  it('says what is wrong with a file it cannot read', () => {
    expect(() => readCloudHeader(bytesSource(new Uint8Array(500).fill(7)))).toThrow(/not a LAS file/)
  })
})

describe.skipIf(!LAZ_PATH)('the import module on the LAZ sample', () => {
  it('decodes LAZ: every point of the file in the original level', () => {
    const source = nodeFileSource(LAZ_PATH)
    try {
      const header = readCloudHeader(source)
      expect(header.compressed).toBe(true)
      const index = importPointCloud({ source, writer: memoryWriter(), original: true })
      expect(index.points).toBe(header.pointCount)
    } finally {
      source.close()
    }
  }, 60000)
})

describe('planes found by RANSAC (detectPlanes)', () => {
  it('finds a floor and a wall in a patch, each point told its plane, and fast enough for a click', () => {
    // A floor 4 × 4 m at z 0 and a wall at y 4, 2 m high, 2 cm apart, a few mm of noise; scattered points.
    const pts = []
    let seed = 1
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 }
    for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) pts.push(i * 0.02, j * 0.02, rnd() * 0.004)
    for (let i = 0; i < 200; i++) for (let k = 1; k < 100; k++) pts.push(i * 0.02, 4 + rnd() * 0.004, k * 0.02)
    for (let n = 0; n < 2000; n++) pts.push(rnd() * 4 + 2, rnd() * 4 + 2, rnd() * 2 + 1)
    const points = Float64Array.from(pts)
    const t = performance.now()
    const { planes, labels } = detectPlanes(points, { threshold: 0.01 })
    const ms = performance.now() - t
    expect(planes.length).toBe(2)
    // The floor's 40 000, and the few scattered points that happen to lie on it.
    expect(planes[0].count - 40000).toBeGreaterThanOrEqual(0)
    expect(planes[0].count - 40000).toBeLessThan(40)
    expect(planes[0].normal[2]).toBeGreaterThan(0.99999)
    expect(Math.abs(planes[0].d)).toBeLessThan(0.001)
    expect(planes[0].rms).toBeLessThan(0.002)
    // Upright: its normal toward +N.
    expect(planes[1].normal[1]).toBeGreaterThan(0.99999)
    expect(planes[1].count - 19800).toBeGreaterThanOrEqual(0)
    expect(planes[1].count - 19800).toBeLessThan(40)
    expect(labels.length).toBe(points.length / 3)
    expect(labels.filter(l => l === 2).length).toBe(planes[1].count)
    expect(labels[0]).toBe(1)
    expect(labels[labels.length - 1]).toBe(0)
    expect(ms).toBeLessThan(3000)
    console.log(`detectPlanes: ${points.length / 3} points in ${ms.toFixed(0)} ms`)
  })
})
