import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { canonicalJson, contentHash } from './canonical.js'
import { checkDocument, fromDocument, SCHEMA_HASHES, toDocument, withTracksByRow } from './door.js'
import { DOMAIN_VERSIONS } from './coreFormat.js'
import { documentHash, manifestOf } from './manifest.js'
import { hasPek, loadPek } from '../../test/pekFixture.js'
import { ksStation, ksStoppingPlaces } from '../../test/signallingFixture.js'
import { u, withUuids } from '../../test/uuids.js'

const el = (x0, x1, extra = {}) => ({
  elementType: 'straight', startNode: [500000 + x0, 5700000], endNode: [500000 + x1, 5700000], bearing: 90, length: x1 - x0, ...extra,
})
const track = (id, extra = {}) => ({ id, name: id, epsg: 25832, elements: [el(0, 100)], ...extra })
const record = (extra = {}) => ({ id: 'p', title: 'P', tracks: [track('t1')], switches: [], platforms: [], ...extra })
/** A record with the station of the signalling fixture and what it stands on: tracks t1, t2, the switch w1, the station op1, its stopping places. */
const station = (extra = {}) => record({
  stoppingPlaces: ksStoppingPlaces(),
  tracks: [track('t1'), track('t2')],
  switches: [{ switchId: 'w1', kind: 'link', formVersion: 1, name: 'link.001', ports: { A: { trackId: 't1', endpoint: 'END' }, B: { trackId: 't2', endpoint: 'BEGIN' } } }],
  operationalPoints: [{ id: 'op1', name: 'Halle-Trotha' }],
  ...extra,
})

/** The record a record comes back as, through its document. */
const roundTrip = (r) => fromDocument(JSON.parse(JSON.stringify(toDocument(r, { carrySchemas: true }))))

// The schemas core, layout and signalling 1.0 had last, before infra-data-2.0 (decision 0008).
const CORE_1_0 = 'sha256:14ac2357f8675371ff06e4f874b7b70ae3fbaa697127bf44f71c50f6382578b4'
const LAYOUT_1_0 = 'sha256:b2280dcf6cfe779e148b6c402ac46eb4ff1e8d96b55e6e3abcb370ef48ff1f1b'
const SIGNALLING_1_0 = 'sha256:b28ada7513c555fa4696ff2b41c73bb7565143854c08e2e9bfb067e99018910c'

/** A 2.0 document as infra-data 1.0 wrote the same state: decision 0008 the other way. */
function oneZero(doc) {
  // Its tracks' elements by row, as every core before 6.0 had them.
  const d = withTracksByRow(structuredClone(doc))
  d.version = '1.0'
  delete d.schemas
  const { core, civil, signalling } = d.domains
  const platforms = civil?.collections.platforms ?? []
  const platformOf = (id) => platforms.find(p => p.stoppingPlaceIds?.includes(id))?.id
  const places = core.collections.stoppingPlaces
  delete core.collections.stoppingPlaces
  Object.assign(core, { version: '1.0', schema: CORE_1_0 })
  core.collections.platforms = platforms.map(({ stoppingPlaceIds: _s, ...pf }) => pf)
  if (civil) {
    const { platforms: _p, ...rest } = civil.collections
    d.domains.layout = { ...civil, version: '1.0', schema: LAYOUT_1_0, collections: rest }
    delete d.domains.civil
  }
  if (signalling) {
    Object.assign(signalling, { version: '1.0', schema: SIGNALLING_1_0 })
    signalling.collections.stoppingPlaces = places.map(h => (platformOf(h.id) ? { ...h, platformId: platformOf(h.id) } : h))
  }
  return d
}

