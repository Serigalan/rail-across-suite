import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { newVehicle } from '@rail-across/vehicles'
import { runWith, stationTargets, stationsOf } from '@rail-across/running-times'
import { marked, net, WASM } from '../../running-times/test/net.js'
import {
  copyTrain, formatClock, itineraryOptions, numberStepOf, remadeTakt, shiftTrain, taktClock, taktGroups, taktNumber, newPoint, newTrain, numberAfter, parseClock, routePoints, runTrain, intervalCopies, stopsIn, trainProblems, trainRequest, trainTitle, TURNAROUND, withScenariosOfItsTrains,
} from './timetable.js'

const stations = stationsOf(net)
// A point names its place by id (timetables 1.0): the place of that name in the nets of the tests, else one no net has.
const known = [...stations, ...stationsOf(marked)]
const placeNamed = (name) => known.find(s => s.name === name) ?? { id: `missing:${name}`, kind: 'station' }
const asPoint = ({ track, itinerary, ...rest } = {}) => ({ ...rest, ...(track !== undefined ? { trackId: track } : {}), ...(itinerary !== undefined ? { itineraryId: itinerary } : {}) })
const train = (points, patch = {}) => newTrain({ number: '16001', vehicle: 'v', departure: parseClock('7:00'), points: points.map(([station, p]) => newPoint(placeNamed(station), asPoint(p))), ...patch })

describe('a train of the timetable', () => {
  it('begins and ends at a station only', () => {
    expect(trainProblems(train([['A-Dorf'], ['C-Stadt']]), stations)).toEqual([])
    expect(trainProblems(train([['A-Dorf'], ['B-Halt']]), stations)).toEqual([{ key: 'end_not_station', point: 1 }])
    expect(trainProblems(train([['B-Halt'], ['C-Stadt']]), stations)).toEqual([{ key: 'start_not_station', point: 0 }])
    // a halt on the way is a stop like any
    expect(trainProblems(train([['A-Dorf'], ['B-Halt'], ['C-Stadt']]), stations)).toEqual([])
  })

  it('begins and ends at a buffer stop or a boundary too, and passes neither', () => {
    const ends = stationsOf(marked)
    const stop = 'Prellbock C-Stadt Gl. 2 Ende'
    expect(trainProblems(train([['West'], [stop]]), ends)).toEqual([])
    expect(trainProblems(train([['A-Dorf'], ['West'], ['C-Stadt']]), ends)).toEqual([{ key: 'end_on_the_way', point: 1 }])
  })

  it('names its places by their ids, shown by their names (timetables 1.0)', () => {
    const a = stations.find(s => s.name === 'A-Dorf'), c = stations.find(s => s.name === 'C-Stadt')
    const byId = newTrain({ vehicle: 'v', points: [newPoint(a), newPoint(c)] })
    expect(byId.points.map(p => p.operationalPointId)).toEqual([a.id, c.id])
    expect(newPoint(stationsOf(marked).find(s => s.name === 'West'))).toMatchObject({ endMarkId: 'mW' })
    // renamed on the variant: the point still finds it by its id, and is shown by the name it was given
    const renamed = stations.map(s => (s.id === c.id ? { ...s, name: 'C-City' } : s))
    expect(trainProblems(byId, renamed)).toEqual([])
    expect(routePoints(net, renamed, byId)[1].map(l => l.trackId)).toEqual(['C1', 'C1', 'C2', 'C2'])
    // a place the variant lacks is missing, whatever its name
    expect(trainProblems(byId, stations.filter(s => s.id !== c.id))).toEqual([{ key: 'station_missing', point: 1 }])
  })

  it('names stations and tracks the variant has, a vehicle and a margin that reads', () => {
    expect(trainProblems(train([['A-Dorf']]), stations)).toEqual([{ key: 'too_few_points' }])
    expect(trainProblems(train([['A-Dorf'], ['Z-Ort']]), stations)).toEqual([{ key: 'station_missing', point: 1 }])
    expect(trainProblems(train([['A-Dorf', { track: 'C2' }], ['C-Stadt']]), stations)).toEqual([{ key: 'track_missing', point: 0 }])
    expect(trainProblems(train([['A-Dorf'], ['C-Stadt']], { margin: 'viel' }), stations, { vehicle: false }).map(p => p.key)).toEqual(['no_vehicle', 'margin_invalid'])
  })

  it('keeps its construction scenarios naming only trains it has', () => {
    const data = { trains: [{ id: 'a' }], scenarios: [{ id: 's', name: 'S', cancelledTrainIds: ['a', 'gone'], diversions: [{ trainId: 'gone', points: [] }] }] }
    expect(withScenariosOfItsTrains(data).scenarios).toEqual([{ id: 's', name: 'S', cancelledTrainIds: ['a'], diversions: [] }])
    expect(withScenariosOfItsTrains({ trains: [] })).toEqual({ trains: [] })
  })

  it('reads and writes clock times', () => {
    expect(parseClock('7:05')).toBe(25500)
    expect(parseClock('07:05:30')).toBe(25530)
    expect(parseClock('0705')).toBe(25500)
    expect(parseClock('25:10')).toBe(90600)
    expect(parseClock('7:65')).toBeNull()
    expect(formatClock(25530)).toBe('07:05')
    expect(formatClock(25530, { seconds: true })).toBe('07:05:30')
  })

  it('is copied in a Takt, its number counted on', () => {
    const t = train([['A-Dorf', { departure: parseClock('7:00') }], ['C-Stadt']])
    expect(numberAfter('16001', 2)).toBe('16003')
    expect(numberAfter('RB 7', 1)).toBe('RB 8')
    expect(numberAfter('Sonder', 1)).toBe('Sonder')
    const copies = intervalCopies(t, { every: 3600, count: 2 })
    expect(copies.map(c => [c.number, formatClock(c.departure), formatClock(c.points[0].departure)])).toEqual([['16003', '08:00', '08:00'], ['16005', '09:00', '09:00']])
    expect(new Set([t.id, ...copies.map(c => c.id)]).size).toBe(3)
    expect(copyTrain(t).points[0].id).not.toBe(t.points[0].id)
    expect(trainTitle({ ...t, name: 'Bummler' })).toBe('RB 16001 · Bummler')
  })
})

