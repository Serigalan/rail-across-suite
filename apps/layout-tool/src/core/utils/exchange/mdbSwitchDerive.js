import { projectOnArcUtm, projectOnTransitionUtm, clothoidRadiusAt } from '@rail-across/core/geometry'
import { pointAtStationUtm } from '@rail-across/core/track'
import { ALL_SWITCH_TYPES, asRadius, switchBranchLength } from '@rail-across/core/switch'

/**
 * The switches a file does not state — read out of the alignment itself.
 *
 * Satzart 31 is an inventory, and an inventory can be short: a survey delivery
 * carries the alignment complete and its Knoten only as far as somebody entered
 * them. What the alignment says is unambiguous in one case — **a track that
 * ends on another track is a turnout**. Nothing else parts a rail; a track
 * simply stopping in the middle of another one is not a thing that exists on
 * the ground.
 *
 * Where two tracks only *cross*, nothing follows. That is a Kreuzung on one
 * level and an Überwerfungsbauwerk on two, and in plan the two are the same
 * picture — the height records do not decide it either, since both are stated
 * as an ordinary gradient. So a crossing is left to Satzart 31, where somebody
 * decided it.
 *
 * The form is read off the geometry: a turnout is tangential at its toe, so
 * nothing but **curvature** tells its branch from the track running on —
 * κ_form = κ_branch − κ_stem, the relation a bent switch is built on
 * (switch/catalogue branchRadius), read at each point of the branch against the
 * stem as far from the toe — and the angle that difference turns through over
 * the turnout's length is the frog angle. Measured against the turnouts the
 * delivered databases state a Bauform for, the pair reproduces the stated form
 * exactly in the median, for every form in the catalogue.
 *
 * An end that lies on another track and leaves it with **no** angle is no
 * turnout: it is one track running into the middle of another, which is a
 * chain cut somewhere else or the same stretch surveyed twice. Those are
 * counted and named, not turned into switches.
 */

/** How far a track end may sit from another track's axis and still be on it [m]. */
const ON_TOL = 0.5

/**
 * How far a Weichenanfang may sit from either of its two tracks before it is
 * reported [m]. Not a refusal — the switch is set — but a Weichenanfang is a
 * surveyed point on two surveyed tracks, and a centimetre is what that is worth.
 */
export const AXIS_TOL = 0.05

/** A hit this close to the other track's own end is a joint, not a turnout [m]. */
const END_TOL = 1.0

/** A derived point this close to one already known is that one [m]. */
const SAME_TOL = 2.0

/**
 * Flattest frog angle that is still a turnout's. The catalogue ends at 1:26.5
 * and nothing on the network is flatter; beyond this the branch is not leaving,
 * it is running on.
 */
const MAX_RATIO = 40

/** Side of the index grid [m]. */
const CELL = 100

const ALL_TYPES = ALL_SWITCH_TYPES

const trackLength = (t) => (t.elements ?? []).reduce((s, e) => s + (e.length ?? 0), 0)

/**
 * Exact offset of a plane point from one element: the perpendicular distance to
 * the element's own geometry, and the station along it.
 *
 * The chord is not good enough for this. A 100 m arc of R = 500 m leaves its
 * chord by 2.5 m in the middle, so a point measured against chords cannot be
 * held to a centimetre — and a centimetre is what is being asked about here.
 */
export function offsetOnElement(el, pt, epsg) {
  const start = { easting: el.startNode[0], northing: el.startNode[1], zone: epsg }
  const p = { easting: pt[0], northing: pt[1], zone: epsg }
  const hit = el.elementType === 'transition' && el.r1 !== undefined
    ? projectOnTransitionUtm(start, p, el.bearing, el.length, el.r1, el.r2 ?? null, el.transitionType)
    : projectOnArcUtm(start, p, el.bearing, asRadius(el.radius))
  const s = Math.min(el.length ?? 0, Math.max(0, hit.along))
  // Beyond either end the foot of the perpendicular is off the element, so what
  // is measured is the distance to the end itself. A transition's projection
  // stops at its ends instead of running past them, so for it an end says
  // nothing about the point lying square to it — it is measured to the end too.
  const atEnd = el.elementType === 'transition' && (s <= 0 || s >= (el.length ?? 0))
  if (!atEnd && hit.along >= 0 && hit.along <= (el.length ?? 0)) return { s, dist: Math.abs(hit.perp) }
  const foot = pointAtStationUtm(el, s, epsg)
  return { s, dist: Math.hypot(foot.easting - pt[0], foot.northing - pt[1]) }
}

