import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18n, textsFor } from './i18n.js'
import Editor from './Editor.jsx'

const record = {
  id: 'p1', title: 'P', switches: [], platforms: [],
  tracks: [{ id: 't1', name: 'Strecke', epsg: 25832, elements: [{ elementType: 'straight', length: 2000, bearing: 90, speed: 120, startNode: [500000, 5700000], endNode: [502000, 5700000] }] }],
  endMarks: [{ id: 'e1', kind: 'boundary', trackId: 't1', endpoint: 'BEGIN' }, { id: 'e2', kind: 'boundary', trackId: 't1', endpoint: 'END' }],
  noise: { fields: {}, collections: {
    directions: [{ id: 'd1', name: 'Nach Osten', from: { endMarkId: 'e1' }, to: { endMarkId: 'e2' }, trains: { regional: { day: 32, night: 4 }, freight: { day: 10, night: 12 } } }],
    receivers: [{ id: 'r1', use: 'apartmentBuilding', position: [501000, 5700030], epsg: 25832 }],
  } },
}
const head = { revision: { id: 1, number: 3 }, record }

describe('the Noise-Study-Tool', () => {
  it('lists the directions with their trains by day and night, and a form for a new one', () => {
    const html = renderToStaticMarkup(
      <I18n.Provider value={textsFor('de')}>
        <Editor project={{ title: 'P' }} variant={{ id: 'v1', name: 'Hauptvariante' }} head={head} copy={null} readOnly={false} />
      </I18n.Provider>,
    )
    expect(html).toContain('Noise-Study-Tool')
    // Nothing changed in the page: nothing to commit, and checking in waits for local changes.
    // Committen is at a panel's foot, not in the bar (decision 0017).
    const bar = html.match(/<span class="ui-wc-actions">[^]*?<\/span>/)?.[0] ?? ''
    expect(bar).toContain('Einchecken')
    expect(bar).not.toContain('ui-wc-btn-commit')
    expect(html).toContain('Zugzahlen')
    expect(html).toContain('Nach Osten')
    expect(html).toContain('42 / 16 Züge')
    expect(html).toContain('Richtung anlegen')
    expect(html).toContain('Schutzbedürftige')
    expect(html).toContain('rev 3')
  })
})
