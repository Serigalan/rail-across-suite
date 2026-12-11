import { describe, it, expect } from 'vitest'
import { axisAt, kmAxis, kmOnRun, planSheets, TRACK_MARGIN } from './planLayout'
import { kmMarksOnRuns } from './planKmItems'
import { trackPointAt } from './planGeometry'
import { trackLength } from '@rail-across/core/track'
import { tracks, switches } from '@rail-across/core/test/schematicFixture.js'
import { assembleSite } from './planAssemble'
import { normalizeHeader } from './planHeader'

// A kilometre line along the longest track, km 12.0 at its start, a point every 10 m.
const longest = tracks.reduce((a, tr) => (!a || trackLength(tr) > trackLength(a) ? tr : a), null)
const length = trackLength(longest)
const points = Array.from({ length: Math.floor(length / 10) + 1 }, (_, i) => {
  const at = trackPointAt(longest, i * 10)
  return [at.point[0], at.point[1], 12000 + i * 10]
})
const kmLine = { lineNumber: '1234', epsg: longest.epsg, runs: [{ points }] }
const base = { tracks, kmLines: [kmLine], paperKey: '297x970', scaleDen: 500, split: true, overlapM: 50 }

describe('laying the sheets by the kilometrage', () => {
  it('reads the kilometres the tracks span off the kilometre line', () => {
    const axis = kmAxis(tracks, [kmLine])
    expect(axis.own).toBe(true)
    expect(axis.from).toBeCloseTo(12000, 0)
    expect(axis.to).toBeGreaterThan(12000 + length - 25)
    // Without a line the longest track's stationing stands in.
    expect(kmAxis(tracks, [])).toMatchObject({ own: false, from: 0 })
  })

  it('cuts the kilometres into ranges on whole hectometres, each range\'s middle in the middle of its sheet', () => {
    const { sheets } = planSheets(base)
    expect(sheets.length).toBeGreaterThan(1)
    expect(sheets[0].km[0]).toBe(12000)
    for (const sheet of sheets) {
      const mid = axisAt(sheet.axis, (sheet.km[0] + sheet.km[1]) / 2).point
      expect(sheet.center.e).toBeCloseTo(mid[0], 6)
      expect(sheet.center.n).toBeCloseTo(mid[1], 6)
      expect(sheet.km[1] - sheet.km[0]).toBeGreaterThanOrEqual(100)
    }
    // Neighbours overlap.
    expect(sheets[1].km[0]).toBeLessThan(sheets[0].km[1])
  })

  it('along the route turns each sheet so its kilometres grow from left to right; north up turns none', () => {
    const { sheets } = planSheets({ ...base, mode: 'route' })
    for (const sheet of sheets) {
      const [a, b] = sheet.km.map(km => axisAt(sheet.axis, km).point).map(p => sheet.transform(p[0], p[1]))
      expect(b[0]).toBeGreaterThan(a[0])
      expect(Math.abs(b[1] - a[1])).toBeLessThan(Math.abs(b[0] - a[0]))
    }
    const north = planSheets({ ...base, mode: 'north' })
    expect(north.sheets.every(s => s.rotDeg === 0)).toBe(true)
  })
})

describe('ranges shown whole', () => {
  it('takes ranges that sit whole on their sheets both along the route and north up, the same either way', async () => {
    const { drawingArea, PAPER_FORMATS } = await import('./planExport')
    const area = drawingArea(...PAPER_FORMATS[base.paperKey], 0)
    const ranges = {}
    for (const mode of ['route', 'north']) {
      const { sheets } = planSheets({ ...base, mode })
      ranges[mode] = sheets.map(s => s.km)
      for (const sheet of sheets) {
        for (let km = sheet.km[0]; km <= sheet.km[1]; km += 50) {
          const [x, y] = sheet.transform(...axisAt(sheet.axis, km).point)
          expect(x).toBeGreaterThanOrEqual(area.x)
          expect(x).toBeLessThanOrEqual(area.x + area.w)
          expect(y).toBeGreaterThanOrEqual(area.y)
          expect(y).toBeLessThanOrEqual(area.y + area.h)
        }
      }
    }
    expect(ranges.route.length).toBeGreaterThan(1)
    expect(ranges.route).toEqual(ranges.north)
  })
})