/** Exact offset of a plane point from a whole track: { dist, station }. */
export function offsetOnTrack(track, pt) {
  let best = null
  let acc = 0
  for (const el of track.elements ?? []) {
    const { s, dist } = offsetOnElement(el, pt, track.epsg)
    if (!best || dist < best.dist) best = { dist, station: acc + s }
    acc += el.length ?? 0
  }
  return best
}

/** How far an arc's middle leaves its chord [m] — how far its box must grow; a transition by its tighter end. */
export function bulge(el) {
  const rs = [el.radius, el.r1, el.r2].map(asRadius).filter(r => r != null && r !== 0).map(Math.abs)
  return rs.length ? ((el.length ?? 0) ** 2) / (8 * Math.min(...rs)) : 0
}

/** Distance of a point from an element's chord — the cheap test before the exact one. */
function chordDist(el, pt) {
  const [sx, sy] = el.startNode
  const [ex, ey] = el.endNode
  const dx = ex - sx
  const dy = ey - sy
  const len2 = dx * dx + dy * dy
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((pt[0] - sx) * dx + (pt[1] - sy) * dy) / len2)) : 0
  return Math.hypot(pt[0] - (sx + u * dx), pt[1] - (sy + u * dy))
}

/**
 * Every element of every track, filed by a square grid of its own plane, so a
 * point can ask what runs near it without walking the whole database. An
 * element goes into each cell its chord's box touches, grown by how far its
 * curve leaves that chord and by the tolerance — so a point within tolerance of
 * an element always finds it in its own cell.
 */
function trackGrid(tracks) {
  const cells = new Map()
  const lengths = new Map()
  for (const track of tracks) {
    let acc = 0
    lengths.set(track, trackLength(track))
    for (const el of track.elements ?? []) {
      const before = acc
      acc += el.length ?? 0
      if (!el.startNode || !el.endNode) continue
      const pad = bulge(el) + ON_TOL
      const entry = { track, el, before }
      const cx0 = Math.floor((Math.min(el.startNode[0], el.endNode[0]) - pad) / CELL)
      const cx1 = Math.floor((Math.max(el.startNode[0], el.endNode[0]) + pad) / CELL)
      const cy0 = Math.floor((Math.min(el.startNode[1], el.endNode[1]) - pad) / CELL)
      const cy1 = Math.floor((Math.max(el.startNode[1], el.endNode[1]) + pad) / CELL)
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const key = `${track.epsg}/${cx}/${cy}`
          let cell = cells.get(key)
          if (!cell) { cell = []; cells.set(key, cell) }
          cell.push(entry)
        }
      }
    }
  }
  return { cells, lengths }
}

/** What the grid holds in the cell a point falls in. */
const gridAt = (grid, epsg, pt) =>
  grid.cells.get(`${epsg}/${Math.floor(pt[0] / CELL)}/${Math.floor(pt[1] / CELL)}`) ?? []

/**
 * The track a point lies on, other than the ones skipped — the nearest one, and
 * only where the point falls inside it rather than at one of its own ends.
 *
 * A point at another track's end is a joint: two tracks meeting end to end is
 * how one line is delivered in pieces, and nothing parts there.
 */
function throughTrackAt(grid, epsg, pt, skip, tol = ON_TOL) {
  let best = null
  for (const { track, el, before } of gridAt(grid, epsg, pt)) {
    if (skip.has(track)) continue
    if (chordDist(el, pt) > tol + bulge(el)) continue
    const { s, dist } = offsetOnElement(el, pt, epsg)
    if (dist > tol) continue
    const station = before + s
    const total = grid.lengths.get(track) ?? trackLength(track)
    if (station <= END_TOL || station >= total - END_TOL) continue
    if (!best || dist < best.dist) best = { track, el, s, station, dist }
  }
  return best
}

