import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { straightElement } from '@rail-across/core/geometry'
import { I18n, textsFor } from './i18n.js'
import Editor from './Editor.jsx'
import EditPanel from './panels/EditPanel.jsx'
import SettingsPanel from './panels/SettingsPanel.jsx'
import RoutesPanel from './panels/RoutesPanel.jsx'
import StationsPanel from './panels/StationsPanel.jsx'
import { projectDocument } from '@rail-across/core/project'
import { coreOf, logicalId } from './model/domain.js'
import { linkedRequest } from './suite.js'

const EPSG = 25832
const P = (x, y = 0) => ({ easting: 500000 + x, northing: 5700000 + y, zone: EPSG })
const track = (id, a, b) => ({ id, name: id, epsg: EPSG, elements: [straightElement(P(...a), P(...b))] })
const on = (trackId, station, direction = 'up') => ({ anchor: 'station', trackId, station, side: 'right', direction })

const record = {
  id: 'b3c4d5e6-0000-4000-8000-000000000001', title: 'Testdorf',
  tracks: [track('t1', [0, 0], [200, 0]), track('t2', [200, 0], [400, 0])],
  switches: [], platforms: [],
  signalling: {
    fields: { catalogue: { id: 'db-ril-301', version: '0.4.0' } },
    collections: {
      signals: [
        { id: 's-a', name: 'A', kind: 'real', at: on('t1', 20, 'up'),
          logicalSignals: [{ system: 'ks', type: 'multiSection', function: 'entry', frames: [{ kind: 'screen', aspects: [{ aspect: 'Hp_0' }, { aspect: 'Ks_1' }, { aspect: 'Ks_2' }] }],
            signallingSpeeds: [{ routeId: 'r-a-n', speed: 80 }] }] },
        // A main shunting signal without Sh 1: an error of the check.
        { id: 's-n', name: 'N1', kind: 'real', at: on('t2', 80),
          logicalSignals: [{ system: 'ks', type: 'mainShunting', function: 'exit', frames: [{ kind: 'screen', aspects: [{ aspect: 'Hp_0' }, { aspect: 'Ks_1' }] }] }] },
      ],
      detectionPoints: [], trackSections: [], switchElements: [], overlaps: [], flankProtection: [], balises: [], stationBoundaries: [], itineraries: [],
      routes: [{ id: 'r-a-n', kind: 'train', trainType: 'ZZ', startSignalId: 's-a', targetSignalId: 's-n', path: { trackIds: ['t1', 't2'] } }],
    },
  },
}

/** The editing panel, with `selection` chosen. */
const edit = (selection, language = 'de', domain = record.signalling) => renderToStaticMarkup(
  <I18n.Provider value={textsFor(language)}>
    <EditPanel domain={domain} net={{ tracks: record.tracks, switches: [] }} core={projectDocument(record).domains.core} findings={{ errors: [], warnings: [] }} extents={new Map()}
      selection={selection} select={() => {}} ops={{}} setMode={() => {}} readOnly={false} {...textsFor(language)} />
  </I18n.Provider>,
)

const render = (props = {}, language = 'de') => renderToStaticMarkup(
  <I18n.Provider value={{ ...textsFor(language), setLanguage: () => {} }}>
    <Editor project={{ id: record.id, title: record.title }} variant={{ id: 'v1', name: 'Bestand' }}
      head={{ revision: { id: 1, number: 1 }, record }} readOnly={false} {...props} />
  </I18n.Provider>,
)

