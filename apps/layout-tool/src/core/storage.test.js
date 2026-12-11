import { describe, it, expect, beforeAll } from 'vitest'
import {
  withUndo, openProject, saveTrack, saveSwitch, loadTracks, loadSwitches,
  undo, canUndo, loadImportReports, saveImportReport, clearImportReports,
  loadPlanHeader, savePlanHeader, exportProjectDocument,
  saveEndMark, loadEndMarks, deleteEndMark, deleteElement, deleteElements, reverseTrackDirection, deleteTrack,
  commitSwitchConnection, deleteTracks, remapSwitchTrackIds, loadIdLog,
  openStoredProject, currentStoredProject, currentStoredMeta, closeStoredProject, flushPendingWrites, currentProject, commitProject, hasUncommitted,
  addElementToTrack, redo, canRedo, undoStep, redoStep, hiddenTracks, setTracksHidden, subscribe,
  hiddenKmLines, setKmLinesHidden,
  setTrackHeights, setHeightsForTracks, addDependentPoint, asDraft, saveKmLine, angleMisfits, resolveAngleMisfits, commitReconnect, loadPlatforms, commitImport, historySteps, travelHistory,
  savePlatform, updatePlatform, deletePlatform, saveStructure, loadStructures, deleteStructure, updateTrack, commitSwitchDeletion,
  saveReferenceAxis, splitElement,
} from './storage'
import { buildReferenceAxis } from '@rail-across/core/survey'
import { newBufferStop, newBoundary } from '@rail-across/core/track'
import { branchPlaneHeight } from '@rail-across/core/switch'
import { endPointCurvedUtm, endPointStraightUtm } from '@rail-across/core/src/geometry/elementUtils.js'
import { straightFrom } from '@rail-across/core/src/geometry/elementFactory.js'
import { rebuildCoords } from '@rail-across/core/track'

// Outside the browser the store keeps its project in memory; the import
// reports and the settings still go to localStorage — a stub is all the node
// environment has to offer it.
beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem:    (k) => store.get(k) ?? null,
    setItem:    (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
    key:        (i) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  }
})

describe('withUndo', () => {
  it('takes a piecewise switch commit back in one undo step', () => {
    openProject({ id: 'p1', tracks: [], switches: [] })
    expect(canUndo()).toBe(false)

    // The way the switch forms commit: appended leg, branch tracks, record —
    // each with its own pushUndo, which the batch suppresses.
    withUndo(() => {
      saveTrack({ id: 't1', elements: [] })
      saveTrack({ id: 't2', elements: [] })
      saveSwitch({ switchId: 'sw1' })
    })

    expect(loadTracks()).toHaveLength(2)
    expect(loadSwitches()).toHaveLength(1)

    expect(undo()).toBe(true)
    expect(loadTracks()).toHaveLength(0)
    expect(loadSwitches()).toHaveLength(0)
    // One step for the whole switch — not one per mutation.
    expect(canUndo()).toBe(false)
  })
})

describe('deleting a whole network', () => {
  it('takes its tracks and their switches in one undo step', () => {
    openProject({ id: 'net2', tracks: [], switches: [] })
    for (const id of ['a', 'b', 'c', 'far']) saveTrack({ id, elements: [] })
    saveSwitch({ switchId: 'w', ports: { A: { trackId: 'a', endpoint: 'END' }, B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'c', endpoint: 'BEGIN' } } })

    deleteTracks(['a', 'b', 'c'])
    expect(loadTracks().map(t => t.id)).toEqual(['far'])
    expect(loadSwitches()).toHaveLength(0)

    undo()
    expect(loadTracks().map(t => t.id).sort()).toEqual(['a', 'b', 'c', 'far'])
    expect(loadSwitches()).toHaveLength(1)
  })
})

describe('the history of steps (decision 326)', () => {
  const tr = (id) => ({ id, epsg: 25832, elements: [] })
  const ids = () => loadTracks().map(t => t.id)

  it('lists the steps behind and ahead, and goes several at once', () => {
    openProject({ id: 'hist1', tracks: [], switches: [] })
    saveTrack(tr('a')); saveTrack(tr('b')); saveTrack(tr('c'))
    expect(historySteps().past).toHaveLength(3)
    expect(historySteps().future).toHaveLength(0)

    expect(travelHistory(-2)).toBe(true)
    expect(ids()).toEqual(['a'])
    const { past, future } = historySteps()
    expect(past).toHaveLength(1)
    expect(future.map(s => s.after.tracks.length)).toEqual([2, 3])
    expect(future[0].before).toBe(currentProject())

    expect(travelHistory(5)).toBe(true)
    expect(ids()).toEqual(['a', 'b', 'c'])
    expect(travelHistory(1)).toBe(false)
    expect(travelHistory(-3)).toBe(true)
    expect(ids()).toEqual([])
    expect(canUndo()).toBe(false)
    expect(canRedo()).toBe(true)
  })
})

describe('the coordinate system an import leaves the project with (decision 322)', () => {
  const tr = (id, epsg) => ({ id, epsg, elements: [] })

  it('is the system most of its tracks lie in, where the project names none', () => {
    openProject({ id: 'cs1', tracks: [tr('u', 25832)], switches: [] })
    commitImport({ addTracks: [tr('a', 5683), tr('b', 5684)] })
    expect(currentProject().crsSystem).toBe('DBREF_GK')
  })

  it('stays the one the project names', () => {
    openProject({ id: 'cs2', crsSystem: 'ETRS89_UTM', tracks: [], switches: [] })
    commitImport({ addTracks: [tr('a', 5683), tr('b', 5684)] })
    expect(currentProject().crsSystem).toBe('ETRS89_UTM')
  })
})

