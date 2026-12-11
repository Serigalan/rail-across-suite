import { describe, it, expect } from 'vitest'
import {
  boundaryScope, checkTrack, elementScope, endRun, formOf, hasRuleError, isCheckable, rampScope, rampsMeet, runBeside,
} from './alignmentCheck.js'
import { computeCantDefSigned } from './cant.js'

// A chain that keeps every rule of the catalogue: 100 km/h throughout, the
// Regelüberhöhung for R = 1000 (65 mm), a clothoid long enough for both the
// cant ramp and the change in deficiency, and no jump in curvature or cant
// anywhere along it.
const clean = () => [
  { elementType: 'straight', length: 100, speed: 100, cant: 0 },
  { elementType: 'transition', length: 65, speed: 100, r1: null, r2: 1000, transitionType: 'clothoid' },
  { elementType: 'arc', length: 200, speed: 100, radius: 1000, cant: 65 },
]

const ids = (entry) => entry.results.map(r => `${r.id}:${r.severity}`)
const firing = (entry) => entry.results.filter(r => r.severity !== 'ok').map(r => `${r.id}:${r.severity}`)

describe('a chain that keeps the rules', () => {
  const out = checkTrack(clean())

  it('finds nothing above ok anywhere', () => {
    expect(out.severity).toBe('ok')
    expect(out.perElement.flatMap(firing)).toEqual([])
  })

  it('really applied the rules rather than skipping them', () => {
    expect(ids(out.elements[2])).toContain('LP.KB.04:ok')   // the Regelüberhöhung itself
    expect(ids(out.elements[1])).toContain('LP.UB.03:ok')   // the ramp gradient
    expect(ids(out.ramps[0])).toEqual(['LP.UB.02:ok'])
    expect(out.boundaries).toHaveLength(2)
  })
})