describe('the Signalling-Tool', () => {
  it('opens at creating signals, with the plan of a variant and the check counting its findings', () => {
    const html = render()
    expect(html).toContain('aria-label="Signale"')
    expect(html).toContain('Signalmast erstellen')
    expect(html).toContain('Tafel erstellen')
    expect(html).toContain('Logisches Signal erstellen')
    expect(html).toContain('Fiktives Signal erstellen')
    expect(html).toContain('class="plan-map"')
    expect(html).toContain('aria-label="Kartenebenen"')
    expect(html).toContain('<span class="ui-rail-count" aria-hidden="true">')
    expect(html).toContain('Einchecken')
  })

  it('has Cancel and Commit at the foot of a panel that changes something, locked while nothing is drafted', () => {
    const html = render()
    expect(html).toContain('<div class="ui-panel-foot"><div class="ui-commit">')
    expect(html).toContain('Keine offenen Änderungen')
    // its commit button is the bar's: Verwerfen and Committen, nothing between a change and its commit
    expect(html).toMatch(/<div class="ui-commit-foot"><button type="button" disabled="" class="ui-wc-btn ui-wc-btn-discard"><svg[^]*?<\/svg>Verwerfen<\/button><button type="button" disabled="" title="Keine offenen Änderungen" class="ui-wc-btn ui-wc-btn-commit"><svg[^]*?<\/svg>Übernehmen<\/button><\/div>/)
    expect(html).not.toContain('Bestätigen')
    expect(render({ readOnly: true })).not.toContain('ui-commit')
  })

  it('names its rail as the Layout-Tool does: the signal and the tool, the history, the way to the infrastructure editor', () => {
    const html = render()
    expect(html).toContain('<span class="ui-rail-brand-name">Signalling-Tool</span>')
    expect(html).toContain('<span class="ui-rail-label">Signale</span>')
    expect(html).toContain('aria-label="Rückgängig"')
    expect(html).toContain('aria-label="Verlauf"')
    expect(html).toContain('aria-label="Wiederholen"')
    expect(html).toContain('<span class="ui-rail-label">Infrastruktur-Editor</span>')
    expect(html).not.toContain('Startseite')
  })

  it('offers no creating and no editing where it only looks, and opens at the overview', () => {
    const html = render({ readOnly: true })
    expect(html).toContain('<span class="ui-wc-rev">schreibgeschützt</span>')
    expect(html).not.toContain('Signalmast erstellen')
    expect(html).not.toContain('<span class="ui-rail-label">Gleisfreimeldung</span>')
    expect(html).not.toContain('<span class="ui-rail-label">Datenaustausch</span>')
    expect(html).toContain('<h2>Bearbeiten</h2>')
    expect(html).toMatch(/Hauptsignale<\/span><span class="[^"]*">2<\/span>/)
    expect(html).not.toContain('Einchecken')
  })

  it('says everything in the language set, the catalogue\'s titles too, and offers the other one', () => {
    const html = render({}, 'en')
    expect(html).toContain('<span class="ui-rail-label">Signals</span>')
    expect(html).toContain('<span class="ui-rail-label">Balises/magnets</span>')
    expect(html).toContain('Create signal mast')
    expect(html).toContain('aria-label="Settings"')
    const logical = edit({ collection: 'logicalSignals', id: logicalId('s-a', 'ks') }, 'en')
    expect(logical).toContain('Ks multi-section signal')
    expect(logical).not.toContain('Mehrabschnittssignal')
  })

  it('orders its rail as the Layout-Tool does: the map layers first, the settings at the foot', () => {
    const html = render()
    expect(html.indexOf('aria-label="Kartenebenen"')).toBeLessThan(html.indexOf('aria-label="Signale"'))
    expect(html.indexOf('aria-label="Infrastruktur-Editor"')).toBeLessThan(html.indexOf('aria-label="Einstellungen"'))
    const settings = renderToStaticMarkup(<SettingsPanel {...textsFor('en')} setLanguage={() => {}} />)
    expect(settings).toContain('<option value="de">Deutsch</option>')
    expect(settings).toContain('<option value="en" selected="">English</option>')
  })

  it('edits a balise or magnet by the settings its system declares, in the language set', () => {
    const balise = { id: 'b1', at: on('t1', 20), system: 'pzb', kind: 'speedCheck', settings: { frequency: '2000', testSpeed: 50, measuringLength: 21 }, effect: 'switchedBySignal', signalId: 's-a' }
    const domain = { ...record.signalling, collections: { ...record.signalling.collections, balises: [balise] } }
    const panel = (language) => edit({ collection: 'balises', id: 'b1' }, language, domain)
    const en = panel('en')
    expect(en).toContain('Speed check · 2000 Hz')
    expect(en).toContain('Test speed [km/h]')
    expect(en).toContain('Measuring length [m]')
    expect(en).toContain('INA (platform)')
    expect(panel('de')).toContain('Geschwindigkeitsprüfung · 2000 Hz')
  })

  it('has its sections in the order of the work, in groups the gray line parts', () => {
    const html = render()
    const rail = html.slice(html.indexOf('<nav class="ui-rail"'), html.indexOf('</nav>'))
    const at = (label) => rail.indexOf(`<span class="ui-rail-label">${label}</span>`)
    const order = ['Kartenebenen', 'Signale', 'Gleisfreimeldung', 'Balisen/Magnete', 'Bearbeiten', 'Bahnhöfe', 'Weichen', 'Fahrstraßen', 'Prüfung', 'Datenaustausch', 'Infrastruktur-Editor', 'Einstellungen'].map(at)
    expect(order.every(i => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // A line after the map layers, after balises, after editing, after routes, and above the foot; the stations above the switches.
    const lines = [...rail.matchAll(/ui-rail-divider/g)].map(m => m.index)
    for (const [before, after] of [[0, 1], [3, 4], [4, 5], [7, 8]]) expect(lines.some(i => i > order[before] && i < order[after])).toBe(true)
    expect(lines.some(i => i > order[1] && i < order[3])).toBe(false)
    expect(lines.some(i => i > order[5] && i < order[7])).toBe(false)
    expect(rail).not.toContain('Standorte')
    expect(rail).not.toContain('>Flankenschutz<')
  })

  it('edits signals, train detection and balises from a menu of their kinds', () => {
    const html = edit(null)
    expect(html).toContain('<h2>Bearbeiten</h2>')
    expect(html).toContain('<span class="ui-options-heading">Signale</span>')
    expect(html).toContain('<span class="ui-options-heading">Gleisfreimeldung</span>')
    // Each kind with how many there are, opening its list.
    expect(html).toMatch(/Hauptsignale<\/span><span class="[^"]*">2<\/span>/)
    // A signal mast opens in its editor, the way back leading to the overview; its logical signals open from it.
    const mast = edit({ collection: 'signals', id: 's-a' })
    expect(mast).toContain('<h2>Signalmast</h2>')
    expect(mast).toContain('Zurück</button>')
    expect(mast).toContain('Ks-Mehrabschnittssignal')
    const logical = edit({ collection: 'logicalSignals', id: logicalId('s-a', 'ks') })
    expect(logical).toContain('<h2>Logisches Signal</h2>')
    expect(logical).toMatch(/class="ui-back"[^>]*>.*A<\/button>/)
  })

  it('says how many changes the working copy holds and offers to update, discard and check in', () => {
    const base = structuredClone(record)
    const copy = { base: { id: 1, number: 1 }, basePayload: base, idLog: [], project: { ...record, signalling: { ...record.signalling, collections: { ...record.signalling.collections, signals: record.signalling.collections.signals.slice(0, 1) } } } }
    const html = render({ copy })
    expect(html).toContain('1 lokale Änderung(en)')
    expect(html).toContain('Aktualisieren')
    expect(html).toContain('Verwerfen')
    expect(render()).toContain('<button type="button" class="ui-wc-state ui-wc-state-clean" disabled="">alles eingecheckt</button>')
    // The bar is the Layout-Tool's: project › variant, the revision, the state, then the three ways to act.
    const bar = html.slice(html.indexOf('<div class="ui-wc-bar"'))
    expect(bar).toMatch(/<strong>Testdorf<\/strong><span class="ui-wc-sep">›<\/span><span>Bestand<\/span><span class="ui-wc-rev">rev 1<\/span>/)
    expect(bar.indexOf('Aktualisieren')).toBeLessThan(bar.indexOf('Verwerfen'))
    expect(bar).toMatch(/class="ui-wc-btn ui-wc-btn-checkin"><svg[^]*?<\/svg>Einchecken<\/button>/)
    expect(html).not.toContain('ui-topbar')
  })

  it('edits a logical signal: its mast, kind, function, screen and the speed it signals per route', () => {
    const panel = (language) => edit({ collection: 'logicalSignals', id: logicalId('s-a', 'ks') }, language)
    const de = panel('de')
    expect(de).toContain('A · Ks-Mehrabschnittssignal')
    expect(de).toContain('Signalisierte Geschwindigkeit je Fahrstraße')
    // The speed as the Zs 3 shows it: its figure, chosen as an Lf 7's.
    expect(de).toContain('<option value="8" selected="">8 (80 km/h)</option>')
    expect(de).toContain('Einfahrsignal')
    expect(panel('en')).toContain('Signalled speed per route')
  })

  it('sets the Zs 3 of each train route at its start signal as an Lf 7 is set, and says where a range has none', () => {
    const de = edit({ collection: 'signals', id: 's-a' })
    expect(de).toContain('Zs 3 am Signal')
    expect(de).toContain('<option value="8" selected="">8 (80 km/h)</option>')
    expect(de).toContain('<option value="7">7 (70 km/h)</option>')
    expect(de).not.toContain('ohne Zs 3')
    // Without a speed, its range has none: said.
    const bare = { ...record.signalling, collections: { ...record.signalling.collections,
      signals: record.signalling.collections.signals.map(s => ({ ...s, logicalSignals: s.logicalSignals?.map(({ signallingSpeeds: _v, ...l }) => l) })) } }
    expect(edit({ collection: 'signals', id: 's-a' }, 'de', bare)).toContain('1 Zugstraße(n) ab diesem Signal ohne Zs 3')
  })

  it('lists the routes under a menu, and shows a route\'s signalled speed and offers to determine its overlap from it', () => {
    const menu = renderToStaticMarkup(
      <I18n.Provider value={textsFor('de')}>
        <RoutesPanel domain={{ ...record.signalling, collections: { ...record.signalling.collections, stoppingPlaces: [] } }} net={{ tracks: record.tracks, switches: [] }} findings={{ errors: [], warnings: [] }} extents={new Map()}
          selection={null} select={() => {}} ops={{}} setMode={() => {}} readOnly={false} {...textsFor('de')} />
      </I18n.Provider>,
    )
    expect(menu).toContain('Fahrstraße erstellen')
    expect(menu).toContain('Fahrstraßen ermitteln')
    expect(menu).toContain('Fahrwege suchen')
    expect(menu).toContain('<span class="ui-grow">Fahrwege</span><span class="ui-option-end">0</span>')
    expect(menu).toContain('Durchrutschweg erstellen')
    expect(menu).toContain('<span class="ui-grow">Fahrstraßen</span><span class="ui-option-end">1</span>')
    const html = renderToStaticMarkup(
      <I18n.Provider value={textsFor('de')}>
        <RoutesPanel domain={{ ...record.signalling, collections: { ...record.signalling.collections, stoppingPlaces: [] } }} net={{ tracks: record.tracks, switches: [] }} findings={{ errors: [], warnings: [] }} extents={new Map()}
          selection={{ collection: 'routes', id: 'r-a-n' }} select={() => {}} ops={{}} setMode={() => {}} readOnly={false} {...textsFor('de')} />
      </I18n.Provider>,
    )
    expect(html).toContain('<span>Zs 3</span>')
    expect(html).toContain('<option value="8" selected="">8 (80 km/h)</option>')
    expect(html).toContain('<span class="ui-grow">Freimeldeabschnitte</span>')
    expect(html).toContain('Durchrutschweg ermitteln')
    expect(html).toContain('Am Signal einstellen')
  })

  it('creates stations, and gives each its signals, its platforms and its boundary', () => {
    const withStation = {
      ...record,
      platforms: [{ id: 'pf1', trackId: 't2', startStation: 10, endStation: 150, side: 'right', operationalPointId: 'op-t' }],
      operationalPoints: [{ id: 'op-w', name: 'Wiesenthal' }, { id: 'op-t', name: 'Testdorf' }],
    }
    const core = coreOf(withStation)
    const testdorf = core.collections.operationalPoints.find(p => p.name === 'Testdorf').id
    const domain = { ...withStation.signalling, collections: { ...withStation.signalling.collections, platforms: withStation.platforms, operationalPoints: withStation.operationalPoints, stoppingPlaces: [] } }
    const panel = (selection, language = 'de') => renderToStaticMarkup(
      <I18n.Provider value={textsFor(language)}>
        <StationsPanel domain={domain} net={{ tracks: record.tracks, switches: [] }} core={core} findings={{ errors: [], warnings: [] }}
          selection={selection} select={() => {}} ops={{}} setMode={() => {}} readOnly={false} {...textsFor(language)} />
      </I18n.Provider>,
    )
    const menu = panel(null)
    expect(menu).toContain('<h2>Bahnhöfe</h2>')
    expect(menu).toContain('Bahnhof anlegen')
    expect(menu).toContain('<span class="ui-grow">Bahnhöfe</span><span class="ui-option-end">2</span>')
    // One the platforms name: its platform ticked, its signals to choose, its boundary by the rule.
    const station = panel({ collection: 'operationalPoints', id: testdorf })
    expect(station).toContain('<h2>Bahnhof</h2>')
    expect(station).toContain('Bahnsteig an t2, 10–150 m')
    expect(station).toMatch(/disabled="" checked=""\/><span>Bahnsteig an t2/)
    expect(station).toMatch(/type="checkbox"\/><span>A · t1 · Einfahrsignal<\/span>/)
    expect(station).toContain('Grenze zur freien Strecke')
    expect(station).toContain('Einfahrsignale und Trapeztafeln übernehmen (0)')
    // Its stopping places, on its tracks or at its platform.
    expect(station).toContain('Halteplätze')
    expect(station).toContain('<option value="pf:pf1">Bahnsteig an t2, 10–150 m</option>')
    // … or picked on the plan, as the Layout-Tool picks a platform's track; a stopping place's ends too.
    expect(station).toContain('In der Karte wählen')
    const placed = { ...domain, collections: { ...domain.collections, stoppingPlaces: [{ id: 'h1', name: 'Gl. t2', operationalPointId: testdorf, at: { anchor: 'station', trackId: 't2', startStation: 10, endStation: 70 } }] } }
    const editor = renderToStaticMarkup(
      <I18n.Provider value={textsFor('de')}>
        <StationsPanel domain={placed} net={{ tracks: record.tracks, switches: [] }} core={core} findings={{ errors: [], warnings: [] }}
          selection={{ collection: 'stoppingPlaces', id: 'h1' }} select={() => {}} ops={{}} setMode={() => {}} readOnly={false} {...textsFor('de')} />
      </I18n.Provider>,
    )
    expect(editor).toContain('Anfang und Ende in der Karte wählen')
    expect(menu).toContain('Halteplätze an der freien Strecke')
    expect(panel({ collection: 'operationalPoints', id: 'op-w' }, 'en')).toContain('Boundary towards the open line')
    // A signal belongs to a station or to the open line.
    const mast = edit({ collection: 'signals', id: 's-a' })
    expect(mast).toContain('Gehört zu')
    expect(mast).toContain('<option value="" selected="">Freie Strecke</option>')
  })

  it('reads what the suite asks of it from its address', () => {
    expect(linkedRequest('?project=p&variant=v')).toEqual({ action: 'open', project: 'p', variant: 'v' })
    expect(linkedRequest('?project=p&action=view')).toEqual({ action: 'view', project: 'p', variant: null })
    expect(linkedRequest('?project=p&action=merge&from=a&to=b')).toEqual({ action: 'merge', forward: true })
    expect(linkedRequest('')).toBeNull()
  })
})
