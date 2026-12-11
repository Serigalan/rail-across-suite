import { describe, it, expect } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { CLOUDS_ENTRY, CLOUDS_FORMAT, CONTAINER_ENTRY, CONTAINER_TYPE, fileText, isContainer, openContainer, toContainer } from './container.js'
import { PayloadError } from './payloadError.js'

const file = { format: 'rail-across', version: '1.0', infraData: { tracks: [{ id: 't1', element_type: ['arc', 'straight', 'straight'] }] } }

describe('the container .railacross', () => {
  it('starts with the media type stored at byte 38', () => {
    const bytes = toContainer(file)
    expect(strFromU8(bytes.subarray(0, 2))).toBe('PK')
    expect(bytes[8] | (bytes[9] << 8)).toBe(0) // method: stored
    expect(bytes[28] | (bytes[29] << 8)).toBe(0) // no extra field
    expect(strFromU8(bytes.subarray(30, 38))).toBe('mimetype')
    expect(strFromU8(bytes.subarray(38, 38 + CONTAINER_TYPE.length))).toBe(CONTAINER_TYPE)
    expect(Object.keys(unzipSync(bytes))).toEqual(['mimetype', CONTAINER_ENTRY])
  })

  it('gives back the file byte for byte', () => {
    expect(fileText(toContainer(file))).toBe(JSON.stringify(file))
    expect(fileText(toContainer(file).buffer)).toBe(JSON.stringify(file))
  })

  it('reads a plain JSON file as before', () => {
    const text = JSON.stringify(file, null, 2)
    expect(isContainer(strToU8(text))).toBe(false)
    expect(fileText(strToU8(text))).toBe(text)
  })

  it('takes no other zip for a container, and refuses one without its file', () => {
    const other = zipSync({ [CONTAINER_ENTRY]: strToU8('{}') })
    expect(isContainer(other)).toBe(false)
    const empty = zipSync({ mimetype: [strToU8(CONTAINER_TYPE), { level: 0 }] })
    expect(() => fileText(empty)).toThrow(PayloadError)
  })
})

describe('openContainer', () => {
  const file = { format: 'rail-across', version: '1.0', infra: { a: 1 } }
  const laz = new Uint8Array(3000).map((_, i) => i % 251)
  const clouds = { format: CLOUDS_FORMAT, version: '1.0', clouds: [{ id: 'c1', encoding: 'laz', files: [{ path: 'clouds/c1/cloud.laz', bytes: laz.length }] }] }
  // As the server writes it: mimetype stored, the file deflated, the clouds' files stored, clouds.json last.
  const container = zipSync({
    mimetype: [strToU8(CONTAINER_TYPE), { level: 0 }],
    [CONTAINER_ENTRY]: [strToU8(JSON.stringify(file)), { level: 9 }],
    'clouds/c1/cloud.laz': [laz, { level: 0 }],
    [CLOUDS_ENTRY]: [strToU8(JSON.stringify(clouds)), { level: 9 }],
  })

  it('reads the file and what clouds it carries, and gives a cloud file as a slice of the chosen file', async () => {
    const c = await openContainer(new Blob([container]))
    expect(JSON.parse(c.text)).toEqual(file)
    expect(c.clouds).toEqual(clouds)
    expect(c.entries).toEqual(['mimetype', CONTAINER_ENTRY, 'clouds/c1/cloud.laz', CLOUDS_ENTRY])
    const slice = await c.slice('clouds/c1/cloud.laz')
    expect(new Uint8Array(await slice.arrayBuffer())).toEqual(laz)
    await expect(c.slice(CONTAINER_ENTRY)).rejects.toThrow(/compressed/)
  })

  it('reads a container without clouds as before, and nothing else', async () => {
    const c = await openContainer(new Blob([toContainer(file)]))
    expect(JSON.parse(c.text)).toEqual(file)
    expect(c.clouds).toBeNull()
    expect(await openContainer(new Blob([strToU8(JSON.stringify(file))]))).toBeNull()
  })

  it('refuses a container cut short', async () => {
    await expect(openContainer(new Blob([container.subarray(0, container.length - 30)]))).rejects.toMatchObject({ code: 'invalid_payload' })
  })
})