describe('what the scopes take from an element', () => {
  const els = clean()

  it('reads the cant deficiency the way the rest of the app does', () => {
    expect(elementScope(els, 2)['physics.u_f']).toBe(computeCantDefSigned(100, 1000, 65))
  })

  it('reads the ramp of a transition from the elements it joins', () => {
    expect(elementScope(els, 1)['physics.delta_u']).toBe(65)
    expect(elementScope(els, 1)['physics.ramp_slope']).toBeCloseTo(1000, 6)
  })

  it('measures the cross level over a reverse transition from rail to rail', () => {
    // +50 to −50 is a hundred millimetres of cross level, not none.
    const reverse = [
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 50 },
      { elementType: 'transition', length: 100, speed: 100, r1: 1000, r2: -1000, transitionType: 'clothoid' },
      { elementType: 'arc', length: 100, speed: 100, radius: -1000, cant: -50 },
    ]
    expect(elementScope(reverse, 1)['physics.delta_u']).toBe(100)
  })

  it('measures the deficiency over a reverse transition from side to side, too', () => {
    // Each end lacks 68 mm toward the outside of its own curve — and the
    // outsides lie on opposite rails, so the ramp carries 136 mm, not none.
    const reverse = [
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 50 },
      { elementType: 'transition', length: 100, speed: 100, r1: 1000, r2: -1000, transitionType: 'clothoid' },
      { elementType: 'arc', length: 100, speed: 100, radius: -1000, cant: -50 },
    ]
    const uf = computeCantDefSigned(100, 1000, 50)
    expect(uf).toBe(68)
    expect(elementScope(reverse, 1)['physics.delta_u_f']).toBe(2 * uf)
    // Two curves the same way: the plain difference, as before.
    const compound = [
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 50 },
      { elementType: 'transition', length: 100, speed: 100, r1: 1000, r2: 800, transitionType: 'clothoid' },
      { elementType: 'arc', length: 100, speed: 100, radius: 800, cant: 50 },
    ]
    expect(elementScope(compound, 1)['physics.delta_u_f'])
      .toBe(computeCantDefSigned(100, 800, 50) - uf)
  })

  it('states the cant as a magnitude, whichever rail the curve raises', () => {
    const left = [{ elementType: 'arc', length: 100, speed: 100, radius: -1000, cant: -65 }]
    expect(elementScope(left, 0)['element.cant']).toBe(65)
  })

  it('calls a straight between opposed curves a reverse-curve straight, and nothing else', () => {
    const between = [
      { elementType: 'arc', length: 100, speed: 40, radius: 300, cant: 0 },
      { elementType: 'straight', length: 5, speed: 40, cant: 0 },
      { elementType: 'arc', length: 100, speed: 40, radius: -300, cant: 0 },
    ]
    expect(elementScope(between, 1)['model.reverse_curve_straight']).toBe(true)
    const same = [...between]
    same[2] = { ...same[2], radius: 300 }
    expect(elementScope(same, 1)['model.reverse_curve_straight']).toBe(false)
    expect(elementScope(clean(), 0)['model.reverse_curve_straight']).toBe(false)
  })

  it('reads a boundary as the two curvatures that meet there', () => {
    const jumped = [
      { elementType: 'straight', length: 100, speed: 100, cant: 0 },
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 0 },
    ]
    const scope = boundaryScope(jumped, 0)
    expect(scope['physics.curvature_jump']).toBe(true)
    expect(scope['physics.r_w']).toBeCloseTo(1000, 6)
    expect(boundaryScope(clean(), 0)['physics.curvature_jump']).toBe(false)
    expect(boundaryScope(clean(), 0)['physics.r_w']).toBe(Infinity)
  })

  it('gives two curves in the same sense the larger comparison radius', () => {
    const els2 = [
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 0 },
      { elementType: 'arc', length: 100, speed: 100, radius: 800, cant: 0 },
    ]
    // 1/r_w = |1/1000 − 1/800| → r_w = 1000·800/200
    expect(boundaryScope(els2, 0)['physics.r_w']).toBeCloseTo(4000, 6)
  })

  it('gives two curves against each other the smaller one', () => {
    const els2 = [
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 0 },
      { elementType: 'arc', length: 100, speed: 100, radius: -1000, cant: 0 },
    ]
    expect(boundaryScope(els2, 0)['physics.r_w']).toBeCloseTo(500, 6)
  })

  it('knows the form of a transition and that the ramp on it is straight', () => {
    expect(formOf({ elementType: 'transition' })).toBe('clothoid')
    expect(formOf({ elementType: 'transition', transitionType: 'bloss' })).toBe('bloss')
    expect(formOf({ elementType: 'arc' })).toBe(null)
    expect(rampScope(clean(), 1)).toEqual({
      'model.ramp_on_transition': true, 'model.ramp_form_matches': true,
    })
  })
})

