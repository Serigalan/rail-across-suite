import { describe, it, expect } from 'vitest'
import {
  switchCoupling, couplingOf, branchPlaneHeight, trackHeightAt, switchBodySpans, heightContext,
} from '@rail-across/core/switch'
import { switchLds } from '@rail-across/core/switch'
import { checkVertical } from '../../../utils/elevation'
import { LDS, R, branchTrack as branchOf, formOf, mainTrack as mainOf, turnout } from '@rail-across/core/test/turnoutFixture.js'

const mainTrack = (cant = 0, heights = [{ station: 0, z: 105.2 }, { station: 60, z: 106.025 }]) => mainOf(cant, heights)
const branchTrack = (heights = [{ station: 0, z: 105.2 }, { station: 60, z: 105.5 }]) => branchOf(heights)
const opts = { formOf }

// The ldS sleeper leans with the bisector: it meets the branch LDS.branch
// along it, LDS.q[1] to the left and LDS.q[0] east of WA. On a main route of
// one gradient g the turnout is a plane, so the branch lies there at
// z_WA + g · LDS.q[0] + u/1500 · LDS.q[1], whichever way the sleeper leans.
const OFFSET = LDS.q[1]
const ALONG = LDS.branch
const G = 0.825 / 60
const ldsZ = (cant, z0 = 105.2, g = G) => z0 + g * LDS.q[0] + (cant / 1500) * OFFSET


describe('the ldS of a form', () => {
  it('comes from the catalogue, as the distance behind WE', () => {
    expect(switchLds(turnout(), formOf)).toBe(10)
    expect(switchLds(turnout({ label: '500 – 1:12' }))).toBe(6.334)
    expect(switchLds(turnout({ label: '215 – 1:4.8' }))).toBe(0)
    expect(switchLds(turnout({ label: '300 – 1:14' }))).toBe(5.125)
    expect(switchLds(turnout({ label: '190 – 1:6.3' }))).toBe(0)
  })
})

describe('a turnout\'s coupling: the sleeper grid from WA to the ldS', () => {
  it('finds the ldS on both tracks, and how far apart they are there', () => {
    const c = couplingOf([mainTrack(), branchTrack()], [turnout()], turnout(), opts)
    expect(c.ldsMain).toBeCloseTo(40, 6)
    expect(c.ldsBranch).toBeCloseTo(ALONG, 3)
    expect(c.offset).toBeCloseTo(OFFSET, 4)
  })

  it('reaches up to WE in a form without ldS (decision 383), and is no other kind of switch\'s', () => {
    expect(switchCoupling([mainTrack(), branchTrack()], turnout({ label: 'X' }), opts).ldsMain).toBeCloseTo(30, 6)
    expect(switchCoupling([mainTrack(), branchTrack()], turnout({ kind: 'crossing' }), opts)).toBeNull()
  })

  it('spans a plane: the main route\'s height plus the tilt — what a point following "as an ldS" reads', () => {
    const tracks = [mainTrack(50), branchTrack()]
    const d = 20
    const x = R * Math.sin(d / R), y = R - R * Math.cos(d / R)
    expect(branchPlaneHeight(tracks, [turnout()], turnout(), d, opts)).toBeCloseTo(105.2 + 0.01375 * x + 0.05 * y / 1.5, 4)
    expect(ldsZ(0)).toBeCloseTo(105.2 + G * LDS.q[0], 9)
  })
})

describe('the height a track is built at (decision 0019)', () => {
  it('is the branch\'s own gradient: the turnout\'s plane holds it no more', () => {
    const tracks = [mainTrack(50), branchTrack()]
    for (const d of [5, 20, 50]) expect(trackHeightAt(tracks, [turnout()], tracks[1], d, opts)).toBeCloseTo(105.2 + 0.3 * d / 60, 6)
    expect(trackHeightAt(tracks, [turnout()], tracks[0], 20, opts)).toBeCloseTo(105.2 + 0.01375 * 20, 6)
  })

  it('needs the track and those its gradient runs on into (heightContext): at a turnout\'s toe, not the branch', () => {
    const tracks = [mainTrack(50), branchTrack()]
    expect(heightContext(tracks, [turnout()], tracks[1], opts)).toEqual({ tracks: [tracks[1]], switches: [] })
    expect(heightContext(tracks, [turnout()], tracks[0], opts)).toEqual({ tracks: [tracks[0]], switches: [] })
  })
})

describe('the turnout in the Höhenplan', () => {
  it('reaches from WA to ldS on both tracks', () => {
    const tracks = [mainTrack(), branchTrack()]
    expect(switchBodySpans(tracks, [turnout()], tracks[0], opts)).toEqual([{ from: 0, to: 40 }])
    const [b] = switchBodySpans(tracks, [turnout()], tracks[1], opts)
    expect(b.from).toBe(0)
    expect(b.to).toBeCloseTo(ALONG, 3)
  })

  it('reaches to WE where the form has no ldS', () => {
    const tracks = [mainTrack(), branchTrack()]
    expect(switchBodySpans(tracks, [turnout({ label: 'X' })], tracks[0], opts)).toEqual([{ from: 0, to: 30 }])
  })

  it('warns of a gradient change between WA and ldS, not beyond', () => {
    const at = (station) => ({
      ...mainTrack(0, [{ station: 0, z: 105 }, { station, z: 105.5 }, { station: 60, z: 105.6 }]),
    })
    const check = (station) => {
      const main = at(station)
      return checkVertical(main, { tracks: [main, branchTrack()], switches: [turnout()], formOf })
        .curves[0].results.find(r => r.id === 'HP.AR.06')?.severity ?? null
    }
    expect(check(30)).toBe('warning')
    expect(check(50)).toBeNull()
  })
})

describe('a gradient change in a turnout, with its reason', () => {
  // A crest at 20 m, between WA and ldS of the main route; 80 km/h there,
  // so the Regelwert of Tabelle 12 is 0.4 · 80² = 2560 m.
  const main = (point) => mainTrack(0, [{ station: 0, z: 105 }, { station: 20, z: 105.3, ...point }, { station: 60, z: 105.4 }])
  const results = (point) => {
    const m = main(point)
    const curve = checkVertical(m, { tracks: [m, branchTrack()], switches: [turnout()], formOf }).curves[0]
    return Object.fromEntries(curve.results.map(r => [r.id, r.severity]))
  }

  it('warns without a reason and holds with one (HP.AR.06)', () => {
    expect(results({ rv: 3000 })['HP.AR.06']).toBe('warning')
    expect(results({ rv: 3000, reason: 'Bestand, Zwangspunkt Brücke' })['HP.AR.06']).toBe('ok')
    // Blank is no reason.
    expect(results({ rv: 3000, reason: '  ' })['HP.AR.06']).toBe('warning')
  })

  it('is an error below the Regelwert, whatever the reason (HP.AR.07)', () => {
    expect(results({ rv: 2000, reason: 'Bestand' })['HP.AR.07']).toBe('error')
    expect(results({ rv: 2560 })['HP.AR.07']).toBe('ok')
    // Beyond the ldS the rule is silent.
    const far = mainTrack(0, [{ station: 0, z: 105 }, { station: 50, z: 105.3, rv: 2000 }, { station: 60, z: 105.32 }])
    const curve = checkVertical(far, { tracks: [far, branchTrack()], switches: [turnout()], formOf }).curves[0]
    expect(curve.results.map(r => r.id)).not.toContain('HP.AR.07')
  })
})
