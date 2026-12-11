import {
  kmForTrackPoint, pointAtStation, portEnd, portTrack, reverseTrack, tangentLength, trackLength, turnoutLinePort, isLinkSwitch,
} from '@rail-across/core/track'
import { lagesystemForEpsg } from './mdbImport'
import { fileCants } from './fileCants'

/**
 * The DB ASCII interface of the Gleisnetzdaten (GND) as a text file — the
 * Übergabedatei GND-Edit imports (Import/Export → Import, „DOS_Zeichensatz“
 * not ticked) — and read back into the payload the MDB import consumes.
 *
 * The records are those ProVI's DBGNDOUT writes for format version 6
 * („AGON“, specification „Bearbeiten und Prüfen von Gleisnetzdaten“ of DB Netz,
 * 08.07.2020): fixed columns, one record a line, the Satzart in the first two.
 * Their layout is the one its printf patterns state (PVI_KONVERT) — of its two
 * sets the one of standard precision (stations to the millimetre, coordinates
 * and heights to 10 µm, the bearing to 10⁻⁶ gon), which a file ProVI 7.6 wrote
 * for GND-Edit shows (2026-12-03); the finer set belongs to another header
 * (`0099AGON`) and GND-Edit does not read it under `00 6AGON`. The fields are
 * named as the tables of GND-Edit's master database (GndEditMasterDB_V6) name
 * them — `RECORDS` below. Every record ends in the same five fields: date
 * (`TT.MM.JJ`), Bearbeiter, Auftrag, Programm, Text. The file begins with the
 * header `00 6AGON` and forty blanks.
 *
 * What goes out of a project:
 *
 * - **11 Punkte, 12 Lage, 13 Höhe.** Every point a record of 11 per track it
 *   belongs to — Punktart BHPG for the alignment's main points, GRAD for the
 *   gradient's, BHPS for the kilometrage line's —, its coordinates in the
 *   track's Lagesystem (12), its height in the gradient's Höhensystem (13).
 *   A point address is line (4), Nummernbezirk (2) and number (5); each track
 *   numbers its own points, so two tracks meeting at a joint do not share one.
 * - **21 Lageelemente** with their types (0 straight, 1 arc, 2 clothoid, 4
 *   Bloss, 5 straight with a kink at its end, `200 + deflection` gon), length,
 *   the radii at both ends signed as the model signs them (right positive),
 *   PAR4 2 as ProVI writes it (1 on a line track's regular side) and the
 *   bearing at the start in gon.
 * - **22 Höhenelemente**: the slopes (type 0) and the roundings (type 1)
 *   between the tangent points, gradients in ‰; the rounding's length is
 *   `Rv · Δi / 1000`, as the import reads its radius back.
 * - **23 Überhöhung** per element of 21: constant (0), a straight ramp (2) or
 *   Bloss's (4), cant in metres relative to the curve.
 * - **24 Kilometrierung**: a kilometrage line the project keeps in design
 *   elements, run by run, the kilometrage packed at both ends of every element
 *   and the jump between two runs as type 6.
 * - **31 Knoten**: every turnout (1), crossing and slip (4) and free track end
 *   (2) as a node with its neighbours along the tracks.
 *
 * Stationing (11): a line track whose kilometrage line the project keeps is
 * stationed in kilometrage, packed (`10⁸ + hectometre · 10⁴ + metres`); any
 * other track in metres along it from its begin.
 *
 * Not written: 14 (geocentric coordinates), 25 (equations), 32/33 (Gleise and
 * Gleisabschnitte) and 41 (Strecken) — DBGNDOUT writes no topology either, and
 * of 32/33/41 there is no layout to go by.
 */

/** The fields of every record type, in order: [name, kind, width, decimals]. kind: n number, i integer, s right-aligned text, l left-aligned text. */
const TAIL = [['DATUM', 's', 8], ['BEARB', 'l', 8], ['AUFTR', 'l', 8], ['PROG', 'l', 8], ['TEXT', 'l', 20]]
const PLAN = [['PLN', 'i', 3], ['PLSTAT', 's', 1], ['PLMP', 'i', 3], ['PLMPEXP', 'i', 2]]
export const RECORDS = {
  11: [['PAD', 's', 11], ['PART', 'l', 4], ['VERMART', 'i', 3], ['STABIL', 'i', 1], ['STATION', 'n', 13, 3], ...TAIL, ['STRECKE', 's', 4], ['STRRIKZ', 'i', 1]],
  12: [['PAD', 's', 11], ['LSTAT', 's', 1], ['LSYS', 's', 3], ['LFREMD', 'l', 14], ['Y', 'n', 14, 5], ['X', 'n', 14, 5], ['MP', 'i', 3], ['MPEXP', 'i', 2], ...TAIL],
  13: [['PAD', 's', 11], ['HSTAT', 's', 1], ['HSYS', 's', 3], ['HFREMD', 'l', 14], ['H', 'n', 14, 5], ['MH', 'i', 3], ['MHEXP', 'i', 2], ...TAIL],
  21: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 12, 5], ['PAR2', 'n', 12, 5], ['PAR3', 'n', 12, 5], ['PAR4', 'n', 12, 5], ['ARIWI', 'n', 10, 6], ...TAIL, ...PLAN],
  22: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 12, 5], ['PAR2', 'n', 12, 5], ['PAR3', 'n', 12, 5], ['PAR4', 's', 12], ...TAIL],
  23: [['PAD1', 's', 11], ['PAD2', 's', 11], ['TYP', 'i', 2], ['PAR1', 'n', 12, 5], ['PAR2', 'n', 7, 4], ['PAR3', 'n', 7, 4], ['PAR4', 's', 12], ...TAIL],
  24: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 12, 5], ['PAR2', 'n', 12, 5], ['PAR3', 'n', 12, 5], ['PAR4', 'n', 12, 5], ['ARIWI', 'n', 10, 6], ['AKM', 'n', 13, 3], ['EKM', 'n', 13, 3], ...TAIL, ...PLAN],
  25: [['PAD1', 's', 11], ['PAD2', 's', 11], ['LSYS', 's', 3], ['HSYS', 's', 3], ['TYP', 'i', 2], ['STRECKE', 's', 4], ...TAIL],
  31: [['KNOTEN', 's', 15], ['TYP', 'i', 2], ['PAD', 's', 11], ['KN0', 's', 15], ['KN1', 's', 15], ['KN2', 's', 15], ['KN3', 's', 15], ['KNBE', 's', 40], ['KNFREMD', 's', 20], ...TAIL],
}