/**
 * Signed radius of an element in the direction it is travelled — null =
 * straight. `s` is the station along the element in its own direction, which
 * only a transition needs: its curvature runs from one end to the other.
 */
function signedRadius(el, forward, s = null) {
  const r = el.elementType === 'transition' && el.r1 !== undefined
    ? (s == null ? (forward ? el.r1 : el.r2) : clothoidRadiusAt(el.r1, el.r2 ?? null, el.length, s))
    : el.radius
  const v = asRadius(r)
  return v == null ? null : (forward ? v : -v)
}

/** Elements shorter than this are a kink the survey states (Verm.ESN type 5), no part of an arc [m]. */
const BARE = 1e-3

/**
 * Signed curvature of a track at `station`, in the direction `dir` (+1 along
 * its stationing, −1 against it) — 0 on a straight, null off its ends.
 */
function curvatureAt(track, station, dir) {
  const els = track.elements
  let acc = 0
  for (let i = 0; i < els.length; i++) {
    const len = els[i].length ?? 0
    if (len <= BARE && i < els.length - 1) continue
    // On a joint the element on the side `dir` runs to.
    if (station < acc + len || (station === acc + len && dir < 0) || i === els.length - 1) {
      if (station < -BARE || station > acc + len + BARE) return null
      const s = Math.min(len, Math.max(0, station - acc))
      const r = signedRadius(els[i], true, s)
      return r == null ? 0 : dir / r
    }
    acc += len
  }
  return null
}

/** How far the curvature a branch adds to its stem may vary along one turnout [relative]. */
const FORM_K_TOL = 0.02

/**
 * The forms a branch may leave its toe with, one per joint of its chain: the
 * curvature it has beyond its stem's — κ_form = κ_branch − κ_stem, at each
 * point of the branch against the stem as far from the toe — and the angle that
 * turns through. In a curve, and in a transition, the stem's curvature changes
 * along the turnout and the branch's with it, so the branch is surveyed as a
 * transition too: only the difference is the form's. The chain runs as long as
 * that difference holds (FORM_K_TOL); a survey cuts the branch where the
 * turnout ends, and a bent turnout's closure curve often runs on, so the first
 * joint may be the turnout's end and the whole chain too long. A kink of no
 * length is passed over. `host` is the stem with the toe's station on it,
 * `runs` whether the branch leaves along its stationing.
 */
function branchForms(track, endpoint, host, runs) {
  const forward = endpoint === 'BEGIN'
  const els = (forward ? track.elements : [...track.elements].reverse()).filter(el => (el.length ?? 0) > BARE)
  const dir = runs ? 1 : -1
  const kRel = (el, s, d) => {
    const r = signedRadius(el, forward, forward ? s : (el.length ?? 0) - s)
    const kStem = curvatureAt(host.track, host.station + dir * d, dir)
    return kStem == null ? null : (r == null ? 0 : 1 / r) - kStem
  }
  const out = []
  let k0 = null
  let length = 0
  let angle = 0
  for (const el of els) {
    const len = el.length ?? 0
    const steps = Math.max(4, Math.ceil(len / 0.5))
    const ks = []
    for (let i = 0; i <= steps; i++) ks.push(kRel(el, (len * i) / steps, length + (len * i) / steps))
    // A joint of the stem at a hair from the branch's own takes its jump at the ends: those are not read.
    const inner = ks.slice(1, -1)
    if (inner.some(k => k == null)) break
    if (k0 == null) k0 = inner[Math.floor(inner.length / 2)]
    if (!k0 || inner.some(k => Math.abs(k - k0) > Math.abs(k0) * FORM_K_TOL)) break
    for (let i = 0; i < steps; i++) angle += ((ks[i] ?? k0) + (ks[i + 1] ?? k0)) / 2 * (len / steps)
    length += len
    out.push({ length, angle })
  }
  return out.map(({ length, angle }) => {
    const a = Math.abs(angle)
    if (!(a > 0) || a >= Math.PI / 2) return null
    return { R: length / a, ratio: 1 / Math.tan(a), side: angle > 0 ? 'right' : 'left' }
  }).filter(Boolean)
}