describe('the reports an import leaves behind', () => {
  it('keeps them newest first, per project', () => {
    openProject({ id: 'r1', tracks: [], switches: [] })
    clearImportReports()
    saveImportReport({ source: 'a.mdb', lines: ['erste'], tracks: 2, switches: 1 })
    const all = saveImportReport({ source: 'b.mdb', lines: ['zweite'] })
    expect(all.map(r => r.source)).toEqual(['b.mdb', 'a.mdb'])
    expect(loadImportReports()[1].tracks).toBe(2)
    // Another project's reports are its own.
    openProject({ id: 'r2', tracks: [], switches: [] })
    expect(loadImportReports()).toEqual([])
    openProject({ id: 'r1', tracks: [], switches: [] })
    expect(loadImportReports()).toHaveLength(2)
  })

  it('stamps each with the time it was written', () => {
    clearImportReports()
    const before = Date.now()
    const [report] = saveImportReport({ source: 'a.mdb', lines: [] })
    expect(report.at).toBeGreaterThanOrEqual(before)
  })

  it('holds the last eight and no more', () => {
    clearImportReports()
    for (let i = 1; i <= 10; i++) saveImportReport({ source: `${i}.mdb`, lines: [] })
    const all = loadImportReports()
    expect(all).toHaveLength(8)
    expect(all[0].source).toBe('10.mdb')
    expect(all[7].source).toBe('3.mdb')
  })

  it('cuts a report too long to keep and says by how much', () => {
    clearImportReports()
    const lines = Array.from({ length: 4100 }, (_, i) => `Meldung ${i}`)
    const [report] = saveImportReport({ source: 'gross.mdb', lines })
    expect(report.lines).toHaveLength(4000)
    expect(report.cut).toBe(100)
  })

  it('survives a store that cannot be read', () => {
    openProject({ id: 'r6', tracks: [], switches: [] })
    localStorage.setItem('olt_reports_r6', 'not json')
    expect(loadImportReports()).toEqual([])
  })
})

describe('the title block of a project\'s plans', () => {
  it('is kept on the project, travels with its export, and stays out of undo', () => {
    openProject({ id: 'h1', tracks: [], switches: [] })
    expect(loadPlanHeader()).toBeNull()

    expect(savePlanHeader({ subtitle: 'Streckenband' })).toBe(true)
    expect(loadPlanHeader().subtitle).toBe('Streckenband')
    const exported = exportProjectDocument()
    expect(exported.domains.civil.fields.planHeader.subtitle).toBe('Streckenband')

    saveTrack({ id: 'th', elements: [] })
    savePlanHeader({ subtitle: 'neu' })
    expect(undo()).toBe(true)
    expect(loadTracks()).toHaveLength(0)
    expect(loadPlanHeader().subtitle).toBe('neu')
  })
})

describe('buffer stops and boundaries in the store', () => {
  const el = (length) => ({ elementType: 'straight', length, bearing: 90, startNode: [0, 0], endNode: [length, 0] })
  const setup = (id) => {
    openProject({ id, tracks: [{ id: 't', elements: [el(10), el(20), el(30)] }], switches: [] })
    saveEndMark(newBufferStop('t', 'BEGIN', 4))
    saveEndMark(newBoundary('t', 'END'))
  }
  const where = () => loadEndMarks().map(m => [m.kind, m.trackId === 't' ? 't' : 'new', m.endpoint]).sort()

  it('keeps one mark per end, the latest', () => {
    setup('em1')
    saveEndMark(newBufferStop('t', 'END', 8))
    expect(loadEndMarks().map(m => [m.kind, m.endpoint]).sort())
      .toEqual([['buffer_stop', 'BEGIN'], ['buffer_stop', 'END']])
    deleteEndMark(loadEndMarks()[0].id)
    expect(loadEndMarks()).toHaveLength(1)
  })

  it('reverses with its track', () => {
    setup('em2')
    reverseTrackDirection('t')
    expect(where('em2')).toEqual([['boundary', 't', 'BEGIN'], ['buffer_stop', 't', 'END']])
  })

  it('stays on the outer end of each half when an element is deleted', () => {
    setup('em3')
    deleteElement('t', 1)
    const tracks = loadTracks()
    const marks = loadEndMarks()
    const head = tracks.find(t => t.elements[0].length === 10)
    const tail = tracks.find(t => t.elements[0].length === 30)
    expect(marks.find(m => m.kind === 'buffer_stop')).toMatchObject({ trackId: head.id, endpoint: 'BEGIN' })
    expect(marks.find(m => m.kind === 'boundary')).toMatchObject({ trackId: tail.id, endpoint: 'END' })
  })

  it('goes with its track, and when a switch takes its end', () => {
    setup('em4')
    commitSwitchConnection({
      removeTrackIds: [], addTracks: [], remap: [],
      addSwitches: [{ switchId: 's', kind: 'link', ports: { A: { trackId: 't', endpoint: 'END' }, B: { trackId: 'x', endpoint: 'BEGIN' } }}],
    })
    expect(where('em4')).toEqual([['buffer_stop', 't', 'BEGIN']])
    deleteTrack('t')
    expect(loadEndMarks()).toEqual([])
    // Undo brings back the track and the mark with it.
    undo()
    expect(loadEndMarks()).toHaveLength(1)
  })
})

// Case F3 of the data model: a platform is stationed along its track, so a
// track reversed or spliced into another takes it along.
describe('platforms when their track is reversed or spliced (data model, case F3)', () => {
  const el = (x0, length) => ({ elementType: 'straight', length, bearing: 90, startNode: [x0, 0], endNode: [x0 + length, 0] })
  const platform = (id, trackId, startStation, endStation, side) =>
    ({ id, trackId, startStation, endStation, side, frontOffset: 1.68, height: 550 })

  it('turns round with a reversed track: 120–260 m on the left of 400 m is 140–280 m on the right', () => {
    openProject({ id: 'f3a', tracks: [{ id: 't', elements: [el(0, 150), el(150, 250)] }], switches: [],
      platforms: [platform('p', 't', 120, 260, 'left'), platform('q', 'u', 10, 20, 'left')] })
    reverseTrackDirection('t')
    expect(loadPlatforms()).toEqual([platform('p', 't', 140, 280, 'right'), platform('q', 'u', 10, 20, 'left')])
    // Twice round is where it began.
    reverseTrackDirection('t')
    expect(loadPlatforms()[0]).toEqual(platform('p', 't', 120, 260, 'left'))
    undo()
    undo()
    expect(loadPlatforms()[0]).toEqual(platform('p', 't', 120, 260, 'left'))
  })

  it('follows a spliced track onto the merged one, and goes where the splice re-shaped its stretch', () => {
    openProject({ id: 'f3b', tracks: [{ id: 'a', elements: [el(0, 200)] }, { id: 'b', elements: [el(400, 200)] }],
      switches: [], platforms: [
        platform('pa', 'a', 20, 80, 'left'), platform('pb', 'b', 120, 180, 'right'), platform('cut', 'a', 50, 150, 'left'),
      ] })
    // What buildSplice hands over for a splice that keeps a to 100 m and b
    // from 100 m, both in their own direction, with 150 m of new track between.
    commitSwitchConnection({
      removeTrackIds: ['a', 'b'], addTracks: [{ id: 'm', elements: [el(0, 100), el(100, 150), el(250, 100)] }],
      remap: [{ oldId: 'a', newId: 'm', flip: false }, { oldId: 'b', newId: 'm', flip: false }],
      carry: [
        { oldId: 'a', newId: 'm', from: 0, to: 100, offset: 0, flip: false },
        { oldId: 'b', newId: 'm', from: 100, to: 200, offset: 150, flip: false },
      ],
    })
    expect(loadPlatforms()).toEqual([platform('pa', 'm', 20, 80, 'left'), platform('pb', 'm', 270, 330, 'right')])
    undo()
    expect(loadPlatforms().map(p => p.trackId)).toEqual(['a', 'b', 'a'])
  })
})

