import { useEffect, useMemo, useRef, useState } from 'react'
import { RIDE_PANELS, panelsFor, rideNet, runRide, waySpeedSeries } from '../utils/ride'
import { useSwitches, useTracks } from '../hooks/useStore'
import { useI18n } from '../locales/i18nContext'
import { useOverlayHeight } from './chart/useChartViewport'
import CloseButton from './form/CloseButton'
import useRideOnMap from '../map/useRideOnMap'
import RideCharts from './chart/RideCharts'
import { useRide } from './panels/ride/rideStore'
import { routeTitle, routeVia, trackName } from './panels/ride/rideLabels'
import RideExportDialog from './panels/ride/RideExportDialog'
import './panels/ride/ride.css'

const MIN_OVERLAY_PX = 220
const HIDDEN_KEY = 'rail-across.ride.hidden'
const OLD_KEY = 'rail-across.ride.panels'

/** The panels shown, kept on this device as those hidden — a panel new to it is shown. */
function loadPanels() {
  const all = RIDE_PANELS.map(p => p.id)
  try {
    const hidden = JSON.parse(globalThis.localStorage?.getItem(HIDDEN_KEY) ?? 'null')
    if (Array.isArray(hidden)) return all.filter(id => !hidden.includes(id))
    // the list of shown panels kept before: what it left out stays hidden
    const kept = JSON.parse(globalThis.localStorage?.getItem(OLD_KEY) ?? 'null')
    if (Array.isArray(kept) && kept.length) return all.filter(id => kept.includes(id) || RIDE_PANELS.find(p => p.id === id)?.needs)
  } catch { /* blocked: all of them */ }
  return all
}

/**
 * The diagrams of one way of the physical figures over the map: its speeds
 * and figures along it (RideCharts), read by the worker with the curves
 * this time, the way and a finding's stretch on the map, and there too the
 * place the pointer is over in the diagrams; a click on a red stretch takes
 * the map to it. Panels are shown and hidden by their names; the drawing is
 * given out as an SVG to scale (RideExportDialog).
 */
export default function RideOverlay({ route: index, focus, onClose }) {
  const { t, num } = useI18n()
  const tracks = useTracks()
  const switches = useSwitches()
  const ride = useRide()
  const route = ride.result?.routes?.[index] ?? null
  const tracksById = useMemo(() => new Map(tracks.map(tr => [tr.id, tr])), [tracks])
  const switchesById = useMemo(() => new Map(switches.map(sw => [String(sw.switchId ?? sw.id), sw])), [switches])
  const [answer, setAnswer] = useState(null)   // { index, value } | { index, error }
  const [panels, setPanels] = useState(loadPanels)
  const [view, setView] = useState(null)        // [from, to] in view [m along the way]
  const [exporting, setExporting] = useState(false)
  const [cursor, setCursor] = useState(null)       // the way station under the pointer in the diagrams
  const [picked, setPicked] = useState(null)       // a red stretch clicked in the diagrams: the map goes there
  const picks = useRef(0)
  const bodyRef = useRef(null)
  const svgRef = useRef(null)
  const overlay = useOverlayHeight(bodyRef, { min: MIN_OVERLAY_PX, fallback: 420 })

  // The curves of the way, read again by the worker on the net it was run on.
  useEffect(() => {
    if (!route || !ride.settings) return undefined
    const ctl = new AbortController()
    runRide('route', { net: rideNet(ride.tracks ?? tracks, switches), settings: ride.settings, route }, { signal: ctl.signal })
      .then(value => setAnswer({ index, value }))
      .catch(err => { if (err.name !== 'AbortError') setAnswer({ index, error: err.code ?? 'internal' }) })
    return () => ctl.abort()
    // the way and the settings it was run with decide; a net changed since is the page's to say
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, ride.settings])

  const current = answer?.index === index ? answer : null
  // the highest speeds, once worked out on this net, along the way too
  const vmax = ride.vmax && ride.vmax.tracks === ride.tracks ? ride.vmax.tables : null
  const shownAnswer = useMemo(() => {
    const value = current?.value
    if (!value || !vmax || !route) return value ?? null
    return { ...value, series: { ...value.series, ...waySpeedSeries(route, value.offsets ?? route.offsets ?? [0], value.series.x, vmax, ride.settings?.curveAcceleration ?? 1) } }
  }, [current, vmax, route, ride.settings])
  // a stretch picked in the diagrams goes before the one the overlay was opened at, until another way is shown
  const mapFocus = picked?.index === index ? picked.focus : focus
  useRideOnMap(route, current?.value?.offsets ?? route?.offsets, mapFocus, tracksById, cursor)
  const pickFinding = (f) => {
    if (!f) return
    picks.current += 1
    setPicked({ index, focus: { key: `pick-${picks.current}`, criterion: f.criterion, from: f.from.offset, to: f.to.offset, at: f.at.offset } })
  }

  if (!route) return null
  const togglePanel = (id) => {
    const next = panels.includes(id) ? panels.filter(p => p !== id) : RIDE_PANELS.map(p => p.id).filter(p => p === id || panels.includes(p))
    setPanels(next)
    try { globalThis.localStorage?.setItem(HIDDEN_KEY, JSON.stringify(RIDE_PANELS.map(p => p.id).filter(p => !next.includes(p)))) } catch { /* kept for this session */ }
  }
  const via = routeVia(route, switchesById, t)

  return (
    <div className="profile-overlay ride-overlay" style={overlay.style}>
      <div className="profile-resize" onPointerDown={overlay.onResizeStart} />
      <div className="track-table-header">
        <span className="track-table-title" title={via || undefined}>
          {routeTitle(route, tracksById)}
          <span className="ride-overlay-sub"> · {num(route.length ?? 0, { digits: 0 })} m{via && ` · ${via}`}</span>
        </span>
        <div className="profile-controls">
          <button type="button" className="bands-export-btn" onClick={() => setExporting(true)} disabled={!current?.value} title={t('ride_export_svg')}>SVG</button>
          <CloseButton onClick={onClose} />
        </div>
      </div>
      <div className="ride-panel-toggles">
        {(shownAnswer ? panelsFor(shownAnswer) : RIDE_PANELS.filter(p => !p.needs)).map(p => (
          <label key={p.id}>
            <input type="checkbox" checked={panels.includes(p.id)} onChange={() => togglePanel(p.id)} /> {t(`ride_p_${p.id}`)}
          </label>
        ))}
      </div>
      <div className="profile-body ride-overlay-body" ref={bodyRef}>
        {!current && <p className="selecting-hint">{t('ride_loading')}</p>}
        {current?.error && <p className="form-error">{t(current.error === 'core_missing' ? 'ride_no_core' : 'ride_failed')}</p>}
        {current?.value && (
          <>
            {!current.value.simulated && <p className="selecting-hint ride-overlay-note">{t('ride_no_sim')}</p>}
            <RideCharts answer={shownAnswer} route={route} tracksById={tracksById} focus={focus} panels={panels} svgRef={svgRef} onView={setView}
              onCursor={setCursor} onPickFinding={pickFinding} />
          </>
        )}
      </div>
      {exporting && current?.value && (
        <RideExportDialog answer={shownAnswer} title={routeTitle(route, tracksById)} shown={panels} view={view} focus={focus}
          trackNames={route.pieces.map(p => trackName(tracksById.get(p.trackId)))} onClose={() => setExporting(false)} />
      )}
    </div>
  )
}
