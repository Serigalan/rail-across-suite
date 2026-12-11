import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { exportIfc, ifcFileName, ifcSummary } from './ifcExport.js'
import { model3dText } from './texts.js'
import { viewerUrl } from './viewer.js'
import { ModelSection } from './ModelSection.jsx'

const track = {
  id: 't1', name: '1', epsg: 25832,
  elements: [{ elementType: 'straight', length: 100, bearing: 90, startNode: [500000, 5700000], endNode: [500100, 5700000] }],
  heights: [{ station: 0, z: 100 }, { station: 100, z: 101 }],
}
const record = { id: 'p', title: 'Probe: Nord/Süd', tracks: [track], switches: [] }

describe('the 3D model', () => {
  it('says its words in the language asked, German where it has none', () => {
    expect(model3dText('en', 'export')).toBe('Export as IFC')
    expect(model3dText('fr', 'export')).toBe('Als IFC exportieren')
    expect(model3dText('de', 'not_written', { n: 2 })).toBe('2 Objekte nicht geschrieben (ohne Gleis oder Geometrie).')
  })

  it('opens the layout tool\'s 3D viewer for the project and variant, beside the tool it is opened from', () => {
    expect(viewerUrl({ projectId: 'p 1', variantId: 'v1', base: 'https://olt.example/catenary/' }))
      .toBe('https://olt.example/layout/#/cloud3d?project=p+1&variant=v1')
    expect(viewerUrl({ projectId: 'p1', base: 'https://olt.example/suite/noise/index.html' }))
      .toBe('https://olt.example/suite/layout/#/cloud3d?project=p1')
  })

  it('shows the button to the viewer, and says that the IFC export is there', () => {
    const html = renderToStaticMarkup(<ModelSection language="de" onOpen={() => {}} project={record} />)
    expect(html).toContain('3D-Viewer öffnen')
    // A tool's viewer shows the checked-in state; the layout tool's its own.
    expect(html).toContain('eingecheckten Stand')
    expect(renderToStaticMarkup(<ModelSection language="de" onOpen={() => {}} live project={record} />)).not.toContain('eingecheckten Stand')
    // What the viewer shows and what the file holds wait behind the ⓘ.
    expect(html).toContain('aria-label="Erklärung"')
    expect(html).not.toContain('Punktwolken des Projekts')
    expect(html).not.toContain('Als IFC exportieren')
    expect(renderToStaticMarkup(<ModelSection language="de" project={record} />)).toBe('')
  })

  it('writes the model as an IFC file named after the project', () => {
    expect(ifcFileName('Probe: Nord/Süd')).toBe('Probe_ Nord_Süd.ifc')
    const out = exportIfc({ project: record, title: record.title, save: false })
    expect(out.file).toBe('Probe_ Nord_Süd.ifc')
    expect(out.text).toContain("FILE_SCHEMA(('IFC4X3_ADD2'));")
    expect(ifcSummary(out)).toEqual({ alignments: 1, elements: 4, notWritten: 0, defaulted: 0 })
  })

  it('writes the kinds asked for, the alignments only where wanted', () => {
    const out = exportIfc({ project: record, title: record.title, kinds: ['rail'], alignments: false, save: false })
    expect(out.counts.IfcRail).toBeGreaterThan(0)
    expect(out.counts.IfcAlignment).toBeUndefined()
    expect(out.counts.IfcCourse).toBeUndefined()
  })
})
