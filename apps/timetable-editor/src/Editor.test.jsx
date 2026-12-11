import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { stationsOf } from '@rail-across/running-times'
import { intervalCopies, newPoint, newTrain } from '@rail-across/timetables'
import { BUILT_IN } from '@rail-across/vehicles'
import { I18n, textsFor } from './i18n.js'
import Editor from './Editor.jsx'
import TrainSheet from './TrainSheet.jsx'
import Graph from './Graph.jsx'
import DispatchSection from './panels/DispatchSection.jsx'
import TimetablePanel from './panels/TimetablePanel.jsx'
import TrainsPanel from './panels/TrainsPanel.jsx'
import TimetableTable from './TimetableTable.jsx'
import LivePanel from './live/LivePanel.jsx'
import { axisOf, axisTrainOf, blocksOn, groupedByRelation, insertionIndex, linesOn, tableOn, trainLine } from './rows.js'
import { linkedRequest } from './suite.js'
import { runtimeTexts } from './runtime/texts.js'
import { marked, net } from '../../../packages/running-times/test/net.js'

const de = (node) => renderToStaticMarkup(<I18n.Provider value={textsFor('de')}>{node}</I18n.Provider>)
const { t } = textsFor('de')
const stations = stationsOf(net)

// A point names its place by id (timetables 1.0): the station of that name.
const named = (name) => stations.find(s => s.name === name)
const train = newTrain({ number: '16001', vehicle: 'osrd:emu-regional-train', departure: 7 * 3600, points: [newPoint(named('A-Dorf')), newPoint(named('B-Halt'), { stop: false }), newPoint(named('C-Stadt'))] })
const rows = [
  { key: 'station:a-dorf', name: 'A-Dorf', offset: 0, point: 0, stop: true, track: 'A1', arrival: null, departure: 25200 },
  { key: 'station:b-halt', name: 'B-Halt', offset: 1400, point: 1, stop: false, track: 'L', arrival: 25290, departure: 25290 },
  { key: 'station:c-stadt', name: 'C-Stadt', offset: 3200, point: 2, stop: true, track: 'C1', arrival: 25395, departure: null },
]
const run = {
  key: 'k', rows,
  route: { path: [{ trackId: 'A1', start: 200, end: 500 }, { trackId: 'L', start: 0, end: 2500 }, { trackId: 'C1', start: 0, end: 400 }], offsets: [0, 1400, 3200], chosen: [{ trackId: 'A1', station: 200 }, { trackId: 'L', station: 1100 }, { trackId: 'C1', station: 400 }] },
  request: { path: { length: 3200 } }, properties: { gaps: { heights: [], speed: [] } }, result: { final: { energy_consumption: 7.2e6 } },
}
const timetables = (patch = {}) => ({
  list: [{ id: 'tt', name: 'Fahrplan 2027' }], loading: false, mayAdd: true, draft: { id: 'tt', name: 'Fahrplan 2027', data: { trains: [train] }, version: 1 },
  conflict: null, ...patch,
})
const catalogue = { loading: false, entries: BUILT_IN }
const sheet = (props = {}) => de(<TrainSheet t={t} language="de" train={train} run={run} timetables={timetables()} stations={stations} catalogue={catalogue}
  record={net} net={{ lines: new Map(), bounds: null }} mayEdit update={() => {}} {...props} />)