/**
 * The columns of ProVI's finer printf set (stations %16.6f, coordinates
 * %15.6f, element parameters %13.6f/%17.10f, the bearing %14.10f), which
 * belongs to the header `0099AGON`. Not written — GND-Edit reads only the
 * standard set —, but read, so a file of either header comes in.
 */
const FINE = {
  ...RECORDS,
  11: [['PAD', 's', 11], ['PART', 'l', 4], ['VERMART', 'i', 3], ['STABIL', 'i', 1], ['STATION', 'n', 16, 6], ...TAIL, ['STRECKE', 's', 4], ['STRRIKZ', 'i', 1]],
  12: [['PAD', 's', 11], ['LSTAT', 's', 1], ['LSYS', 's', 3], ['LFREMD', 'l', 14], ['Y', 'n', 15, 6], ['X', 'n', 15, 6], ['MP', 'i', 3], ['MPEXP', 'i', 2], ...TAIL],
  13: [['PAD', 's', 11], ['HSTAT', 's', 1], ['HSYS', 's', 3], ['HFREMD', 'l', 14], ['H', 'n', 15, 6], ['MH', 'i', 3], ['MHEXP', 'i', 2], ...TAIL],
  21: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 13, 6], ['PAR2', 'n', 17, 10], ['PAR3', 'n', 13, 6], ['PAR4', 'n', 12, 5], ['ARIWI', 'n', 14, 10], ...TAIL, ...PLAN],
  22: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 13, 6], ['PAR2', 'n', 15, 8], ['PAR3', 'n', 15, 8], ['PAR4', 's', 12], ...TAIL],
  23: [['PAD1', 's', 11], ['PAD2', 's', 11], ['TYP', 'i', 2], ['PAR1', 'n', 13, 6], ['PAR2', 'n', 8, 5], ['PAR3', 'n', 8, 5], ['PAR4', 's', 12], ...TAIL],
  24: [['PAD1', 's', 11], ['PAD2', 's', 11], ['SYS', 's', 3], ['TYP', 'i', 2], ['PAR1', 'n', 13, 6], ['PAR2', 'n', 17, 10], ['PAR3', 'n', 13, 6], ['PAR4', 'n', 12, 5], ['ARIWI', 'n', 14, 10], ['AKM', 'n', 16, 6], ['EKM', 'n', 16, 6], ...TAIL, ...PLAN],
}

/** The header of a file of format version 6. */
export const HEADER = `00 6AGON ${' '.repeat(40)}`

const GON = 400 / 360
const EPS = 1e-9

/** A number as C's `%w.pf` writes it — never `-0`. */
function fixed(v, w, p) {
  const x = Number(v)
  const s = Number.isFinite(x) ? (Math.abs(x) < 0.5 * 10 ** -p ? 0 : x).toFixed(p) : (0).toFixed(p)
  return s.padStart(w)
}

/** One record as its line: the Satzart and its fields, each in its columns. Text longer than its field is cut. `fine`: the columns of `0099AGON`. */
export function recordLine(sa, values, { fine = false } = {}) {
  let out = String(sa).padStart(2)
  for (const [name, kind, w, p] of (fine ? FINE : RECORDS)[sa]) {
    const v = values[name]
    if (kind === 'n') out += fixed(v, w, p)
    else if (kind === 'i') out += String(Math.round(Number(v) || 0)).padStart(w)
    else {
      const text = String(v ?? '').slice(0, w)
      out += kind === 'l' ? text.padEnd(w) : text.padStart(w)
    }
  }
  return out
}

/**
 * A record line read back into its fields: numbers as numbers (null where
 * blank), text trimmed but the node key. `fine` reads the columns of the
 * header `0099AGON`.
 */
export function readRecord(line, { fine = false } = {}) {
  const sa = Number(line.slice(0, 2))
  const fields = (fine ? FINE : RECORDS)[sa]
  if (!fields) return null
  const out = { sa }
  let at = 2
  for (const [name, kind, w] of fields) {
    const raw = line.slice(at, at + w)
    at += w
    if (kind === 'n' || kind === 'i') {
      const t = raw.trim()
      out[name] = t === '' ? null : Number(t)
    } else out[name] = name === 'KNOTEN' ? raw : raw.trim()   // a node key keeps its columns (splitNodes)
  }
  return out
}