/**
 * A turnout whose branch is the track running through and whose main track is
 * the one ending there — two surveys lying on each other up to the toe, where
 * the through track leaves on an arc and the other runs on: the form the arc
 * makes against the ending track, the best the catalogue has, or null. Read only
 * where the toe lies on a joint of the through track, as a survey cuts it there.
 */
function branchOnHost(host, track, endpoint) {
  const runs = branchRuns(track, endpoint, host.el)
  const at = stemAt(host, runs)
  const JOINT = 1e-3
  if (!(runs ? at.s <= JOINT : at.s >= (at.el.length ?? 0) - JOINT)) return null
  const els = host.track.elements
  const step = runs ? 1 : -1
  const signedR = signedRadius(at.el, runs)
  if (signedR == null) return null
  const arcs = []
  let length = 0
  for (let i = els.indexOf(at.el); i >= 0 && i < els.length; i += step) {
    const r = signedRadius(els[i], runs)
    if (r == null || Math.abs(r - signedR) / Math.abs(signedR) > 0.01) break
    length += els[i].length ?? 0
    arcs.push({ signedR, length })
  }
  const own = endpoint === 'BEGIN' ? track.elements[0] : track.elements[track.elements.length - 1]
  const stem = signedRadius(own, endpoint === 'BEGIN')
  const fits = arcs.map(arc => formFromGeometry(stem, arc)).map(m => ({ m, type: formInCatalogue(m) })).filter(c => c.type)
  return fits.sort((a, b) => formScore(a.type, a.m) - formScore(b.type, b.m))[0] ?? null
}

/**
 * The element of the stem the branch leaves along, and the station on it: where
 * the toe lies on a joint of the stem, the element on the side the branch runs
 * to — not the one before the joint, whose curvature is no part of the turnout.
 */
function stemAt(host, runs) {
  const els = host.track.elements
  const i = els.indexOf(host.el)
  const JOINT = 1e-3
  if (runs && host.s >= (host.el.length ?? 0) - JOINT && i + 1 < els.length) return { el: els[i + 1], s: 0 }
  if (!runs && host.s <= JOINT && i > 0) return { el: els[i - 1], s: els[i - 1].length ?? 0 }
  return { el: host.el, s: host.s }
}

/**
 * The form two alignments state where they part, or null where they part on
 * nothing.
 *
 * `stemSignedR` is the track the branch leaves, signed in the direction the
 * branch runs away from the toe; `arc` is what the branch does from there. The
 * form is the difference of the two curvatures, and the frog angle is what that
 * difference turns through over the arc — which for an unbent switch is simply
 * the branch's own radius and its own angle.
 */
export function formFromGeometry(stemSignedR, arc) {
  if (!arc) return null
  const kForm = 1 / arc.signedR - (stemSignedR ? 1 / stemSignedR : 0)
  if (!Number.isFinite(kForm) || kForm === 0) return null
  const angle = arc.length * Math.abs(kForm)
  if (!(angle > 0) || angle >= Math.PI / 2) return null
  return { R: Math.abs(1 / kForm), ratio: 1 / Math.tan(angle), side: kForm > 0 ? 'right' : 'left' }
}

/** How far a measured radius and frog angle may sit from a catalogue form. */
const R_TOL = 0.05
const N_TOL = 0.10

/**
 * How far a switch's radius and end slope may sit from its form before the
 * report names it [relative]: a turnout is built to its form, and its routes in
 * a survey are that form to the millimetre — more is a form the file states
 * other than the catalogue's, or a route surveyed off it.
 */
const FORM_CHECK_TOL = 0.01