describe('the Fahrplan-Editor', () => {
  it('loads the project\'s timetables first', () => {
    const html = de(<Editor project={{ id: 'p', title: 'Strecke' }} variant={{ name: 'Bestand' }} revision={{ number: 3 }} record={net} local={false} />)
    expect(html).toContain('Fahrplan-Editor')
    expect(html).toContain('Wird geladen')
    expect(html).toContain('liest den eingecheckten Stand')
  })

  it('has in its rail Fahrplan, Züge, Fahrtübersicht and Fahrzeit rechnen, Fahrplan first, each opened by the address', () => {
    const editor = (initial) => de(<Editor project={{ id: 'p', title: 'Strecke' }} variant={{ name: 'Bestand' }} revision={{ number: 3 }} record={net} local={false} initial={initial} />)
    const first = editor({})
    const rail = first.slice(0, first.indexOf('</nav>'))
    const order = ['Fahrplan', 'Züge', 'Fahrtübersicht', 'Fahrzeit rechnen'].map(l => rail.indexOf(`aria-label="${l}"`))
    expect(order.every(i => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(rail).not.toContain('Fahrzeit-Ergebnis')
    expect(rail).not.toContain('Bildfahrplan')
    // Fahrplan: the timetables, the infrastructure; in the middle the table, the graphical timetable and the map
    expect(first).toContain('<aside class="ui-panel" aria-label="Fahrplan">')
    // the working copy's bar the page's header, its intro behind an ⓘ
    expect(first).toMatch(/<main class="ui-workspace"><header class="tt-header"><div class="ui-wc-bar"/)
    expect(first).not.toContain('Die Fahrpläne des Projekts und die Infrastruktur')
    expect(first).toContain('Infrastruktur')
    expect(first).toContain('class="tt-panes"')
    for (const pane of ['Tabellarischer Fahrplan', 'Bildfahrplan', 'Infrastruktur']) expect(first).toContain(`<h2 class="tt-pane-head">${pane}</h2>`)
    expect(editor({ section: 'trains' })).toContain('<aside class="ui-panel" aria-label="Züge">')
    const live = editor({ section: 'live' })
    expect(live).toContain('<aside class="ui-panel" aria-label="Fahrtübersicht">')
    expect(live).toMatch(/<header class="tt-header"><div class="ui-wc-bar"/)
    expect(live.indexOf('tt-header')).toBeLessThan(live.indexOf('sim-map-wrap'))
  })

  it('computes a running time and shows its result in one panel', () => {
    const computing = de(<Editor project={{ id: 'p', title: 'Strecke' }} variant={{ name: 'Bestand' }} revision={{ number: 3 }} record={net} local={false} initial={{ section: 'runtime' }} />)
    expect(computing).toContain('<aside class="ui-panel" aria-label="Fahrzeit rechnen">')
    expect(computing.indexOf('tt-header')).toBeLessThan(computing.indexOf('sim-map-wrap'))
    expect(computing).toMatch(/<h3 class="sim-result-head"><span class="tt-info-title">Fahrzeit-Ergebnis<span class="ui-info-tip">/)
    expect(computing.match(/<aside class="ui-panel"/g)).toHaveLength(1)
    expect(computing).toContain('class="sim-stack"')
  })

  it('shows a train\'s speed and the height along its way', () => {
    const rep = { positions: [0, 3200], times: [0, 195], speeds: [0, 0], total_time: 195, energy_consumption: 7.2e6, scheduled_points: [] }
    const full = { ...run, result: { base: rep, provisional: rep, final: rep, mrsp: [{ begin: 0, end: 3200, speed: 25 }], warnings: [] } }
    const html = sheet({ run: full, chartT: runtimeTexts('de').t })
    expect(html).toContain('<h2>Geschwindigkeit und Höhe</h2>')
    expect(html).toContain('aria-label="Höhe"')
    expect(sheet()).not.toContain('Geschwindigkeit und Höhe')
  })

  it('shows a train: what it is, its way from a station to a station, its times with the stations it passes', () => {
    const html = sheet()
    expect(html).toContain('RB 16001')
    expect(html).toContain('<span>Beginn</span>')
    // begin and end offer stations only; on the way a halt as well
    const begin = html.slice(html.indexOf('<span>Beginn</span>'), html.indexOf('Unterwegs'))
    expect(begin).toContain('A-Dorf')
    expect(begin).not.toContain('B-Halt')
    expect(html).toContain('B-Halt (Haltepunkt)')
    expect(html).toContain('07:00<small>00</small>')
    expect(html).toContain('07:01<small>30</small>')
    expect(html).toContain('Hier halten')
    expect(html).toContain('59 km/h')
  })

  it('offers a buffer stop and a boundary to begin and end at, not to pass', () => {
    const ends = stationsOf(marked)
    const html = sheet({ stations: ends, record: marked })
    const begin = html.slice(html.indexOf('<span>Beginn</span>'), html.indexOf('Unterwegs'))
    expect(begin).toContain('West (Betrachtungsgrenze)')
    expect(begin).toContain('Prellbock C-Stadt Gl. 2 Ende (Prellbock)')
    const via = html.slice(html.indexOf('Unterwegs'), html.indexOf('<span>Ende</span>'))
    expect(via).not.toContain('Betrachtungsgrenze')
    expect(via).not.toContain('(Prellbock)')
  })

  it('offers the itineraries of the signalling as the way a train prefers to the next point, and says where it ran another', () => {
    const range = (trackId, startStation, endStation) => ({ anchor: 'station', trackId, startStation, endStation })
    const signalled = { ...net,
      platforms: net.platforms.map(p => (p.id === 'pB' ? { ...p, stoppingPlaceIds: ['hB'] } : p)),
      stoppingPlaces: [{ id: 'hA', name: '1', at: range('A1', 100, 300) }, { id: 'hB', name: 'B', at: range('L', 1000, 1200) }],
      signalling: { fields: {}, collections: {
      itineraries: [{ id: 'f1', name: 'A-Dorf 1 → B-Halt', startStoppingPlaceId: 'hA', targetStoppingPlaceId: 'hB', routeIds: [], path: { trackIds: ['A1', 'L'] } }],
    } } }
    const html = sheet({ record: signalled })
    expect(html).toContain('Bevorzugter Fahrweg bis B-Halt')
    expect(html).toContain('<option value="" selected="">kürzester Weg</option><option value="f1">A-Dorf 1 → B-Halt</option>')
    expect(html).not.toContain('Bevorzugter Fahrweg bis C-Stadt')
    const preferring = { ...train, points: train.points.map((p, i) => (i === 0 ? { ...p, itinerary: 'f1' } : p)) }
    const other = sheet({ record: signalled, train: preferring, run: { ...run, route: { ...run.route, preferred: ['other', null] } } })
    expect(other).toContain('Der bevorzugte Fahrweg führt nicht dorthin')
  })

  it('says what keeps a train from running', () => {
    const lonely = { ...train, points: [newPoint(named('A-Dorf')), newPoint(named('B-Halt'))] }
    const html = sheet({ train: lonely, run: { key: 'k', problems: [{ key: 'end_not_station', point: 1 }] } })
    expect(html).toContain('Ein Zug endet nur in einem Bahnhof')
    expect(html).toContain('1 offen')
  })

  it('is read only for a template that is not one\'s own', () => {
    const html = sheet({ mayEdit: false })
    expect(html).not.toContain('Hier halten')
    expect(html).not.toContain('Kopieren')
    expect(html).toMatch(/<select[^>]*disabled/)
  })

  it('offers a first timetable where the project has none', () => {
    const html = sheet({ train: null, timetables: timetables({ list: [], draft: null }) })
    expect(html).toContain('Das Projekt hat noch keinen Fahrplan')
    expect(html).toContain('Neuer Fahrplan')
  })

  it('draws the graphical timetable along a train\'s way', () => {
    const back = { ...train, id: 'b', number: '16002', category: 'RE' }
    const backRows = [...rows].reverse().map((r, i) => ({ ...r, arrival: i ? 26000 + i * 100 : null, departure: i < 2 ? 26000 + i * 100 : null }))
    const runs = new Map([[train.id, run], ['b', { rows: backRows }]])
    const html = de(<Graph t={t} trains={[train, back]} runs={runs} axisTrain={train} view={{ from: null, to: null, scale: 4 }} selected={train.id} onSelect={() => {}} />)
    expect(html).toContain('A-Dorf')
    expect(html).toContain('16001')
    expect(html).toContain('16002')
    expect(html).toContain('07:00')
    expect((html.match(/class="tt-train-line"/g) ?? []).length).toBe(2)
  })

  it('shows the timetable as a table along a train\'s way, a table for each direction', () => {
    const back = { ...train, id: 'b', number: '16002', category: 'RE' }
    const backRows = [...rows].reverse().map((r, i) => ({ ...r, arrival: i ? 26000 + i * 100 : null, departure: i < 2 ? 26000 + i * 100 : null }))
    const runs = new Map([[train.id, run], ['b', { rows: backRows }]])
    const html = de(<TimetableTable t={t} trains={[train, back]} runs={runs} axisTrain={train} selected={train.id} onSelect={() => {}} />)
    expect(html.match(/<table class="tt-ktable">/g)).toHaveLength(2)
    expect(html).toContain('<caption>A-Dorf → C-Stadt</caption>')
    expect(html).toContain('<caption>C-Stadt → A-Dorf</caption>')
    expect(html).toContain('16001')
    expect(html).toContain('16002')
    // departs at its first, passes B-Halt in italics, arrives at its last
    expect(html).toContain('07:00')
    expect(html).toMatch(/class="tt-pass"[^>]*>07:01</)
    expect(html).toContain('an 07:03')
    expect(de(<TimetableTable t={t} trains={[]} runs={new Map()} axisTrain={null} onSelect={() => {}} />)).toContain('noch keine Züge')
  })

  it('lists the trains of the timetable chosen, grouped by where they begin and end, under a new train', () => {
    const back = { ...train, id: 'b', number: '16002', departure: 8 * 3600 }
    const later = { ...train, id: 'c', number: '16003', departure: 9 * 3600 }
    const backRows = [...rows].reverse().map((r, i) => ({ ...r, arrival: i ? 29000 + i * 100 : null, departure: i < 2 ? 29000 + i * 100 : null }))
    const runs = new Map([[train.id, run], ['b', { rows: backRows }], ['c', run]])
    const sorted = [train, back, later]
    const html = de(<TrainsPanel t={t} language="de" timetables={timetables({ drafted: 0 })} sorted={sorted} train={train} setTrainId={() => {}}
      runs={runs} stations={stations} mayEdit addTrain={() => {}} />)
    expect(html).toContain('<select')
    expect(html).toContain('Fahrplan 2027')
    expect(html.indexOf('Neuer Zug')).toBeLessThan(html.indexOf('tt-group'))
    expect(html.match(/class="tt-group-head"/g)).toHaveLength(2)
    expect(html).toContain('A-Dorf → C-Stadt')
    expect(html).toContain('C-Stadt → A-Dorf')
    expect(html).not.toContain('Blockbelegung')
    const groups = groupedByRelation(sorted, runs, stations)
    expect(groups.map(g => [g.from, g.to, g.trains.map(tr => tr.number)])).toEqual([['A-Dorf', 'C-Stadt', ['16001', '16003']], ['C-Stadt', 'A-Dorf', ['16002']]])
  })

  it('shows a Takt as one row of its own, its numbers as one, its times in the hour, chosen as a whole', () => {
    const members = [train, ...intervalCopies(train, { every: 3600, count: 2 })]
    const runs = new Map(members.map(m => [m.id, run]))
    const html = de(<TrainsPanel t={t} language="de" timetables={timetables({ drafted: 0 })} sorted={members} train={train} chosenId={`takt:${train.id}`}
      setTrainId={() => {}} runs={runs} stations={stations} mayEdit addTrain={() => {}} />)
    expect(html).toContain('RB 1600x')
    expect(html).toContain('xx:00 → xx:03 · Takt 60 min')
    expect(html).toContain('aria-selected="true"')
    // its trains folded under it: unfolded by its toggle, or while one of them is chosen
    expect(html).not.toContain('RB 16003')
  })

  it('edits a Takt on a page of its own: Konflikte auflösen, Kopieren, Takt, Taktzug löschen', () => {
    const members = [train, ...intervalCopies(train, { every: 3600, count: 2 })]
    const html = sheet({ takt: { members, every: 3600, step: 2 }, runs: new Map(), canResolve: true })
    expect(html).toContain('RB 1600x')
    expect(html).toContain('Takt 60 min · 3 Züge')
    expect(html).toContain('Züge des Takts (3)')
    for (const label of ['Konflikte auflösen', 'Kopieren', 'Takt', 'Taktzug löschen']) expect(html).toContain(label)
    expect(html).not.toContain('>Löschen<')
    // a train alone: Löschen, and nothing to resolve where it runs clear
    const alone = sheet()
    expect(alone).toContain('Löschen')
    expect(alone).not.toContain('Taktzug löschen')
    expect(alone).toMatch(/disabled=""[^>]*title="Legt die Abfahrt/)
  })

  it('makes and chooses a timetable in the panel Fahrplan, with the variant it is laid on and its settings', () => {
    const html = de(<TimetablePanel t={t} language="de" timetables={timetables({ selected: 'tt', drafted: 0, mayEdit: true, trains: [train] })} sorted={[train]} runs={new Map([[train.id, run]])}
      stations={stations} mayEdit setDialog={() => {}} variants={[{ id: 'v1', name: 'Bestand' }, { id: 'v2', name: 'Planung' }]} variant={{ id: 'v1', name: 'Bestand' }}
      onVariant={() => {}} axis={train} setAxisId={() => {}} view={{ from: null, to: null, scale: 4, blocks: true }} setView={() => {}} />)
    expect(html).toContain('Neuer Fahrplan')
    expect(html).toContain('role="listbox" aria-label="Fahrpläne"')
    expect(html).toContain('Fahrplan 2027')
    expect(html).toContain('<option value="v2">Planung</option>')
    expect(html).toContain('Blockbelegung')
    expect(html).toContain('Entlang des Weges von')
  })

  it('plays the timetable in the Fahrtübersicht, without a way to the 3D viewer', () => {
    const html = de(<LivePanel t={t} record={net} sorted={[]} runs={new Map()} colors={new Map()} play={{ time: null, playing: false, speed: 60, sections: 'occupied' }}
      setPlay={() => {}} span={null} onFocus={() => {}} />)
    expect(html).toContain('<aside class="ui-panel" aria-label="Fahrtübersicht">')
    expect(html).not.toMatch(/3D/)
  })
})

describe('what it shows of runs', () => {
  it('splits the trains along an axis by the way they run, and takes the axis of the train chosen or the first run', () => {
    const axis = axisOf(rows)
    const back = { ...train, id: 'b' }
    const runs = new Map([[train.id, run], ['b', { rows: [...rows].reverse() }], ['x', { rows: [rows[0]] }]])
    const { forward, backward } = tableOn(axis, [train, back, { id: 'x' }], runs)
    expect(forward.map(c => c.train.id)).toEqual([train.id])
    expect(backward.map(c => c.train.id)).toEqual(['b'])
    expect([...forward[0].at.keys()]).toEqual([0, 1, 2])
    expect(axisTrainOf([train, back], runs, 'b', train)).toBe(back)
    expect(axisTrainOf([train, back], runs, null, null)).toBe(train)
    expect(axisTrainOf([train], new Map(), null, train)).toBe(null)
  })

  it('lays trains on the axis of one, broken where they leave it', () => {
    const axis = axisOf(rows)
    expect(axis.map(s => [s.name, s.at])).toEqual([['A-Dorf', 0], ['B-Halt', 1400], ['C-Stadt', 3200]])
    expect(linesOn(axis, rows)).toEqual([[{ i: 0, t: 25200 }, { i: 1, t: 25290 }, { i: 2, t: 25395 }]])
    const elsewhere = [rows[0], { ...rows[1], key: 'station:x' }, rows[2]]
    expect(linesOn(axis, elsewhere)).toEqual([])
  })

  it('puts a stop at a station passed among the points, and says a train in a line', () => {
    expect(insertionIndex(run, 1400)).toBe(2)
    expect(insertionIndex(run, 700)).toBe(1)
    expect(trainLine(train, run)).toBe('A-Dorf 07:00 → C-Stadt 07:03')
    expect(trainLine(train, null, stations)).toBe('A-Dorf 07:00 → C-Stadt')
  })

  it('reads its address', () => {
    expect(linkedRequest('?project=p&variant=v&timetable=tt&train=x')).toEqual({ action: 'open', project: 'p', variant: 'v', timetable: 'tt', train: 'x', section: null })
    expect(linkedRequest('?variant=v')).toBeNull()
  })

  it('sets what happens where two trains need one block: they wait, the kinds first in the order set, or only the conflicts are said', () => {
    const tt = (dispatch) => timetables({ trains: [train, { ...train, id: 'x', category: 'Sonder' }], draft: { id: 'tt', name: 'F', data: { trains: [], dispatch }, version: 1 } })
    const waiting = de(<DispatchSection t={t} timetables={tt({ mode: 'wait', priority: 'category' })} mayEdit />)
    expect(waiting).toContain('Fahrstraßen stellen: Züge kreuzen, weichen aus oder warten')
    expect(waiting).toContain('Nach Zuggattung')
    // the kinds set first, then the trains' own
    expect(waiting.indexOf('>ICE<')).toBeLessThan(waiting.indexOf('>RB<'))
    expect(waiting.indexOf('>Lz<')).toBeLessThan(waiting.indexOf('>Sonder<'))
    expect(waiting).toContain('Vorsignalabstand [m]')
    const showing = de(<DispatchSection t={t} timetables={tt({ mode: 'show' })} mayEdit />)
    expect(showing).not.toContain('Vorrang')
  })

  it('lays a train\'s blocking times on the axis of the graphical timetable', () => {
    const axis = axisOf(rows)
    const held = blocksOn(axis, rows, [{ index: 0, from: 0, reach: 700, begin: 25190, end: 25260 }, { index: 1, from: 700, reach: 3200, begin: 25240, end: 25400 }])
    expect(held.map(b => [Math.round(b.a0), Math.round(b.a1), b.block])).toEqual([[0, 700, 0], [700, 3200, 1]])
  })

  it('says in a train\'s sheet where it waits for a block, and for whom', () => {
    const waiting = { ...run, blocks: [{ index: 0, signalId: null }, { index: 1, signalId: null }], waits: [{ offset: 0, point: 0, wait: 90, because: ['y'] }], conflicts: [], delay: 95 }
    const html = sheet({ run: waiting, titles: new Map([['y', 'ICE 1']]) })
    expect(html).toContain('Blockbelegung')
    expect(html).toContain('Fährt 1 min 30 s später ab – wegen ICE 1')
  })

  it('names the stop a train waits at on its way, beside its conflicts', () => {
    const waiting = {
      ...run, blocks: [{ index: 0, signalId: null }, { index: 1, signalId: null }],
      waits: [{ offset: 1400, point: 1, wait: 420, because: ['y'] }],
      conflicts: [{ other: 'y', block: 1, begin: 25300, end: 25320 }], delay: 420,
    }
    const html = sheet({ run: waiting, titles: new Map([['y', 'ICE 1']]) })
    expect(html).toContain('Hält in B-Halt 7 min länger – wegen ICE 1')
    expect(html).toContain('1 Konflikt(e) mit anderen Zügen')
  })
})