describe('room for the labels', () => {
  it('keeps the tracks of each range clear of the edge and of the compact title block by the margin', async () => {
    const { drawingArea, PAPER_FORMATS, paperKeyOf } = await import('./planExport')
    const paperKey = paperKeyOf(297, 3)
    const [pageW, pageH] = PAPER_FORMATS[paperKey]
    expect(pageW).toBe(594)
    const block = { x: pageW - 5 - 180, y: pageH - 5 - 52, w: 180, h: 52 }
    const area = drawingArea(pageW, pageH, 0)
    const m = TRACK_MARGIN
    for (const mode of ['route', 'north']) {
      const { sheets } = planSheets({ ...base, paperKey, mode, keepClear: [block] })
      expect(sheets.length).toBeGreaterThan(1)
      const clearOn = (sheet, point) => {
        const [x, y] = sheet.transform(...point)
        const inBlock = x > block.x - m && x < block.x + block.w + m && y > block.y - m && y < block.y + block.h + m
        return x >= area.x + m - 1e-6 && x <= area.x + area.w - m + 1e-6
          && y >= area.y + m - 1e-6 && y <= area.y + area.h - m + 1e-6 && !inBlock
      }
      // Each range's stretch of its axis has room for its labels …
      for (const sheet of sheets) {
        for (let km = sheet.km[0]; km <= sheet.km[1]; km += 20) {
          expect(clearOn(sheet, axisAt(sheet.axis, km).point)).toBe(true)
        }
      }
      // … and every point of every track has it on some sheet.
      for (const track of tracks.filter(tr => !(tr.elements ?? []).every(el => el.switchBranch))) {
        for (let st = 0; st <= trackLength(track); st += 20) {
          const at = trackPointAt(track, st)
          expect(sheets.some(sheet => clearOn(sheet, at.point))).toBe(true)
        }
      }
    }
  })

  it('has the narrow sheets by the norm, n 3 and 4', async () => {
    const { PAPER_WIDTHS } = await import('./planExport')
    expect(PAPER_WIDTHS[3]).toBe(594)
    expect(PAPER_WIDTHS[4]).toBe(780)
  })
})

describe('every track on the plan', () => {
  const inside = (sheet, point, area) => {
    const [x, y] = sheet.transform(point[0], point[1])
    return x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h
  }
  it('lays sheets along a track the kilometre line does not reach, so every track lies on a sheet', async () => {
    const { drawingArea, PAPER_FORMATS } = await import('./planExport')
    // A kilometre line along the first 60 m of the longest track only.
    const short = { ...kmLine, runs: [{ points: points.slice(0, 7) }] }
    const { sheets } = planSheets({ ...base, kmLines: [short] })
    const area = drawingArea(...PAPER_FORMATS[base.paperKey], 0)
    expect(sheets.some(s => s.axis.own)).toBe(true)
    expect(sheets.some(s => !s.axis.own)).toBe(true)
    for (const track of tracks.filter(tr => !(tr.elements ?? []).every(el => el.switchBranch))) {
      const length = trackLength(track)
      for (let st = 0; st <= length; st += 20) {
        const at = trackPointAt(track, st)
        expect(sheets.some(s => inside(s, at.point, area))).toBe(true)
      }
    }
    expect(sheets.map(s => s.index)).toEqual(sheets.map((_, i) => i))
    expect(sheets.every(s => s.count === sheets.length)).toBe(true)
    // Ordered by the kilometres: where each sheet's range begins, along a track the first kilometre it lies beside.
    const run = short.runs[0].points
    const kmOf = (sheet) => (sheet.axis.own ? sheet.km[0]
      : Math.min(...sheet.km.map(st => kmOnRun(run, axisAt(sheet.axis, st).point).km)))
    const kms = sheets.map(kmOf)
    expect(kms).toEqual([...kms].sort((a, b) => a - b))
    // No joints between the sheets.
    expect(sheets.every(sheet => sheet.joints === undefined)).toBe(true)
  })
})