describe('the Takts of a timetable', () => {
  const t = train([['A-Dorf', { departure: parseClock('7:00') }], ['C-Stadt']])
  const ids = (groups) => groups.map(g => [g.train.number, g.followers.map(f => f.number), g.every ?? null])

  it('shows a Takt as its first train, the others after it', () => {
    const copies = intervalCopies(t, { every: 1800, count: 3 })
    const other = { ...copyTrain(t, { number: '7' }), category: 'RE' }
    expect(ids(taktGroups([t, other, ...copies]))).toEqual([['16001', ['16003', '16005', '16007'], 1800], ['7', [], null]])
  })

  it('lets a copy changed on its own, and a copy at the same time, run alone', () => {
    const [a, b, c] = intervalCopies(t, { every: 3600, count: 3 })
    const changed = { ...b, name: 'Sonderzug' }
    expect(ids(taktGroups([t, a, changed, c]))).toEqual([['16001', ['16003'], 3600], ['16005', [], null], ['16007', [], null]])
    // copied, not repeated: the same time, no Takt
    expect(ids(taktGroups([t, copyTrain(t, { number: '16003' })]))).toEqual([['16001', [], null], ['16003', [], null]])
  })

  it('says a Takt as one: its numbers, its times in the hour', () => {
    expect(taktNumber(['757301', '757303', '757319'])).toBe('7573xx')
    expect(taktNumber(['757301', '757303'])).toBe('75730x')
    expect(taktNumber(['16001'])).toBe('16001')
    expect(taktNumber(['9', '11'])).toBe('9')
    expect(taktClock(parseClock('7:58'), 3600)).toBe('xx:58')
    expect(taktClock(parseClock('7:58'), 1800)).toBe('xx:28/58')
    expect(taktClock(parseClock('7:58'), 5400)).toBe('07:58')
  })

  it('makes a Takt anew from its first train, its trains keeping their ids', () => {
    const members = [t, ...intervalCopies(t, { every: 3600, count: 2 })]
    expect(numberStepOf(members[0].number, members[1].number)).toBe(2)
    const later = shiftTrain({ ...t, name: 'Bummler' }, 600)
    expect(formatClock(later.points[0].departure)).toBe('07:10')
    expect(later.points[0].id).toBe(t.points[0].id)
    const remade = remadeTakt(later, members, { every: 1800, count: 3, numberStep: 2 })
    expect(remade.map(m => [m.number, formatClock(m.departure), m.name])).toEqual([
      ['16001', '07:10', 'Bummler'], ['16003', '07:40', 'Bummler'], ['16005', '08:10', 'Bummler'], ['16007', '08:40', 'Bummler'],
    ])
    expect(remade.slice(0, 3).map(m => m.id)).toEqual(members.map(m => m.id))
    expect(remade[1].points[0].id).toBe(members[1].points[0].id)
    expect(ids(taktGroups(remade))).toEqual([['16001', ['16003', '16005', '16007'], 1800]])
    // fewer trains: the last ones go
    expect(remadeTakt(t, members, { every: 3600, count: 1, numberStep: 2 }).map(m => m.id)).toEqual(members.slice(0, 2).map(m => m.id))
  })
})

