// switch — turnouts and crossings: the forms of DB Ril 800.0120, their routes,
// the drawn symbol, where a turnout may lie, switch connections, connecting to
// an open track end, and what stays when a switch is deleted.
//
// The module is the core's Rust crate `crates/switch` (decision 0005:
// its JavaScript went, its vectors are frozen): every function here is a call
// of the core's module — an argument that is a part of the project the module
// holds crosses as its name, not as JSON (native holdProject). What stays
// JavaScript is the catalogue as the pickers list it and the constants.
//
// This file is the module's public face: code outside packages/core/src/switch/
// imports from here and nowhere else (tools/modules.mjs). What is not listed is
// the module's own business. See docs/modules/switch.md.

import { asMap, reuseFrom as reuseArgs, reuseTracks, viaRust } from '../native/index.js'
import { switchTypeByLabel } from './constants.js'

export {
  ALL_SWITCH_TYPES, CONNECTION_SPEEDS, CROSSING_TYPES, DEFAULT_SWITCH_TYPE_IDX, END_CHAIN_OPEN, FIRST_SLEEPER, MID_OPEN,
  RAIL_OFFSET, SLEEPER_OVERHANG, SLEEPER_SPACING, STATION_TOL, STRAIGHT_CURVATURE, SWITCH_CONNECTION_STAGES, SWITCH_PICK_TYPES, SWITCH_TYPES, SWITCH_TYPES_SPECIAL, SWITCH_CATALOGUE,
  switchTypeByLabel, SWITCH_RULEBOOK, SWITCH_RULEBOOK_ID, Z_TOL,
} from './constants.js'

/**
 * What the module answers, with what the arguments passed through untouched
 * given back as the very objects (native reuseFrom), and every form of the
 * catalogue in it — an object with its \`art\` and \`label\` — the catalogue's
 * own object, as the pickers and the tables hold them.
 */
function reuseFrom(out, args) {
  const kept = reuseArgs(out, args)
  const form = (v, depth) => {
    if (!v || typeof v !== 'object' || depth < 0) return v
    if (!Array.isArray(v) && typeof v.art === 'string' && typeof v.label === 'string') return switchTypeByLabel(v.label) ?? v
    if (Array.isArray(v)) {
      const items = v.map(x => form(x, depth - 1))
      return items.every((x, i) => x === v[i]) ? v : items
    }
    let out = null
    for (const [k, x] of Object.entries(v)) {
      const f = form(x, depth - 1)
      if (f !== x) (out ??= { ...v })[k] = f
    }
    return out ?? v
  }
  return form(kept, 3)
}

/**
 * A function that takes the forms a switch's label names — `formOf(label)`, a
 * test's own, at argument `at` or as its `formOf` option — with the forms of
 * every switch its arguments hold looked up there and handed to the module as
 * a table (`{ forms }`): a function does not cross. Without, the catalogue's.
 */
function withForms(fn, at) {
  return (...args) => {
    const given = args[at]
    const formOf = typeof given === 'function' ? given : given?.formOf
    if (typeof formOf !== 'function') return fn(...args)
    const labels = new Set()
    const look = (v, depth) => {
      if (!v || typeof v !== 'object') return
      if (typeof v.label === 'string') labels.add(v.label)
      if (depth > 0) for (const x of Array.isArray(v) ? v : Object.values(v)) look(x, depth - 1)
    }
    args.forEach(a => look(a, 2))
    const forms = Object.fromEntries([...labels].map(l => [l, formOf(l) ?? null]))
    const { formOf: _f, ...rest } = typeof given === 'function' ? {} : given
    const copy = [...args]
    copy[at] = { ...rest, forms }
    return fn(...copy)
  }
}

