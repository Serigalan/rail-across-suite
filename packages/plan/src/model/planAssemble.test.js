import { describe, it, expect } from 'vitest'
import { assembleSchematic, assembleSite, planDate, planFileBase, titleBlockOf } from './planAssemble'
import { normalizeHeader } from './planHeader'
import { gradientColor } from './speedColors'
import { tracks, switches, platforms } from '@rail-across/core/test/schematicFixture.js'

// Keys come back as they are, so the test reads what was asked for.
const t = (key) => key
const header = (over = {}) => ({ ...normalizeHeader(null), ...over })
const project = { title: 'Musterstrecke', creator: 'J. Wolf', tracks, switches, platforms, kmLines: [], endMarks: [] }

describe('the title block', () => {
  it('states plane, height system and paper of the project', () => {
    const block = titleBlockOf({ legend: 'L', kind: 'K', scale: '1:1000', lines: ['Blatt'] },
      { project, header: header(), paperKey: '297x970', t, language: 'de' })
    expect(block).toMatchObject({ title: 'Musterstrecke', legend: 'L', kind: 'K', epsg: '25832', heightEpsg: '7837', format: '297 × 970 mm' })
    // Drawn today by whoever made the project, unless the header says otherwise.
    expect(block.staff[0].name).toBe('J. Wolf')
    expect(block.full).toBeUndefined()
  })

  it('fills the detailed block, with the network as its sketch', () => {
    const block = titleBlockOf({ legend: '', kind: 'K', scale: '-', lines: ['Blatt'] },
      { project, header: header({ style: 'full', code: 'MS' }), paperKey: '297x970', t, language: 'de' })
    expect(block).toMatchObject({ full: true, scale: '-', code: 'MS', subtitle: 'K' })
    expect(block.sketch.lines.length).toBe(tracks.length)
    expect(block.systems[0]).toEqual(['plan_system_position', 'EPSG 25832'])
  })

  it('leaves the EPSG codes out where the header switches them off', () => {
    const ask = (over) => titleBlockOf({ legend: '', kind: 'K', scale: '1:1000', lines: ['Blatt'] },
      { project, header: header(over), paperKey: '297x970', t, language: 'de' })
    expect(ask({}).epsg).toBe('25832')
    expect(ask({ showEpsg: false }).epsg).toBeNull()
    // The detailed block: the paper alone below the planner.
    expect(ask({ style: 'full', showEpsg: false }).systems).toEqual([['plan_system_format', '297 × 970 mm']])
    expect(ask({ style: 'full' }).systems).toHaveLength(3)
  })

  it('writes the compact block\'s three rows as the title block says, an empty one as preset', () => {
    const preset = titleBlockOf({ legend: '', kind: 'K', scale: '1:1000', lines: ['Blatt {i} / {n}', 'Höhen: DHHN2016'] },
      { project, header: header(), paperKey: '297x970', t, language: 'de' })
    expect(preset.title).toBe('Musterstrecke')
    expect(preset.lines).toEqual(['Blatt {i} / {n}', 'Höhen: DHHN2016'])
    const own = titleBlockOf({ legend: '', kind: 'K', scale: '1:1000', lines: ['Blatt {i} / {n}', 'Höhen: DHHN2016'] },
      { project, header: header({ lines: ['Ausbau Musterstrecke', '', 'km {range}, Entwurf'] }), paperKey: '297x970', t, language: 'de' })
    expect(own.title).toBe('Ausbau Musterstrecke')
    expect(own.lines).toEqual(['Blatt {i} / {n}', 'km {range}, Entwurf'])
    // The full block keeps its own title.
    const full = titleBlockOf({ legend: '', kind: 'K', scale: '1:1000', lines: [] },
      { project, header: header({ style: 'full', lines: ['Anders', '', ''] }), paperKey: '297x970', t, language: 'de' })
    expect(full.title).toBe('Musterstrecke')
  })

  it('presets the compact block\'s rows by the plan', async () => {
    const { compactLines } = await import('./planAssemble')
    expect(compactLines(project, 'site', t)).toEqual(['Musterstrecke', 'plan_sheet_of  ·  {range}', expect.stringMatching(/^plan_field_heights: /)])
    expect(compactLines(project, 'schematic', t)).toEqual(['Musterstrecke', 'plan_sheet_of', ''])
  })

  it('writes a calendar date as the language does', () => {
    expect(planDate('2026-10-02', 'de')).toBe('02.10.2026')
    expect(planDate('2026-10-02', 'en')).toBe('02/10/2026')
    expect(planDate('Okt. 2026', 'de')).toBe('Okt. 2026')
  })
})

