import { PAPER_FORMATS, makeTransform, drawingArea } from './planExport'
import { trackPathUtm, trackPointAt } from './planGeometry'
import { planeRuns, trackLength } from '@rail-across/core/track'

/**
 * Where the sheets of a plan sit and which way round they are.
 *
 * A plan is laid by the kilometrage: the kilometre line the tracks lie along
 * is cut into ranges of kilometres, one a sheet, with an overlap so the join
 * can be recognised on both sides, and each range's middle is the middle of
 * its sheet. Along the route (`route`) a sheet is turned so that its range
 * runs from left to right, the kilometres growing; north up (`north`) it is
 * not turned, and its range is as long as fits. Without a kilometre line the
 * longest track's stationing stands in for it.
 */

/**
 * How far the tracks of a sheet's range keep from the edge of the drawing and
 * from what lies over it (the compact title block) [mm]: room for their labels —
 * names, radii, the kilometres set across the line.
 */
export const TRACK_MARGIN = 15
/** Ranges of kilometres start and end on whole multiples of this [m]. */
const RANGE_STEP = 100
/** How far a track may lie from a kilometre line and still be read on it [m]. */
const KM_REACH = 150
/** A track is read on the kilometre line every so many metres. */
const KM_SAMPLE = 20
/** The stand-in axis of the longest track: a point every so many metres. */
const AXIS_STEP = 10

/** Compass bearing from one plane point to another. */
function bearingBetween(a, b) {
  return (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360
}

/**
 * Rotation that lays a bearing along the page's x axis, left to right.
 * makeTransform turns the content clockwise, so the bearing has to travel the
 * remaining way to east (90°).
 */
const rotationFor = (bearing) => ((90 - bearing) % 360 + 360) % 360

/** A track's own geometry is a switch symbol, not an alignment to plan along. */
const isBranchTrack = (track) => {
  const els = track.elements ?? []
  return els.length > 0 && els.every(el => el.switchBranch)
}

/** Bounding box of everything that gets drawn, in the plane. */
function tracksBbox(tracks) {
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity
  for (const track of tracks) {
    for (const c of trackPathUtm(track)) {
      for (let i = 1; i < c.length; i += 2) {
        if (c[i] < minE) minE = c[i]
        if (c[i] > maxE) maxE = c[i]
        if (c[i + 1] < minN) minN = c[i + 1]
        if (c[i + 1] > maxN) maxN = c[i + 1]
      }
    }
  }
  return Number.isFinite(minE) ? { minE, minN, maxE, maxN } : null
}

/** The tracks that are alignments, not a switch's own geometry. */
const alignments = (tracks) => {
  const usable = tracks.filter(tr => (tr.elements ?? []).length > 0 && !isBranchTrack(tr))
  return usable.length ? usable : tracks.filter(tr => (tr.elements ?? []).length > 0)
}

/** Points of a track every `step` metres, in the plane. */
function samplesOf(track, step) {
  const length = trackLength(track)
  const n = Math.max(1, Math.ceil(length / step))
  const pts = []
  for (let i = 0; i <= n; i++) {
    const at = trackPointAt(track, length * i / n)
    if (at) pts.push(at.point)
  }
  return pts
}

/** The kilometre nearest a plane point on a run [[e, n, km]], with its distance: { km, offset } or null. */
export function kmOnRun(run, [x, y]) {
  let best = null
  for (let i = 1; i < run.length; i++) {
    const [ax, ay, akm] = run[i - 1]
    const [bx, by, bkm] = run[i]
    const dx = bx - ax, dy = by - ay
    const sq = dx * dx + dy * dy
    if (!sq) continue
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / sq))
    const offset = Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
    if (!best || offset < best.offset) best = { km: akm + t * (bkm - akm), offset }
  }
  return best
}

/** A track as an axis between two of its stations, its stationing as the kilometres. */
function trackAxis(track, from = 0, to = trackLength(track)) {
  const n = Math.max(1, Math.ceil((to - from) / AXIS_STEP))
  const run = []
  for (let i = 0; i <= n; i++) {
    const st = from + (to - from) * i / n
    const at = trackPointAt(track, st)
    if (at) run.push([at.point[0], at.point[1], st])
  }
  return { run, from, to, own: false, track }
}

/** The longest of the tracks. */
const longestOf = (tracks) => tracks.reduce((a, tr) => (!a || trackLength(tr) > trackLength(a) ? tr : a), null)

/** A run needs at least so many points of the tracks along it to be an axis of its own. */
const MIN_HITS = 3