/** What a switch's routes measure against its form, or null where they are the form (FORM_CHECK_TOL). */
function formDeviation(type, measured) {
  if (!type || !measured) return null
  const dR = type.R ? Math.abs(type.R - measured.R) / type.R : 0
  const dn = Math.abs(type.ratio - measured.ratio) / type.ratio
  if (dR <= FORM_CHECK_TOL && dn <= FORM_CHECK_TOL) return null
  return `gemessen ${measuredText(measured)} – Radius ${(dR * 100).toFixed(1)} %, Endneigung ${(dn * 100).toFixed(1)} % neben der Form`
}

/** The catalogue form a measured one is, or null where the catalogue has none. */
/** How far a measured form sits from a catalogue form: the relative misses of radius and frog angle together. */
const formScore = (type, measured) => Math.abs(type.R - measured.R) / type.R + Math.abs(type.ratio - measured.ratio) / type.ratio

export function formInCatalogue(measured) {
  if (!measured) return null
  let best = null
  for (const type of ALL_TYPES) {
    const dR = Math.abs(type.R - measured.R) / type.R
    const dn = Math.abs(type.ratio - measured.ratio) / type.ratio
    if (dR > R_TOL || dn > N_TOL) continue
    if (!best || dR + dn < best.score) best = { type, score: dR + dn }
  }
  return best?.type ?? null
}

/** The points already known, filed by cell so a lookup is not a scan. */
function pointIndex(points) {
  const cells = new Map()
  for (const p of points) {
    const key = `${p.epsg}/${Math.floor(p.point[0] / CELL)}/${Math.floor(p.point[1] / CELL)}`
    let cell = cells.get(key)
    if (!cell) { cell = []; cells.set(key, cell) }
    cell.push(p.point)
  }
  return {
    add(epsg, pt) {
      const key = `${epsg}/${Math.floor(pt[0] / CELL)}/${Math.floor(pt[1] / CELL)}`
      let cell = cells.get(key)
      if (!cell) { cell = []; cells.set(key, cell) }
      cell.push(pt)
    },
    // SAME_TOL is far below a cell, so the nine around the point are all of it.
    has(epsg, pt, tol) {
      const cx = Math.floor(pt[0] / CELL)
      const cy = Math.floor(pt[1] / CELL)
      for (let x = cx - 1; x <= cx + 1; x++) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          for (const q of cells.get(`${epsg}/${x}/${y}`) ?? []) {
            if (Math.hypot(q[0] - pt[0], q[1] - pt[1]) <= tol) return true
          }
        }
      }
      return false
    },
  }
}

/** Does the branch run with the host's own direction, or against it? */
function branchRuns(track, endpoint, hostEl) {
  const els = track.elements
  const el = endpoint === 'BEGIN' ? els[0] : els[els.length - 1]
  const b = endpoint === 'BEGIN'
    ? el.bearing
    : ((el.endBearing ?? el.bearing) + 180) % 360
  return Math.abs(((b - hostEl.bearing + 540) % 360) - 180) <= 90
}

/** `R ≈ 245 m, 1:8.3` — what the alignment says the form is. */
const measuredText = (m) => `R ≈ ${m.R.toFixed(0)} m, 1:${m.ratio.toFixed(1)}`

/**
 * Every turnout the alignment states and Satzart 31 does not.
 *
 * `stated` are the points the file already puts a Bauteil on, as
 * `{ epsg, point }` — a track ending at one of them is that switch, not a new
 * one, whether or not it could be placed.
 *
 * Returns { units, errors, running }: units in the shape `placeMdbSwitches`
 * consumes, each carrying the form its geometry gave it; one error line per
 * place where a track parts from another and the form could not be named —
 * which is the list of what the Weichenkatalog is still missing — and
 * `running`, the ends that lie on another track without parting from it.
 * `inventory` names where a file states its switches, for the report: none
 * where it states none at all (Verm.ESN), and every switch is the geometry's.
 */