describe('the id log of splits and joins (decision 93)', () => {
  const el = (length) => ({ elementType: 'straight', length, bearing: 90, startNode: [0, 0], endNode: [length, 0] })

  it('a split logs the old id and both pieces, and undo takes the entry back', () => {
    openProject({ id: 'log1', tracks: [{ id: 't', elements: [el(10), el(20), el(30)] }], switches: [] })
    expect(loadIdLog()).toEqual([])
    deleteElement('t', 1)
    const ids = loadTracks().map(t => t.id)
    expect(loadIdLog()).toEqual([{ from: 't', to: ids }])
    undo()
    expect(loadIdLog()).toEqual([])
  })

  it('a split at the end logs only the piece there is', () => {
    openProject({ id: 'log2', tracks: [{ id: 't', elements: [el(10), el(20)] }], switches: [] })
    deleteElement('t', 1)
    const [only] = loadTracks()
    expect(loadIdLog()).toEqual([{ from: 't', to: [only.id] }])
  })

  it('a join logs the track that went into the one that stays; a flip in place is no id change', () => {
    openProject({ id: 'log3', tracks: [{ id: 'head', elements: [el(10)] }], switches: [] })
    remapSwitchTrackIds([
      { oldId: 'tail', newId: 'head' },
      { oldId: 'head', newId: 'head', flip: true },
    ])
    expect(loadIdLog()).toEqual([{ from: 'tail', to: ['head'] }])
    remapSwitchTrackIds([{ oldId: 'other', newId: 'head', flip: true }])
    expect(loadIdLog()).toHaveLength(2)
    undo()
    expect(loadIdLog()).toEqual([{ from: 'tail', to: ['head'] }])
  })

  it('a switch laid into a track logs the split commitSwitchConnection makes', () => {
    openProject({ id: 'log4', tracks: [{ id: 'line', elements: [el(10)] }], switches: [] })
    commitSwitchConnection({
      removeTrackIds: ['line'],
      addTracks: [{ id: 'l1', elements: [el(4)] }, { id: 'l2', elements: [el(6)] }],
      addSwitches: [], remap: [{ oldId: 'line', newId: ['l1', 'l2'] }],
    })
    expect(loadIdLog()).toEqual([{ from: 'line', to: ['l1', 'l2'] }])
  })
})

describe('deleting several elements at once', () => {
  // Five straights of 100 m end to end, climbing 1 m per 100 m; one point at
  // 250 m rounds a change from 10 to 20 per mille with R 10000 (T = 50 m).
  const el = (i) => ({ elementType: 'straight', length: 100, bearing: 90, startNode: [i * 100, 0], endNode: [i * 100 + 100, 0] })
  const heights = [{ station: 0, z: 100 }, { station: 250, z: 102.5, rv: 10000 }, { station: 500, z: 107.5 }]
  const setup = (id, extra = {}) => openProject({
    id, tracks: [{ id: 't', name: '5550.00200', elements: [0, 1, 2, 3, 4].map(el), heights }], switches: [], ...extra,
  })

  it('leaves the runs between them as tracks, in one undo step', () => {
    setup('md1')
    deleteElements([{ trackId: 't', elementIndex: 1 }, { trackId: 't', elementIndex: 3 }])
    const tracks = loadTracks()
    expect(tracks.map(t => t.elements.length)).toEqual([1, 1, 1])
    expect(tracks[0].name).toBe('5550.00200')
    expect(new Set(tracks.map(t => t.name)).size).toBe(3)
    undo()
    expect(loadTracks().map(t => t.id)).toEqual(['t'])
  })

  it('gives each run a height point at its cuts, on the gradient as built', () => {
    setup('md2')
    deleteElements([{ trackId: 't', elementIndex: 1 }, { trackId: 't', elementIndex: 3 }])
    const [a, b, c] = loadTracks()
    // Every end states its angle (decision 0019); here the heights.
    const bare = (h) => h.map(({ angle: _a, ...q }) => q)
    expect(bare(a.heights)).toEqual([{ station: 0, z: 100 }, { station: 100, z: 101 }])
    // 200–300 m: the curve from 200 to 300 m, cut at both of its tangent points.
    expect(bare(b.heights)[0]).toEqual({ station: 0, z: 102 })
    expect(b.heights.at(-1).station).toBe(100)
    expect(b.heights.at(-1).z).toBeCloseTo(103.5, 9)
    expect(b.heights.some(p => p.rv === 10000)).toBe(true)
    expect(bare(c.heights)).toEqual([{ station: 0, z: expect.closeTo(105.5, 9) }, { station: 100, z: 107.5 }])
  })

  it('takes the switch at a deleted end with it, and moves a platform onto its run', () => {
    setup('md3', {
      tracks: [
        { id: 't', name: 'a.001', elements: [0, 1, 2].map(el) },
        { id: 'b', elements: [{ ...el(3), switchBranch: true, switchId: 'w', switchRoute: 'branch' }] },
      ],
      platforms: [{ id: 'pl', trackId: 't', startStation: 220, endStation: 280 }, { id: 'p2', trackId: 't', startStation: 50, endStation: 150 }],
    })
    saveSwitch({ switchId: 'w', kind: 'switch', ports: { A: { trackId: 't', endpoint: 'END' }, B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'x', endpoint: 'BEGIN' } } })
    deleteElements([{ trackId: 't', elementIndex: 1 }])
    expect(loadSwitches()).toHaveLength(1)
    deleteElements([{ trackId: loadTracks().find(t => t.elements[0].startNode[0] === 200).id, elementIndex: 0 }])
    // The switch stood at the end that went: it goes with its branch.
    expect(loadSwitches()).toEqual([])
    expect(loadTracks().map(t => t.elements[0].startNode[0])).toEqual([0])
    undo()
    const plat = currentProject().platforms
    expect(plat).toEqual([{ id: 'pl', trackId: loadTracks().find(t => t.elements[0].startNode[0] === 200).id, startStation: 20, endStation: 80 }])
  })
})

