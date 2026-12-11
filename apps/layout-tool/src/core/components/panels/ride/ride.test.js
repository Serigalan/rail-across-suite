import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { rideDefaults } from '@rail-across/core/ride'
import { inGerman } from '../../../test/i18n'
import { proposedSettings, rideNet } from '../../../utils/ride'
import { runAll } from '../../../utils/ride/rideCompute'
import { BUILT_IN } from '@rail-across/vehicles'

/**
 * Prüfen › Physikalische Kennwerte rendered to static markup: the page with a
 * run, its settings, and the diagrams of a way (the drawing measured as if it
 * had its width). The worker is not started here; the run is computed in the
 * test and put where the page reads it.
 */

vi.mock('../../chart/useChartViewport', () => ({
  useElementSize: () => ({ w: 900, h: 600 }),
  useWheelZoom: () => {},
  useDrag: () => ({ dragging: false, handlers: { onPointerMove: () => {} } }),
  useOverlayHeight: () => ({ style: undefined, onResizeStart: () => {} }),
}))

const tracks = [
  { id: 'L', name: 'Strecke', epsg: 25832, elements: [{ elementType: 'straight', length: 400, speed: 160 }, { elementType: 'transition', transitionType: 'clothoid', length: 40, r1: null, r2: 2333, speed: 160 }, { elementType: 'arc', length: 700, radius: 2333, speed: 160 }] },
  { id: 'C1', name: 'Gleis 1', epsg: 25832, elements: [{ elementType: 'straight', length: 600, speed: 160 }] },
  { id: 'C2', name: 'Gleis 2', epsg: 25832, elements: [{ elementType: 'straight', length: 600 }] },
]
const switches = [{ switchId: 'W1', kind: 'switch', number: 1, ports: { A: { trackId: 'L', endpoint: 'END' }, B1: { trackId: 'C2', endpoint: 'BEGIN' }, B2: { trackId: 'C1', endpoint: 'BEGIN' } } }]

vi.mock('../../../hooks/useStore', () => ({
  useProject: () => ({ id: 'p1' }),
  useTracks: () => tracks,
  useSwitches: () => switches,
}))
vi.mock('../../../map/useRideOnMap', () => ({ default: () => {} }))

const settings = proposedSettings(rideDefaults().settings)
const result = { ...runAll(rideNet(tracks, switches), settings, BUILT_IN, null), simulated: false }

describe('the page of the physical figures', async () => {
  const { setRide } = await import('./rideStore')
  const { default: RidePage } = await import('./RidePage')
  const { default: RideSettingsForm } = await import('./RideSettingsForm')
  setRide({ projectId: 'p1', settings, result, tracks })

  it('lists the findings by place and the ways with their worst figure', () => {
    const html = renderToStaticMarkup(inGerman(createElement(RidePage, { shown: null, onShowRide: () => {} })))
    expect(html).toContain('Physikalische Kennwerte')
    expect(html).toMatch(/\d+ Fahrwege, \d+ Überschreitungen/)
    expect(html).toContain('Seitenruck über dem Drehzapfen')
    expect(html).toContain('Strecke → Gleis 1')
    // the branch has no design speed: it is said, not read
    expect(html).toContain('teils ohne Entwurfsgeschwindigkeit')
    expect(html).toContain('Ohne Fahrzeitmodul gerechnet')
  })

  it('shows every setting as a proposal', () => {
    const html = renderToStaticMarkup(inGerman(createElement(RideSettingsForm, { settings, defaults: rideDefaults().settings, onChange: () => {} })))
    expect(html).toContain('Vorschläge wiederherstellen')
    expect(html).toContain('Grenzwerte Personenwagen')
    expect(html).toContain('Gleisverwindung')
  })
})

describe('the diagrams of a way', async () => {
  const { evaluateRide } = await import('@rail-across/core/ride')
  const { default: RideCharts } = await import('../../chart/RideCharts')
  const { RIDE_PANELS } = await import('../../../utils/ride')
  const route = result.routes.find(r => r.pieces.map(p => p.trackId).join('-') === 'L-C1')
  const answer = evaluateRide(tracks, route, {}, settings, { series: true })

  it('asks for the bands, the stretch and the scales of an export', async () => {
    const { default: RideExportDialog } = await import('./RideExportDialog')
    const focus = { key: 'k', from: answer.findings[0].from.offset, to: answer.findings[0].to.offset }
    const html = renderToStaticMarkup(inGerman(createElement(RideExportDialog, {
      answer, title: 'Strecke → Gleis 1', trackNames: ['Strecke', 'Gleis 1'], shown: ['jerk', 'twist'], view: [100, 900], focus, onClose: () => {},
    })))
    expect(html).toContain('Bänder')
    expect(html).toContain('Ganzer Fahrweg')
    expect(html).toContain('Sichtbarer Ausschnitt (100–900 m)')
    expect(html).toContain('Überschreitung mit Umgebung')
    expect(html).toContain('Eigener Bereich')
    expect(html).toContain('Längenmaßstab')
    // a height scale for each band chosen, none for the others
    expect(html).toContain('Seitenruck im Wagenkasten über dem Drehzapfen: 1 m/s³ in der Zeichnung')
    expect(html).toContain('Gleisverwindung: 1 mm/m in der Zeichnung')
    expect(html).not.toContain('Wankgeschwindigkeit: 1')
  })

  it('draws every panel with its limits and the finding tinted', () => {
    const html = renderToStaticMarkup(inGerman(createElement(RideCharts, {
      answer, route, tracksById: new Map(tracks.map(t => [t.id, t])),
      focus: { key: 'k', from: answer.findings[0].from.offset, to: answer.findings[0].to.offset }, panels: RIDE_PANELS.map(p => p.id), svgRef: { current: null },
    })))
    expect(html).toContain('<svg')
    for (const title of ['Krümmung', 'Überhöhung', 'Seitenruck im Wagenkasten', 'Sprung der Seitenbeschleunigung', 'Querkraft je Radsatz', 'Gleisverwindung', 'Güterzug: Seitenbeschleunigung']) expect(html).toContain(title)
    expect(html).toContain('stroke-dasharray="6 4"')
    expect(html).toContain('Strecke')
    // the red stretches are what a click picks: each names its finding, nothing drawn over them catches the click
    expect(html).toMatch(/data-finding="0"/)
    // zoomed by a slider, scrolled sideways by a bar under the drawing
    expect(html).toContain('type="range"')
    expect(html).toContain('Ganzer Fahrweg')
    expect(html).toContain('class="ride-charts-scroll"')
    expect(html).toContain('pointer-events="none"')
  })
})
