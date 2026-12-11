import { describe, it, expect } from 'vitest'
import {
  HEADER, RECORDS, encodeWindows1252, exportGndAscii, gndDate, gndForm, gradientElements, isGndAscii, lineOf, packKm, readGndAscii, readRecord, recordLine,
} from './gndAscii'
import { existsSync, readFileSync } from 'node:fs'
import { mdbStation } from './mdbGradient'
import { parseMdbPayload } from './mdbImport'
import { ALL_LINES, runMdbImport } from './mdbPipeline'
import { heightAt } from '@rail-across/core/track'
import str1244 from '../../test/fixtures/mdb_str1244.json'
import turnout from '../../test/fixtures/mdb_turnout.json'
import curvedSlip from '../../test/fixtures/mdb_curved_slip_switch.json'
import doubleSlip from '../../test/fixtures/mdb_slip_switch.json'

const fill = (key, params) => `${key} ${JSON.stringify(params)}`
let n = 0
const newId = () => `id${++n}`

/** A file imported as the MDB import builds it: the project's tracks, switches and km lines. */
async function imported(payload) {
  const { commit } = await runMdbImport({ payload, strecke: ALL_LINES, fill, newId })
  return { tracks: commit.addTracks, switches: commit.addSwitches, kmLines: commit.addKmLines ?? [] }
}
const width = (sa) => 2 + RECORDS[sa].reduce((s, f) => s + f[2], 0)

describe('the records of the DB ASCII interface (format version 6)', () => {
  it('writes every field in its columns, as a file ProVI 7.6 wrote for GND-Edit has them', () => {
    const tail = { DATUM: '03.12.26', BEARB: 'Wolf', AUFTR: 'Test', PROG: 'ProVI7.6' }
    const lines = {
      11: [{ PAD: '1000AA  701', PART: 'BHPG', VERMART: 0, STABIL: 1, STATION: 0, TEXT: 'BA     1200 R', STRECKE: '3', STRRIKZ: 4 },
        '111000AA  701BHPG  01        0.00003.12.26Wolf    Test    ProVI7.6BA     1200 R          34'],
      12: [{ PAD: '1000AA  701', LSTAT: 'R', LSYS: 'FA0', LFREMD: 'G BA GL 1300', Y: 4415718.738, X: 5644280.45415, MP: 3, MPEXP: -3, TEXT: 'BA     1200 R' },
        '121000AA  701RFA0G BA GL 1300   4415718.73800 5644280.45415  3-303.12.26Wolf    Test    ProVI7.6BA     1200 R       '],
      21: [{ PAD1: '1000AA  704', PAD2: '1000AA  705', SYS: 'FA0', TYP: 2, PAR1: 32.00025, PAR2: -1200, PAR3: -6300, PAR4: 2, ARIWI: 326.072892, PLN: 0, PLMP: 0, PLMPEXP: 0 },
        '211000AA  7041000AA  705FA0 2    32.00025 -1200.00000 -6300.00000     2.00000326.07289203.12.26Wolf    Test    ProVI7.6                      0   0 0'],
      23: [{ PAD1: '1000AA  718', PAD2: '1000AA  719', TYP: 2, PAR1: 63.84779, PAR2: 0, PAR3: 0.055 },
        '231000AA  7181000AA  719 2    63.84779 0.0000 0.0550            03.12.26Wolf    Test    ProVI7.6                    '],
    }
    for (const [sa, [values, line]] of Object.entries(lines)) {
      expect(recordLine(Number(sa), { ...tail, ...values })).toBe(line)
      expect(readRecord(line)).toMatchObject({ sa: Number(sa), ...(sa === '11' ? { PAD: '1000AA  701', STATION: 0, STRECKE: '3', STRRIKZ: 4 } : {}) })
    }
    for (const sa of [13, 22, 24, 31]) expect(recordLine(sa, {})).toHaveLength(width(sa))
    // A kilometrage packed fills the station's thirteen columns.
    expect(recordLine(11, { STATION: 100130069.005 }).slice(21, 34)).toBe('100130069.005')
    expect(HEADER).toBe('00 6AGON ' + ' '.repeat(40))
  })

  it('packs a kilometrage as the import unpacks it, and dates as TT.MM.JJ', () => {
    for (const km of [12944.686, 157599.917, 0.5, -467.294, 273077.1]) expect(mdbStation(packKm(km))).toBeCloseTo(km, 6)
    expect(packKm(157599.917)).toBeCloseTo(115750099.917, 6)
    expect(gndDate(new Date(2026, 11, 3))).toBe('03.12.26')
  })

  it('names line and Richtungskennzeichen of a track as trackTypeFields reads them', () => {
    expect(lineOf({ trackType: 'line', lineNumber: 1244, side: 'regular' })).toEqual({ strecke: '1244', rikz: 1 })
    expect(lineOf({ trackType: 'line', lineNumber: 1244, side: 'opposite' })).toEqual({ strecke: '1244', rikz: 2 })
    expect(lineOf({ trackType: 'station', trackNumber: 3 })).toEqual({ strecke: '3', rikz: 4 })
  })

  it('lays a gradient out in slopes and roundings between its tangent points', () => {
    const { points, elements } = gradientElements([{ station: 0, z: 100 }, { station: 100, z: 101, rv: 5000 }, { station: 200, z: 100.5 }])
    // 10 ‰ to −5 ‰ at R 5000: a rounding 75 m long, 37.5 m either side of the point.
    expect(elements.map(e => e.typ)).toEqual([0, 1, 0])
    expect(elements[1].length).toBeCloseTo(75, 6)
    expect(elements[1].i1).toBeCloseTo(10, 6)
    expect(elements[1].i2).toBeCloseTo(-5, 6)
    expect(points.map(p => p.station)).toEqual([0, 62.5, 137.5, 200])
    expect(points[1].z).toBeCloseTo(100.625, 9)
  })

  it('writes the Bauform of a switch as the import reads it', () => {
    expect(gndForm({ kind: 'switch', bauform: 'plain', label: '190 – 1:7.5' })).toBe('EW 190-1:7.5')
    expect(gndForm({ kind: 'switch', bauform: 'ibw', label: '500 – 1:12 fb' })).toBe('IBW 500-1:12 fb')
    expect(gndForm({ kind: 'switch', bauform: 'sym', label: '215 – 1:4.8' })).toBe('SYM ABW 215-1:4.8')
    expect(gndForm({ kind: 'crossing', label: '1:9' })).toBe('KR 1:9')
    expect(gndForm({ kind: 'double_slip', label: 'DKW 1:9 – 190' })).toBe('DKW 190-1:9')
    expect(gndForm({ kind: 'single_slip', label: 'EBKW 1:9 – 500.860' })).toBe('EBKW 500.860-1:9')
  })

  it('encodes in the Windows code page', () => {
    expect([...encodeWindows1252('Gleis ä€√')]).toEqual([71, 108, 101, 105, 115, 32, 0xe4, 0x80, 0x3f])
  })
})

