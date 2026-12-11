import { placeOf } from '@rail-across/running-times'
import { formatClock } from '@rail-across/timetables'

/**
 * What the editor shows of trains and their runs: the order of the list, a
 * train's line under its title, where a stop asked for at a station passed
 * goes among its points, the axis and the lines of the graphical timetable.
 */

/** Trains by their departure, then by number. */
export const byDeparture = (trains) => [...trains].sort((a, b) => a.departure - b.departure || String(a.number).localeCompare(String(b.number), 'de', { numeric: true }))

/** `A-Dorf 07:00 → C-Stadt 07:42`: from its run where it has one, else its points (by `stations`) and departure. */
export function trainLine(train, run, stations = []) {
  const rows = run?.rows
  if (rows?.length) {
    const first = rows[0], last = rows[rows.length - 1]
    return `${first.name} ${formatClock(first.departure)} → ${last.name} ${formatClock(last.arrival)}`
  }
  const points = train.points ?? []
  if (!points.length) return `${formatClock(train.departure)}`
  const name = (p) => placeOf(stations, p)?.name ?? '?'
  return `${name(points[0])} ${formatClock(train.departure)}${points.length > 1 ? ` → ${name(points[points.length - 1])}` : ''}`
}

/** Where a stop at a station the train passes goes among its points: after those before it along the way. */
export function insertionIndex(run, offset) {
  const offsets = run.route.offsets
  let i = 0
  while (i < offsets.length && offsets[i] <= offset) i++
  return Math.max(1, Math.min(i, offsets.length - 1))
}

/**
 * The axis of the graphical timetable: the stations along a train's way,
 * in its running order, [{ key, name, at }] — `at` the distance from the
 * first [m].
 */
export function axisOf(rows) {
  const out = []
  for (const r of rows ?? []) {
    if (out.length && out[out.length - 1].key === r.key) continue
    out.push({ key: r.key, name: r.name, at: r.offset - rows[0].offset })
  }
  return out
}

/**
 * A train's lines over an axis, [[{ i, t }]] — `i` the station's place on the
 * axis, `t` the time —: its arrival and departure at each station of the axis
 * it runs through, a line broken where it leaves the axis.
 */
export function linesOn(axis, rows) {
  const index = new Map(axis.map((s, i) => [s.key, i]))
  const lines = []
  let line = null, before = null
  for (const r of rows ?? []) {
    const i = index.get(r.key)
    if (i == null) { line = null; continue }
    if (!line || Math.abs(i - before) !== 1) lines.push(line = [])
    if (r.arrival != null) line.push({ i, t: r.arrival })
    if (r.departure != null && r.departure !== r.arrival) line.push({ i, t: r.departure })
    before = i
  }
  return lines.filter(l => l.length >= 2)
}

/**
 * A train's blocking times over an axis (its blocks, occupancy.js), [{ a0,
 * a1, begin, end, block }] — `a0`, `a1` the distances along the axis the
 * block spans [m] —: each block's stretch of the way mapped between the
 * stations of the axis it runs through, as its line is drawn.
 */
export function blocksOn(axis, rows, blocks) {
  const index = new Map(axis.map((s, i) => [s.key, i]))
  // the train's offsets at the axis's stations, in running order, and where it leaves the axis
  const marks = []
  for (const r of rows ?? []) {
    const i = index.get(r.key)
    if (i == null) { marks.push(null); continue }
    if (marks.at(-1)?.i !== i) marks.push({ i, offset: r.offset })
  }
  const out = []
  for (const b of blocks ?? []) {
    let a0 = null, a1 = null
    for (let k = 1; k < marks.length; k++) {
      const p = marks[k - 1], q = marks[k]
      if (!p || !q || Math.abs(p.i - q.i) !== 1 || q.offset <= p.offset) continue
      const lo = Math.max(b.from, p.offset), hi = Math.min(b.reach, q.offset)
      if (hi < lo) continue
      const at = (o) => axis[p.i].at + (o - p.offset) / (q.offset - p.offset) * (axis[q.i].at - axis[p.i].at)
      for (const v of [at(lo), at(hi)]) { a0 = a0 == null ? v : Math.min(a0, v); a1 = a1 == null ? v : Math.max(a1, v) }
    }
    if (a0 != null) out.push({ a0, a1, begin: b.begin, end: b.end, block: b.index })
  }
  return out
}

/**
 * Where a train begins and ends, by name — `{ key, from, to }` —: from its run
 * where it has one, else from its points (by `stations`); `?` where it names none.
 */
export function relationOf(train, run, stations = []) {
  const rows = run?.rows
  const points = train.points ?? []
  const name = (p) => (p ? placeOf(stations, p)?.name ?? '?' : '?')
  const from = rows?.length ? rows[0].name : name(points[0])
  const to = rows?.length ? rows[rows.length - 1].name : points.length > 1 ? name(points[points.length - 1]) : '?'
  return { key: `${from}\u0000${to}`, from, to }
}

/**
 * The trains grouped by where they begin and end, [{ key, from, to, trains }]:
 * the groups in the order their first train departs, the trains in each in the
 * order given (by departure, byDeparture).
 */
export function groupedByRelation(trains, runs, stations = []) {
  const groups = new Map()
  for (const tr of trains) {
    const r = relationOf(tr, runs?.get(tr.id), stations)
    if (!groups.has(r.key)) groups.set(r.key, { ...r, trains: [] })
    groups.get(r.key).trains.push(tr)
  }
  return [...groups.values()]
}

/**
 * The tabular timetable over an axis (axisOf): the trains that run along it
 * at two of its stations at least, split by the way they run — `forward` in
 * the axis's order, `backward` against it —, each `{ train, at }` with `at`
 * a Map from a station's place on the axis to the train's row there (its
 * first), the trains in the order given.
 */
export function tableOn(axis, trains, runs) {
  const index = new Map(axis.map((s, i) => [s.key, i]))
  const forward = [], backward = []
  for (const train of trains) {
    const at = new Map()
    for (const r of runs?.get(train.id)?.rows ?? []) {
      const i = index.get(r.key)
      if (i != null && !at.has(i)) at.set(i, r)
    }
    if (at.size < 2) continue
    const order = [...at.keys()]
    ;(order[order.length - 1] > order[0] ? forward : backward).push({ train, at })
  }
  return { forward, backward }
}

/** The train whose way is the axis: the one chosen where it is run, else the train shown where it is, else the first run. */
export function axisTrainOf(sorted, runs, axisId, train) {
  const runnable = sorted.filter(tr => runs.get(tr.id)?.rows)
  return runnable.find(tr => tr.id === axisId) ?? (runs.get(train?.id)?.rows ? train : null) ?? runnable[0] ?? null
}