export function deriveMdbTurnouts(tracks, stated = [], { tol = ON_TOL, inventory = 'Satzart 31' } = {}) {
  const missing = inventory ? `Weiche fehlt in ${inventory}` : 'Weiche aus der Geometrie'
  const grid = trackGrid(tracks)
  const seen = pointIndex(stated)
  const units = []
  const errors = []
  let running = 0

  for (const track of tracks) {
    const els = track.elements ?? []
    if (!els.length) continue
    for (const endpoint of ['BEGIN', 'END']) {
      const node = endpoint === 'BEGIN' ? els[0].startNode : els[els.length - 1].endNode
      if (!node) continue
      const host = throughTrackAt(grid, track.epsg, node, new Set([track]), tol)
      if (!host) continue
      if (seen.has(track.epsg, node, SAME_TOL)) continue

      const runs = branchRuns(track, endpoint, host.el)
      // Of the lengths the branch's chain may end at, the one that names a form; else the whole chain, to say what it measures.
      const forms = branchForms(track, endpoint, host, runs)
      const fits = forms.map(m => ({ m, type: formInCatalogue(m) })).filter(c => c.type)
      const measured = fits.sort((a, b) => formScore(a.type, a.m) - formScore(b.type, b.m))[0]?.m ?? forms.at(-1) ?? null
      // No angle between the two: one track running into the middle of another
      // is a chain cut elsewhere or the same stretch surveyed twice, not a
      // turnout. Nothing is placed and nothing is claimed.
      if (!measured || measured.ratio > MAX_RATIO) {
        // Or the other way round: the track running through is the branch, the one ending here its main track.
        const swapped = branchOnHost(host, track, endpoint)
        if (!swapped) { running++; continue }
        seen.add(track.epsg, node)
        const at = `${track.name ?? '?'} (${endpoint === 'BEGIN' ? 'Anfang' : 'Ende'}) an ${host.track.name ?? '?'} bei ${host.station.toFixed(0)} m`
        const off = formDeviation(swapped.type, swapped.m)
        if (off) errors.push(`${at}: ${swapped.type.label} gesetzt, ${off}.`)
        units.push({
          pad: null, bst: null, name: null, number: null,
          kind: 'switch', label: swapped.type.label,
          radius: swapped.type.R, slope: swapped.type.ratio, rail: null,
          type: swapped.type, derived: true, where: at,
          point: node, epsg: track.epsg, offset: host.dist,
          pads: [], padBySuffix: {}, flagged: false,
          // The through track carries the branch, the ending one is the main track.
          branchThrough: true, mainTrackId: track.id,
        })
        continue
      }

      seen.add(track.epsg, node)
      const where = `${track.name ?? '?'} (${endpoint === 'BEGIN' ? 'Anfang' : 'Ende'}) `
        + `auf ${host.track.name ?? '?'} bei ${host.station.toFixed(0)} m`
      const type = formInCatalogue(measured)
      if (!type) {
        errors.push(`${where}: ${missing}, ${measuredText(measured)} `
          + '– diese Form steht nicht im Weichenkatalog. Nicht gesetzt.')
        continue
      }
      const off = formDeviation(type, measured)
      if (off) errors.push(`${where}: ${type.label} gesetzt, ${off}.`)
      if (trackLength(track) < switchBranchLength(type)) {
        errors.push(`${where}: ${missing}, ${type.label} – das Zweiggleis ist `
          + `mit ${trackLength(track).toFixed(1)} m kürzer als die Weichenform. Nicht gesetzt.`)
        continue
      }
      units.push({
        pad: null, bst: null, name: null, number: null,
        kind: 'switch', label: type.label,
        radius: type.R, slope: type.ratio, rail: null,
        type, derived: true, where,
        point: node, epsg: track.epsg, offset: host.dist,
        pads: [], padBySuffix: {}, flagged: false,
      })
    }
  }
  if (running) {
    errors.push(`${running} Gleisenden liegen mitten auf einem anderen Gleis, zweigen dort aber `
      + 'nicht ab – kein Weichenanfang, sondern eine anderswo getrennte Kette oder dieselbe '
      + 'Strecke zweimal vermessen.')
  }
  return { units, errors, running }
}