describe('the marks of the kilometrage', () => {
  const run = [[0, 0, 11950], [510, 0, 12460], [660, 0, 12610]]
  it('marks whole kilometres, halves and hectometres where the line passes them', () => {
    expect(kmMarksOnRuns([run], 1000).map(m => [m.km, m.kind])).toEqual([[12000, 'km']])
    expect(kmMarksOnRuns([run], 500).map(m => m.kind)).toEqual(['km', 'half'])
    const hecto = kmMarksOnRuns([run], 100)
    expect(hecto.map(m => m.km)).toEqual([12000, 12100, 12200, 12300, 12400, 12500, 12600])
    expect(hecto[1].point[0]).toBeCloseTo(150)
    // East, the way the kilometres grow.
    expect(hecto[1].bearing).toBeCloseTo(90)
  })

  it('leaves out a jump in the kilometrage', () => {
    expect(kmMarksOnRuns([[[0, 0, 1000], [10, 0, 5000]]], 100)).toEqual([])
  })
})

describe('a plan laid by the kilometrage', () => {
  const texts = { plan_sheet_of: 'Blatt {i} / {n}', plan_sheet_km: 'km {from} – {to}' }
  const t = (key) => texts[key] ?? key
  const o = {
    kind: 'site', scaleKey: '500', paperKey: '297x970', mode: 'route', split: true, overlap: 50, background: 'none',
    show: { mainPoints: false, labels: false, switches: false, trackNames: false }, header: normalizeHeader(null),
  }
  const flat = (items) => items.flatMap(it => (it.type === 'group' ? flat(it.items) : [it]))
  const textsOf = (plan) => plan.sheets.flatMap(sh => flat(sh.items)).filter(it => it.type === 'text').map(it => it.parts.map(p => p.t).join(''))

  it('writes the kilometres where asked, and each sheet its range in the title block', async () => {
    const project = { title: 'M', tracks, switches, kmLines: [kmLine] }
    const { plan } = await assembleSite(project, { ...o, kmMarks: 'hecto' }, { t, language: 'de' })
    const all = textsOf(plan)
    expect(all).toContain('km 12,0')
    expect(all).toContain('12,1')
    expect(all.some(s => /^Blatt 1 \/ \d+ {2}· {2}km 12,000 – 12,\d{3}$/.test(s))).toBe(true)
    const none = await assembleSite(project, { ...o, kmMarks: 'none' }, { t, language: 'de' })
    expect(textsOf(none.plan)).not.toContain('km 12,0')
  })
})

describe('the kilometrage drawn', () => {
  it('marks a kilometre with a circle on the line, a dot in a whole one', async () => {
    const { kmMarkItems } = await import('./planKmItems')
    const sheet = { transform: (e, n) => [e, -n], rotDeg: 0 }
    const items = kmMarkItems(sheet, [[[0, 0, 11950], [300, 0, 12250]]], 'hecto')
    const circles = items.filter(it => it.type === 'path')
    // 12,0 a circle and its dot, 12,1 and 12,2 a circle each.
    expect(circles).toHaveLength(4)
    expect(circles.filter(c => c.fill === '#ffffff')).toHaveLength(3)
    expect(circles.every(c => c.d.some(cmd => cmd[0] === 'C'))).toBe(true)
    expect(items.filter(it => it.type === 'text').map(it => it.parts[0].t)).toEqual(['km 12,0', '12,1', '12,2'])
  })
})
