/**
 * The rule catalogue applied to the app's own elements (AP R.7).
 *
 * ruleCatalogue.js knows the rules and nothing about tracks; this is the other
 * half — it fills the flat scope of names a rule declares
 * (`element.design_speed`, `physics.u_f`, `model.ramp_form_matches`, …) from
 * an element chain, and hands back what each rule said.
 *
 * The physics is not re-derived here: the cant deficiency comes from
 * rules/cant's own `computeCantDefSigned`, the ramp ends from
 * clothoidUtils' `transitionCantEnds`. A checker that computed a deficiency of
 * its own would be judging the layout against arithmetic the layout was never
 * drawn with, and the first thing it found would be its own disagreement.
 */

import {
  evaluateRules, rulesForElement, rulesForScope, severityRank, worstSeverity,
} from './ruleCatalogue.js'
import { cantEnds } from '../geometry/index.js'
import { computeCantDefSigned } from './cant.js'
import { CANT_DEFICIENCY_COEFF } from './rulebookDefaults.js'

const PHYSICS = { u0_factor: CANT_DEFICIENCY_COEFF }

// The catalogue's element types, by the number the store keeps.
const TYPE_BY_ELEMENT_TYPE = { straight: 'straight', arc: 'circular_arc', transition: 'transition_curve' }

const isTransition = (el) => el.elementType === 'transition'

/** The catalogue's form id of a transition — everything that is not Bloß is a clothoid. */
export const formOf = (el) =>
  (isTransition(el) ? (el.transitionType === 'bloss' ? 'bloss' : 'clothoid') : null)

// Signed curvature [1/m]; a straight and an open transition end are 0.
const curvature = (r) => (r ? 1 / r : 0)
const curvatureAtStart = (el) => curvature(isTransition(el) ? el.r1 : el.radius)
const curvatureAtEnd = (el) => curvature(isTransition(el) ? el.r2 : el.radius)

// Two curvatures count as one where they agree to within a radius of a
// million metres — that is straight by any measure, and the difference is
// what floating point leaves behind after a chain has been rebuilt.
const CURVATURE_EPS = 1e-6

/** The signed cant [mm] at both ends of an element as stated; it ramps between them. */
const statedCantEnds = cantEnds

// Two cants this close are one [mm].
const SAME_CANT = 0.001

/**
 * What meets at the joint between elements `i` and `i + 1` where two straight
 * ramps (clothoids carrying cant) meet in the inflection of a reverse curve —
 * null anywhere else (LP.UB.10): `{ scissor, lift, misfit }`. A Gleisschere is
 * stated with the lift of both rails at the joint as the cant there, signed as
 * the ramp's own (90 → 45 | −45 → −90); each rail then runs straight through
 * both ramps where Δh = u₁·l₂/(l₁ + l₂) = u₂·l₁/(l₁ + l₂), `misfit` how far
 * Δh is from either.
 */
export function rampsMeet(elements, i) {
  const a = elements[i]
  const b = elements[i + 1]
  if (!a || !b || formOf(a) !== 'clothoid' || formOf(b) !== 'clothoid') return null
  const k1 = curvatureAtStart(a)
  const k2 = curvatureAtEnd(b)
  if (Math.abs(curvatureAtEnd(a)) > CURVATURE_EPS || Math.abs(curvatureAtStart(b)) > CURVATURE_EPS) return null
  if (Math.abs(k1) <= CURVATURE_EPS || Math.abs(k2) <= CURVATURE_EPS || Math.sign(k1) === Math.sign(k2)) return null
  const { start: u1, end: h1 } = statedCantEnds(elements, i)
  const { start: h2, end: u2 } = statedCantEnds(elements, i + 1)
  if (Math.abs(u1) <= SAME_CANT || Math.abs(u2) <= SAME_CANT) return null
  const scissor = Math.abs(h1) > SAME_CANT && Math.abs(h1 + h2) <= SAME_CANT
    && Math.sign(h1) === Math.sign(u1) && Math.sign(h2) === Math.sign(u2)
    && Math.abs(h1) < Math.abs(u1) && Math.abs(h2) < Math.abs(u2)
  if (!scissor) return { scissor: false, lift: 0, misfit: 0 }
  const l1 = a.length ?? 0
  const l2 = b.length ?? 0
  const lift = Math.abs(h1)
  const misfit = l1 + l2 > 0
    ? Math.max(Math.abs(lift - Math.abs(u1) * l2 / (l1 + l2)), Math.abs(lift - Math.abs(u2) * l1 / (l1 + l2)))
    : Infinity
  return { scissor: true, lift, misfit }
}