describe('where a train stops', () => {
  // C-Stadt's track 1 with a stopping place beyond its platform too, for the trains that carry no passengers
  const sidings = { ...net, stoppingPlaces: [...net.stoppingPlaces, { id: 'hC3', name: '3', operationalPointId: 'op-c', at: { anchor: 'station', trackId: 'C1', startStation: 520, endStation: 590 } }] }
  const at = (t, i) => routePoints(sidings, stations, t)[i]

  it('stands 10 m before the end of a stopping place the way it runs, at its middle where it is shorter than 20 m', () => {
    expect(stopsIn({ at: { trackId: 'C1', startStation: 300, endStation: 500 } })).toEqual([
      { trackId: 'C1', station: 490, direction: 'up' }, { trackId: 'C1', station: 310, direction: 'down' },
    ])
    expect(stopsIn({ at: { trackId: 'C1', startStation: 300, endStation: 312 } }).map(l => l.station)).toEqual([306, 306])
  })

  it('stops, carrying passengers, at a stopping place at a platform only; else at any', () => {
    expect(at(train([['A-Dorf'], ['C-Stadt', { track: 'C1' }]]), 1)).toEqual(stopsIn(sidings.stoppingPlaces[2]))
    expect(at(train([['A-Dorf'], ['C-Stadt', { track: 'C1' }]], { category: 'Gz' }), 1).map(l => l.station)).toEqual([490, 310, 580, 530])
    // the halt's stopping place on the open line, named by its platform
    expect(at(train([['A-Dorf'], ['B-Halt'], ['C-Stadt']]), 1).map(l => [l.trackId, l.station])).toEqual([['L', 1190], ['L', 1010]])
    // where it passes, any track of the station
    expect(at(train([['A-Dorf'], ['C-Stadt', { stop: false }], ['C-Stadt']]), 1)).toEqual(stationTargets(stations.find(s => s.name === 'C-Stadt'), { stop: false }))
  })

  it('says where there is no stopping place it may stop at', () => {
    const bare = { ...sidings, stoppingPlaces: sidings.stoppingPlaces.filter(h => h.id === 'hA' || h.id === 'hC3') }
    const problems = (t) => trainProblems(t, stations, { record: bare })
    expect(problems(train([['A-Dorf'], ['C-Stadt']]))).toEqual([{ key: 'no_platform_stop', point: 1 }])
    expect(problems(train([['A-Dorf'], ['C-Stadt']], { category: 'Gz' }))).toEqual([])
    expect(problems(train([['A-Dorf'], ['C-Stadt', { track: 'C2' }]], { category: 'Gz' }))).toEqual([{ key: 'no_stopping_place', point: 1 }])
    // a pass needs none
    expect(problems(train([['A-Dorf'], ['B-Halt', { stop: false }], ['C-Stadt']], { category: 'Gz' }))).toEqual([])
  })
})