/**
 * The axes a plan is laid along, the most-used first: { run: [[e, n, km]],
 * from, to, own: true } — each a run of a kilometre line, `from` and `to` the
 * kilometres the tracks along it span there; a point of the tracks counts for
 * the first run it lies along, so a second line the project reaches is an axis
 * too. Tracks along none are left to their own stationing (planSheets).
 */
export function kmAxes(tracks, kmLines = []) {
  const drawn = alignments(tracks)
  const epsg = drawn.find(tr => tr.epsg)?.epsg
  if (!drawn.length || !epsg) return []
  const samples = drawn.flatMap(tr => samplesOf(tr, KM_SAMPLE))
  const runs = kmLines.flatMap(line => planeRuns(line, epsg) ?? []).filter(run => run.length >= 2)
  // Where each point lies on each run, within reach.
  const hits = runs.map(run => samples.map(p => {
    const h = kmOnRun(run, p)
    return h && h.offset <= KM_REACH ? h.km : null
  }))
  const left = new Set(samples.keys())
  const axes = []
  for (;;) {
    let best = -1, count = 0
    hits.forEach((row, r) => {
      const n = [...left].filter(i => row[i] != null).length
      if (n > count) { best = r; count = n }
    })
    if (best < 0 || count < MIN_HITS) break
    const kms = [...left].filter(i => hits[best][i] != null).map(i => hits[best][i])
    for (const i of [...left]) if (hits[best][i] != null) left.delete(i)
    axes.push({ run: runs[best], from: Math.min(...kms), to: Math.max(...kms), own: true })
    hits[best] = hits[best].map(() => null)
  }
  return axes
}

/**
 * The axis a plan is laid along first: the run of a kilometre line most of the
 * tracks lie along (kmAxes); without one (`own` false) the longest track, its
 * stationing as the kilometres. Null where nothing is drawn.
 */
export function kmAxis(tracks, kmLines = []) {
  const drawn = alignments(tracks)
  if (!drawn.length) return null
  return kmAxes(drawn, kmLines)[0] ?? trackAxis(longestOf(drawn))
}

/** The axis at a kilometre: { point, bearing } — the bearing the way the kilometres grow —, or null. */
export function axisAt(axis, km) {
  const { run } = axis
  for (let i = 1; i < run.length; i++) {
    const [ax, ay, akm] = run[i - 1]
    const [bx, by, bkm] = run[i]
    const lo = Math.min(akm, bkm), hi = Math.max(akm, bkm)
    if (km < lo - 1e-6 || km > hi + 1e-6 || hi - lo < 1e-9) continue
    const t = (km - akm) / (bkm - akm)
    const point = [ax + (bx - ax) * t, ay + (by - ay) * t]
    const up = bkm > akm
    return { point, bearing: bearingBetween(up ? [ax, ay] : [bx, by], up ? [bx, by] : [ax, ay]) }
  }
  // Beyond the run's ends: its nearer end.
  const first = run[0], last = run[run.length - 1]
  if (!first) return null
  const end = Math.abs(km - first[2]) < Math.abs(km - last[2]) ? first : last
  const other = end === first ? run[1] ?? last : run[run.length - 2] ?? first
  const up = end[2] > other[2]
  return { point: [end[0], end[1]], bearing: bearingBetween(up ? other : end, up ? end : other) }
}

/** The axis's points between two kilometres. */
const axisBetween = (axis, a, b) => [axisAt(axis, a)?.point, ...axis.run.filter(p => p[2] > a && p[2] < b).map(p => [p[0], p[1]]),
  axisAt(axis, b)?.point].filter(Boolean)

/** A sheet over a range of kilometres: its middle in the middle of the paper, turned as `mode` says. */
function sheetOver(axis, from, to, { pageW, pageH, scaleDen, mode, reserve }) {
  const mid = axisAt(axis, (from + to) / 2)
  const a = axisAt(axis, from)
  const b = axisAt(axis, to)
  if (!mid || !a || !b) return null
  const rotDeg = mode === 'north' ? 0 : rotationFor(bearingBetween(a.point, b.point))
  const center = { e: mid.point[0], n: mid.point[1] }
  return { center, rotDeg, km: [from, to], transform: makeTransform(center, pageW, pageH, scaleDen, rotDeg, reserve) }
}

/**
 * The longest range from `from` [m], in whole hectometres up to `most`, whose
 * stretch — the axis and the tracks along it — sits whole on its sheet, clear
 * of the edge by TRACK_MARGIN, both turned along the route and north up — so the ranges are the same either way and always shown whole.
 */