describe('a record as an infra-data-2.0 document', () => {
  it('holds the domains core and civil, each with its version and schema', () => {
    const doc = toDocument(record({ planHeader: { subtitle: 'x' } }))
    expect(doc).toMatchObject({ format: 'infra-data', version: '2.0' })
    expect(doc.domains.core).toMatchObject({ version: DOMAIN_VERSIONS.core, schema: SCHEMA_HASHES.core, fields: { id: u('p'), title: 'P' } })
    expect(doc.domains.civil).toMatchObject({ version: DOMAIN_VERSIONS.civil, schema: SCHEMA_HASHES.civil, dependsOn: ['core'], fields: { planHeader: { subtitle: 'x' } } })
    expect(doc.domains.core.collections.tracks.map(t => t.id)).toEqual([u('t1')])
  })

  it('holds the core alone where the record holds nothing of the layers', () => {
    const doc = toDocument(record())
    expect(Object.keys(doc.domains)).toEqual(['core'])
    expect(fromDocument(doc).tracks.map(t => t.id)).toEqual([u('t1')])
  })

  it('carries its schemas where it travels, under the hashes its domains name', () => {
    const doc = toDocument(record({ planHeader: { subtitle: 'x' } }), { carrySchemas: true })
    expect(Object.keys(doc.schemas).sort()).toEqual([SCHEMA_HASHES.core, SCHEMA_HASHES.civil].sort())
    for (const [hash, schema] of Object.entries(doc.schemas)) expect(contentHash(schema)).toBe(hash)
    expect(toDocument(record()).schemas).toBeUndefined()
  })

  it('keeps a lifespan as the record states it, by day or open, and no register of stages (decision 0007)', () => {
    const lives = [undefined, { from: '2027-05-01' }, { to: 'open' }, { from: 'open' }, { from: '2027-05-01', to: '2031-12-12' }]
    const r = record({ tracks: lives.map((lifespan, i) => track(`t${i}`, lifespan ? { lifespan } : {})) })
    const doc = toDocument(r)
    expect(doc.domains.core.fields.stages).toBeUndefined()
    const byName = (tracks) => [...tracks].sort((a, b) => (a.name < b.name ? -1 : 1)).map(t => t.lifespan)
    expect(byName(doc.domains.core.collections.tracks)).toEqual(lives)
    expect(byName(fromDocument(doc).tracks)).toEqual(lives)
  })

  it('refuses a lifespan that ends before it begins, or on a day there is none of', () => {
    for (const lifespan of [{ from: '2027-05-01', to: '2027-04-30' }, { from: '2027-02-30' }, { from: 's1' }]) {
      expect(() => toDocument(record({ tracks: [track('t', { lifespan })] }))).toThrow('invalid_payload')
    }
  })

  it('gives a platform its location as one value, and an end mark its track end', () => {
    const r = record({
      platforms: [{ id: 'pf', trackId: 't1', startStation: 10, endStation: 90, side: 'left', frontOffset: 1.67 }],
      endMarks: [{ id: 'e', kind: 'buffer_stop', trackId: 't1', endpoint: 'END', type: 4, brakeLength: 4 }],
    })
    const { endMarks } = toDocument(r).domains.core.collections
    const { platforms } = toDocument(r).domains.civil.collections
    expect(platforms).toEqual([{ id: u('pf'), at: { anchor: 'station', trackId: u('t1'), startStation: 10, endStation: 90, side: 'left' }, frontOffset: 1.67 }])
    expect(endMarks).toEqual([{ id: u('e'), kind: 'buffer_stop', type: 4, brakeLength: 4, at: { trackId: u('t1'), endpoint: 'END' } }])
    expect(roundTrip(r)).toEqual(withUuids(r))
  })

  it('keeps the stations as the record states them: points with ids, named by tracks and platforms (decision 0006)', () => {
    const operationalPoints = [{ id: 'op-k', name: 'Könnern', rl100: 'LKO', uic: '8010195' }, { id: 'op-w', name: 'Wallwitz' }]
    const r = record({
      tracks: [track('a', { operationalPointId: 'op-k' }), track('b', { operationalPointId: 'op-k' }), track('c')],
      platforms: [{ id: 'pf', trackId: 'a', startStation: 0, endStation: 50, operationalPointId: 'op-k' }],
      operationalPoints,
    })
    const doc = toDocument(r)
    const byName = (list) => [...list].sort((a, b) => (a.name < b.name ? -1 : 1))
    expect(byName(doc.domains.core.collections.operationalPoints)).toEqual(withUuids(operationalPoints))
    expect(byName(doc.domains.core.collections.tracks).map(t => t.operationalPointId)).toEqual([u('op-k'), u('op-k'), undefined])
    expect(doc.domains.civil.collections.platforms[0].operationalPointId).toBe(u('op-k'))
    // a station nothing names stays, under its id
    const back = roundTrip(r)
    expect({ ...back, tracks: byName(back.tracks), operationalPoints: byName(back.operationalPoints) }).toEqual(withUuids(r))
  })

  it('refuses a station stated as text: the record names its point', () => {
    expect(() => toDocument(record({ tracks: [track('a', { stationName: 'Halle-Trotha' })] }))).toThrow('invalid_payload')
    expect(() => toDocument(record({ platforms: [{ id: 'pf', trackId: 't1', startStation: 0, endStation: 50, code: 'LHT' }] }))).toThrow('invalid_payload')
  })

  it('makes runs of tracks TrackPaths, and a reference axis\' plan columns as a track\'s (decision 0023)', () => {
    const axis = {
      id: 'x', name: 'X', epsg: 25832, heightEpsg: 7837, source: { tra: 'a.TRA' }, startStation: 1200,
      elements: [el(0, 100)], heights: [{ station: 0, z: 100 }, { station: 60, z: 100.6, rv: 5000 }, { station: 100, z: 100.2 }],
    }
    const r = record({ routes: [{ id: 'r', name: 'R', trackIds: ['t1'] }], referenceAxes: [axis] })
    const doc = toDocument(r)
    expect(doc.domains.core.collections.trackPaths).toEqual([{ id: u('r'), name: 'R', path: { trackIds: [u('t1')] } }])
    const [kept] = doc.domains.civil.collections.referenceAxes
    expect(kept.horizontalAlignment).toEqual(toDocument(record()).domains.core.collections.tracks[0].horizontalAlignment)
    expect(kept).not.toHaveProperty('elements')
    expect(kept.heights).toEqual(axis.heights)
    expect(roundTrip(r)).toEqual(withUuids(r))
  })

  it('drops a reference axis of before — points every centimetre, no elements — as it writes', () => {
    const points = { s0: 0, step: 0.01, count: 2, e0: 1, n0: 2, de: [0, 1], dn: [0, 0], z: null }
    const doc = toDocument(record({ referenceAxes: [{ id: 'y', name: 'Y', epsg: 25832, heightEpsg: null, source: { tra: 'a.TRA' }, points }] }))
    // With nothing else in it, the civil domain is not written at all.
    expect(doc.domains.civil?.collections.referenceAxes ?? []).toEqual([])
    expect(Object.values(doc.blobs)).not.toContainEqual(points)
  })

  it('sorts every collection by id, so the same state is the same bytes', () => {
    const a = toDocument(record({ tracks: [track('b'), track('a')] }))
    const b = toDocument(record({ tracks: [track('a'), track('b')] }))
    expect(canonicalJson(a)).toBe(canonicalJson(b))
    expect(a.domains.core.collections.tracks.map(t => t.id)).toEqual([u('a'), u('b')].sort())
  })

  it('says what is the same in one way: no null fields', () => {
    const r = record({ tracks: [track('a', { lineNumber: null, operationalPointId: null })] })
    expect(roundTrip(r).tracks[0]).toEqual(withUuids(track('a')))
  })

  it('refuses a field the format does not have, whole', () => {
    expect(() => toDocument(record({ name: 'p' }))).toThrow(expect.objectContaining({ code: 'invalid_payload', details: ['/name: is not a field of the record'] }))
    expect(() => toDocument(record({ tracks: [track('a', { colour: 'red' })] })))
      .toThrow(expect.objectContaining({ details: ['/domains/core/collections/tracks/0: has colour, which it may not'] }))
  })
})