describe('a project exported and read back by the MDB import', () => {
  it('gives the same tracks, gradients, cants and kilometrage lines (STR 1244)', async () => {
    const project = await imported(parseMdbPayload(str1244))
    const { text, counts, notes } = exportGndAscii(project, { auftrag: 'TEST', bearbeiter: 'jw', date: new Date(2026, 11, 3) })
    expect(notes).toEqual([])
    expect(text.startsWith(HEADER + '\r\n')).toBe(true)
    expect(counts[21]).toBe(project.tracks.reduce((s, t) => s + t.elements.filter(el => el.length > 0).length, 0))
    expect(counts[24]).toBeGreaterThan(0)
    for (const line of text.split('\r\n').filter(Boolean).slice(1)) expect(line, line).toHaveLength(width(Number(line.slice(0, 2))))

    const again = await imported(parseMdbPayload(readGndAscii(text)))
    expect(again.tracks).toHaveLength(project.tracks.length)
    expect(again.kmLines.map(l => l.lineNumber).sort()).toEqual(project.kmLines.map(l => l.lineNumber).sort())
    for (const track of project.tracks) {
      const twin = again.tracks.find(t => Math.hypot(t.elements[0].startNode[0] - track.elements[0].startNode[0], t.elements[0].startNode[1] - track.elements[0].startNode[1]) < 0.001)
      expect(twin, track.name).toBeDefined()
      expect(twin.elements.map(el => el.elementType)).toEqual(track.elements.map(el => el.elementType))
      twin.elements.forEach((el, i) => {
        const was = track.elements[i]
        expect(el.length).toBeCloseTo(was.length, 5)
        expect(el.radius ?? 0).toBeCloseTo(was.radius ?? 0, 5)
        expect(el.cant ?? el.cantStart ?? 0).toBeCloseTo(was.cant ?? was.cantStart ?? 0, 3)
        expect(Math.hypot(el.endNode[0] - was.endNode[0], el.endNode[1] - was.endNode[1])).toBeLessThan(0.001)
      })
      expect(Boolean(twin.heights?.length)).toBe(Boolean(track.heights?.length))
      if (track.heights?.length) {
        expect(twin.heightEpsg).toBe(track.heightEpsg)
        for (const s of [0, 10, track.heights.at(-1).station / 2, track.heights.at(-1).station]) {
          expect(heightAt(twin.heights, s)).toBeCloseTo(heightAt(track.heights, s), 3)
        }
      }
    }
  })

  it('states the turnout as a node with its neighbours, and the import places it again', async () => {
    const project = await imported(parseMdbPayload(turnout))
    expect(project.switches.filter(sw => sw.kind === 'switch')).toHaveLength(1)
    const { text, counts } = exportGndAscii(project, { auftrag: 'TEST', bearbeiter: 'jw' })
    const back = readGndAscii(text)
    const node = back.nodes.find(k => k.typ === 1)
    expect(node.form).toBe('EW 190-1:7.5')
    expect(node.nb.filter(Boolean)).toHaveLength(3)
    expect(counts[31]).toBe(back.nodes.length)
    const again = await imported(parseMdbPayload(back))
    expect(again.switches.filter(sw => sw.kind === 'switch')).toHaveLength(1)
  })

  it('splits a slip into its switch points and the import builds it again, every track as it was', async () => {
    for (const [file, kind, letters] of [[curvedSlip, 'single_slip', ['A', 'B']], [doubleSlip, 'double_slip', ['A', 'B', 'C', 'D']]]) {
      const project = await imported(parseMdbPayload(file))
      const back = readGndAscii(exportGndAscii(project, { auftrag: 'TEST', bearbeiter: 'jw' }).text)
      const slip = back.nodes.filter(k => /KW/.test(k.form))
      expect(slip.map(k => k.knoten.slice(-1))).toEqual(letters)
      const again = await imported(parseMdbPayload(back))
      expect(again.switches.filter(sw => sw.kind === kind)).toHaveLength(1)
      expect(again.tracks).toHaveLength(project.tracks.length)
      const length = (ts) => ts.reduce((s, t) => s + t.elements.reduce((q, el) => q + el.length, 0), 0)
      expect(length(again.tracks)).toBeCloseTo(length(project.tracks), 3)
    }
  })
})

