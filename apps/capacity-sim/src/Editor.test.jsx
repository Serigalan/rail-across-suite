import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { busiestHour, minutes, percent, periodText, resourceLabel, stageName } from './study.js'
import { linkedRequest, projectsUrl } from './suite.js'
import Diagram from './Diagram.jsx'
import ConflictPlan, { StationPlan } from './ConflictPlan.jsx'
import { planMarks, rateColor, resourceStretches } from './plan.js'
import { textsFor } from './i18n.js'
import { net } from '../../../packages/running-times/test/net.js'

describe('the Kapazitäts-Sim\'s figures as it shows them', () => {
  it('says rates, durations and periods as one reads them', () => {
    expect(percent(1436 / 3600)).toBe('39,9 %')
    expect(percent(null)).toBe('—')
    expect(minutes(283.5)).toBe('4:44')
    expect(periodText({ from: 8 * 3600, to: 9 * 3600 })).toBe('08:00–09:00')
  })

  it('names a stage by its day', () => {
    const { t } = textsFor('de')
    expect(stageName('existing', t)).toBe('Bestand')
    expect(stageName('2028-06-02', t)).toBe('ab 02.06.2028')
  })

  it('starts on the hour the trains are thickest in', () => {
    expect(busiestHour([{ departure: 6.5 * 3600 }, { departure: 8.1 * 3600 }, { departure: 8.7 * 3600 }])).toEqual({ from: 8 * 3600, to: 9 * 3600 })
    expect(busiestHour([])).toEqual({ from: 6 * 3600, to: 7 * 3600 })
  })

  it('names a resource by its track or section', () => {
    const { t } = textsFor('de')
    expect(resourceLabel('track:t1:0-1500', () => 'Gleis 1', t)).toBe('Gleis Gleis 1, 0–1500 m')
    expect(resourceLabel('section:abcdef123456', () => '', t)).toBe('Abschnitt abcdef12')
  })

  it('reads the project and variant from its address, and leads back to its tile', () => {
    expect(linkedRequest('?project=p&variant=v')).toEqual({ project: 'p', variant: 'v' })
    expect(linkedRequest('')).toBeNull()
    expect(projectsUrl()).toBe('../#/capacity-sim')
  })

  it('draws the blocking time stairs, compressed or as timetabled', () => {
    const analysis = {
      trains: [{ id: 'a', shift: 0 }, { id: 'b', shift: 100 }],
      input: [
        { id: 'a', kind: 'RE', blocks: [{ begin: 0, end: 100, span: [0, 0.5] }, { begin: 50, end: 200, span: [0.4, 1] }] },
        { id: 'b', kind: 'Gz', blocks: [{ begin: 300, end: 450, span: [0, 0.5] }] },
      ],
    }
    const svg = renderToStaticMarkup(<Diagram analysis={analysis} compressed fromName="X" toName="Y" />)
    expect(svg.match(/<rect/g)).toHaveLength(3)
    expect(svg).toContain('>X<')
  })

  it('marks the conflict areas and the binding elements on the schematic plan, numbered along the critical chain', () => {
    expect(resourceStretches('track:L:1500-2400', net)).toEqual([{ trackId: 'L', lo: 1500, hi: 2400 }])
    expect(resourceStretches('elsewhere', net)).toEqual([])
    const analysis = {
      areas: [{ resource: 'track:L:1500-2400', trains: ['a', 'b', 'c'], held: 300 }, { resource: 'track:C1:0-300', trains: ['a', 'b'], held: 100 }],
      binding: [
        { before: 'a', after: 'b', resource: 'track:L:1500-2400', at: 100 },
        { before: 'b', after: 'c', resource: 'track:C1:0-300', at: 200 },
        { before: 'c', after: 'd', resource: 'track:L:1500-2400', at: 300 },
      ],
    }
    const marks = planMarks(analysis, net)
    expect(marks.areas.map(a => a.trains)).toEqual([3, 2])
    expect(marks.binding.map(b => b.n)).toEqual([1, 2, 1])
    const { t } = textsFor('de')
    const svg = renderToStaticMarkup(<ConflictPlan record={net} stations={[]} marks={marks} t={t} />)
    // the net's lines, the two areas, the binding elements drawn over them, two numbers
    expect(svg).toContain('<svg')
    expect(svg.match(/stroke="#6f2dbd"/g)).toHaveLength(3)
    expect(svg).toContain('>1<')
    expect(svg).toContain('>2<')
  })

  it('sketches a station: its tracks on the schematic plan, coloured by how much they are held', () => {
    expect([0.1, 0.45, 0.7, 0.9].map(rateColor)).toEqual(['#7fbf7b', '#f1c40f', '#e67e22', '#c0392b'])
    const held = [{ resource: 'track:L:1500-2400', rate: 0.9, held: 3240, trains: ['a', 'b'] }, { resource: 'track:C1:0-300', rate: 0.1, held: 360, trains: ['a'] }]
    const { t } = textsFor('de')
    const svg = renderToStaticMarkup(<StationPlan record={net} stations={[]} held={held} language="de" label={(r) => r} t={t} />)
    expect(svg).toContain('stroke="#c0392b"')
    expect(svg).toContain('stroke="#7fbf7b"')
    expect(svg).toContain('track:L:1500-2400: 90,0 % · 2 Züge')
    expect(svg).toContain('ab 85 % belegt')
  })
})