/**
 * The signed cant [mm] at both ends of an element as the cross level has it:
 * as stated, but 0 at a Gleisschere's joint, where the cant stated is the
 * lift of both rails.
 */
export function cantEndsOf(elements, i) {
  const { start, end } = statedCantEnds(elements, i)
  const at = (j) => j >= 0 && !!rampsMeet(elements, j)?.scissor
  return { start: at(i - 1) ? 0 : start, end: at(i) ? 0 : end }
}

/** Cant deficiency [mm] at one end, as the rest of the app computes it. 0 without curvature. */
const deficiency = (v, radius, cant) => (radius ? computeCantDefSigned(v, radius, cant) : 0)

/**
 * The same deficiency, signed with the curve the way the cant is. The one the
 * app computes is measured against the curve it belongs to — positive toward
 * the outside of *that* curve — which is all a single curve needs. Across a
 * reverse transition the outside changes sides, and the step the ramp has to
 * carry is the sum of both ends, not the difference of their magnitudes.
 */
const sideDeficiency = (v, radius, cant) => (radius ? Math.sign(radius) * deficiency(v, radius, cant) : 0)

/**
 * An element the catalogue can speak about at all. A design speed of 0 means
 * "unknown" in this store (an import that stated none) — and an unknown speed
 * is not a slow one: nearly every rule is a function of v, so judging it as
 * 39 km/h would produce a page of errors about a number nobody entered.
 */
export const isCheckable = (el) => !!el?.speed

/** Does element `b` run on as `a` does — no transition, the same curvature? */
const sameGeometry = (a, b) => !!a && !!b && !isTransition(a) && !isTransition(b)
  && Math.abs(curvature(a.radius) - curvature(b.radius)) < CURVATURE_EPS

/**
 * The length of the element as LP.EL.01 reads it: with its neighbours of the
 * same curvature, which are one straight or one arc on the ground — two
 * straights split at a switch end, a straight run on through the end piece of
 * a turnout's branch (Entscheidung 356), two straights of different cant
 * (Entscheidung 363).
 *
 * `context` [before, after] is what lies beside a chain that is only part of
 * its track (runBeside): a run reaching the chain's end goes on into it.
 */
function runLength(elements, i, context = null) {
  const el = elements[i]
  let length = el.length ?? 0
  if (isTransition(el)) return length
  let j = i - 1
  for (; j >= 0 && sameGeometry(elements[j], el); j--) length += elements[j].length ?? 0
  if (j < 0 && sameGeometry(context?.[0], el)) length += context[0].length ?? 0
  j = i + 1
  for (; j < elements.length && sameGeometry(elements[j], el); j++) length += elements[j].length ?? 0
  if (j >= elements.length && sameGeometry(context?.[1], el)) length += context[1].length ?? 0
  return length
}

/**
 * The run of one curvature beside element `i` of `elements` on `side`
 * ('before' or 'after'): the neighbours that run on as it does, as one
 * { elementType, radius, length } — or null where there is none, or the
 * element is a transition. What a check of part of a track is given as its
 * `context`, so that LP.EL.01 reads the run as the whole track does.
 */
export function runBeside(elements = [], i, side) {
  const el = elements[i]
  if (!el || isTransition(el)) return null
  const step = side === 'before' ? -1 : 1
  let length = 0
  for (let j = i + step; j >= 0 && j < elements.length && sameGeometry(elements[j], el); j += step) {
    length += elements[j].length ?? 0
  }
  return length > 0 ? { elementType: el.elementType, radius: el.radius ?? null, length } : null
}

/**
 * The run of one curvature a track ends in — its last element with the
 * neighbours before it that run on as it does —, as runBeside gives one: the
 * `context` before an element a dialog adds at that end. Null where the track
 * ends in a transition.
 */
export function endRun(elements = []) {
  const i = elements.length - 1
  const el = elements[i]
  if (!el || isTransition(el)) return null
  return { elementType: el.elementType, radius: el.radius ?? null, length: (el.length ?? 0) + (runBeside(elements, i, 'before')?.length ?? 0) }
}

/**
 * The scope an element rule reads. Names are the catalogue's, flat and dotted,
 * exactly as its `inputs[].from` states them.
 */