export const asRadius = viaRust('switch.asRadius', reuseFrom)
export const bauform = viaRust('switch.bentForm', reuseFrom)
export const branchPlaneHeight = withForms(viaRust('switch.branchPlaneHeight', reuseFrom), 4)
export const clickStation = viaRust('switch.clickStation', reuseFrom)
export const computeCrossingGeometryFromPortA = viaRust('switch.computeCrossingGeometryFromPortA', reuseFrom)
export const computeCrossingGeometryUtm = viaRust('switch.computeCrossingGeometryUtm', reuseFrom)
export const computeSwitchConnections = viaRust('switch.computeSwitchConnections', reuseFrom)
export const computeSwitchGeometryUtm = viaRust('switch.computeSwitchGeometryUtm', reuseFrom)
export const connectionAnchor = viaRust('switch.connectionAnchor', reuseFrom)
export const connectionPartners = viaRust('switch.connectionPartners', reuseFrom)
export const couplingOf = withForms(viaRust('switch.couplingOf', reuseFrom), 3)
export const crossingAngle = viaRust('switch.crossingAngle', reuseFrom)
export const crossingBodyUtm = viaRust('switch.crossingBodyUtm', reuseFrom)
export const crossingElements = viaRust('switch.crossingElements', reuseFrom)
export const crossingEndDistance = viaRust('switch.crossingEndDistance', reuseFrom)
export const crossingLegFitsTrack = viaRust('switch.crossingLegFitsTrack', reuseFrom)
export const crossingLegRadius = viaRust('switch.crossingLegRadius', reuseFrom)
export const crossingLegSignedRadius = viaRust('switch.crossingLegSignedRadius', reuseFrom)
export const crossingRoutesFromTracks = viaRust('switch.crossingRoutesFromTracks', reuseFrom)
export const endChainDefault = viaRust('switch.endChainDefault', reuseFrom)
export const endChainOpen = viaRust('switch.endChainOpen', reuseFrom)
export const formDetail = viaRust('switch.formDetail', reuseFrom)
export const hasCompoundBranch = viaRust('switch.hasCompoundBranch', reuseFrom)
export const heightContext = withForms(viaRust('switch.heightContext', reuseFrom), 3)
export const keptRoutes = viaRust('switch.keptRoutes', reuseFrom)
export const lcsLine = viaRust('switch.lcsLine', reuseFrom)
export const lcsLineUtm = viaRust('switch.lcsLineUtm', reuseFrom)
export const ldsFromToe = withForms(viaRust('switch.ldsFromToe', reuseFrom), 2)
export const midUnknowns = viaRust('switch.midUnknowns', reuseFrom)
export const nearestValid = viaRust('switch.nearestValid', reuseFrom)
export const placementCantAt = viaRust('switch.placementCantAt', reuseFrom)
export const planSwitchDeletion = viaRust('switch.planSwitchDeletion', reuseFrom)
export const planeFrom = viaRust('switch.planeFrom', reuseFrom)
export const rebuildSwitchSymbol = viaRust('switch.rebuildSwitchSymbol', reuseFrom)
export const roundMm = viaRust('switch.roundMm', reuseFrom)
export const settleStation = viaRust('switch.settleStation', reuseFrom)
export const sleeperNear = withForms(viaRust('switch.sleeperNear', reuseFrom), 4)
export const sleeperOffsets = withForms(viaRust('switch.sleeperOffsets', reuseFrom), 4)
export const sleeperThrough = withForms(viaRust('switch.sleeperThrough', reuseFrom), 4)
export const switchArcLength = viaRust('switch.switchArcLength', reuseFrom)
export const switchBodySpans = withForms(viaRust('switch.switchBodySpans', reuseFrom), 3)
/** What the turnouts hold of their branches (decision 0021): `(tracks, switches, onlyTrackIds?, opts?)` → Map trackId → heights. */
export const turnoutGradientUpdates = withForms(viaRust('switch.turnoutGradientUpdates', asMap), 3)
/** The stretches `[from, to]` of a track its turnouts hold, WA to the ldS (decision 0021). */
export const turnoutHeldSpans = withForms(viaRust('switch.turnoutHeldSpans', reuseFrom), 3)
/** Between the two ldS of a track two turnouts hold from both ends: `{ from, to, grade, changeAtFrom, changeAtTo }` [‰], or null. */
export const ldsStretch = withForms(viaRust('switch.ldsStretch', reuseFrom), 3)
/** The tracks of a crossover by its connection (decision 0021): `{ connection, switches, tracks }` or `{ error }`. */
export const crossoverTracks = viaRust('switch.crossoverTracks', reuseFrom)
/** The crossovers worked out with one (decision 0021) — `(tracks, switches, connection, { together, formOf }?)`: it alone, or `together` every one sharing a track with it: `{ connections, switches, crossovers, tracks: [{ trackId, switchId, side, waAtEnd, farthest }], shared }` (`farthest` how far from WA a boundary may lie, before another turnout) or `{ error }`. */
export const crossoverGroup = withForms(viaRust('switch.crossoverGroup', reuseFrom), 3)
/**
 * A crossover's turnout area worked out anew (decision 0021): `(tracks, switches, ask, opts?)` → the best of
 * turnoutAreaVariants() variants that keep the lifts asked, `{ heights, report, variant, worst, variants: [the best
 * three], tried, kept }`, or `{ error, detail }`. Shared out among workers: with `ask.variants: [from, to]` (and
 * `ask.coupled`) the planes of those variants, with `ask.variant` that one worked out whole — brought together by
 * turnoutAreaNext and turnoutAreaBest.
 */