function longestRange(axis, from, most, page, clear, samples) {
  const fitsWith = (pts) => (span) => [page.mode, 'north'].every(mode => {
    const sheet = sheetOver(axis, from, from + span, { ...page, mode })
    return !!sheet && rangeFits(axis, sheet, clear, pts)
  })
  // Where not even the shortest range holds the tracks beside the axis, the axis alone: what
  // is left off gets sheets of its own.
  if (samples?.length && !fitsWith(samples)(RANGE_STEP)) samples = []
  const fits = fitsWith(samples)
  let lo = 1, hi = Math.max(1, Math.round(most / RANGE_STEP))
  if (fits(hi * RANGE_STEP)) return hi * RANGE_STEP
  // The largest that fits, halving; a curve can make fitting not quite steady, so step down to one that does.
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid * RANGE_STEP)) lo = mid
    else hi = mid
  }
  while (lo > 1 && !fits(lo * RANGE_STEP)) lo--
  return lo * RANGE_STEP
}

/**
 * Does the stretch of a range sit on its sheet with room for its labels: the
 * axis between its kilometres, and every point of the tracks read on the axis
 * within them (`samples`, [[point, km]]), clear by TRACK_MARGIN.
 */
const rangeFits = (axis, sheet, clear, samples = []) =>
  [...axisBetween(axis, sheet.km[0], sheet.km[1]),
    ...samples.filter(([, km]) => km >= sheet.km[0] && km <= sheet.km[1]).map(([p]) => p)]
    .every(([e, n]) => clear(sheet.transform(e, n)))

/**
 * Lay out the sheets of a plan.
 *
 * @param {object} o
 * @param {Array}  o.tracks
 * @param {Array}  o.kmLines       the project's kilometre lines
 * @param {string} o.paperKey
 * @param {number} o.scaleDen
 * @param {'route'|'north'} o.mode  along the route, or north up
 * @param {boolean} o.split        cut a long alignment into several sheets
 * @param {number} o.overlapM      overlap between neighbouring sheets [m]
 * @param {number} o.reserve       column on the right kept free of the drawing [mm]
 * @param {Array}  o.keepClear     boxes {x, y, w, h} on the page over the drawing (the compact title block)
 *                                 the tracks keep TRACK_MARGIN from, as from the edge
 * @returns {{ sheets, axis, fits, extent }} — each sheet with its range `km`
 *          on its `axis` (own: of a kilometre line, else a track's stations);
 *          `fits` says whether everything drawn is inside the sheets.
 *          A track along no axis, or off its sheets, gets sheets along itself.
 */
