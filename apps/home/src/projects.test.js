import { describe, expect, it } from 'vitest'
import { derivedId } from '@rail-across/core/document'
import { operationsFile, timetablesFile } from '@rail-across/timetables/exchange'
import { projectDocument } from '@rail-across/core/project'
import { apartPlans, exportedDocument, importedFiles } from './projects'
import { importErrorText } from './useAction'
import { textsFor } from './i18n'

const record = { id: 'p', title: 'Strecke', tracks: [], switches: [], platforms: [] }
const backup = projectDocument(record, { carrySchemas: true })
const timetables = timetablesFile([{ name: 'Takt', data: { trains: [] } }], { project: 'Strecke' })

describe('the files chosen to import', () => {
  it('are told by what they hold: the projects of a backup file, the timetables of a file beside it', () => {
    const { projects, timetables: tt } = importedFiles([
      { name: 'Strecke – Fahrpläne.json', text: JSON.stringify(timetables) },
      { name: 'Strecke – Bestand.railacross.json', text: JSON.stringify(backup) },
    ])
    expect(projects.map(p => p.title)).toEqual(['Strecke'])
    expect(tt).toEqual([{ name: 'Takt', data: { trains: [] } }])
  })

  it('read an operations file beside a backup file, with the vehicles it carries (decision 0012)', () => {
    const loco = { railjson_version: '3.3', name: 'Lok', mass: 84000, effort_curves: { modes: { '15000V': { is_electric: true, curves: [{}] } } } }
    const train = { id: 't1', number: '1', category: 'RE', name: '', vehicle: 'osrd:loco', mode: null, comfort: 'STANDARD', departure: 3600, margin: '', distribution: 'mareco', points: [] }
    const file = operationsFile([{ id: 'x', name: 'Takt', data: { trains: [train] } }], [{ key: 'osrd:loco', vehicle: loco }])
    const { projects, timetables: tt, vehicles } = importedFiles([
      { name: 'Strecke – Fahrpläne.operations.json', text: JSON.stringify(file) },
      { name: 'Strecke – Bestand.railacross.json', text: JSON.stringify(backup) },
    ])
    expect(projects).toHaveLength(1)
    expect(tt).toEqual([{ name: 'Takt', data: { trains: [{ ...train, id: derivedId(train.id) }] } }])
    expect(vehicles).toMatchObject([{ key: 'osrd:loco', vehicle: loco }])
  })

  it('read one file rail-across-1.0 that holds the project and its operations (decision 0006)', () => {
    const loco = { railjson_version: '3.3', name: 'Lok', effort_curves: { modes: { thermal: { is_electric: false, curves: [{}] } } } }
    const train = { id: derivedId('t1'), number: '1', category: 'RE', name: '', vehicle: 'osrd:loco', mode: null, comfort: 'STANDARD', departure: 3600, margin: '', distribution: 'mareco', points: [] }
    const operations = operationsFile([{ id: 'x', name: 'Takt', data: { trains: [train] } }], [{ key: 'osrd:loco', vehicle: loco }])
    const file = exportedDocument(record, { title: 'Strecke', operations })
    expect(file).toMatchObject({ format: 'rail-across', version: '1.0', projectId: derivedId('p') })
    expect(file.schemas).toBeUndefined()
    const { projects, timetables: tt, vehicles } = importedFiles([{ name: 'Strecke – Bestand.railacross.json', text: JSON.stringify(file) }])
    expect(projects.map(p => p.title)).toEqual(['Strecke'])
    expect(tt).toEqual([{ name: 'Takt', data: { trains: [train] } }])
    expect(vehicles).toMatchObject([{ key: 'osrd:loco', vehicle: loco }])
  })

  it('refuse a file that is neither, or timetables of another version', () => {
    const code = (files) => { try { importedFiles(files); return null } catch (err) { return err.code } }
    expect(code([{ name: 'x.json', text: '{' }])).toBe('import_invalid')
    expect(code([{ name: 'x.json', text: JSON.stringify({ ...timetables, version: '9.0' }) }])).toBe('timetables_version')
  })

  it('refuse a file whose plans do not hold together, naming the track, the element and the gap', () => {
    // A file saved before core 6.0 may have joints some millimetres apart, which the door no longer takes.
    const el = (e0, e1) => ({ elementType: 'straight', bearing: 90, length: e1 - e0, startNode: [e0, 5700000], endNode: [e1, 5700000] })
    const track = { id: 't1', name: '6344.006', epsg: 25832, elements: [el(500000, 500100), el(500100, 500250)] }
    const doc = projectDocument({ ...record, tracks: [track] }, { carrySchemas: true })
    const coordinates = doc.domains.core.collections.tracks[0].horizontalAlignment.coordinates
    coordinates[1] = [coordinates[1][0] + 0.005, coordinates[1][1]]
    let err = null
    try { importedFiles([{ name: 'Strecke.railacross.json', text: JSON.stringify(doc) }]) } catch (e) { err = e }
    expect(err.code).toBe('import_apart')
    expect(err.apart).toEqual([
      { collection: 'tracks', index: 0, name: '6344.006', element: 0, mm: 5 },
      { collection: 'tracks', index: 0, name: '6344.006', element: 1, mm: 5 },
    ])
    expect(importErrorText(textsFor('de'), err)).toContain('6344.006, Element 1: 5,0 mm Lücke; 6344.006, Element 2: 5,0 mm Lücke')
    expect(importErrorText(textsFor('en'), err)).toContain('6344.006, element 1: a gap of 5.0 mm')
  })

  it('read the door\'s words for plans apart, and nothing else as such', () => {
    expect(apartPlans([
      '/domains/core/collections/tracks/1: 6344.006, element 0: ends 3.5 mm from where the next begins',
      '/domains/core/collections/tracks/0/horizontalAlignment: element 2: a kink after an arc',
      '/kmLines: Km 6344, element 4: ends 1.1 mm from where the next begins',
    ])).toEqual([
      { collection: 'tracks', index: 1, name: '6344.006', element: 0, mm: 3.5 },
      { collection: 'tracks', index: 0, name: null, element: 2, mm: null },
      { collection: 'kmLines', index: null, name: 'Km 6344', element: 4, mm: 1.1 },
    ])
    expect(apartPlans(['/domains/core/collections/tracks/1: x, element 0: ends 3.5 mm from where the next begins', '/domains/core/fields/title: required'])).toBeNull()
    expect(apartPlans([])).toBeNull()
    // Five named, the rest counted; one without a name by its place.
    const many = Array.from({ length: 7 }, (_, i) => ({ collection: 'tracks', index: i, name: null, element: 0, mm: null }))
    expect(importErrorText(textsFor('de'), { code: 'import_apart', apart: many })).toContain('Gleis 5, Element 1: Knick; und 2 weitere')
  })

  it('refuse an oltjson-1.1 file: the one format is infra-data-1.0 (decision 0006)', () => {
    const oltjson = { format: 'oltjson', version: '1.1', projects: [record] }
    const code = (files) => { try { importedFiles(files); return null } catch (err) { return err.code } }
    expect(code([{ name: 'Strecke.railacross.json', text: JSON.stringify(oltjson) }])).toBe('import_version')
  })
})