describe('reconnecting a stretch (Paket N)', () => {
  it('writes the track back and re-stations the platforms along it, in one undo step', () => {
    const el = (i) => ({ elementType: 'straight', length: 100, bearing: 90, startNode: [i * 100, 0], endNode: [i * 100 + 100, 0] })
    openProject({
      id: 'rc1', tracks: [{ id: 't', name: 't', elements: [0, 1, 2].map(el) }, { id: 'u', name: 'u', elements: [el(5)] }],
      switches: [],
      platforms: [{ id: 'p', trackId: 't', startStation: 220, endStation: 280 }, { id: 'q', trackId: 'u', startStation: 10, endStation: 20 }],
    })
    const map = (s) => (s > 200 ? s + 0.5 : s)
    commitReconnect({ id: 't', name: 't', elements: [el(0), el(1), { ...el(2), length: 100.5 }] }, map)
    expect(loadTracks().find(t => t.id === 't').elements[2].length).toBe(100.5)
    expect(loadPlatforms().map(p => [p.startStation, p.endStation])).toEqual([[220.5, 280.5], [10, 20]])
    undo()
    expect(loadTracks().find(t => t.id === 't').elements[2].length).toBe(100)
    expect(loadPlatforms()[0].startStation).toBe(220)
  })
})

describe('deleting a track with a switch on it', () => {
  it('leaves no element on the tracks that stay naming the switch that went', () => {
    const el = (props = {}) => ({ elementType: 'straight', length: 10, bearing: 90, startNode: [0, 0], endNode: [10, 0], ...props })
    openProject({ id: 'unmark', tracks: [
      { id: 'a', elements: [el()] },
      { id: 'b', elements: [el({ switchBranch: true, switchId: 'w', switchRoute: 'branch' })] },
      { id: 'c', elements: [el({ switchBranch: true, switchId: 'w', switchRoute: 'main' }), el({ startNode: [10, 0], endNode: [20, 0] })] },
    ], switches: [] })
    saveSwitch({ switchId: 'w', kind: 'switch', ports: { A: { trackId: 'a', endpoint: 'END' }, B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'c', endpoint: 'BEGIN' } } })
    deleteTrack('a')
    expect(loadSwitches()).toEqual([])
    // b was nothing but the switch's own geometry and goes with it; c stays, unmarked.
    expect(loadTracks().map(t => t.id)).toEqual(['c'])
    expect(loadTracks()[0].elements.some(e => e.switchId || e.switchBranch)).toBe(false)
  })
})

describe('a project kept where its opener says', () => {
  const el = (length) => ({ elementType: 'straight', length, bearing: 90, startNode: [0, 0], endNode: [length, 0] })
  const record = () => ({ id: 'kp', title: 'K', tracks: [{ id: 't', epsg: 25832, elements: [el(10), { ...el(20), startNode: [10, 0], endNode: [30, 0] }] }], switches: [] })

  it('writes the project\'s document with its meta as it is opened and committed — a change edited in place not before its commit', async () => {
    const saved = []
    openStoredProject({ project: record(), meta: { projectId: 'kp', note: 1 }, save: (r) => { saved.push(r) } })
    expect(currentStoredMeta()).toEqual({ projectId: 'kp', note: 1 })
    await flushPendingWrites()
    expect(saved).toHaveLength(1)
    asDraft(() => deleteElement('t', 1))
    expect(hasUncommitted()).toBe(true)
    await flushPendingWrites()
    expect(saved).toHaveLength(1)
    expect(saved[0].document.domains.core.collections.tracks[0].horizontalAlignment.elementType).toEqual(['straight', 'straight'])
    await commitProject()
    expect(hasUncommitted()).toBe(false)
    expect(saved).toHaveLength(2)
    saved.shift()
    expect(saved[0]).toMatchObject({ projectId: 'kp', note: 1 })
    // The project as its infra-data-1.0 document, made by the core's module from what it holds.
    expect(saved[0].document).toMatchObject({ format: 'infra-data', version: '2.0' })
    expect(saved[0].document.domains.core.collections.tracks[0].horizontalAlignment).not.toHaveProperty('geometry')
    expect(saved[0].document.domains.core.collections.tracks[0].horizontalAlignment.elementType).toEqual(['straight'])
    expect(saved[0].updatedAt).toEqual(expect.any(String))
    await closeStoredProject()
    expect(currentStoredProject()).toBeNull()
  })

  it('commits an undo and a redo taken from a committed state, and leaves a draft undone committed as it was (decision 0017)', async () => {
    const saved = []
    openStoredProject({ project: record(), meta: { projectId: 'kp' }, save: (r) => { saved.push(r) } })
    await flushPendingWrites()
    deleteElement('t', 1)
    await flushPendingWrites()
    expect(saved).toHaveLength(2)
    // Committed, then taken back: nothing left to commit, the working copy as it is now.
    undo()
    expect(hasUncommitted()).toBe(false)
    await flushPendingWrites()
    expect(saved).toHaveLength(3)
    expect(saved[2].document.domains.core.collections.tracks[0].horizontalAlignment.elementType).toEqual(['straight', 'straight'])
    redo()
    expect(hasUncommitted()).toBe(false)
    await flushPendingWrites()
    expect(saved[3].document.domains.core.collections.tracks[0].horizontalAlignment.elementType).toEqual(['straight'])
    // A draft undone lands on the committed state: nothing to commit, nothing written.
    asDraft(() => saveTrack({ ...currentProject().tracks[0], name: 'X' }))
    expect(hasUncommitted()).toBe(true)
    undo()
    expect(hasUncommitted()).toBe(false)
    await flushPendingWrites()
    expect(saved).toHaveLength(4)
    // Two drafts, one undone: the other still waits for Committen.
    asDraft(() => saveTrack({ ...currentProject().tracks[0], name: 'X' }))
    asDraft(() => saveTrack({ ...currentProject().tracks[0], name: 'Y' }))
    undo()
    expect(hasUncommitted()).toBe(true)
    await closeStoredProject()
  })

  it('commits what a button confirmed at once, and lets what follows on its own leave the state as it was (decision 0017)', async () => {
    const saved = []
    openStoredProject({ project: record(), meta: { projectId: 'kp' }, save: (r) => { saved.push(r) } })
    await flushPendingWrites()
    deleteElement('t', 1)
    expect(hasUncommitted()).toBe(false)
    await flushPendingWrites()
    expect(saved).toHaveLength(2)
    // A kilometrage line fetched behind it: committed with it, nothing left open.
    saveKmLine({ lineNumber: '1234', points: [] })
    expect(hasUncommitted()).toBe(false)
    // While something edited in place is open, it joins that and waits for the commit.
    asDraft(() => saveTrack({ ...currentProject().tracks[0], name: 'X' }))
    saveKmLine({ lineNumber: '5678', points: [] })
    expect(hasUncommitted()).toBe(true)
    await closeStoredProject()
  })

  it('commits a reference axis read from Verm.ESN, its elements with the speed of 0 they come with', async () => {
    const saved = []
    openStoredProject({ project: record(), meta: { projectId: 'kp' }, save: (r) => { saved.push(r) } })
    await flushPendingWrites()
    const elements = [{ ...el(10), speed: 0 }, { ...el(20), startNode: [10, 0], endNode: [30, 0], speed: 0 }]
    saveReferenceAxis(buildReferenceAxis({
      name: 'B', epsg: 25832, elements, startStation: 100, gradient: [{ station: 100, z: 5 }, { station: 130, z: 6 }], heightEpsg: 7837,
    }))
    await flushPendingWrites()
    expect(hasUncommitted()).toBe(false)
    expect(saved).toHaveLength(2)
    const [axis] = saved[1].document.domains.civil.collections.referenceAxes
    expect(axis).toMatchObject({ name: 'B', startStation: 100 })
    expect(axis.horizontalAlignment.elementType).toEqual(['straight', 'straight'])
    expect(axis.horizontalAlignment).not.toHaveProperty('elementDetails')
    await closeStoredProject()
  })

  it('keeps a project opened in memory nowhere', () => {
    openProject(record())
    expect(currentStoredProject()).toBeNull()
    expect(currentStoredMeta()).toBeNull()
  })

  it('keeps the import reports under its key', async () => {
    openStoredProject({ project: record(), key: 'slot-key' })
    saveImportReport({ source: 'csv', lines: [] })
    expect(localStorage.getItem('olt_reports_slot-key')).not.toBeNull()
    await closeStoredProject()
  })
})