describe('assembling a plan', () => {
  const o = {
    kind: 'site', scaleKey: '1000', schematicScaleKey: '10000', corridor: 300, paperKey: '297x970',
    mode: 'auto', rotation: 0, leadTrackId: '', split: true, overlap: 50, background: 'none',
    show: { mainPoints: true, labels: true, switches: true, trackNames: true, kilometrage: false },
    schematicShow: { km: false, switches: true, trackNames: true, platforms: true },
    header: header(),
  }

  it('lays the site plan on sheets along the tracks', async () => {
    const { plan, layout } = await assembleSite(project, o, { t, language: 'de' })
    expect(plan.sheets.length).toBe(layout.sheets.length)
    expect(plan.sheets.length).toBeGreaterThan(0)
  })

  it('draws the overview as a strip', () => {
    const { plan, layout } = assembleSchematic(project, { ...o, kind: 'schematic' }, { t, language: 'de' })
    expect(plan.sheets).toHaveLength(1)
    expect(layout.fits).toBe(true)
  })

  // Every item of a plan's sheets, groups opened.
  const flat = (items) => items.flatMap(it => (it.type === 'group' ? flat(it.items) : [it]))
  const drawn = (plan) => plan.sheets.flatMap(sh => flat(sh.items))
  const withSpeeds = { ...project, tracks: tracks.map((tr, i) => ({ ...tr, elements: tr.elements.map(el => ({ ...el, speed: i % 2 ? 80 : 70 })) })) }
  const coloured = (plan) => drawn(plan).filter(it => it.type === 'path' && it.stroke === gradientColor(0))
  const speedLabels = (plan) => drawn(plan).filter(it => it.type === 'text' && /km\/h$/.test(it.parts.map(p => p.t).join('')))

  it('draws the scaled overview at 1:5000 or 1:10000 with the tracks alone: no main points, no design values', async () => {
    const overview = { ...o, kind: 'overview', overviewScaleKey: '10000', overviewShow: { trackNames: false, speeds: false } }
    const { plan } = await assembleSite(withSpeeds, overview, { t, language: 'de' })
    const texts = drawn(plan).filter(it => it.type === 'text' && it.prio > 0)
    expect(texts).toEqual([])
    // The scale bar four segments of 200 m.
    expect(drawn(plan).some(it => it.type === 'text' && it.parts.some(p => p.t === '800 m'))).toBe(true)
    expect(planFileBase(project, overview, t)).toBe('Musterstrecke_plan_overview_file_1-10000')
    // No line above the title block saying what an overview is.
    expect(drawn(plan).some(it => it.type === 'text' && it.parts.some(p => /plan_overview_legend|plan_legend/.test(p.t)))).toBe(false)
    const site = await assembleSite(withSpeeds, o, { t, language: 'de' })
    expect(drawn(site.plan).some(it => it.type === 'text' && it.parts.some(p => p.t === 'plan_legend'))).toBe(true)
  })

  it('colours the speeds where asked for, each run labelled once — in the overview and in the site plan', async () => {
    const overview = { ...o, kind: 'overview', overviewScaleKey: '5000', overviewShow: { trackNames: false, speeds: true } }
    const { plan } = await assembleSite(withSpeeds, overview, { t, language: 'de' })
    expect(coloured(plan).length).toBeGreaterThan(0)
    expect(new Set(speedLabels(plan).map(it => it.parts[0].t))).toEqual(new Set(['70 km/h', '80 km/h']))
    const site = await assembleSite(withSpeeds, { ...o, show: { ...o.show, speeds: true } }, { t, language: 'de' })
    expect(coloured(site.plan).length).toBeGreaterThan(0)
    const plain = await assembleSite(withSpeeds, o, { t, language: 'de' })
    expect(coloured(plain.plan)).toEqual([])
    expect(speedLabels(plain.plan)).toEqual([])
  })

  it('draws what the tool adds on each sheet, where its tracks are, with the rest of the drawing', async () => {
    const asked = []
    // A stroke every 20 m along the first track: those on a sheet are drawn there.
    const extras = (ctx) => {
      asked.push(ctx.at(tracks[0].id, 10), ctx.at('no-such-track', 10))
      // 100 m at 1:1000: a point every millimetre.
      expect(ctx.along(tracks[0].id, 50, 150)).toHaveLength(101)
      expect(ctx.along('no-such-track', 0, 10)).toEqual([])
      return Array.from({ length: 100 }, (_, i) => ctx.at(tracks[0].id, i * 20)).filter(Boolean)
        .map(p => ({ type: 'path', d: [['M', p.x, p.y], ['L', p.x + 1, p.y]], stroke: '#123456', width: 1, dash: null, fill: null, opacity: 1 }))
    }
    const { plan } = await assembleSite(project, o, { t, language: 'de', extras })
    expect(asked.length).toBe(2 * plan.sheets.length)
    expect(asked[1]).toBeNull()
    expect(asked[0]).toMatchObject({ x: expect.any(Number), y: expect.any(Number), angle: expect.any(Number) })
    // Inside the clipped drawing, not on the sheet's furniture.
    const groups = plan.sheets.flatMap(sh => sh.items.filter(it => it.type === 'group'))
    expect(groups.some(g => g.items.some(it => it.stroke === '#123456'))).toBe(true)
  })

  it('names the file after the project, the kind and the scale', () => {
    expect(planFileBase(project, o, t)).toBe('Musterstrecke_1-1000')
    expect(planFileBase({ title: 'A B' }, { ...o, kind: 'schematic' }, t)).toBe('A_B_plan_schematic_file_1-10000')
  })
})