describe('what the checker finds', () => {
  it('an element shorter than its speed allows', () => {
    const els = clean()
    els[0] = { ...els[0], length: 10 }      // 100 km/h asks for 15 m
    expect(firing(checkTrack(els).perElement[0])).toContain('LP.EL.01:error')
  })

  it('an element as long as the run of its own curvature (Entscheidung 356)', () => {
    // Two straights of 10 m are one straight of 20 m on the ground; beside an
    // arc each is its own element again.
    const straights = [
      { elementType: 'straight', length: 10, speed: 100, cant: 0 },
      { elementType: 'straight', length: 10, speed: 100, cant: 0 },
    ]
    expect(firing(checkTrack(straights).perElement[0])).not.toContain('LP.EL.01:error')
    const arcs = [
      { elementType: 'arc', length: 10, speed: 100, radius: 3000, cant: 0 },
      { elementType: 'arc', length: 10, speed: 100, radius: 3000, cant: 0 },
      { elementType: 'arc', length: 10, speed: 100, radius: 2500, cant: 0 },
    ]
    const out = checkTrack(arcs).perElement
    expect(firing(out[0])).not.toContain('LP.EL.01:error')
    expect(firing(out[2])).toContain('LP.EL.01:error')
    expect(elementScope(arcs, 1)['element.length']).toBe(20)
  })

  it('two straights of different cant are one straight (Entscheidung 363)', () => {
    // Test_Achsen 55501R: 10.25 m with a ramp from −15 to 0 mm, then 10.25 m
    // from 0 to 15 mm, at 80 km/h (l_min 12 m).
    const ramps = [
      { elementType: 'straight', length: 10.25, speed: 80, cant: -15.018, cantStart: -15.018, cantEnd: 0 },
      { elementType: 'straight', length: 10.25, speed: 80, cant: 0, cantStart: 0, cantEnd: 15.018 },
    ]
    expect(elementScope(ramps, 0)['element.length']).toBeCloseTo(20.5, 9)
    expect(checkTrack(ramps).perElement.map(firing).flat()).not.toContain('LP.EL.01:error')
  })

  it('a chain that is part of its track runs on into what lies beside it (Entscheidung 363)', () => {
    const track = [
      { elementType: 'arc', length: 50, speed: 80, radius: 500, cant: 0 },
      { elementType: 'straight', length: 10.25, speed: 80, cant: 0 },
      { elementType: 'straight', length: 10.25, speed: 80, cant: 0 },
      { elementType: 'straight', length: 4, speed: 80, cant: 0 },
    ]
    expect(runBeside(track, 2, 'before')).toEqual({ elementType: 'straight', radius: null, length: 10.25 })
    expect(runBeside(track, 2, 'after')).toEqual({ elementType: 'straight', radius: null, length: 4 })
    expect(runBeside(track, 0, 'before')).toBeNull()
    expect(endRun(track)).toEqual({ elementType: 'straight', radius: null, length: 24.5 })
    // The last straight alone is short at 80 km/h, with the run before it not.
    const piece = [track[2]]
    expect(firing(checkTrack(piece).perElement[0])).toContain('LP.EL.01:error')
    const context = [runBeside(track, 2, 'before'), null]
    expect(firing(checkTrack(piece, { context }).perElement[0])).not.toContain('LP.EL.01:error')
    expect(hasRuleError(piece, { context })).toBe(false)
    // A run of another curvature beside it is no help.
    expect(firing(checkTrack(piece, { context: [{ elementType: 'arc', radius: 500, length: 50 }, null] }).perElement[0]))
      .toContain('LP.EL.01:error')
  })

  it('a design speed off the 5 km/h step, and one outside the range at all', () => {
    const els = clean()
    els[2] = { ...els[2], speed: 102 }
    expect(firing(checkTrack(els).perElement[2])).toContain('LP.ALL.02:error')
    els[2] = { ...els[2], speed: 305 }
    expect(firing(checkTrack(els).perElement[2])).toContain('LP.ALL.01:error')
  })

  it('a cant that steps at a joint, counted at the element it begins', () => {
    const els = clean()
    els[2] = { ...els[2], cantStart: undefined, cant: 70 }
    // The transition takes its end cant from the arc, so move the arc alone:
    els[1] = { ...els[1], cantEnd: 65 }
    const out = checkTrack(els)
    expect(firing(out.perElement[2])).toContain('LP.UB.01:error')
    expect(firing(out.perElement[1])).not.toContain('LP.UB.01:error')
  })

  it('a cant off the 5 mm step on an arc where it is the same along it, not where it changes', () => {
    const els = clean()
    els[2] = { ...els[2], cant: 67 }
    expect(firing(checkTrack(els).perElement[2])).toContain('LP.KB.03:error')
    // 67 → 72 along the arc (the cant the physics goes by is 67): no steps asked.
    els[2] = { ...els[2], cant: 67, cantStart: 67, cantEnd: 72 }
    els[1] = { ...els[1], cantEnd: 67 }
    const out = checkTrack(els)
    expect(out.perElement[2].results.map(r => r.id)).not.toContain('LP.KB.03')
    expect(ids(out.ramps.find(r => r.index === 2))).toEqual(['LP.UB.02:special_case'])
  })

  it('a curvature that jumps, and how sharp the jump is allowed to be', () => {
    const sharp = [
      { elementType: 'straight', length: 100, speed: 100, cant: 0 },
      { elementType: 'arc', length: 100, speed: 100, radius: 1000, cant: 0 },
    ]
    // r_w = 1000 m against a Regelwert of 1370 and an Ermessensgrenze of 1110.
    expect(firing(checkTrack(sharp).perElement[1])).toContain('LP.KS.01:error')
    const gentle = [sharp[0], { ...sharp[1], radius: 2000 }]
    const found = firing(checkTrack(gentle).perElement[1])
    expect(found).not.toContain('LP.KS.01:error')
    // Still a jump where a transition belongs, which is the other rule's point.
    expect(found).toContain('LP.KS.02:hint')
  })

  it('leaves a curvature jump inside one turnout to the turnout\'s own catalogue', () => {
    const inside = [
      { elementType: 'straight', length: 20, speed: 40, cant: 0, switchId: 'sw-1' },
      { elementType: 'arc', length: 20, speed: 40, radius: 190, cant: 0, switchId: 'sw-1' },
    ]
    const applied = checkTrack(inside).boundaries[0].results.map(r => r.id)
    expect(applied).toEqual(['LP.UB.01'])
  })

  it('a turnout canted past what a turnout may carry', () => {
    const els = [{ elementType: 'arc', length: 30, speed: 60, radius: 300, cant: 110, switchId: 'sw-1' }]
    const found = firing(checkTrack(els).perElement[0])
    expect(found).toContain('LP.KB.05:warning')       // past 100, inside 120
    els[0] = { ...els[0], cant: 130 }
    expect(firing(checkTrack(els).perElement[0])).toContain('LP.KB.05:error')
  })

  it('a Bloß curve with its curved ramp', () => {
    const els = clean()
    els[1] = { ...els[1], transitionType: 'bloss' }
    const out = checkTrack(els)
    // A Bloß curve carries the curved ramp of its own form: the ramp matches it.
    expect(firing(out.ramps[0])).toEqual([])
    expect(firing(out.perElement[1])).toContain('LP.UB.09:hint')
  })

  it('a cant ramp far too steep for its speed', () => {
    const els = clean()
    els[1] = { ...els[1], length: 20 }           // 65 mm over 20 m is 1:308
    const found = firing(checkTrack(els).perElement[1])
    expect(found).toContain('LP.UB.03:error')
    expect(found).toContain('LP.UB.07:error')
  })
})