export const turnoutArea = withForms(viaRust('switch.turnoutArea', reuseFrom), 3)
/** How many variants turnoutArea works a turnout area out in. */
export const turnoutAreaVariants = viaRust('switch.turnoutAreaVariants')
/** `(planes, results, n)` — which variants to work out whole next, at most `n`: `[]` once done. */
export const turnoutAreaNext = viaRust('switch.turnoutAreaNext')
/** `(planes, results)` — the answer of turnoutArea from the planes of all variants and those worked out whole. */
export const turnoutAreaBest = viaRust('switch.turnoutAreaBest')
export const switchBranchChain = viaRust('switch.switchBranchChain', reuseFrom)
export const switchBranchLength = viaRust('switch.switchBranchLength', reuseFrom)
export const switchBranchPointAt = viaRust('switch.switchBranchPointAt', reuseFrom)
export const switchBranchSections = viaRust('switch.switchBranchSections', reuseFrom)
export const switchBranchSpeed = viaRust('switch.switchBranchSpeed', reuseFrom)
export const switchChainBentForm = viaRust('switch.switchChainBentForm', reuseFrom)
export const switchChainBearingAt = viaRust('switch.switchChainBearingAt', reuseFrom)
export const switchChainPointUtm = viaRust('switch.switchChainPointUtm', reuseFrom)
export const switchChainTo = viaRust('switch.switchChainTo', reuseFrom)
export const switchCoupling = withForms(viaRust('switch.switchCoupling', reuseFrom), 2)
export const switchCouplings = withForms(viaRust('switch.switchCouplings', reuseFrom), 2)
export const switchDetail = withForms(viaRust('switch.switchDetail', reuseFrom), 2)
export const switchDetailScene = viaRust('switch.switchDetailScene', reuseFrom)
export const switchElementRoute = viaRust('switch.switchElementRoute', reuseFrom)
export const switchEndAnchorRefusal = viaRust('switch.switchEndAnchorRefusal', reuseFrom)
export const switchFillRing = viaRust('switch.switchFillRing', reuseFrom)
export const switchFormChain = viaRust('switch.switchFormChain', reuseFrom)
export const switchLabelGeometry = viaRust('switch.switchLabelGeometry', reuseFrom)
export const switchLds = withForms(viaRust('switch.switchLds', reuseFrom), 1)
export const switchMark = viaRust('switch.switchMark', reuseFrom)
export const switchParts = viaRust('switch.switchParts', reuseFrom)
export const switchRouteBearingAt = viaRust('switch.switchRouteBearingAt', reuseFrom)
export const switchRoutePointUtm = viaRust('switch.switchRoutePointUtm', reuseFrom)
export const switchRoutePointsUtm = viaRust('switch.switchRoutePointsUtm', reuseFrom)
export const switchRoutesFromTracks = viaRust('switch.switchRoutesFromTracks', reuseFrom)
export const switchStraightLength = viaRust('switch.switchStraightLength', reuseFrom)
export const switchVariants = viaRust('switch.switchVariants', reuseFrom)
export const trackHeightAt = withForms(viaRust('switch.trackHeightAt', reuseFrom), 4)
export const turnoutSleepers = withForms(viaRust('switch.turnoutSleepers', reuseFrom), 2)
export const utmEndRoute = viaRust('switch.utmEndRoute', reuseFrom)
export const switchGroups = viaRust('switch.switchGroups', reuseFrom)