describe('the store works on the open project, immutably (R1.3)', () => {
  it('writes nothing and keeps no undo step while no project is open', async () => {
    await closeStoredProject()
    expect(currentProject()).toBeNull()
    expect(saveTrack({ id: 'x', elements: [] })).toBe(false)
    expect(deleteElement('x', 0)).toBe(false)
    expect(canUndo()).toBe(false)
  })

  it('makes a new project per write and leaves the old one as it was', () => {
    const el = { elementType: 'straight', length: 10, bearing: 90, startNode: [0, 0], endNode: [10, 0] }
    openProject({ id: 'imm', tracks: [{ id: 't', elements: [el] }], switches: [] })
    const before = currentProject()
    addElementToTrack('t', { ...el, startNode: [10, 0], endNode: [20, 0] })
    const after = currentProject()
    expect(after).not.toBe(before)
    expect(before.tracks[0].elements).toHaveLength(1)
    expect(after.tracks[0].elements).toHaveLength(2)
    expect(after.tracks[0].elements[1]).not.toHaveProperty('absLength')   // stations are summed, not kept (decision 333)
    // What a caller is handed cannot be changed behind the store's back.
    expect(() => { after.tracks[0].elements.push(el) }).toThrow(TypeError)
  })

  it('a write that finds nothing to change is no undo step', () => {
    openProject({ id: 'noop', tracks: [], switches: [] })
    deleteElement('missing', 0)
    reverseTrackDirection('missing')
    expect(canUndo()).toBe(false)
  })
})

describe('redo (R10.1)', () => {
  const tr = (id) => ({ id, name: id, epsg: 25832, elements: [] })

  it('brings back what undo took, and a new step forgets it', () => {
    openProject({ id: 'p', title: 'P', tracks: [], switches: [], platforms: [] })
    saveTrack(tr('a'))
    saveTrack(tr('b'))
    const withB = currentProject()
    expect(undo()).toBe(true)
    expect(loadTracks().map(t => t.id)).toEqual(['a'])
    expect(canRedo()).toBe(true)
    expect(redoStep()).toEqual({ before: currentProject(), after: withB })
    expect(redo()).toBe(true)
    expect(currentProject()).toBe(withB)
    expect(canRedo()).toBe(false)
    undo()
    saveTrack(tr('c'))
    expect(canRedo()).toBe(false)
    expect(redo()).toBe(false)
    expect(loadTracks().map(t => t.id)).toEqual(['a', 'c'])
  })

  it('walks back and forth over several steps', () => {
    openProject({ id: 'p', title: 'P', tracks: [], switches: [], platforms: [] })
    saveTrack(tr('a')); saveTrack(tr('b')); saveTrack(tr('c'))
    undo(); undo()
    expect(loadTracks().map(t => t.id)).toEqual(['a'])
    redo()
    expect(loadTracks().map(t => t.id)).toEqual(['a', 'b'])
    redo()
    expect(loadTracks().map(t => t.id)).toEqual(['a', 'b', 'c'])
    expect(canUndo()).toBe(true)
  })

  it('names the step it would take, the same object while nothing changes', () => {
    openProject({ id: 'p', title: 'P', tracks: [], switches: [], platforms: [] })
    expect(undoStep()).toBe(null)
    saveTrack(tr('a'))
    const step = undoStep()
    expect(step.after.tracks.map(t => t.id)).toEqual(['a'])
    expect(step.before.tracks).toEqual([])
    expect(undoStep()).toBe(step)
  })
})

describe('tracks hidden on the map', () => {
  it('are kept per project on this device, outside the record and the undo', () => {
    openProject({ id: 'h1', tracks: [{ id: 'a', elements: [] }, { id: 'b', elements: [] }], switches: [] })
    expect(hiddenTracks().size).toBe(0)
    let told = 0
    const stop = subscribe(() => { told++ })
    setTracksHidden(['a', 'b'], true)
    setTracksHidden(['b'], false)
    stop()
    expect([...hiddenTracks()]).toEqual(['a'])
    expect(told).toBe(2)
    // The same set until it changes, as a subscription wants it.
    expect(hiddenTracks()).toBe(hiddenTracks())
    expect(canUndo()).toBe(false)
    expect(currentProject().hiddenTracks).toBeUndefined()

    openProject({ id: 'h2', tracks: [], switches: [] })
    expect(hiddenTracks().size).toBe(0)
    openProject({ id: 'h1', tracks: [], switches: [] })
    expect([...hiddenTracks()]).toEqual(['a'])
    setTracksHidden(['a'], false)
    expect(localStorage.getItem('olt_hidden_tracks_h1')).toBeNull()
  })

  it('so are the kilometrage lines, by line number, in an entry of their own', () => {
    openProject({ id: 'h3', tracks: [{ id: 'a', elements: [] }], switches: [], kmLines: [{ lineNumber: 6340, runs: [] }] })
    setKmLinesHidden([6340, 6311], true)
    expect([...hiddenKmLines()]).toEqual(['6340', '6311'])
    expect(hiddenTracks().size).toBe(0)
    expect(JSON.parse(localStorage.getItem('olt_hidden_kmlines_h3'))).toEqual(['6340', '6311'])
    setKmLinesHidden(['6340', '6311'], false)
    expect(localStorage.getItem('olt_hidden_kmlines_h3')).toBeNull()
  })
})

