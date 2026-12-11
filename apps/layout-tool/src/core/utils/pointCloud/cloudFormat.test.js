import { describe, it, expect } from 'vitest'
import { CLOUD_CRS, crsHint, duration, lengthText, sizeText, thinPlan, thinnedName } from './cloudFormat'

describe('point cloud figures', () => {
  it('states a length in the unit the eye reads it in', () => {
    const n = (v) => v.toLocaleString()
    expect([0.0001, 0.0028, 0.005, 0.02, 0.5, 1.5].map(lengthText))
      .toEqual([`${n(0.1)} mm`, `${n(2.8)} mm`, '5 mm', '2 cm', '50 cm', `${n(1.5)} m`])
  })

  it('offers DHDN Gauss-Krüger besides the track planes, each once', () => {
    expect(CLOUD_CRS).toContain(5678)
    expect(new Set(CLOUD_CRS).size).toBe(CLOUD_CRS.length)
  })

  it('states durations in minutes and seconds', () => {
    expect(duration(42.4)).toBe('42 s')
    expect(duration(185)).toBe('3 min 05 s')
    expect(duration(null)).toBe('…')
    expect(duration(Infinity)).toBe('…')
  })

  it('switches to GB from one GB on', () => {
    expect(sizeText(2.5e6)).toMatch(/^2[.,]5 MB$/)
    expect(sizeText(3.25e9)).toMatch(/^3[.,]3 GB$|^3[.,]2 GB$/)
  })
})

describe('crsHint', () => {
  it('names a WKT system by its name and EPSG code', () => {
    const wkt1 = 'PROJCS["DHDN / 3-degree Gauss-Kruger zone 4",GEOGCS["DHDN",DATUM["Deutsches_Hauptdreiecksnetz",'
      + 'SPHEROID["Bessel 1841",6377397.155,299.1528128,AUTHORITY["EPSG","7004"]],AUTHORITY["EPSG","6314"]],'
      + 'AUTHORITY["EPSG","4314"]],PROJECTION["Transverse_Mercator"],AUTHORITY["EPSG","5678"]]'
    expect(crsHint(wkt1)).toBe('DHDN / 3-degree Gauss-Kruger zone 4 (EPSG:5678)')
    expect(crsHint('PROJCRS["ETRS89 / UTM zone 32N",BASEGEOGCRS["ETRS89"],ID["EPSG",25832]]')).toBe('ETRS89 / UTM zone 32N (EPSG:25832)')
  })

  it('keeps a short text as it is and cuts a long one', () => {
    expect(crsHint('EPSG:5678')).toBe('EPSG:5678')
    expect(crsHint('x'.repeat(300))).toHaveLength(120)
  })
})


describe('thinPlan', () => {
  const resolution = { estimates: [{ voxel: null, laz: 8.6e6 }, { voxel: 0.005, laz: 6.7e6 }, { voxel: 0.05, laz: 1e6 }] }
  const e57 = { format: 'e57' }
  const laz = { format: 'las', compressed: true }

  it('suggests thinning when it sends half the file or less, and offers packing an E57 whole', () => {
    expect(thinPlan({ header: e57, fileSize: 24.8e6, resolution, voxel: 0.005 })).toMatchObject({ possible: true, suggested: true, send: 6.7e6 })
    expect(thinPlan({ header: e57, fileSize: 24.8e6, resolution, voxel: null })).toMatchObject({ possible: true, suggested: true })
    const small = thinPlan({ header: laz, fileSize: 8.8e6, resolution, voxel: 0.005 })
    expect(small).toMatchObject({ possible: true, suggested: false })
    expect(small.saving).toBeCloseTo(0.24, 2)
    // A LAZ kept whole gains nothing.
    expect(thinPlan({ header: laz, fileSize: 8.8e6, resolution, voxel: null })).toMatchObject({ possible: false, suggested: false })
    // Unread: possible, not suggested.
    expect(thinPlan({ header: e57, fileSize: 24.8e6, resolution: null, voxel: 0.005 })).toMatchObject({ possible: true, suggested: false, send: null })
  })

  it('says which levels stay as fine as their voxel', () => {
    const fine = thinPlan({ header: e57, fileSize: 1, resolution, voxel: 0.005 })
    expect(fine.levels.map(l => l.full)).toEqual([false, true, true, true, true])
    expect(fine.runsCoarse).toBe(false)
    expect(thinPlan({ header: e57, fileSize: 1, resolution, voxel: 0.02 }).levels.map(l => l.full)).toEqual([false, true, true, true, true])
    const coarse = thinPlan({ header: e57, fileSize: 1, resolution, voxel: 0.05 })
    expect(coarse.levels.map(l => l.full)).toEqual([false, false, true, true, true])
    expect(coarse.runsCoarse).toBe(true)
    expect(thinPlan({ header: e57, fileSize: 1, resolution, voxel: null }).levels.every(l => l.full)).toBe(true)
  })

  it('names the thinned file as a LAZ', () => {
    expect(thinnedName('5550R.e57')).toBe('5550R.laz')
    expect(thinnedName('Ref_4.LAZ')).toBe('Ref_4.laz')
  })
})