describe('the way a train prefers', () => {
  // Stopping places on A-Dorf's track 1 and at C-Stadt's two platforms; an itinerary to each, and one whose run does not lead there.
  const range = (trackId, startStation, endStation) => ({ anchor: 'station', trackId, startStation, endStation })
  // The stopping places the core's, each platform naming the one at it (decision 0006).
  const signalled = {
    ...net,
    platforms: net.platforms.map(p => ({ pC1: { ...p, stoppingPlaceIds: ['hC1'] }, pC2: { ...p, stoppingPlaceIds: ['hC2'] } }[p.id] ?? p)),
    stoppingPlaces: [
      { id: 'hA', name: '1', at: range('A1', 100, 300) },
      { id: 'hC1', name: '1', at: range('C1', 300, 500) },
      { id: 'hC2', name: '2', at: range('C2', 300, 500) },
    ],
    signalling: {
      fields: {},
      collections: {
        itineraries: [
          { id: 'f1', startStoppingPlaceId: 'hA', targetStoppingPlaceId: 'hC1', routeIds: [], path: { trackIds: ['A1', 'L', 'C1'] } },
          { id: 'f2', startStoppingPlaceId: 'hA', targetStoppingPlaceId: 'hC2', routeIds: [], path: { trackIds: ['A1', 'L', 'C2'] } },
          { id: 'f3', startStoppingPlaceId: 'hA', targetStoppingPlaceId: 'hC2', routeIds: [], path: { trackIds: ['A1', 'L', 'C1'] } },
        ],
      },
    },
  }
  const vehicle = newVehicle('Triebzug')
  const ends = (t) => trainRequest(signalled, stations, t, vehicle).route

  it('offers the itineraries from a stopping place of the one station to one of the next, on the tracks asked for', () => {
    expect(itineraryOptions(signalled, stations, train([['A-Dorf'], ['C-Stadt']]), 0).map(i => i.id)).toEqual(['f1', 'f2', 'f3'])
    expect(itineraryOptions(signalled, stations, train([['A-Dorf'], ['C-Stadt', { track: 'C1' }]]), 0).map(i => i.id)).toEqual(['f1'])
  })

  it('takes the way it prefers, else the shortest, and says which', () => {
    const route = ends(train([['A-Dorf', { itinerary: 'f2' }], ['C-Stadt']]))
    expect(route.path.map(p => p.trackId)).toEqual(['A1', 'L', 'C2'])
    expect(route.preferred).toEqual(['taken'])
    // One whose run does not lead to its target is not taken; one the variant lacks neither.
    expect(ends(train([['A-Dorf', { itinerary: 'f3' }], ['C-Stadt']])).preferred).toEqual(['other'])
    expect(ends(train([['A-Dorf', { itinerary: 'gone' }], ['C-Stadt']])).preferred).toEqual(['missing'])
    expect(ends(train([['A-Dorf'], ['C-Stadt']])).preferred).toEqual([null])
  })
})

describe('a train\'s way and request, made once', () => {
  const vehicle = newVehicle('Triebzug')

  it('gives the trains of a Takt one way and one request: they differ only in when they run', () => {
    const first = train([['A-Dorf'], ['B-Halt', { stop: true }], ['C-Stadt']])
    const [next] = intervalCopies(first, { every: 3600, count: 1 })
    const a = trainRequest(net, stations, first, vehicle), b = trainRequest(net, stations, next, vehicle)
    expect(b.route).toBe(a.route)
    expect(b.request).toBe(a.request)
  })

  it('keeps the way where the train waits, and makes the request again', () => {
    const tr = train([['A-Dorf'], ['B-Halt', { stop: true }], ['C-Stadt']])
    const free = trainRequest(net, stations, tr, vehicle)
    const waiting = trainRequest(net, stations, tr, vehicle, [{ offset: free.route.offsets[1], wait: 120, point: 1 }])
    expect(waiting.route).toBe(free.route)
    expect(waiting.request).not.toBe(free.request)
    expect(waiting.schedule.find(s => s.point === 1).duration - free.schedule.find(s => s.point === 1).duration).toBe(120)
  })

  it('looks for the way again where the train stops elsewhere, or is another kind', () => {
    const tr = train([['A-Dorf'], ['C-Stadt']])
    const a = trainRequest(net, stations, tr, vehicle)
    expect(trainRequest(net, stations, { ...tr, points: [tr.points[0], { ...tr.points[1], trackId: 'C2' }] }, vehicle).route).not.toBe(a.route)
    expect(trainRequest(net, stations, { ...tr, category: 'Gz' }, vehicle).route).not.toBe(a.route)
  })
})