describe('the heights at a turnout (decisions 0019, 0021)', () => {
  // A 500 – 1:12 laid at (1000, 1000), its body 30 m long: the main route
  // straight east, the branch on R 500 to the left. The catalogue puts the
  // ldS 6.334 m behind WE.
  const START = { easting: 1000, northing: 1000, zone: 5684 }
  const node = (p) => [p.easting, p.northing]
  const WE = endPointStraightUtm(START, 90, 30)
  const BE = endPointCurvedUtm(START, 90, 30, -500)
  const turned = 90 - (30 / 500) * 180 / Math.PI
  const project = () => ({
    id: 'coupled',
    tracks: [
      { id: 'm', epsg: 5684, elements: [
        { elementType: 'straight', startNode: node(START), endNode: node(WE), bearing: 90, length: 30, cant: 60,
          switchId: 's1', switchRoute: 'main' },
        { elementType: 'straight', startNode: node(WE), endNode: node(endPointStraightUtm(WE, 90, 30)), bearing: 90,
          length: 30, cant: 60 },
      ], heights: [{ station: 0, z: 100 }, { station: 60, z: 100.6 }] },
      { id: 'b', epsg: 5684, elements: [
        { elementType: 'arc', startNode: node(START), endNode: node(BE), bearing: 90, endBearing: turned, radius: -500,
          length: 30, switchId: 's1', switchRoute: 'branch' },
        { elementType: 'arc', startNode: node(BE), endNode: node(endPointCurvedUtm(BE, turned, 30, -500)),
          bearing: turned, radius: -500, length: 30 },
      ], heights: [{ station: 0, z: 100 }, { station: 60, z: 100.2 }] },
    ],
    switches: [{
      switchId: 's1', kind: 'switch', label: '500 – 1:12',
      ports: { B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'm', endpoint: 'BEGIN' } },
    }],
  })
  const branch = () => loadTracks().find(t => t.id === 'b').heights
  const main = () => loadTracks().find(t => t.id === 'm').heights

  it('opens as it is: no point added, no height moved', () => {
    openProject(project())
    expect(branch().map(q => [q.station, q.z])).toEqual([[0, 100], [60, 100.2]])
  })

  it('holds the branch in the main route\'s sleeper plane from WA to the ldS, and undoes in one step', () => {
    openProject(project())
    const was = branch()
    setTrackHeights('m', [{ station: 0, z: 100.3 }, { station: 60, z: 100.6 }])
    const b = branch()
    expect(b[0].z).toBe(100.3)
    // A point on the ldS, 36.3 m along the branch: the main route's 5 ‰ there, the 60 mm cant lifting the branch beside it.
    expect(b[1].station).toBeCloseTo(36.318, 3)
    const p = currentProject()
    expect(b[1].z).toBeCloseTo(branchPlaneHeight(p.tracks, p.switches, p.switches[0], b[1].station), 4)
    expect(b[1].z).toBeGreaterThan(100.3 + 0.005 * 36)
    // Beyond the ldS the branch keeps what it had.
    expect(b[2]).toMatchObject({ station: 60 })
    undo()
    expect(branch()).toEqual(was)
  })

  it('follows the main route again where the branch is written in the turnout', () => {
    openProject(project())
    setTrackHeights('m', [{ station: 0, z: 100.3 }, { station: 60, z: 100.6 }])
    const held = branch()
    // The point on the ldS written higher, and the toe: the turnout puts both back, the main route stays.
    setHeightsForTracks(new Map([['b', held.map((q, i) => (i < 2 ? { ...q, z: q.z + 0.2 } : q))]]))
    expect(main().map(q => [q.station, q.z])).toEqual([[0, 100.3], [60, 100.6]])
    expect(branch()[0].z).toBe(100.3)
    expect(branch()[1].z).toBeCloseTo(held[1].z, 4)
  })

  it('leaves the main route\'s gradient where the branch is written behind the toe', () => {
    openProject(project())
    const was = main()
    setHeightsForTracks(new Map([['b', branch().map((q, i) => (i === 1 ? { ...q, z: q.z + 0.5 } : q))]]))
    expect(main()).toEqual(was)
  })

  it('makes a point depend on another across the turnout, in the plane of its source', () => {
    openProject(project())
    expect(addDependentPoint({ trackId: 'm', index: 1 }, { trackId: 'b', station: 40 }, 'lds')).toEqual({ ok: true })
    // Behind the ldS (36.3 m), which the turnout put in.
    expect(branch()[2]).toMatchObject({ station: 40, depId: expect.any(String), depMode: 'lds' })
    expect(addDependentPoint({ trackId: 'm', index: 1 }, { trackId: 'b', station: 999 }, 'lds')).toEqual({ error: 'no_height' })
  })
})


describe('a vertical curve whose length counts (decision 266)', () => {
  const track = (heights) => ({ id: 'g', elements: [{ elementType: 'straight', length: 2000, speed: 100 }], heights })
  const heights = () => loadTracks().find(t => t.id === 'g').heights

  it('takes the radius its gradients ask for whenever one beside it changes, in the same step', () => {
    // A fourth point: the one changed below is the last but one, whose height sets the angle at the end (decision 0019).
    openProject({ id: 'la', tracks: [track([{ station: 0, z: 100 }, { station: 1000, z: 101 }, { station: 2000, z: 100 }, { station: 3000, z: 100 }])] })
    // The length noted: the radius follows from it — Δs 2 ‰, 20 m: 10000 m.
    setHeightsForTracks(new Map([['g', heights().map((p, i) => (i === 1 ? { ...p, la: 20 } : p))]]))
    expect(heights()[1]).toEqual({ station: 1000, z: 101, la: 20, rv: 10000 })
    // The gradient after it steepens to 2 ‰: Δs 3 ‰, so 6700 m.
    setTrackHeights('g', heights().map((p, i) => (i === 2 ? { ...p, z: 99 } : p)))
    expect(heights()[1].rv).toBe(6700)
    undo()
    expect(heights()[1].rv).toBe(10000)
    expect(heights()[2].z).toBe(100)
  })

  it('leaves a radius alone that no length governs', () => {
    openProject({ id: 'rv', tracks: [track([{ station: 0, z: 100 }, { station: 1000, z: 101, rv: 10000 }, { station: 2000, z: 100 }])] })
    setTrackHeights('g', heights().map((p, i) => (i === 2 ? { ...p, z: 99 } : p)))
    expect(heights()[1].rv).toBe(10000)
  })
})