/** The date field: `TT.MM.JJ`. */
export const gndDate = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear() % 100).padStart(2, '0')}`

/** A kilometrage [m] packed as the interface writes it: `10⁸ + hectometre · 10⁴ + metres`, a negative one below 10⁸. */
export function packKm(m) {
  const a = Math.abs(m)
  const hecto = Math.floor(a / 100 + EPS)
  const packed = hecto * 10000 + (a - hecto * 100)
  return m < 0 ? 1e8 - packed : 1e8 + packed
}

/** Höhensystem key of a vertical datum (the first letter, then `00`), null for one the interface has no key for. */
const HSYS = { 7837: 'P00', 5783: 'R00', 7699: 'V00', 5784: 'S00', 5785: 'T00' }
const hoehensystemFor = (epsg) => HSYS[Number(epsg)] ?? null

/**
 * Line and Richtungskennzeichen of a track (11 `PSTRECKE`/`PSTRRIKZ`): a line
 * track its line number and 1 (regular side) or 2 (opposite), a station track
 * its track number and 4, anything else its line number and 5 — the reverse
 * of trackTypeFields.
 */
export function lineOf(track) {
  const line = String(track.lineNumber ?? '').trim()
  if (track.trackType === 'station') return { strecke: String(track.trackNumber ?? '0'), rikz: 4 }
  if (track.side === 'regular') return { strecke: line, rikz: 1 }
  if (track.side === 'opposite') return { strecke: line, rikz: 2 }
  return { strecke: line, rikz: 5 }
}

/** The characters of the Windows code page 1252 beyond Latin-1, by their byte. */
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x201e: 0x84, 0x2026: 0x85, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2013: 0x96, 0x2014: 0x97 }
const writable = (c) => (c >= 0x20 && c < 0x7f) || (c >= 0xa0 && c <= 0xff) || CP1252[c] != null

/** A text of at most `n` characters with what the Windows code page cannot write replaced. */
const cut = (s, n) => [...String(s ?? '')].map(ch => (writable(ch.charCodeAt(0)) ? ch : '?')).join('').slice(0, n)

/** Bearing [°] as gon in [0, 400). */
const gon = (deg) => ((((Number(deg) || 0) * GON) % 400) + 400) % 400

/** The deflection [gon] at the end of a straight that leaves in another direction, 0 where it does not. */
function kinkGon(el) {
  if (el.endBearing == null || el.endBearing === el.bearing) return 0
  return ((((el.endBearing - el.bearing) + 540) % 360) - 180) * GON
}

/**
 * The interface's element of a model element: type and parameters (21/24),
 * or a note where it has none of the model's forms.
 */
function elementRecord(el) {
  const length = el.length ?? 0
  if (el.elementType === 'transition') {
    return { TYP: el.transitionType === 'bloss' ? 4 : 2, PAR1: length, PAR2: el.r1 ?? 0, PAR3: el.r2 ?? 0 }
  }
  if (el.radius) return { TYP: 1, PAR1: length, PAR2: el.radius, PAR3: el.radius }
  const kink = kinkGon(el)
  return kink ? { TYP: 5, PAR1: length, PAR2: 200 + kink, PAR3: 0 } : { TYP: 0, PAR1: length, PAR2: 0, PAR3: 0 }
}

/** Cant type and values (23) of one element: its ends relative to the curve [mm], a Bloss transition's ramp as Bloss's. */
function cantRecord(el, ends) {
  const { start = 0, end = 0 } = ends ?? {}
  const typ = Math.abs(start - end) < 0.001 ? 0 : el.elementType === 'transition' && el.transitionType === 'bloss' ? 4 : 2
  return { TYP: typ, PAR1: el.length ?? 0, PAR2: start / 1000, PAR3: end / 1000 }
}

/**
 * The tangent points of a gradient (`track.heights`, the tangent polygon with
 * the radii of its roundings): every point where a slope meets a rounding or
 * another slope, with its station and height, and the elements between them —
 * `{ points: [{ station, z }], elements: [{ typ, length, i1, i2 }] }`, gradients in ‰.
 */
export function gradientElements(heights) {
  const hs = heights ?? []
  if (hs.length < 2) return null
  const grade = (i) => (hs[i + 1].z - hs[i].z) / (hs[i + 1].station - hs[i].station)
  const points = [{ station: hs[0].station, z: hs[0].z }]
  const elements = []
  const slopeTo = (p, g) => {
    const last = points[points.length - 1]
    if (p.station - last.station > 1e-6) {
      elements.push({ typ: 0, length: p.station - last.station, i1: g * 1000, i2: g * 1000 })
      points.push(p)
    }
  }
  for (let i = 1; i < hs.length - 1; i++) {
    const t = Number(tangentLength(hs, i)) || 0
    const g0 = grade(i - 1), g1 = grade(i)
    if (t > 1e-6 && Math.abs(g1 - g0) > 1e-9) {
      slopeTo({ station: hs[i].station - t, z: hs[i].z - g0 * t }, g0)
      elements.push({ typ: 1, length: 2 * t, i1: g0 * 1000, i2: g1 * 1000 })
      points.push({ station: hs[i].station + t, z: hs[i].z + g1 * t })
    } else slopeTo({ station: hs[i].station, z: hs[i].z }, g0)
  }
  const n = hs.length - 1
  slopeTo({ station: hs[n].station, z: hs[n].z }, grade(n - 1))
  return { points, elements }
}

/**
 * The project as the text of a GND ASCII file: `{ text, counts, notes }`,
 * `text` with CR LF line ends, ready to be encoded in the Windows code page
 * (encodeWindows1252).
 *
 * `opts`: `tracks`, `switches`, `kmLines` of the project; `auftrag` and
 * `bearbeiter` (8 characters each — both are required by GND-Edit; `????`
 * where blank, as ProVI writes it); `bezirk`, the Nummernbezirk of the point
 * addresses (2 characters, `AA`); `strecke`, the line number of points whose
 * track has none (4 digits, `0000`); `bst`, the Betriebsstelle of the nodes
 * (up to 8 characters); `date`.
 */
export function exportGndAscii({ tracks = [], switches = [], kmLines = [] } = {}, opts = {}) {
  const tail = {
    DATUM: gndDate(opts.date ?? new Date()),
    BEARB: cut(String(opts.bearbeiter ?? '').trim() || '????', 8),
    AUFTR: cut(String(opts.auftrag ?? '').trim() || '????', 8),
    PROG: 'RailAcr',
  }
  const bezirk = cut(String(opts.bezirk ?? 'AA').trim() || 'AA', 2).padEnd(2)
  const fallbackLine = String(opts.strecke ?? '0000').trim().slice(0, 4).padStart(4, '0')
  const bst = cut(String(opts.bst ?? fallbackLine).trim(), 8)
  const lines = { 11: [], 12: [], 13: [], 21: [], 22: [], 23: [], 24: [], 31: [] }
  const notes = []
  const counters = new Map()
  const push = (sa, values) => lines[sa].push(recordLine(sa, { ...tail, ...values }))
  const prefixOf = (strecke) => (/^\d{1,4}$/.test(strecke) ? strecke.padStart(4, '0') : fallbackLine) + bezirk
  const newPad = (prefix) => {
    const n = (counters.get(prefix) ?? 0) + 1
    counters.set(prefix, n)
    if (n > 99999) throw new Error(`gnd_points_full:${prefix}`)
    return prefix + String(n).padStart(5)
  }

  // ── Tracks: 11, 12, 21, 23 — and 13, 22 where they have a gradient ──
  // A run of tracks that carry on each other on one line is one chain of the
  // interface: its points shared at the joints, stationed on along it.
  const trackEnds = new Map()   // `${trackId}:${BEGIN|END}` → PAD
  const boundaries = new Map()  // trackId → the PADs between its elements, from its BEGIN
  const designKm = kmLines.filter(l => l.epsg && Array.isArray(l.runs) && l.runs.some(r => Array.isArray(r?.elements)))
  for (const run of trackRuns(tracks, switches)) {
    let offset = 0
    let joint = null   // the PAD the run reached the next track at
    for (const { track: own, reversed } of run) {
      const track = reversed ? reverseTrack(own) : own
      const els = (track.elements ?? []).filter(el => (el.length ?? 0) > 0)
      const sys = lagesystemForEpsg(track.epsg)
      if (!els.length) { joint = null; continue }
      if (!sys) { notes.push({ key: 'gnd_no_lagesystem', name: track.name ?? track.id, epsg: track.epsg }); joint = null; continue }
      const { strecke, rikz } = lineOf(track)
      const prefix = prefixOf(strecke)
      const text = cut(track.name ?? '', 20)
      const length = trackLength(track)
      // Kilometrage where the project keeps the track's line and both ends lie on it, else metres along the run.
      const kmAt = (point) => {
        if (track.trackType !== 'line' || !kmLines.length) return null
        const hit = kmForTrackPoint(kmLines, track, point)
        return hit && Number.isFinite(hit.km) ? hit.km : null
      }
      const first = els[0].startNode, last = els[els.length - 1].endNode
      const kmLine = kmAt(first) != null && kmAt(last) != null
      const stationAt = (s, point) => (kmLine ? packKm(kmAt(point) ?? 0) : offset + s)
      const point = (part, s, e, n) => {
        const padN = newPad(prefix)
        push(11, { PAD: padN, PART: part, VERMART: 0, STABIL: 1, STATION: stationAt(s, [e, n]), TEXT: text, STRECKE: strecke.slice(0, 4), STRRIKZ: rikz })
        push(12, { PAD: padN, LSTAT: 'R', LSYS: sys, Y: e, X: n, MP: 3, MPEXP: -3, TEXT: text })
        return padN
      }
      let s = 0
      const cants = fileCants(els)
      let pad = joint ?? point('BHPG', 0, first[0], first[1])
      trackEnds.set(`${own.id}:${reversed ? 'END' : 'BEGIN'}`, pad)
      const between = [pad]
      els.forEach((el, i) => {
        s += el.length
        const next = point('BHPG', s, el.endNode[0], el.endNode[1])
        push(21, { PAD1: pad, PAD2: next, SYS: sys, ...elementRecord(el), PAR4: rikz === 1 ? 1 : 2, ARIWI: gon(el.bearing), TEXT: text, PLN: 0, PLSTAT: '', PLMP: 0, PLMPEXP: 0 })
        push(23, { PAD1: pad, PAD2: next, ...cantRecord(el, cants[i]), TEXT: text })
        pad = next
        between.push(pad)
      })
      trackEnds.set(`${own.id}:${reversed ? 'BEGIN' : 'END'}`, pad)
      boundaries.set(own.id, reversed ? between.reverse() : between)
      joint = pad
      const gradient = gradientElements(track.heights)
      offset += length
      if (!gradient) continue
      const hsys = hoehensystemFor(track.heightEpsg)
      if (!hsys) { notes.push({ key: 'gnd_no_hoehensystem', name: track.name ?? track.id, epsg: track.heightEpsg }); continue }
      const at0 = offset - length
      const pads = gradient.points.map(p => {
        const at = pointAtStation(track, Math.min(Math.max(p.station, 0), length))?.utm
        const e = at?.easting ?? first[0], n = at?.northing ?? first[1]
        const padN = newPad(prefix)
        push(11, { PAD: padN, PART: 'GRAD', VERMART: 0, STABIL: 1, STATION: kmLine ? packKm(kmAt([e, n]) ?? 0) : at0 + p.station, TEXT: text, STRECKE: strecke.slice(0, 4), STRRIKZ: rikz })
        push(12, { PAD: padN, LSTAT: 'R', LSYS: sys, Y: e, X: n, MP: 3, MPEXP: -3, TEXT: text })
        push(13, { PAD: padN, HSTAT: '', HSYS: hsys, H: p.z, MH: 3, MHEXP: -3, TEXT: text })
        return padN
      })
      gradient.elements.forEach((el, i) => push(22, {
        PAD1: pads[i], PAD2: pads[i + 1], SYS: hsys, TYP: el.typ, PAR1: el.length, PAR2: el.i1, PAR3: el.i2, PAR4: '', TEXT: text,
      }))
    }
  }

  // ── Kilometrage lines kept in design elements: 11, 12, 24 ──
  for (const km of designKm) {
    const sys = lagesystemForEpsg(km.epsg)
    if (!sys) { notes.push({ key: 'gnd_no_lagesystem', name: km.lineNumber, epsg: km.epsg }); continue }
    const strecke = String(km.lineNumber ?? '').trim()
    const prefix = prefixOf(strecke)
    const text = cut(`Km-Linie ${strecke}`, 20)
    const point = (kmValue, [e, n]) => {
      const padN = newPad(prefix)
      push(11, { PAD: padN, PART: 'BHPS', VERMART: 0, STABIL: 1, STATION: packKm(kmValue), TEXT: text, STRECKE: strecke.slice(0, 4), STRRIKZ: 3 })
      push(12, { PAD: padN, LSTAT: 'R', LSYS: sys, Y: e, X: n, MP: 3, MPEXP: -3, TEXT: text })
      return padN
    }
    let prev = null   // { pad, km } at the end of the run before
    for (const run of km.runs) {
      const els = (run.elements ?? []).filter(el => (el.length ?? 0) > 0)
      if (!els.length) continue
      const dir = run.counting === 'down' ? -1 : 1
      let at = Number(run.kmStart) || 0
      let pad = point(at, els[0].startNode)
      if (prev) {
        // The jump between two runs: no geometry, its length the jump.
        push(24, { PAD1: prev.pad, PAD2: pad, SYS: sys, TYP: 6, PAR1: at - prev.km, PAR2: 0, PAR3: 0, PAR4: 0, ARIWI: gon(els[0].bearing), AKM: packKm(prev.km), EKM: packKm(at), TEXT: text, PLN: 0, PLSTAT: '', PLMP: 0, PLMPEXP: 0 })
      }
      for (const el of els) {
        const to = at + dir * el.length
        const next = point(to, el.endNode)
        push(24, { PAD1: pad, PAD2: next, SYS: sys, ...elementRecord(el), PAR4: 0, ARIWI: gon(el.bearing), AKM: packKm(at), EKM: packKm(to), TEXT: text, PLN: 0, PLSTAT: '', PLMP: 0, PLMPEXP: 0 })
        pad = next
        at = to
      }
      prev = { pad, km: at }
    }
  }
  const skippedKm = kmLines.length - designKm.length
  if (skippedKm > 0) notes.push({ key: 'gnd_km_without_design', count: skippedKm })

  // ── Nodes: 31 ──
  const nodes = gndNodes(tracks, switches, trackEnds, bst, boundaries)
  for (const node of nodes) {
    push(31, { KNOTEN: node.knoten, TYP: node.typ, PAD: node.pad, KN0: node.nb[0], KN1: node.nb[1], KN2: node.nb[2], KN3: node.nb[3], KNBE: cut(node.form, 40), KNFREMD: '', TEXT: cut(node.text, 20) })
  }

  const order = [11, 12, 13, 21, 22, 23, 24, 31]
  const text = [HEADER, ...order.flatMap(sa => lines[sa])].join('\r\n') + '\r\n'
  return { text, counts: Object.fromEntries(order.map(sa => [sa, lines[sa].length])), notes }
}

/**
 * The tracks as runs of the interface: tracks one after the other where one
 * carries on the other on the same line — through a joint (a link), through a
 * turnout from its toe onto its main route, straight on through a crossing or
 * slip (A–C, B–D) —, each `{ track, reversed }` in the run's direction. A
 * turnout's branch begins a run of its own, and so does a main route of
 * another line or track number than the toe's: the interface files every
 * element under one line here (no Satzart 33).
 */
function trackRuns(tracks, switches) {
  const byId = new Map(tracks.map(t => [t.id, t]))
  const at = new Map()   // `${trackId}:${end}` → { sw, port }
  for (const sw of switches) {
    for (const port of Object.keys(sw.ports ?? {})) {
      const id = portTrack(sw, port), end = portEnd(sw, port)
      if (id && end) at.set(`${id}:${end}`, { sw, port })
    }
  }
  const same = (a, b) => {
    const la = lineOf(a), lb = lineOf(b)
    return la.strecke === lb.strecke && la.rikz === lb.rikz && Number(a.epsg) === Number(b.epsg)
  }
  // Where the run goes on from a track's end: the track and the end it is entered at.
  const onFrom = (id, end) => {
    const h = at.get(`${id}:${end}`)
    if (!h) return null
    let port = null
    if (isLinkSwitch(h.sw)) port = Object.keys(h.sw.ports ?? {}).find(p => p !== h.port)
    else if (['crossing', 'single_slip', 'double_slip'].includes(h.sw.kind)) port = { A: 'C', C: 'A', B: 'D', D: 'B' }[h.port] ?? null
    else {
      const line = turnoutLinePort(h.sw)
      port = h.port === 'A' ? line : h.port === line ? 'A' : null
    }
    const next = port && byId.get(portTrack(h.sw, port))
    const nextEnd = port && portEnd(h.sw, port)
    return next && nextEnd && next.id !== id && same(byId.get(id), next) ? { track: next, end: nextEnd } : null
  }
  const other = (end) => (end === 'BEGIN' ? 'END' : 'BEGIN')
  const done = new Set()
  const runs = []
  for (const t of tracks) {
    if (done.has(t.id)) continue
    // Back to where the run begins (or once round a loop).
    let head = { track: t, end: 'BEGIN' }
    for (let guard = 0; guard < tracks.length; guard++) {
      const prev = onFrom(head.track.id, head.end)
      if (!prev || prev.track.id === t.id || done.has(prev.track.id)) break
      head = { track: prev.track, end: other(prev.end) }
    }
    const run = []
    let cur = head
    while (cur && !done.has(cur.track.id)) {
      done.add(cur.track.id)
      run.push({ track: cur.track, reversed: cur.end === 'END' })
      cur = onFrom(cur.track.id, other(cur.end))
    }
    runs.push(run)
  }
  return runs
}

/** The Bauform's prefix of a switch, as parseSwitchForm reads it back. */
const PREFIX = { plain: 'EW', abw: 'ABW', ibw: 'IBW', sym: 'SYM ABW' }
const KIND_PREFIX = { crossing: 'KR', single_slip: 'EKW', double_slip: 'DKW' }
const KNOWN_PREFIX = new Set(['EW', 'ABW', 'IBW', 'SYM', 'DW', 'KR', 'BKR', 'EKW', 'EBKW', 'EABKW', 'DKW', 'DBKW'])

/**
 * The Bauform of a switch as the interface writes it (`KNBE`): `EW 190-1:7.5`
 * from a turnout `190 – 1:7.5` laid plain, `IBW 500-1:12 fb`, `DKW 190-1:9`
 * from `DKW 1:9 – 190`, `EBKW 500.860-1:9` — the prefix the label names, else
 * from its kind and how it lies; the radius and slope from the label, a frog
 * that is not rigid behind them.
 */
export function gndForm(sw) {
  const label = String(sw?.label ?? '').trim()
  const word = /^([A-Za-z]+)\b/.exec(label)?.[1]?.toUpperCase()
  const prefix = KNOWN_PREFIX.has(word) ? word : KIND_PREFIX[sw?.kind] ?? PREFIX[sw?.bauform] ?? 'EW'
  const slope = /1\s*:\s*(\d+(?:[.,]\d+)?)/.exec(label)
  if (!slope) return label ? (KNOWN_PREFIX.has(word) ? label : `${prefix} ${label}`) : prefix
  const rest = (label.slice(0, slope.index) + ' ' + label.slice(slope.index + slope[0].length)).replace(/^[A-Za-z]+\b/, '')
  const radius = /(\d+(?:[.,]\d+)?)/.exec(rest)
  const frog = /\b(fb|gb)\b/i.exec(label)
  return `${prefix} ${radius ? `${radius[1]}-` : ''}1:${slope[1]}${frog ? ` ${frog[1].toLowerCase()}` : ''}`
}

/** The 15 characters of a node key: Betriebsstelle in ten, the number right-aligned in four and a mark. */
const nodeKey = (bst, n, mark = ' ') => `${bst.padStart(8).padEnd(10)}${String(n).padStart(4)}${mark}`

/**
 * The nodes of the network (31): every switch and every track end no switch
 * holds, each with the nodes it meets along the tracks — links (plain joints)
 * passed through. As the interface splits them (mdbSwitchInventory):
 *
 * - a **turnout** one node at its toe (type 1), its neighbours toe first, then
 *   the main route, then the branch;
 * - a **Kreuzung** one node (type 4, marked `K`) where its two routes cross —
 *   where the model's tracks end at it —, its neighbours in the order of its
 *   ports;
 * - a **Kreuzungsweiche** one node per switch point, at its corners — where
 *   its routes' elements begin on the tracks (`boundaries`) —, marked with
 *   their letter: a double one at all four (A–D), its neighbours the track
 *   beyond and the two corners its routes lead to; a single one at two
 *   opposite corners (A and C of the model, `A` and `B` of the interface);
 * - a **free track end** one node (type 2, marked `E`), „Gleisende“.
 *
 * `trackEnds` names the point address of every track end, `boundaries` those
 * between a track's elements, from its begin.
 */
function gndNodes(tracks, switches, trackEnds, bst, boundaries = new Map()) {
  const byTrack = new Map(tracks.map(t => [t.id, t]))
  const holder = new Map()   // `${trackId}:${end}` → { sw, port }
  for (const sw of switches) {
    for (const port of Object.keys(sw.ports ?? {})) {
      const id = portTrack(sw, port), end = portEnd(sw, port)
      if (id && end) holder.set(`${id}:${end}`, { sw, port })
    }
  }
  const endPad = (sw, port) => trackEnds.get(`${portTrack(sw, port)}:${portEnd(sw, port)}`) ?? ''
  // A corner of a slip: on the track at the port, where the switch's own elements end.
  const cornerPad = (sw, port) => {
    const track = byTrack.get(portTrack(sw, port))
    const pads = track && boundaries.get(track.id)
    if (!pads) return endPad(sw, port)
    const els = (track.elements ?? []).filter(el => (el.length ?? 0) > 0)
    const own = (el) => el.switchId === sw.switchId
    if (portEnd(sw, port) === 'END') {
      let i = els.length
      while (i > 0 && own(els[i - 1])) i--
      return pads[i] ?? endPad(sw, port)
    }
    let i = 0
    while (i < els.length && own(els[i])) i++
    return pads[i] ?? endPad(sw, port)
  }
  const nodes = []
  const nodeOf = new Map()   // `${switchId}:${port}` or `${trackId}:${end}` → node key
  let n = 0
  const blank = () => ['', '', '', '']
  for (const sw of switches) {
    if (isLinkSwitch(sw)) continue
    const nr = ++n
    const base = { typ: 1, sw, form: gndForm(sw), text: sw.name ?? '', nb: blank() }
    if (sw.kind === 'double_slip' || sw.kind === 'single_slip') {
      // One node per switch point: the routes from each corner lead to the corners given.
      const corners = sw.kind === 'double_slip'
        ? [['A', 'A', ['C', 'D']], ['B', 'B', ['C', 'D']], ['C', 'C', ['A', 'B']], ['D', 'D', ['A', 'B']]]
        : [['A', 'A', ['C', 'D']], ['C', 'B', ['A', 'B']]]
      for (const [port, letter, to] of corners) {
        const node = { ...base, knoten: nodeKey(bst, nr, letter), pad: cornerPad(sw, port), port, to }
        nodes.push(node)
        nodeOf.set(`${sw.switchId}:${port}`, node.knoten)
      }
      // A route into the slip at a corner without a node of its own goes on to the opposite one.
      for (const port of Object.keys(sw.ports ?? {})) {
        if (!nodeOf.has(`${sw.switchId}:${port}`)) nodeOf.set(`${sw.switchId}:${port}`, nodeOf.get(`${sw.switchId}:${{ B: 'C', D: 'A' }[port]}`) ?? '')
      }
    } else if (sw.kind === 'crossing') {
      const node = { ...base, typ: 4, knoten: nodeKey(bst, nr, 'K'), pad: endPad(sw, 'A'), ports: ['A', 'B', 'C', 'D'] }
      nodes.push(node)
      for (const p of node.ports) nodeOf.set(`${sw.switchId}:${p}`, node.knoten)
    } else {
      const line = turnoutLinePort(sw)
      const node = { ...base, knoten: nodeKey(bst, nr), pad: endPad(sw, 'A'), ports: ['A', line, line === 'B1' ? 'B2' : 'B1'] }
      nodes.push(node)
      for (const p of node.ports) nodeOf.set(`${sw.switchId}:${p}`, node.knoten)
    }
  }
  for (const t of tracks) {
    for (const end of ['BEGIN', 'END']) {
      const key = `${t.id}:${end}`
      if (holder.has(key) || !trackEnds.has(key)) continue
      const node = { knoten: nodeKey(bst, ++n, 'E'), typ: 2, form: 'Gleisende', text: t.name ?? '', pad: trackEnds.get(key), nb: blank(), end: key }
      nodes.push(node)
      nodeOf.set(key, node.knoten)
    }
  }
  // From a track end, along the track and through links, to the node at the far end.
  const other = (end) => (end === 'BEGIN' ? 'END' : 'BEGIN')
  const reach = (trackId, end) => {
    for (let guard = 0; guard < 10000 && byTrack.has(trackId); guard++) {
      const far = `${trackId}:${other(end)}`
      const h = holder.get(far)
      if (!h) return nodeOf.get(far) ?? ''
      if (!isLinkSwitch(h.sw)) return nodeOf.get(`${h.sw.switchId}:${h.port}`) ?? ''
      const on = Object.keys(h.sw.ports ?? {}).find(p => p !== h.port)
      const id = on && portTrack(h.sw, on), e = on && portEnd(h.sw, on)
      if (!id || !e) return ''
      trackId = id; end = e
    }
    return ''
  }
  const beyond = (sw, port) => {
    const id = portTrack(sw, port), e = portEnd(sw, port)
    return id && e ? reach(id, e) : ''
  }
  for (const node of nodes) {
    if (node.end) {
      const [id, end] = node.end.split(/:(?=BEGIN$|END$)/)
      node.nb = [reach(id, end), '', '', '']
    } else if (node.port) {
      node.nb = [beyond(node.sw, node.port), ...node.to.map(p => nodeOf.get(`${node.sw.switchId}:${p}`) ?? ''), ''].slice(0, 4)
    } else {
      node.nb = [0, 1, 2, 3].map(i => (node.ports[i] ? beyond(node.sw, node.ports[i]) : ''))
    }
  }
  return nodes
}

/** Satzarten the interface knows but the import has no use for (14 geocentric points, 25 equations) or no layout of (32/33 Gleise and Gleisabschnitte, 41 Strecken). */
const SKIPPED = new Set([14, 25, 32, 33, 41])

/**
 * Whether a text is a file of the DB ASCII interface: it begins with the
 * header (`00`, the format version, `AGON`), or — a file cut out of a longer
 * one — its first lines are records of the Satzarten 11–31.
 */
export function isGndAscii(text) {
  const lines = String(text ?? '').slice(0, 4000).split(/\r?\n/).filter(l => l.trim())
  if (!lines.length) return false
  if (/^00[ \d]\d/.test(lines[0])) return true
  const head = lines.slice(0, 20)
  return head.every(l => RECORDS[Number(l.slice(0, 2))] && /^\d\d$/.test(l.slice(0, 2)))
}

/**
 * A GND ASCII file read back as the payload the MDB import consumes (the shape
 * the server's converter gives an Access file, crates/server/src/mdb.rs) —
 * `{ version, points, elements, cants, tracks, nodes, stations, heights, gradients, km }`,
 * and beside it what was left out: `skipped` counts the lines per Satzart read
 * past (14, 25, 32, 33, 41 and any unknown one).
 *
 * The header says which columns the records are in: `00 6AGON` the standard
 * set, `0099AGON` ProVI's finer one. A file without header is read in the
 * standard set.
 */
export function readGndAscii(text) {
  const out = { version: null, points: [], elements: [], cants: [], tracks: [], nodes: [], stations: [], heights: [], gradients: [], km: [], skipped: {} }
  const pad = (v) => String(v ?? '').trim()
  let fine = false
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (!raw.trim()) continue
    if (raw.startsWith('00')) {
      const v = Number(raw.slice(2, 4)) || null
      fine = v === 99
      out.version = fine ? 6 : v   // 99 is AGON (version 6) in the finer columns
      continue
    }
    const r = readRecord(raw, { fine })
    if (!r || SKIPPED.has(r.sa)) {
      const sa = raw.slice(0, 2)
      out.skipped[sa] = (out.skipped[sa] ?? 0) + 1
      continue
    }
    switch (r.sa) {
      case 11: out.stations.push({ pad: pad(r.PAD), station: r.STATION, strecke: r.STRECKE, richtung: r.STRRIKZ ?? 0 }); break
      case 12: out.points.push({ pad: pad(r.PAD), sys: r.LSYS, y: r.Y, x: r.X, mp: r.MP != null && r.MPEXP != null ? r.MP * 10 ** r.MPEXP : null }); break
      case 13: out.heights.push({ pad: pad(r.PAD), sys: r.HSYS, h: r.H }); break
      case 21: out.elements.push({ pad1: pad(r.PAD1), pad2: pad(r.PAD2), sys: r.SYS, typ: r.TYP, p1: r.PAR1, p2: r.PAR2, p3: r.PAR3, ariwi: r.ARIWI, text: r.TEXT, err: 0 }); break
      case 22: out.gradients.push({ pad1: pad(r.PAD1), pad2: pad(r.PAD2), sys: r.SYS, typ: r.TYP, p1: r.PAR1, p2: r.PAR2, p3: r.PAR3, err: 0 }); break
      case 23: out.cants.push({ pad1: pad(r.PAD1), pad2: pad(r.PAD2), typ: r.TYP, p1: r.PAR1, p2: r.PAR2, p3: r.PAR3, err: 0 }); break
      case 24: out.km.push({ pad1: pad(r.PAD1), pad2: pad(r.PAD2), sys: r.SYS, typ: r.TYP, p1: r.PAR1, p2: r.PAR2, p3: r.PAR3, ariwi: r.ARIWI, akm: r.AKM, ekm: r.EKM }); break
      case 31: out.nodes.push({ knoten: r.KNOTEN, typ: r.TYP, pad: pad(r.PAD), form: r.KNBE, nb: [r.KN0, r.KN1, r.KN2, r.KN3].map(pad), err: 0 }); break
      default: break
    }
  }
  return out
}

/** A text in the Windows code page 1252 as bytes; what it cannot write becomes `?`. */
export function encodeWindows1252(text) {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    bytes[i] = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : CP1252[c] ?? 0x3f
  }
  return bytes
}