/**
 * Where a turnout of straight length `length` lies on `track` with its toe at
 * `station` (`reversed` the other way along it): the placement, with
 * `cantAt(x, options)` the cant the track has under it at `x` — asked of the
 * module, as the placement's own function was.
 */
export function placeSwitchOnTrack(track, station, reversed, length) {
  const placement = placeSwitchOnTrackRust(track, station, reversed, length)
  if (!placement || placement.error) return placement
  return { ...placement, cantAt: (x, options) => placementCantAt(track, station, reversed, length, x, options) }
}
const placeSwitchOnTrackRust = viaRust('switch.placeSwitchOnTrack', reuseFrom)

/**
 * The cant under a placement `x` from the toe, on the span holding the piece
 * `on` ({ s0, length }) where given — of a placement as the commands answer it
 * (switchOnTrackPlacement, switchConnectSolutions), which carries its spans
 * but, being JSON, no `cantAt` of its own. Null for one without spans.
 */
export const placeCantAt = viaRust('switch.placeCantAt', reuseFrom)

// The module's other operations, for what asks them directly.
export const branchRadius = viaRust('switch.branchRadius', reuseFrom)
export const buildConnectionElements = viaRust('switch.buildConnectionElements', reuseFrom)
export const checkMidRun = viaRust('switch.checkMidRun', reuseFrom)
export const endCurvature = viaRust('switch.endCurvature', reuseFrom)
export const fitConnectingElement = viaRust('switch.fitConnectingElement', reuseFrom)
export const joinRouteIntoTrack = viaRust('switch.joinRouteIntoTrack', reuseFrom)
export const refitTrackEnd = viaRust('switch.refitTrackEnd', reuseFrom)
export const sleeperGrid = viaRust('switch.sleeperGrid', reuseFrom)
export const solveSwitchConnection = viaRust('switch.solveSwitchConnection', reuseFrom)
export const switchBranchRoute = viaRust('switch.switchBranchRoute', reuseFrom)
export const switchChainSlice = viaRust('switch.switchChainSlice', reuseFrom)
export const switchMarkDistance = viaRust('switch.switchMarkDistance', reuseFrom)
export const switchRouteSegments = viaRust('switch.switchRouteSegments', reuseFrom)
export const switchTangents = viaRust('switch.switchTangents', reuseFrom)
export const switchVariantFor = viaRust('switch.switchVariantFor', reuseFrom)
export const uniqueStations = viaRust('switch.uniqueStations', reuseFrom)

/**
 * The tracks after a write with the cant of every turnout's two routes coupled
 * again where the write changed it along one of them (Entscheidung 376): the
 * very \`afterTracks\` where nothing needed coupling, else the tracks the
 * coupling changed in their place and every other one as it was — the module
 * answers only those it changed.
 */
export function coupleSwitchCants(beforeTracks, afterTracks, switches) {
  if (!afterTracks?.length || !switches?.length || beforeTracks === afterTracks) return afterTracks
  // Which tracks the write changed, by the objects: the module compares no more than those.
  const was = new Map((beforeTracks ?? []).map(t => [t.id, t]))
  const wrote = afterTracks.filter(t => was.get(t.id) !== t).map(t => t.id)
  if (!wrote.length) return afterTracks
  const changed = coupledChanged(beforeTracks, afterTracks, switches, wrote)
  if (!changed?.length) return afterTracks
  const byId = new Map(changed.map(t => [t.id, t]))
  return afterTracks.map(t => byId.get(t.id) ?? t)
}
const coupledChanged = viaRust('switch.coupleSwitchCantsChanged', (out, [, after]) => reuseTracks(out, after))

/** A radius the other way round; null stays null. */
export const negR = (r) => (r == null ? null : -r)

/** Does the curvature change along a route — is it a clothoid? */
export const switchRouteVaries = (route) => route.r1 !== route.r2

/** The forms of a connection's two turnouts: one form for both, or a pair. */
export const formPair = (form) => (Array.isArray(form) ? form : [form, form])
