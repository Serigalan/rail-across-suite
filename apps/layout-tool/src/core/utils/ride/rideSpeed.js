import { ruleMaxSpeedsOf } from '@rail-across/core/rules'

/**
 * The highest speeds of every track side by side. By the figures (the
 * worker's trackMaxSpeeds) a curve beneath their points: the highest speed
 * that never passes a point and changes no faster than a train accelerates
 * and brakes, `settings.curveAcceleration` (1.0 m/s²). By the rule
 * catalogue each element's own speed (ruleMaxSpeed, as the track table's
 * v_max), as the rulebook gives it. A stretch where no speed holds every
 * figure bounds no curve; it is listed apart (`none`).
 */

/** How far a curve may wave and still be held [km/h]. */
const FLAT = 3

/** The rule catalogue's speed of every element of a track: [{ from, to, speed }], null where no speed is free. */
function ruleRuns(track) {
  let speeds
  try {
    speeds = ruleMaxSpeedsOf(track.elements ?? [])
  } catch {
    speeds = []   // a chain the catalogue cannot read: no speed by it
  }
  let s = 0
  return (track.elements ?? []).map((el, i) => {
    const run = { from: s, to: s + (el.length ?? 0), speed: speeds[i]?.speed ?? null }
    s = run.to
    return run
  })
}

/** Runs of the profile `design` that hold no speed: [{ from, to, criterion }]. */
const noneOf = (runs) => runs.filter(r => r.speed === 0).map(r => ({ from: r.from, to: r.to, criterion: r.criterion }))

/**
 * The highest curve beneath `limits` [km/h, null where there is none] at
 * stations `dx` [m] apart (a number, or an array of the gaps), whose speed
 * changes by `a` [m/s²] at most: v² grows and falls by 2·a·Δs. Null where
 * the limit is; the gaps still pass the bound on.
 */
export function speedCurve(limits, a, dx = 1) {
  const n = limits.length
  const gap = (i) => (typeof dx === 'number' ? dx : dx[i])
  const w = limits.map(v => (v > 0 ? (v / 3.6) ** 2 : Infinity))
  for (let i = 1; i < n; i++) w[i] = Math.min(w[i], w[i - 1] + 2 * a * gap(i))
  for (let i = n - 2; i >= 0; i--) w[i] = Math.min(w[i], w[i + 1] + 2 * a * gap(i + 1))
  return w.map((x, i) => (limits[i] > 0 && Number.isFinite(x) ? Math.sqrt(x) * 3.6 : null))
}

/** The figures' points of a track metre by metre: [speed] per metre, null where none holds or none was read. */
function pointsOf(runs, length) {
  const n = Math.max(1, Math.ceil(length))
  const out = new Array(n).fill(null)
  for (const r of runs) {
    for (let i = Math.max(0, Math.floor(r.from)); i < Math.min(n, Math.ceil(r.to)); i++) out[i] = r.speed > 0 ? r.speed : null
  }
  return out
}

/**
 * A curve metre by metre as its stretches: [{ from, to, kind, v1, v2 }] —
 * `kind` 'hold' (v1 = v2: what stays within 3 km/h, at its lowest),
 * 'up' or 'down' (from v1 to v2), 'none'.
 */
export function curveStretches(curve) {
  const out = []
  const kindAt = (i) => {
    if (curve[i] == null) return 'none'
    // the last metre goes on as the one before it
    const d = curve[i + 1] != null ? curve[i + 1] - curve[i] : curve[i - 1] != null ? curve[i] - curve[i - 1] : 0
    return Math.abs(d) < 1e-6 ? 'hold' : d > 0 ? 'up' : 'down'
  }
  for (let i = 0; i < curve.length; i++) {
    const kind = kindAt(i)
    const last = out[out.length - 1]
    if (last && last.kind === kind) {
      last.to = i + 1
      last.v2 = curve[i + 1] ?? curve[i]
    } else {
      out.push({ from: i, to: i + 1, kind, v1: curve[i], v2: kind === 'none' ? null : curve[i + 1] ?? curve[i] })
    }
  }
  // what stays within 3 km/h is held, at its lowest
  const joined = []
  for (const r of out) {
    const last = joined[joined.length - 1]
    if (r.kind === 'none') { joined.push(r); continue }
    const lo = Math.min(r.v1, r.v2), hi = Math.max(r.v1, r.v2)
    if (last?.kind === 'hold' && Math.max(last.hi, hi) - Math.min(last.lo, lo) < FLAT) {
      Object.assign(last, { to: r.to, lo: Math.min(last.lo, lo), hi: Math.max(last.hi, hi) })
      last.v1 = last.v2 = last.lo
    } else if (hi - lo < FLAT) joined.push({ from: r.from, to: r.to, kind: 'hold', v1: lo, v2: lo, lo, hi })
    else joined.push(r)
  }
  for (const r of joined) { delete r.lo; delete r.hi }
  return joined
}