describe('the door', () => {
  it('takes a document of this build and gives the record back', () => {
    const doc = toDocument(record())
    expect(checkDocument(doc)).toBe(doc)
    expect(fromDocument(doc)).toEqual(withUuids(record()))
  })

  it('names an element\'s design speed designSpeed in the document, and speed in the record', () => {
    const doc = toDocument(record({ tracks: [track('t1', { elements: [el(0, 100, { speed: 80 })] })] }))
    expect(doc.domains.core.collections.tracks[0].horizontalAlignment.designSpeed).toEqual([80])
    expect(doc.domains.core.collections.tracks[0].horizontalAlignment).not.toHaveProperty('speed')
    expect(fromDocument(doc).tracks[0].elements[0]).toMatchObject({ speed: 80 })
    // A document of the core before the name: its element's speed is read as the design speed.
    const before = oneZero(doc)
    before.domains.core.schema = 'sha256:c237af09e3ac3915398d9c7795088518df4023bfd0b954053dc9f04112fbbaf6'
    const e = before.domains.core.collections.tracks[0].elements[0]
    e.speed = e.designSpeed
    delete e.designSpeed
    expect(checkDocument(before)).toEqual(doc)
  })

  it('keeps an end mark\'s name and a boundary\'s speed, and reads a core from before them', () => {
    const marks = [{ id: 'e1', kind: 'boundary', trackId: 't1', endpoint: 'END', name: 'Grenze Nord', speed: 80 }]
    const doc = toDocument(record({ tracks: [track('t1')], endMarks: marks }))
    expect(doc.domains.core.collections.endMarks[0]).toMatchObject({ name: 'Grenze Nord', speed: 80, at: { trackId: u('t1'), endpoint: 'END' } })
    expect(fromDocument(doc).endMarks).toEqual(withUuids(marks))
    const before = toDocument(record({ tracks: [track('t1')], endMarks: [{ id: 'e1', kind: 'boundary', trackId: 't1', endpoint: 'END' }] }))
    const now = structuredClone(before)
    const old = oneZero(before)
    old.domains.core.schema = 'sha256:16ae19c7adbb08fedabbb0ad778fc765c7faa8a8b2c56cbdbc9adfa91f622a19'
    expect(checkDocument(old)).toEqual(now)
  })

  it('refuses a version it does not read, and keeps a domain it does not know (rail-across-1.0)', () => {
    const doc = toDocument(record({ planHeader: { subtitle: 'x' } }))
    expect(() => checkDocument({ ...doc, domains: { ...doc.domains, core: { ...doc.domains.core, version: '2.1' } } })).toThrow('unsupported_version')
    const vegetation = { version: '1.0', schema: `sha256:${'a'.repeat(64)}`, dependsOn: ['core'], fields: {}, collections: {} }
    const kept = checkDocument({ ...doc, domains: { ...doc.domains, vegetation } })
    expect(kept.domains.vegetation).toEqual(vegetation)
    expect(fromDocument(kept).keptDomains).toEqual({ vegetation })
    expect(() => checkDocument({ ...doc, version: '3.0' })).toThrow('unsupported_version')
  })

  it('carries the signalling domain through the record untouched, and carries its schema only where it is', () => {
    const signalling = ksStation()
    const doc = toDocument(station({ signalling }), { carrySchemas: true })
    expect(doc.domains.signalling).toMatchObject({ version: DOMAIN_VERSIONS.signalling, schema: SCHEMA_HASHES.signalling, dependsOn: ['core'] })
    expect(Object.keys(doc.schemas)).toContain(SCHEMA_HASHES.signalling)
    const kept = withUuids(signalling)
    expect(roundTrip(station({ signalling }))).toEqual(withUuids(station({ signalling: {
      fields: signalling.fields,
      collections: Object.fromEntries(Object.entries(kept.collections).map(([k, v]) => [k, [...v].sort((a, b) => (a.id < b.id ? -1 : 1))])),
    } })))
    expect(Object.keys(toDocument(record(), { carrySchemas: true }).schemas)).not.toContain(SCHEMA_HASHES.signalling)
  })

  // The station as signalling 1.0 was written before: sixth (no foundation of a gantry), fifth (no stopping
  // places and itineraries), fourth (no
  // station of a signal), third (speed sections, a route's own speed, frames and function on the signal),
  // second (no speed sections yet), first (no logical signals, PZB elements). Each before the fifth reads
  // without stopping places, each before the fourth as of the open line.
  const SIXTH = 'sha256:aeb06433b03125995823095d7ab89567311237560cbc3b9e6a954385305f0134'
  const FIFTH = 'sha256:d5c61938fb3da1cc80f638c051cac562c19ad207507373ac3381f3a97922d83c'
  const FOURTH = 'sha256:cee619f2ae1b256a81ca5536e3851602cce96841d16bb2fe5f11ffe1a5e1f64c'
  const THIRD = 'sha256:0194c1e7fe2a63741270025beb48929d106d74a80bf5b33ed4305965a5303487'
  const SECOND = 'sha256:72fccdfdcac3f5ce42d7f49d10fb9134e1c4ed792f7365ec9f01d997f0049724'
  const FIRST = 'sha256:8e4fdf8b8d487f61be93b473521515fe2e5510ef3cdc21d994cd8a405aeb74a0'
  const stationNow = () => {
    const signalling = ksStation()
    signalling.collections.balises = signalling.collections.balises.filter(b => b.system === 'pzb')
    // A logical signal of its own in each system, as the first schema could say it: one per signal.
    return oneZero(toDocument(station({ signalling })))
  }
  const asSixth = (doc) => {
    const d = structuredClone(doc)
    d.domains.signalling.schema = SIXTH
    d.domains.signalling.collections.signals = d.domains.signalling.collections.signals.map(({ foundation: _f, ...s }) => s)
    return d
  }
  const asFifth = (doc) => {
    const d = asSixth(doc)
    d.domains.signalling.schema = FIFTH
    delete d.domains.signalling.collections.stoppingPlaces
    delete d.domains.signalling.collections.itineraries
    return d
  }
  const asFourth = (doc) => {
    const d = asFifth(doc)
    d.domains.signalling.schema = FOURTH
    d.domains.signalling.collections.signals = d.domains.signalling.collections.signals.map(({ operationalPointId: _o, ...s }) => s)
    return d
  }
  const asThird = (doc) => {
    const d = asFourth(doc)
    const c = d.domains.signalling.collections
    d.domains.signalling.schema = THIRD
    const speeds = new Map()
    c.signals = c.signals.map((s) => {
      if (!s.logicalSignals?.length) return s
      const [{ function: fn, frames = [], signallingSpeeds = [], ...first }, ...others] = s.logicalSignals
      for (const v of signallingSpeeds) speeds.set(v.routeId, v.speed)
      return { ...s, function: fn, frames: [...frames, ...(s.frames ?? [])], logicalSignals: [first, ...others] }
    })
    c.routes = c.routes.map(r => (speeds.has(r.id) ? { ...r, speed: speeds.get(r.id) } : r))
    c.speedSections = []
    return d
  }
  const asSecond = (doc) => {
    const d = asThird(doc)
    d.domains.signalling.schema = SECOND
    delete d.domains.signalling.collections.speedSections
    return d
  }
  const asFirst = (doc) => {
    const d = asSecond(doc)
    const c = d.domains.signalling.collections
    d.domains.signalling.schema = FIRST
    c.signals = c.signals.map(({ logicalSignals, ...s }) => (logicalSignals ? { ...s, ...logicalSignals[0] } : s))
    c.pzbElements = c.balises.map(({ system: _s, settings: { frequency, ina, ...speedCheck }, ...b }) => ({
      ...b, frequency, ...(ina ? { ina } : {}), ...(Object.keys(speedCheck).length ? { speedCheck } : {}),
    }))
    delete c.balises
    return d
  }

  it('reads signalling 1.0 as each earlier schema wrote it, as of 1.0\'s last, and that as 2.0', () => {
    const now = stationNow()
    // What the door makes of a 1.0 document of signalling 1.0's last schema.
    const last = (doc, extra = {}) => {
      const d = structuredClone(doc)
      d.domains.signalling.schema = now.domains.signalling.schema
      Object.assign(d.domains.signalling.collections, extra)
      return checkDocument(d)
    }
    expect(checkDocument(asSixth(now))).toEqual(last(asSixth(now)))
    expect(checkDocument(asFifth(now))).toEqual(last(asFifth(now), { stoppingPlaces: [], itineraries: [] }))
    const open = last(asFourth(now), { stoppingPlaces: [], itineraries: [] })
    expect(checkDocument(asFourth(now))).toEqual(open)
    expect(checkDocument(asThird(now))).toEqual(open)
    expect(checkDocument(asSecond(now))).toEqual(open)
    expect(checkDocument(asFirst(now))).toEqual(open)
    // and 1.0's last as 2.0: the stopping places in the core
    expect(checkDocument(now)).toEqual(toDocument(fromDocument(now)))
    expect(checkDocument(now).domains.core.collections.stoppingPlaces.map(h => h.id)).toEqual([u('hp-1'), u('hp-2')].sort())
  })

  it('leaves out a member of the signalling that is undefined, as a file would', () => {
    const signalling = ksStation()
    signalling.collections.overlaps[0].gradient = undefined
    signalling.collections.signals[0].name = undefined
    const doc = toDocument(station({ signalling }))
    expect(doc.domains.signalling.collections.overlaps[0]).not.toHaveProperty('gradient')
  })

  it('refuses a signalling domain its schema does not take', () => {
    const signalling = ksStation()
    delete signalling.collections.signals[0].at.direction
    expect(() => toDocument(station({ signalling }))).toThrow('invalid_payload')
  })

  it('refuses a register of stages in a document of today', () => {
    const doc = toDocument(record())
    doc.domains.core.fields.stages = [{ id: 's0' }, { id: 's1' }]
    expect(() => fromDocument(doc)).toThrow('invalid_payload')
  })

  it('refuses a document whose blob is not what its hash says', () => {
    const doc = toDocument(record({ axisSurveys: [{ id: 'a', epsg: 25832, points: { st: [0] } }] }))
    const [hash] = Object.keys(doc.blobs)
    doc.blobs[hash] = { st: [1] }
    expect(() => checkDocument(doc)).toThrow(expect.objectContaining({ details: [`/blobs/${hash}: holds other content`] }))
  })
})