describe.skipIf(!existsSync(WASM))('a train run', () => {
  const simulate = async (request) => {
    const { instance } = await WebAssembly.instantiate(readFileSync(WASM))
    return runWith(instance.exports, request)
  }
  const vehicle = newVehicle('Triebzug')

  it('has a row for each station along its way, stops and passes timed', async () => {
    const t = train([['A-Dorf'], ['B-Halt', { dwell: 30 }], ['C-Stadt', { track: 'C2' }]])
    const run = await runTrain(net, stations, t, vehicle, simulate)
    expect(run.rows.map(r => [r.name, r.point, r.stop, r.track])).toEqual([['A-Dorf', 0, true, 'A1'], ['B-Halt', 1, true, 'L'], ['C-Stadt', 2, true, 'C2']])
    const [a, b, c] = run.rows
    expect(a).toMatchObject({ arrival: null, departure: 25200 })
    expect(b.departure - b.arrival).toBeCloseTo(30, 6)
    expect(b.arrival).toBeGreaterThan(25200 + 60)
    expect(c.departure).toBeNull()
    expect(c.arrival).toBeGreaterThan(b.departure)
  })

  it('turns where its point says so, standing its turnaround, and runs back from where its tail stood', async () => {
    const t = train([['A-Dorf'], ['C-Stadt', { track: 'C1', stop: false, reverse: true }], ['A-Dorf']])
    const run = await runTrain(net, stations, t, vehicle, simulate)
    expect(run.rows.map(r => [r.name, r.point, r.stop])).toEqual([['A-Dorf', 0, true], ['B-Halt', null, false], ['C-Stadt', 1, true], ['B-Halt', null, false], ['A-Dorf', 2, true]])
    const c = run.rows[2]
    // five minutes where the point says none
    expect(c.departure - c.arrival).toBeCloseTo(TURNAROUND, 6)
    // in on track 1 to 10 m before its stopping place's end, out the other way from the train's length behind it
    const turn = run.route.path.findIndex((p, i) => i > 0 && p.trackId === 'C1' && p.end < p.start)
    expect(run.route.path[turn - 1]).toMatchObject({ trackId: 'C1', end: 490 })
    expect(run.route.path[turn].start).toBeCloseTo(490 - vehicle.length, 6)
    expect(run.route.turns).toEqual([run.route.offsets[1]])
    // back at A-Dorf 10 m past its stopping place's lower end; a turnaround of its own
    expect(run.route.chosen[2]).toMatchObject({ trackId: 'A1', station: 110, direction: 'down' })
    const longer = await runTrain(net, stations, train([['A-Dorf'], ['C-Stadt', { reverse: true, turnaround: 600 }], ['A-Dorf']]), vehicle, simulate)
    expect(longer.rows[2].departure - longer.rows[2].arrival).toBeCloseTo(600, 6)
  })

  it('passes where it does not stop, and waits for a departure', async () => {
    const pass = await runTrain(net, stations, train([['A-Dorf'], ['B-Halt', { stop: false }], ['C-Stadt']]), vehicle, simulate)
    const b = pass.rows[1]
    expect(b.stop).toBe(false)
    expect(b.arrival).toBe(b.departure)
    const plain = await runTrain(net, stations, train([['A-Dorf'], ['B-Halt', { dwell: 30 }], ['C-Stadt']]), vehicle, simulate)
    const waits = await runTrain(net, stations, train([['A-Dorf'], ['B-Halt', { dwell: 30, departure: parseClock('7:10') }], ['C-Stadt']]), vehicle, simulate)
    expect(waits.rows[1].departure).toBe(parseClock('7:10'))
    expect(waits.rows[1].arrival).toBeCloseTo(plain.rows[1].arrival, 6)
    expect(waits.rows[2].arrival - plain.rows[2].arrival).toBeCloseTo(parseClock('7:10') - plain.rows[1].departure, 6)
  })

  it('runs in over a boundary at its speed, on out over one at the line\'s, and stands at a buffer stop', async () => {
    const ends = stationsOf(marked)
    const stop = 'Prellbock C-Stadt Gl. 2 Ende'
    const kmh = (v) => v * 3.6
    const inward = await runTrain(marked, ends, train([['West'], ['B-Halt', { dwell: 30 }], [stop]]), vehicle, simulate)
    const speeds = inward.result.final.speeds
    expect(kmh(speeds[0])).toBeCloseTo(60, 3)
    expect(speeds.at(-1)).toBeCloseTo(0, 6)
    expect(inward.rows.map(r => [r.name, r.point])).toEqual([['West', 0], ['A-Dorf', null], ['B-Halt', 1], ['C-Stadt', null], [stop, 2]])
    expect(inward.rows[0].departure).toBe(25200)
    // out over a boundary of no speed of its own: it does not brake for it
    const free = { ...marked, endMarks: marked.endMarks.map(m => (m.id === 'mW' ? { ...m, speed: undefined } : m)) }
    const outward = await runTrain(free, stationsOf(free), train([['C-Stadt', { track: 'C1' }], ['West']]), vehicle, simulate)
    expect(kmh(outward.result.final.speeds.at(-1))).toBeGreaterThan(80)
    const slow = await runTrain(marked, ends, train([['C-Stadt', { track: 'C1' }], ['West']]), vehicle, simulate)
    expect(kmh(slow.result.final.speeds.at(-1))).toBeCloseTo(60, 0)
    expect(slow.rows.at(-1).arrival).toBeGreaterThan(outward.rows.at(-1).arrival)
  })

  it('says why it cannot run', async () => {
    expect(await runTrain(net, stations, train([['A-Dorf'], ['B-Halt']]), vehicle, simulate)).toEqual({ problems: [{ key: 'end_not_station', point: 1 }] })
    expect((await runTrain(net, stations, train([['A-Dorf'], ['C-Stadt'], ['B-Halt'], ['C-Stadt']]), vehicle, simulate)).failedAt).toBe(2)
  })
})