export function elementScope(elements, i, context = null) {
  const el = elements[i]
  const prev = elements[i - 1] ?? null
  const next = elements[i + 1] ?? null
  const v = el.speed ?? 0
  const ends = cantEndsOf(elements, i)
  // Over a reverse transition the cross level really does travel from one
  // rail to the other, so the ramp is the signed difference, not the
  // difference of the magnitudes — for the cant and for the deficiency alike.
  const deltaU = Math.abs(ends.end - ends.start)
  // The rails rise as stated — in a Gleisschere each by Δh less than the cant changes.
  const stated = statedCantEnds(elements, i)
  const rise = Math.abs(stated.end - stated.start)
  const deltaUf = isTransition(el)
    ? Math.abs(sideDeficiency(v, el.r2, ends.end) - sideDeficiency(v, el.r1, ends.start))
    : 0
  return {
    'element.design_speed': v,
    'element.length': runLength(elements, i, context),
    // The store keeps cant signed, following the curve; the rulebook's u is
    // the magnitude of the cross level (LP.KB.03 says outright that negative
    // cant is not treated).
    'element.cant': Math.abs(el.cant ?? 0),
    'element.radius': Math.abs(el.radius ?? 0),
    'element.transition_form': formOf(el) ?? '',
    'prev.design_speed': prev?.speed ?? v,
    'next.design_speed': next?.speed ?? v,
    'physics.u_f': el.radius ? computeCantDefSigned(v, el.radius, el.cant ?? 0) : 0,
    'physics.delta_u': deltaU,
    'physics.delta_u_f': deltaUf,
    // The mean ramp gradient 1:m. With no cant change there is no ramp, and
    // the two rules that read it say so themselves (`condition: delta_u > 0`).
    'physics.ramp_slope': rise > 0 ? (1000 * (el.length ?? 0)) / rise : Infinity,
    'model.reverse_curve_straight': el.elementType === 'straight' && !!prev && !!next
      && Math.abs(curvatureAtEnd(prev)) > CURVATURE_EPS
      && Math.abs(curvatureAtStart(next)) > CURVATURE_EPS
      && Math.sign(curvatureAtEnd(prev)) !== Math.sign(curvatureAtStart(next)),
  }
}

/** The scope a boundary rule reads, for the joint between elements i and i+1. */
export function boundaryScope(elements, i) {
  const prev = elements[i]
  const next = elements[i + 1]
  const k1 = curvatureAtEnd(prev)
  const k2 = curvatureAtStart(next)
  const step = Math.abs(k1 - k2)
  const jump = step > CURVATURE_EPS
  const meet = rampsMeet(elements, i)
  return {
    'prev.cant_end': cantEndsOf(elements, i).end,
    'next.cant_start': cantEndsOf(elements, i + 1).start,
    // Two straight ramps in the inflection of a reverse curve, and whether as a Gleisschere (LP.UB.10).
    'model.straight_ramps_meet': !!meet,
    'model.cant_scissor': !!meet?.scissor,
    'physics.scissor_misfit': meet?.misfit ?? 0,
    'prev.design_speed': prev.speed ?? 0,
    'next.design_speed': next.speed ?? 0,
    'physics.curvature_jump': jump,
    // 1/r_w = |κ1 − κ2| — a straight against an arc gives the arc's radius
    // back, two curves in the same sense the larger comparison radius, two
    // against each other the smaller. No jump, no comparison radius.
    'physics.r_w': jump ? 1 / step : Infinity,
  }
}

/**
 * The scope the ramp rule reads. Both answers follow from how this app models
 * a ramp rather than from any one layout:
 *
 * - it is an element — cant is stated at the ends of an element and nowhere
 *   else, so a change of cant has an element of its own by construction (a
 *   cant that jumps at a joint is not a ramp at all, and is what LP.UB.01 is
 *   for); on a transition it is the rule's case, on an arc or a straight whose
 *   cant changes along it (decision 355) the Sonderfall LP.UB.02 names;
 * - and on a transition it has the transition's form: straight on a
 *   clothoid, curved (geschwungene Rampe, 3t² − 2t³) on a Bloss transition —
 *   the two always go together, and every reader of the cant along a
 *   transition follows it (the core's cant band and sectionAtStation) — so
 *   its form always matches.
 */
export function rampScope(elements, i) {
  return {
    'model.ramp_on_transition': isTransition(elements[i]),
    // a transition's ramp has its form: straight on a clothoid, curved on a Bloss transition
    'model.ramp_form_matches': elements[i]?.elementType === 'transition',
  }
}

const inSwitch = (el) => el?.switchId != null