describe('the compact title block over the drawing', () => {
  it('has nothing drawn or written behind it: cut out of the clip, in the PDF and the SVG alike', async () => {
    const { renderSvg } = await import('./planSvg')
    const o = {
      kind: 'site', scaleKey: '1000', paperKey: '297x970', mode: 'route', split: true, overlap: 50, background: 'none',
      show: { mainPoints: true, labels: true, switches: true, trackNames: true, kilometrage: false }, header: header(),
    }
    const { plan } = await assembleSite(project, o, { t, language: 'de' })
    const group = plan.sheets[0].items.find(i => i.type === 'group')
    const [pageW, pageH] = [plan.pageW, plan.pageH]
    expect(group.clip.cut).toEqual([{ x: pageW - 5 - 180, y: pageH - 5 - 52, w: 180, h: 52 }])
    const box = group.clip.cut[0]
    for (const t of group.items.filter(i => i.type === 'text')) {
      const inside = t.x > box.x && t.x < box.x + box.w && t.y > box.y && t.y < box.y + box.h
      expect(inside).toBe(false)
    }
    expect(renderSvg(plan, 0)).toContain('clip-rule="evenodd"')
  })
})

describe('the vector backdrop on the plan', () => {
  it('draws the buildings, rivers and roads under the tracks, and says whose they are', async () => {
    const { fromGeojsonVt } = await import('@maplibre/vt-pbf')
    const bytes = fromGeojsonVt({
      // One building as large as the tile, so every sheet shows some of it.
      building: { features: [{ type: 3, tags: {}, geometry: [[[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]]] }] },
    })
    const fetchImpl = async (url) => (url.endsWith('/planet')
      ? { ok: true, json: async () => ({ tiles: ['https://t/{z}/{x}/{y}.pbf'] }) }
      : { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })
    const o = {
      kind: 'site', scaleKey: '1000', paperKey: '297x970', mode: 'route', split: true, overlap: 50, background: 'vector',
      show: { mainPoints: true, labels: true, switches: true, trackNames: true, kilometrage: false }, header: header(),
    }
    const { plan } = await assembleSite(project, o, { t, language: 'de', fetchImpl })
    const group = plan.sheets[0].items.find(i => i.type === 'group')
    const firstTrack = group.items.findIndex(i => i.type === 'path' && !i.fill)
    const buildings = group.items.filter(i => i.fill === '#f7c1bb')
    expect(buildings.length).toBeGreaterThan(0)
    expect(group.items.indexOf(buildings[buildings.length - 1])).toBeLessThan(firstTrack)
    expect(plan.sheets[0].items.some(i => i.type === 'text' && i.parts[0].t === 'plan_attribution_osm')).toBe(true)
  })
})

describe('all sheets as one SVG for Inkscape', () => {
  it('lays the sheets one below the other, each an Inkscape page and a layer, the backdrop a group of its own', async () => {
    const { renderSvgPages } = await import('./planSvg')
    const { fromGeojsonVt } = await import('@maplibre/vt-pbf')
    const bytes = fromGeojsonVt({
      building: { features: [{ type: 3, tags: {}, geometry: [[[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]]] }] },
    })
    const fetchImpl = async (url) => (url.endsWith('/planet')
      ? { ok: true, json: async () => ({ tiles: ['https://t/{z}/{x}/{y}.pbf'] }) }
      : { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })
    const o = {
      kind: 'site', scaleKey: '500', paperKey: '297x594', mode: 'route', split: true, overlap: 50, background: 'vector',
      show: { mainPoints: true, labels: true, switches: true, trackNames: true, kilometrage: false }, header: header(),
    }
    const { plan } = await assembleSite(project, o, { t, language: 'de', fetchImpl })
    const n = plan.sheets.length
    expect(n).toBeGreaterThan(1)
    const svg = renderSvgPages(plan, { sheet: (i) => `Blatt ${i + 1}`, backdrop: 'Hintergrund', plan: 'Plan' })
    expect(svg.startsWith('<?xml')).toBe(true)
    expect(svg).toContain('xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"')
    // The document is the first page, as Inkscape reads it; the others lie below it.
    expect(svg).toMatch(/<svg [^>]*width="594mm" height="297mm" viewBox="0 0 594 297"/)
    expect(svg).toContain('<inkscape:page id="page1" x="0" y="0" width="594" height="297"')
    expect(svg).toContain(`<inkscape:page id="page${n}" x="0" y="${(n - 1) * 317}" width="594" height="297"`)
    expect(svg.match(/<inkscape:page /g)).toHaveLength(n)
    expect(svg.match(/inkscape:groupmode="layer"/g)).toHaveLength(n)
    expect(svg).toContain(`inkscape:label="Blatt ${n}"`)
    expect(svg).toContain(`transform="translate(0 ${(n - 1) * 317})"`)
    expect(svg.match(/inkscape:label="Hintergrund"/g)).toHaveLength(n)
    // Every clip has a name of its own across the whole document.
    const clips = [...svg.matchAll(/<clipPath id="([^"]+)"/g)].map(m => m[1])
    expect(new Set(clips).size).toBe(clips.length)
  })
})