describe('a GND ASCII file read: its columns', () => {
  it('reads the columns the header names, the finer set of 0099AGON too', () => {
    const el = { PAD1: '1000AA  704', PAD2: '1000AA  705', SYS: 'EA0', TYP: 2, PAR1: 32.000251, PAR2: -1200, PAR3: -6300, PAR4: 2, ARIWI: 326.0728923456 }
    const fine = readGndAscii(`0099AGON\r\n${recordLine(21, el, { fine: true })}\r\n${recordLine(11, { PAD: '1000AA  704', STATION: 127.858912, STRECKE: '3', STRRIKZ: 4 }, { fine: true })}\r\n`)
    expect(fine.version).toBe(6)
    expect(fine.elements[0]).toMatchObject({ pad1: '1000AA  704', typ: 2, p1: 32.000251, p3: -6300, ariwi: 326.0728923456 })
    expect(fine.stations[0]).toMatchObject({ station: 127.858912, strecke: '3', richtung: 4 })
    // Satzarten without a layout are counted, not misread.
    const other = readGndAscii(`${HEADER}\r\n41  3 something\r\n33 whatever\r\n${recordLine(21, el)}\r\n`)
    expect(other.skipped).toEqual({ 41: 1, 33: 1 })
    expect(other.elements).toHaveLength(1)
  })
})

// The file ProVI 7.6 wrote for GND-Edit (2026-12-03): one track of line 3,
// its points (11/12), elements (21) and cant on RAMP points of its own (23).
// It names its Lagesystem FA0 (zone 5), but its coordinates are zone 4's —
// read as EA0, so the plausibility check lets them in. A real network's data:
// not in the repository (.gitignore) — where it lies beside the tests, they
// read it; elsewhere they are skipped.
const PROVI = new URL('../../test/fixtures/gnd_provi76.dbb', import.meta.url)

describe.skipIf(!existsSync(PROVI))('a GND ASCII file read for the import', () => {
  const provi = existsSync(PROVI) ? new TextDecoder('windows-1252').decode(readFileSync(PROVI)) : ''

  it('knows the file by its header, or by its records where it has none', () => {
    expect(isGndAscii(provi)).toBe(true)
    expect(isGndAscii(provi.split('\r\n').slice(1).join('\r\n'))).toBe(true)
    expect(isGndAscii('Strecke;Gleis;Station\r\n1;2;3')).toBe(false)
    expect(isGndAscii('')).toBe(false)
  })

  it('imports what ProVI wrote: the track from its elements, the cant carried onto them by the stations', async () => {
    const payload = parseMdbPayload(readGndAscii(provi.replace(/FA0/g, 'EA0')))
    expect(payload).toMatchObject({ version: 6 })
    expect([payload.points.length, payload.elements.length, payload.cants.length]).toEqual([44, 15, 5])
    const { commit, notes } = await runMdbImport({ payload, strecke: ALL_LINES, fill, newId })
    expect(commit.addTracks).toHaveLength(1)
    const [track] = commit.addTracks
    expect(track.epsg).toBe(5678)
    expect(track.elements).toHaveLength(15)
    expect(track.elements.reduce((s, el) => s + el.length, 0)).toBeCloseTo(1044.223, 2)
    expect(notes.some(n => /auf 15 Elemente übertragen/.test(n))).toBe(true)
    expect(notes.some(n => /ohne Überhöhungssatz/.test(n))).toBe(false)
    // 863.597–927.444 the ramp from 0 to 55 mm, on the arc of R 850 that runs there, then 55 mm to the end.
    const cants = track.elements.map(el => [el.cantStart ?? el.cant ?? 0, el.cantEnd ?? el.cant ?? 0].map(Math.abs))
    expect(cants.slice(0, 9).flat().every(u => u === 0)).toBe(true)
    expect(cants[9]).toEqual([0, 55])
    expect(cants.slice(10, 14).flat().every(u => u === 55)).toBe(true)
  })
})