describe('an element the catalogue cannot speak about', () => {
  it('is one whose design speed is unknown', () => {
    expect(isCheckable({ speed: 100 })).toBe(true)
    expect(isCheckable({ speed: 0 })).toBe(false)
    expect(isCheckable({})).toBe(false)
  })

  it('is left unchecked rather than judged as a slow one', () => {
    const els = clean()
    els[0] = { ...els[0], speed: 0, length: 1 }
    const out = checkTrack(els)
    expect(out.perElement[0]).toMatchObject({ unchecked: true, severity: null, results: [] })
    // And the joint it sits at goes with it — a boundary needs both sides.
    expect(out.boundaries.map(b => b.index)).toEqual([1])
    expect(out.severity).toBe('ok')
  })
})

describe('an empty track', () => {
  it('has nothing to say about it', () => {
    expect(checkTrack([])).toMatchObject({ perElement: [], boundaries: [], ramps: [], severity: null })
    expect(checkTrack()).toMatchObject({ severity: null })
  })
})

// What a creation dialog asks before it lets a commit through.
describe('hasRuleError', () => {
  it('is false for a chain the catalogue has nothing to fault', () => {
    expect(hasRuleError(clean())).toBe(false)
  })

  it('is true where any rule of the catalogue says error', () => {
    const short = [{ elementType: 'straight', length: 3, speed: 100, cant: 0 }]
    expect(hasRuleError(short)).toBe(true)                     // LP.EL.01
    expect(hasRuleError([{ ...short[0], length: 100, speed: 83 }])).toBe(true)   // LP.ALL.02
    expect(hasRuleError([{ ...short[0], length: 100, speed: 320 }])).toBe(true)  // LP.ALL.01
  })

  // The catalogue says of a Sonderfall that it wants an experienced hand, not
  // that it is forbidden — so a Bloß transition still commits.
  it('is false for a Sonderfall, which ranks below an error', () => {
    // a cant ramp along the arc, off the transition: LP.UB.02's Sonderfall
    const offRamp = clean()
    offRamp[2] = { ...offRamp[2], cant: undefined, cantStart: 65, cantEnd: 70 }
    expect(checkTrack(offRamp).severity).toBe('special_case')
    expect(hasRuleError(offRamp)).toBe(false)
  })

  it('is false for a hint alone', () => {
    const offRule = clean()
    offRule[2] = { ...offRule[2], cant: 60 }        // not the Regelüberhöhung
    expect(checkTrack(offRule).severity).toBe('hint')
    expect(hasRuleError(offRule)).toBe(false)
  })

  it('is false where there is no design speed to judge by, and for nothing at all', () => {
    expect(hasRuleError([{ elementType: 'straight', length: 3, speed: 0 }])).toBe(false)
    expect(hasRuleError([])).toBe(false)
    expect(hasRuleError()).toBe(false)
  })
})