export function planSheets({
  tracks, kmLines = [], paperKey, scaleDen, mode = 'route',
  split = true, overlapM = 50,
  reserve = 0, keepClear = [],
}) {
  const [pageW, pageH] = PAPER_FORMATS[paperKey]
  const page = { pageW, pageH, scaleDen, mode, reserve }
  const area = drawingArea(pageW, pageH, reserve)
  // A page point with room for its labels: inside the drawing by the margin, and as far from what lies over it.
  const m = TRACK_MARGIN
  const clear = ([x, y]) => x >= area.x + m && x <= area.x + area.w - m && y >= area.y + m && y <= area.y + area.h - m
    && !keepClear.some(b => x > b.x - m && x < b.x + b.w + m && y > b.y - m && y < b.y + b.h + m)
  const mmPerM = 1000 / scaleDen
  const drawn = tracks.filter(tr => (tr.elements ?? []).length > 0)
  const bb = tracksBbox(drawn)
  const extent = bb
    ? { w: (bb.maxE - bb.minE) * mmPerM, h: (bb.maxN - bb.minN) * mmPerM }
    : { w: 0, h: 0 }
  const axes = bb ? kmAxes(drawn, kmLines) : []
  const axis = bb ? axes[0] ?? kmAxis(drawn, kmLines) : null

  // Nothing to lay out: keep a single empty sheet so the frame still prints.
  if (!axis || axis.run.length < 2) {
    const center = { e: bb ? (bb.minE + bb.maxE) / 2 : 0, n: bb ? (bb.minN + bb.maxN) / 2 : 0 }
    return {
      axis: null, fits: true, extent,
      sheets: [{
        center, rotDeg: 0, index: 0, count: 1, km: [0, 0],
        transform: makeTransform(center, pageW, pageH, scaleDen, 0, reserve),
      }],
    }
  }

  // One sheet for the whole thing, whenever that works out — its range's middle in the middle.
  // It must fit north up as well, so the sheets cover the same kilometres whichever way they are turned.
  const whole = sheetOver(axis, axis.from, axis.to, page)
  const wholeNorth = sheetOver(axis, axis.from, axis.to, { ...page, mode: 'north' })
  const wholeFits = !!whole && everythingFits(drawn, whole.transform, clear)
    && !!wholeNorth && everythingFits(drawn, wholeNorth.transform, clear)
  if (whole && (wholeFits || !split)) {
    return { axis, fits: wholeFits, extent, sheets: [{ ...whole, axis, index: 0, count: 1 }] }
  }

  // Otherwise ranges of kilometres along each axis, each as long as fits on its sheet.
  const fullSpan = Math.max(RANGE_STEP, Math.floor((area.w - 2 * m) / mmPerM / RANGE_STEP) * RANGE_STEP)
  // The points of the tracks, each with where it lies on an axis, those within reach of it.
  const trackSamples = alignments(drawn).flatMap(tr => samplesOf(tr, KM_SAMPLE))
  const samplesOn = new Map()
  const samplesAlong = (ax) => {
    if (!samplesOn.has(ax)) {
      // A track farther from the axis than half the sheet's height can never sit clear on its sheets:
      // left out here, it gets sheets of its own (below).
      const room = Math.min(KM_REACH, (area.h / 2 - m) / mmPerM)
      samplesOn.set(ax, trackSamples.map(p => [p, kmOnRun(ax.run, p)])
        .filter(([, h]) => h && h.offset <= room).map(([p, h]) => [p, h.km]))
    }
    return samplesOn.get(ax)
  }
  const overlap = Math.min(Math.max(overlapM, 0), fullSpan / 2)
  const along = (ax) => {
    const out = []
    let from = Math.floor(ax.from / RANGE_STEP) * RANGE_STEP
    let guard = 0
    while (from < ax.to - 1e-6 && guard++ < 500) {
      const span = longestRange(ax, from, fullSpan, page, clear, samplesAlong(ax))
      const sheet = sheetOver(ax, from, from + span, page)
      if (!sheet) break
      out.push({ ...sheet, axis: ax })
      if (from + span >= ax.to - 1e-6) break
      from = from + span - Math.min(overlap, span / 2)
    }
    return out
  }
  const series = (axes.length ? axes : [axis]).map(along).filter(list => list.length)

  // Every track on the plan: what lies on no sheet yet is laid along its own track, the longest first.
  // A point counts as on a sheet only with room for its labels there.
  const onSomeSheet = (point) => series.some(list => list.some(sh => clear(sh.transform(point[0], point[1]))))
  for (const track of [...alignments(drawn)].sort((a, b) => trackLength(b) - trackLength(a))) {
    const length = trackLength(track)
    const n = Math.max(1, Math.ceil(length / KM_SAMPLE))
    const missing = []
    for (let i = 0; i <= n; i++) {
      const at = trackPointAt(track, length * i / n)
      if (at && !onSomeSheet(at.point)) missing.push(length * i / n)
    }
    if (!missing.length) continue
    const from = Math.max(0, Math.min(...missing) - KM_SAMPLE), to = Math.min(length, Math.max(...missing) + KM_SAMPLE)
    const list = along(trackAxis(track, from, to))
    if (list.length) series.push(list)
  }

  // Ordered by the kilometres: a sheet along a kilometre line by where its range begins, one along a track
  // by the first kilometre its range lies beside, on the nearest kilometre line; then numbered through.
  const kmAxesOnly = axes.filter(ax => ax.own)
  const besideKm = (point) => kmAxesOnly.map(ax => kmOnRun(ax.run, point)).filter(Boolean)
    .reduce((p, h) => (!p || h.offset < p.offset ? h : p), null)?.km
  const orderKm = (s) => {
    if (s.axis.own) return s.km[0]
    const kms = s.km.map(st => axisAt(s.axis, st)).filter(Boolean).map(at => besideKm(at.point)).filter(Number.isFinite)
    return kms.length ? Math.min(...kms) : Infinity
  }
  const entries = series.flatMap((list, si) => list.map((s, k) => ({ s, si, k, at: orderKm(s), seq: 0 })))
  entries.forEach((e, n) => { e.seq = n })
  entries.sort((p, q) => p.at - q.at || p.seq - q.seq)
  const count = entries.length
  const sheets = entries.map(({ s }, i) => ({ ...s, index: i, count }))
  return { axis, fits: true, extent, sheets }
}

/** Is every drawn point of every track on the sheet with room for its labels? */
function everythingFits(tracks, transform, clear) {
  for (const track of tracks) {
    for (const c of trackPathUtm(track)) {
      for (let i = 1; i < c.length; i += 2) {
        if (!clear(transform(c[i], c[i + 1]))) return false
      }
    }
  }
  return true
}