describe('the gradient across a track joint (decision 0019)', () => {
  // a from 0 to 100 m east, b on from there to 200 m; a turnout's node would be no joint.
  const straight = (id, e0, e1, heights) => ({
    id, epsg: 25832, heights,
    elements: [{ elementType: 'straight', length: e1 - e0, bearing: 90, startNode: [500000 + e0, 5700000], endNode: [500000 + e1, 5700000] }],
  })
  const heightsOf = (id) => loadTracks().find(t => t.id === id).heights

  it('carries a written gradient straight across into the joined track, in the same step', () => {
    openProject({ id: 'joint', tracks: [
      straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 100 }]),
      straight('b', 100, 200, [{ station: 0, z: 100 }, { station: 40, z: 100 }, { station: 100, z: 100 }]),
    ] })
    // a rises 10 ‰ to the joint: b's end there rises with it, its next point 40 m on by 0.4 m more.
    setTrackHeights('a', [{ station: 0, z: 100 }, { station: 100, z: 101 }])
    expect(heightsOf('b')[0].z).toBe(101)
    expect(heightsOf('b')[1]).toEqual({ station: 40, z: 101.4 })
    expect(heightsOf('b')[2].z).toBe(100)
    undo()
    expect(heightsOf('b')[1].z).toBe(100)
  })

  it('carries the height alone where the joint marks a gradient change: the joined track keeps its angle', () => {
    openProject({ id: 'kink', tracks: [
      straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 100, kink: true, rv: 5000 }]),
      straight('b', 100, 200, [{ station: 0, z: 100, kink: true, rv: 5000 }, { station: 100, z: 100 }]),
    ] })
    setTrackHeights('a', [{ station: 0, z: 100 }, { station: 100, z: 101, kink: true, rv: 5000 }])
    expect(heightsOf('b')[0].z).toBe(101)
    expect(heightsOf('b')[1].z).toBe(101)
  })

  it('sets the next point by an end\'s height and angle, and carries the angle on', () => {
    openProject({ id: 'set', tracks: [
      straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 50, z: 100 }, { station: 100, z: 100 }]),
      straight('b', 100, 200, [{ station: 0, z: 100 }, { station: 40, z: 100 }, { station: 100, z: 100 }]),
    ] })
    const deg = Math.atan(0.01) * 180 / Math.PI
    setTrackHeights('a', heightsOf('a').map((q, i) => (i === 2 ? { ...q, angle: deg } : q)))
    // a's end stays at 100 m, its point 50 m before it 0.5 m lower; b goes on rising 10 ‰.
    expect(heightsOf('a')[1].z).toBe(99.5)
    expect(heightsOf('a')[2]).toMatchObject({ z: 100, angle: expect.closeTo(deg, 9) })
    expect(heightsOf('b')[0]).toMatchObject({ z: 100, angle: expect.closeTo(deg, 9) })
    expect(heightsOf('b')[1].z).toBe(100.4)
  })

  it('asks about an angle a file states off its heights, and puts it right either way', () => {
    const file = () => ({ id: 'file', tracks: [straight('a', 0, 100, [{ station: 0, z: 100, angle: 0.5 }, { station: 50, z: 100 }, { station: 100, z: 100, angle: 0 }])] })
    openProject(file())
    expect(angleMisfits()).toMatchObject([{ trackId: 'a', end: 'BEGIN', angle: 0.5, angleOfHeights: 0 }])
    resolveAngleMisfits(true)
    expect(angleMisfits()).toEqual([])
    expect(heightsOf('a')[1].z).toBeCloseTo(100 + 50 * Math.tan(0.5 * Math.PI / 180), 4)
    openProject(file())
    resolveAngleMisfits(false)
    expect(heightsOf('a')[0].angle).toBe(0)
    expect(heightsOf('a')[1].z).toBe(100)
  })

  it('writes the angle of both ends to the file', () => {
    openProject({ id: 'angle', tracks: [straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 101 }])] })
    const doc = exportProjectDocument()
    const h = doc.domains.core.collections.tracks[0].heights
    expect(doc.domains.core.version).toBe('6.2')
    expect(h[0].angle).toBeCloseTo(Math.atan(0.01) * 180 / Math.PI, 9)
    expect(h[1].angle).toBeCloseTo(Math.atan(0.01) * 180 / Math.PI, 9)
  })
})

describe('a platform and the stopping places at it (decision 0008)', () => {
  // The stopping places the core's, the platform naming those at it (decision 0006).
  const stops = () => currentProject().stoppingPlaces ?? []
  const named = () => currentProject().platforms?.find(p => p.id === 'pf1')?.stoppingPlaceIds ?? []
  const platform = (from, to) => ({ id: 'pf1', trackId: 't1', startStation: from, endStation: to, side: 'left' })

  it('makes one over it where none is at it, a passenger stop it names, in the step that puts it', () => {
    openProject({ id: 'p1', tracks: [{ id: 't1', elements: [] }], switches: [] })
    savePlatform(platform(10, 150), { stopName: 'Bstg. 1' })
    expect(stops()).toMatchObject([{ name: 'Bstg. 1', passengerStop: true, at: { trackId: 't1', startStation: 10, endStation: 150 } }])
    expect(named()).toEqual([stops()[0].id])
    undo()
    expect(stops()).toEqual([])
  })

  it('details the one the Signalling-Tool set there, moved away leaves it for every train', () => {
    const hp = { id: 'hp', at: { anchor: 'station', trackId: 't1', startStation: 0, endStation: 120 } }
    openProject({ id: 'p1', tracks: [{ id: 't1', elements: [] }], switches: [], stoppingPlaces: [hp] })
    savePlatform(platform(10, 150))
    expect(stops()).toEqual([{ ...hp, passengerStop: true }])
    expect(named()).toEqual(['hp'])
    updatePlatform(platform(300, 400))
    expect(stops()[0]).toEqual(hp)
    expect(named()).toEqual([stops()[1].id])
    deletePlatform('pf1')
    expect(stops().map(h => h.passengerStop ?? false)).toEqual([false, false])
  })
})