/** What the element rules say about element `i` — null where its speed is unknown. */
function elementEntry(elements, i, context) {
  const el = elements[i]
  if (!isCheckable(el)) return null
  const type = TYPE_BY_ELEMENT_TYPE[el.elementType] ?? 'straight'
  const options = { physics: PHYSICS, inContext: (id) => id === 'switch_area' && inSwitch(el) }
  return { index: i, ...evaluateRules(rulesForElement(type, formOf(el)), elementScope(elements, i, context), options) }
}

/** What the ramp rules say about element `i` — only where the cant changes over it. */
function rampEntry(elements, i) {
  if (!isCheckable(elements[i])) return null
  if (!(elementScope(elements, i)['physics.delta_u'] > 0)) return null
  return { index: i, ...evaluateRules(rulesForScope('cant_ramp'), rampScope(elements, i), { physics: PHYSICS }) }
}

/** What the boundary rules say about the joint between elements `i` and `i + 1`. */
function boundaryEntry(elements, i) {
  const el = elements[i]
  const next = elements[i + 1]
  if (!el || !next || !isCheckable(el) || !isCheckable(next)) return null
  const both = inSwitch(el) && inSwitch(next) && el.switchId === next.switchId
  const options = {
    physics: PHYSICS,
    inContext: (id) => id === 'switch_area' && (inSwitch(el) || inSwitch(next)),
    // A curvature jump inside one turnout is the turnout's own business —
    // the catalogue excludes it and points at a catalogue of its own.
    excluded: both ? ['switch_internal'] : [],
  }
  return { index: i, ...evaluateRules(rulesForScope('boundary'), boundaryScope(elements, i), options) }
}

/**
 * Every rule that speaks about element `i` itself: its own, its ramp's and
 * those of the joints at both its ends — what changing its speed can change.
 * Each result carries `at`: 'element', 'ramp', 'start' or 'end'.
 */
export function elementVerdict(elements, i, { context = null } = {}) {
  const parts = [
    ['element', elementEntry(elements, i, context)],
    ['ramp', rampEntry(elements, i)],
    ['start', i > 0 ? boundaryEntry(elements, i - 1) : null],
    ['end', boundaryEntry(elements, i)],
  ]
  return parts.flatMap(([at, entry]) => (entry?.results ?? []).map(r => ({ ...r, at })))
}

/**
 * Every rule of the catalogue applied to one element chain.
 *
 * Returns the three groups the catalogue is written in — elements, boundaries
 * and cant ramps — and, for the element table, one entry per element that also
 * carries the joint it begins at: a boundary belongs to the two elements it
 * joins, and counting it at the start of the later one states it exactly once.
 *
 * `context` [before, after]: the runs of one curvature beside a chain that is
 * only part of its track (runBeside), for LP.EL.01.
 */
export function checkTrack(elements = [], { context = null } = {}) {
  const perElementResults = elements.map((el, i) => elementEntry(elements, i, context)
    ?? { index: i, severity: null, results: [], unchecked: true })
  const ramps = elements.map((el, i) => rampEntry(elements, i)).filter(Boolean)
  const boundaries = elements.slice(0, -1).map((el, i) => boundaryEntry(elements, i)).filter(Boolean)

  const byIndex = (list) => new Map(list.map(entry => [entry.index, entry]))
  const rampAt = byIndex(ramps)
  const boundaryAt = byIndex(boundaries)

  // Each result says where it stands — on the element, its ramp, or the joint at its start.
  const placed = (part, at) => (part?.results ?? []).map(r => ({ ...r, at }))
  const perElement = perElementResults.map((entry) => {
    const results = [
      ...placed(entry, 'element'), ...placed(rampAt.get(entry.index), 'ramp'), ...placed(boundaryAt.get(entry.index - 1), 'start'),
    ]
    return {
      index: entry.index,
      unchecked: !!entry.unchecked,
      results,
      severity: worstSeverity(results.map(r => r.severity)),
    }
  })

  return {
    perElement,
    elements: perElementResults,
    boundaries,
    ramps,
    severity: worstSeverity(perElement.map(e => e.severity)),
  }
}

/**
 * Does the catalogue call anything about this chain an error? What a creation
 * dialog asks before it lets a commit through.
 *
 * Only `error` blocks. A Sonderfall ranks below it on purpose — the catalogue
 * says of one that it wants an experienced hand, not that it is forbidden, so
 * a Bloß transition is still buildable. And an element whose design speed is
 * unknown is not judged at all, so it cannot block either.
 */
export function hasRuleError(elements = [], options = {}) {
  return severityRank(checkTrack(elements, options).severity) >= severityRank('error')
}