// Reverse curves R 300 / R −300 at 70 km/h, 90 mm each, two clothoids of 90 m
// meeting in the inflection: the cants at the joint as `mid` states them.
const reverse = (mid = [0, 0], form = 'clothoid', lengths = [90, 90]) => [
  { elementType: 'arc', length: 100, speed: 70, radius: 300, cant: 90 },
  { elementType: 'transition', length: lengths[0], speed: 70, r1: 300, r2: null, transitionType: form, cantStart: 90, cantEnd: mid[0] },
  { elementType: 'transition', length: lengths[1], speed: 70, r1: null, r2: -300, transitionType: form, cantStart: mid[1], cantEnd: -90 },
  { elementType: 'arc', length: 100, speed: 70, radius: -300, cant: -90 },
]
const joint = (els) => checkTrack(els).boundaries.find(b => b.index === 1)

describe('two straight ramps in the inflection of a reverse curve (LP.UB.10)', () => {
  it('may not simply meet', () => {
    expect(rampsMeet(reverse(), 1)).toEqual({ scissor: false, lift: 0, misfit: 0 })
    expect(firing(joint(reverse()))).toEqual(['LP.UB.10:error'])
  })

  it('meet as a Gleisschere: the lift of both rails at the joint, the sign changing', () => {
    const els = reverse([45, -45])
    expect(rampsMeet(els, 1)).toEqual({ scissor: true, lift: 45, misfit: 0 })
    expect(firing(joint(els))).toEqual([])
    // The cross level is 0 at the joint, so LP.UB.01 sees no step; the cant
    // changes by 90 over each ramp, each rail rises by 45 over it.
    expect(boundaryScope(els, 1)['prev.cant_end']).toBe(0)
    expect(boundaryScope(els, 1)['next.cant_start']).toBe(0)
    expect(elementScope(els, 1)['physics.delta_u']).toBe(90)
    expect(elementScope(els, 1)['physics.ramp_slope']).toBe(2000)
    expect(checkTrack(els).severity).not.toBe('error')
  })

  it('a Gleisschere whose lift does not let the rails run straight through is one no longer', () => {
    expect(rampsMeet(reverse([40, -40]), 1).misfit).toBe(5)
    expect(firing(joint(reverse([40, -40])))).toEqual(['LP.UB.10:error'])
    // Ramps of unequal gradient: 90 mm over 90 m against 90 mm over 60 m.
    const uneven = reverse([36, -36], 'clothoid', [90, 60])
    expect(rampsMeet(uneven, 1).misfit).toBeCloseTo(18, 6)
    expect(firing(joint(uneven))).toEqual(['LP.UB.10:error'])
  })

  it('leaves curved ramps alone, which may meet', () => {
    expect(rampsMeet(reverse([0, 0], 'bloss'), 1)).toBeNull()
    expect(ids(joint(reverse([0, 0], 'bloss')))).not.toContain('LP.UB.10:error')
  })
})