describe('bridges, retaining walls and noise barriers in the store (decision 0008)', () => {
  const el = (length) => ({ elementType: 'straight', length, bearing: 90, startNode: [500000, 5600000], endNode: [500000 + length, 5600000] })

  it('keeps them, and carries them with their track when it is turned round', () => {
    openProject({ id: 'cs1', tracks: [{ id: 't', epsg: 25832, elements: [el(100)] }], switches: [] })
    saveStructure('noiseBarriers', { id: 'lsw', at: { anchor: 'station', trackId: 't', startStation: 10, endStation: 40, side: 'left' }, kind: 'absorbing', offset: 3.8, height: 2 })
    expect(loadStructures('noiseBarriers')).toHaveLength(1)
    reverseTrackDirection('t')
    expect(loadStructures('noiseBarriers')[0].at).toMatchObject({ trackId: 't', startStation: 60, endStation: 90, side: 'right' })
    deleteStructure('noiseBarriers', 'lsw')
    expect(currentProject().noiseBarriers).toBeUndefined()
  })
})

describe('a station a form states as text (decision 0006)', () => {
  it('is the point of that name, found or made, in the same step', () => {
    openProject({ id: 'p1', tracks: [], switches: [], operationalPoints: [{ id: 'op-k', name: 'Könnern', rl100: 'LKO' }] })
    saveTrack({ id: 't1', elements: [], trackType: 'station', stationName: 'Könnern' })
    saveTrack({ id: 't2', elements: [], trackType: 'station', stationName: 'Wallwitz', uicStation: '8023113' })
    const [t1, t2] = loadTracks()
    expect(t1).toEqual({ id: 't1', elements: [], trackType: 'station', operationalPointId: 'op-k' })
    expect(t2).not.toHaveProperty('stationName')
    expect(currentProject().operationalPoints).toEqual([
      { id: 'op-k', name: 'Könnern', rl100: 'LKO' },
      { id: t2.operationalPointId, name: 'Wallwitz', uic: '8023113' },
    ])
    // A station typed away names none; the point stays in the register.
    updateTrack({ ...t1, stationName: '' })
    expect(loadTracks().find(t => t.id === 't1')).not.toHaveProperty('operationalPointId')
    expect(currentProject().operationalPoints).toHaveLength(2)
    undo()
    expect(loadTracks().find(t => t.id === 't1').operationalPointId).toBe('op-k')
  })

  it('names a platform\'s station, and the stopping place made over it', () => {
    openProject({ id: 'p1', tracks: [{ id: 't1', epsg: 25832, elements: [{ elementType: 'straight', startNode: [500000, 5600000], endNode: [500100, 5600000], bearing: 90, length: 100 }] }], switches: [] })
    savePlatform({ id: 'pf', trackId: 't1', startStation: 10, endStation: 90, stationName: 'Halle-Trotha', code: 'LHT' }, { stopName: 'Gleis 1' })
    const [pf] = loadPlatforms()
    const [point] = currentProject().operationalPoints
    expect(point).toMatchObject({ name: 'Halle-Trotha', rl100: 'LHT' })
    expect(pf.operationalPointId).toBe(point.id)
    expect(currentProject().stoppingPlaces[0].operationalPointId).toBe(point.id)
  })
})

describe('what a write takes away (decision 0006)', () => {
  it('takes along what the layers name of it: a switch deleted, its switch element and what needs that', async () => {
    const { ksStation, ksStoppingPlaces } = await import('@rail-across/core/test/signallingFixture.js')
    const { u, withUuids } = await import('@rail-across/core/test/uuids.js')
    const signalling = ksStation()
    const track = (id) => ({ id, epsg: 25832, elements: [{ elementType: 'straight', startNode: [500000, 5600000], endNode: [500100, 5600000], bearing: 90, length: 100 }] })
    // The record holds UUIDs, as one read from its document does (decision 0006).
    openProject(withUuids({
      id: 'p1', tracks: [track('t1'), track('t2')], operationalPoints: [{ id: 'op1', name: 'Halle-Trotha' }],
      switches: [{ switchId: 'w1', kind: 'link', formVersion: 1, ports: { A: { trackId: 't1', endpoint: 'END' }, B: { trackId: 't2', endpoint: 'BEGIN' } } }],
      signalling, stoppingPlaces: ksStoppingPlaces(),
    }))
    const before = currentProject()
    commitSwitchDeletion({ switchId: u('w1'), removeTrackIds: [], updateTracks: [], remap: {} })
    const after = currentProject().signalling.collections
    expect(after.switchElements).toEqual([])
    // the flank protection the switch element asked for went with it; the signals stayed, as they were
    expect(after.flankProtection).toEqual([])
    expect(after.signals).toBe(before.signalling.collections.signals)
    expect(currentProject().tracks.map(t => t.id)).toEqual([u('t1'), u('t2')])
    undo()
    expect(currentProject().signalling.collections.switchElements).toHaveLength(1)
  })

  it('leaves a write that takes nothing away as it is', () => {
    openProject({ id: 'p1', tracks: [], switches: [] })
    saveTrack({ id: 't1', elements: [] })
    expect(loadTracks()).toHaveLength(1)
  })
})

describe('splitting an element', () => {
  const O = { easting: 500000, northing: 5700000, zone: 25832 }
  const setup = (id) => {
    const a = straightFrom(O, 90, 100)
    const b = straightFrom({ easting: O.easting + 100, northing: O.northing, zone: 25832 }, 90, 100)
    const elements = [a, b]
    openProject({
      id, switches: [],
      tracks: [{ id: 't', name: '6340.001', epsg: 25832, elements, coordinates: rebuildCoords(elements), heights: [{ station: 0, z: 100 }, { station: 200, z: 102 }] }],
      platforms: [{ id: 'pl', trackId: 't', startStation: 20, endStation: 80 }],
    })
  }

  it('cuts the element in its track, the track and what is on it unchanged, in one undo step', () => {
    setup('sp1')
    expect(splitElement('t', 0, 30)).toBe(true)
    const [track] = loadTracks()
    expect(track.id).toBe('t')
    expect(track.elements.map(e => Math.round(e.length * 1000) / 1000)).toEqual([30, 70, 100])
    expect(currentProject().platforms[0]).toMatchObject({ trackId: 't', startStation: 20, endStation: 80 })
    expect(track.heights.map(h => h.station)).toEqual([0, 200])
    undo()
    expect(loadTracks()[0].elements).toHaveLength(2)
  })

  it('refuses a cut that leaves nothing, and changes nothing', () => {
    setup('sp2')
    expect(splitElement('t', 0, 0)).toBe(false)
    expect(splitElement('t', 1, 100)).toBe(false)
    expect(splitElement('x', 0, 30)).toBe(false)
    expect(loadTracks()[0].elements).toHaveLength(2)
    expect(canUndo()).toBe(false)
  })
})