/**
 * Per track { length, modelPoint, curve, model, rulePoint, rule, none } —
 * modelPoint the figures' speed metre by metre ([{ from, to, speed, criterion }]),
 * curve the curve beneath it metre by metre, model its stretches, rulePoint
 * the catalogue's speed per element and rule the same with neighbours of one
 * speed joined.
 */
export function speedTables(answer, tracks, settings) {
  const a = settings?.curveAcceleration ?? 1
  const out = {}
  for (const track of tracks) {
    const got = answer?.tracks?.[track.id]
    if (!got) continue
    const modelPoint = got.runs
    const curve = speedCurve(pointsOf(modelPoint, got.length), a)
    const rulePoint = ruleRuns(track)
    out[track.id] = {
      length: got.length,
      modelPoint,
      curve,
      model: curveStretches(curve),
      rulePoint,
      rule: joinRuns(rulePoint),
      none: noneOf(modelPoint),
    }
  }
  return out
}

/** Neighbouring runs of one speed as one. */
function joinRuns(runs) {
  const out = []
  for (const r of runs) {
    const last = out[out.length - 1]
    if (last && last.speed === r.speed) last.to = r.to
    else out.push({ ...r })
  }
  return out
}

/** A track's curve at station s, or null. */
const curveAt = (t, s) => (t?.curve?.length ? t.curve[Math.min(t.curve.length - 1, Math.max(0, Math.floor(s)))] : null)

/** The value of runs at station s, or null. */
function valueAt(runs, s) {
  let lo = 0, hi = (runs?.length ?? 0) - 1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (s < runs[m].from) hi = m - 1
    else if (s > runs[m].to) lo = m + 1
    else return runs[m].speed ?? null
  }
  return null
}

/**
 * The speeds along a way at its stations `xs`, for the diagrams: { vmaxModel,
 * vmaxPoint, vmaxRulePoint } — each an array beside xs, null where a
 * track has none. vmaxModel is the curve laid along the whole way, beneath its
 * tracks' curves: so a train brakes before a slower track as well.
 */
export function waySpeedSeries(route, offsets, xs, tables, a = 1) {
  const out = { vmaxModel: [], vmaxPoint: [], vmaxRulePoint: [] }
  let piece = 0
  for (const x of xs) {
    while (piece + 1 < route.pieces.length && x >= offsets[piece + 1]) piece++
    const p = route.pieces[piece]
    const t = tables[p.trackId]
    const s = p.end >= p.start ? p.start + (x - offsets[piece]) : p.start - (x - offsets[piece])
    const point = t ? valueAt(t.modelPoint, s) : null
    out.vmaxModel.push(curveAt(t, s))
    out.vmaxPoint.push(point === 0 ? null : point)
    out.vmaxRulePoint.push(t ? valueAt(t.rulePoint, s) : null)
  }
  out.vmaxModel = speedCurve(out.vmaxModel, a, xs.map((x, i) => (i ? x - xs[i - 1] : 0)))
  return out
}

/**
 * How far the figures let trains run faster or slower than the catalogue,
 * the curve against each element's speed metre by metre over every track, the same
 * within half a km/h: { faster, equal, slower } [m].
 */
export function speedComparison(tables) {
  const sum = { faster: 0, equal: 0, slower: 0 }
  for (const t of Object.values(tables)) {
    const curve = t.curve ?? []
    for (let i = 0; i < curve.length; i++) {
      const m = curve[i], r = valueAt(t.rulePoint, i + 0.5)
      if (m == null || r == null) continue
      const len = Math.min(i + 1, t.length) - i
      sum[m > r + 0.5 ? 'faster' : m < r - 0.5 ? 'slower' : 'equal'] += Math.max(0, len)
    }
  }
  return sum
}