describe('the manifest', () => {
  it('names each collection by its hash: an unchanged collection, the same hash', () => {
    const a = toDocument(record())
    const b = toDocument(record({ title: 'Q' }))
    expect(manifestOf(a).domains.core.collections.tracks).toBe(manifestOf(b).domains.core.collections.tracks)
    expect(manifestOf(a).domains.core.fields).not.toBe(manifestOf(b).domains.core.fields)
    expect(documentHash(a)).not.toBe(documentHash(b))
  })
})

describe.skipIf(!hasPek)('the PEK data set as an infra-data-1.0 document', () => {
  // Several of its tracks (6344.002, 6344.005, 6344.006, …) have gaps of a few millimetres between their elements,
  // which the door refuses since core 6.0 (no gap, no kink after a curve) and a plan by column cannot state: it
  // does not pass the door as it is, and closing the gaps would move the elements off their own values. What the
  // door says of it, and the stations the record names, are what is held here.
  it('is refused for gaps between elements, and for nothing else', () => {
    let said = ''
    try { toDocument(loadPek()) } catch (err) { said = String(err.message) }
    const breaches = said.replace(/^invalid_payload: /, '').split('; ')
    expect(said).not.toBe('')
    for (const b of breaches) expect(b).toMatch(/: [\d.]+, element \d+: ends [\d.]+ mm from where the next begins$/)
  })

  it('names its four stations once each', () => {
    const points = loadPek().operationalPoints
    expect(points.map(p => p.name).sort()).toEqual(['Halle (Saale) Hbf', 'Halle-Trotha', 'Könnern', 'Wallwitz (Saalkr)'])
  })
})

describe('what is written from the schemas and the core', () => {
  const current = (name) => () => {
    const tool = fileURLToPath(new URL(`../../tools/${name}`, import.meta.url))
    expect(() => execFileSync(process.execPath, [tool, '--check'], { encoding: 'utf8' })).not.toThrow()
  }
  it('the shared vectors (schemas/vectors) are what the core makes now', current('vectors.mjs'))
  it('the types (types/document.d.ts) are what the schemas give now', current('types.mjs'))
})
