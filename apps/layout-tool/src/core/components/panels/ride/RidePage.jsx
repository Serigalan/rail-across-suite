import { useEffect, useMemo, useRef, useState } from 'react'
import { nativeReady } from '@rail-across/core/native'
import { rideDefaults } from '@rail-across/core/ride'
import { groupFindings, loadRideSettings, rideNet, runRide, saveRideSettings, speedComparison, speedTables, worstOf } from '../../../utils/ride'
import { useProject, useSwitches, useTracks } from '../../../hooks/useStore'
import { useI18n } from '../../../locales/i18nContext'
import InfoTip from '../../form/InfoTip'
import RideSettingsForm from './RideSettingsForm'
import { getRide, setRide, useRide } from './rideStore'
import { formatValue, routeTitle, routeVia, trackName } from './rideLabels'
import './ride.css'

/** How a utilization is shown: the share of the limit, red above it. */
const share = (u) => `${Math.round(u * 100)} %`

/**
 * Prüfen › Physikalische Kennwerte (decision 0015 of the suite): every way a
 * train can run over the net, each in both directions, the trains' speeds
 * along it from the running time simulation, and the figures of the
 * reference coach and the reference wagon against their limits. The run is
 * started here and computed in a worker; what passes a limit is listed by
 * place, worst first, each way with its worst figure. A click shows it on the
 * map and opens its diagrams over the map (`onShowRide`).
 */
export default function RidePage({ shown, onShowRide }) {
  const { t, fill, num } = useI18n()
  const project = useProject()
  const tracks = useTracks()
  const switches = useSwitches()
  const ride = useRide()
  const projectId = project?.id ?? null
  const defaults = useMemo(() => (nativeReady() ? rideDefaults() : null), [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [onlyFlagged, setOnlyFlagged] = useState(true)
  const abortRef = useRef(null)

  // The settings of this project, kept in the browser.
  useEffect(() => {
    if (!defaults) return
    if (getRide().projectId !== projectId) {
      setRide({ projectId, settings: loadRideSettings(projectId, defaults.settings), result: null, tracks: null, error: null })
    } else if (!getRide().settings) {
      setRide({ settings: loadRideSettings(projectId, defaults.settings) })
    }
  }, [defaults, projectId])

  const settings = ride.projectId === projectId ? ride.settings : null
  const result = ride.projectId === projectId ? ride.result : null
  const changeSettings = (next) => {
    setRide({ settings: next })
    saveRideSettings(projectId, next)
  }

  const tracksById = useMemo(() => new Map(tracks.map(tr => [tr.id, tr])), [tracks])
  const switchesById = useMemo(() => new Map(switches.map(sw => [String(sw.switchId ?? sw.id), sw])), [switches])
  const criteria = useMemo(() => new Map((defaults?.criteria ?? []).map(c => [c.id, c])), [defaults])
  const groups = useMemo(() => groupFindings(result?.routes ?? []), [result])

  if (!defaults) return <p className="form-error">{t('ride_no_core')}</p>

  const run = async () => {
    abortRef.current?.abort()
    const ctl = new AbortController()
    abortRef.current = ctl
    setRide({ running: true, progress: null, error: null, errorDetail: null })
    try {
      const answer = await runRide('all', { net: rideNet(tracks, switches), settings }, {
        signal: ctl.signal, onProgress: (p) => setRide({ progress: p }),
      })
      setRide({ result: answer, tracks, running: false, progress: null })
      onShowRide?.(null)
    } catch (err) {
      if (err.name !== 'AbortError') console.error('ride', err)
      setRide({ running: false, progress: null, error: err.name === 'AbortError' ? null : (err.code ?? 'internal'), errorDetail: err.message ?? null })
    }
  }
  const stop = () => abortRef.current?.abort()

  // the highest speed by the figures on every track, beside the catalogue's
  const runVmax = async () => {
    abortRef.current?.abort()
    const ctl = new AbortController()
    abortRef.current = ctl
    setRide({ running: 'vmax', progress: null, error: null, errorDetail: null })
    try {
      // the ways of a run on this net, else a run first: its ways open the diagrams
      let ways = result && ride.tracks === tracks ? result : null
      if (!ways) {
        ways = await runRide('all', { net: rideNet(tracks, switches), settings }, { signal: ctl.signal, onProgress: (p) => setRide({ progress: p }) })
        setRide({ result: ways, tracks })
      }
      const reuse = ways.routes.map(r => ({ pieces: r.pieces, junctions: r.junctions, end: r.end }))
      const answer = await runRide('vmax', { net: rideNet(tracks, switches), settings, routes: reuse }, {
        signal: ctl.signal, onProgress: (p) => setRide({ progress: p }),
      })
      const tables = speedTables(answer, tracks, settings)
      setRide({ vmax: { answer, tables, tracks, comparison: speedComparison(tables) }, running: false, progress: null })
    } catch (err) {
      if (err.name !== 'AbortError') console.error('ride', err)
      setRide({ running: false, progress: null, error: err.name === 'AbortError' ? null : (err.code ?? 'internal'), errorDetail: err.message ?? null })
    }
  }
  const vmax = ride.projectId === projectId ? ride.vmax : null
  const vmaxStale = vmax && vmax.tracks !== tracks
  const km = (m) => num(m / 1000, { digits: 2 })
  const kmh = (v) => num(v, { digits: 0 })
  /** A stretch of the curve: held, or from one speed to the other. */
  const stretchText = (r) => (r.kind === 'none' ? '–'
    : r.kind === 'hold' ? `${kmh(r.v1)} km/h`
      : fill(r.kind === 'up' ? 'ride_vmax_up' : 'ride_vmax_down', { from: kmh(r.v1), to: kmh(r.v2) }))
  /** The lowest and the highest speed of the elements. */
  const ruleSpan = (runs) => curveSpan((runs ?? []).map(r => r.speed))
  /** The lowest and the highest of a curve. */
  const curveSpan = (curve) => {
    const vs = (curve ?? []).filter(v => v != null)
    if (!vs.length) return '–'
    const lo = Math.min(...vs), hi = Math.max(...vs)
    return Math.round(lo) === Math.round(hi) ? kmh(lo) : `${kmh(lo)}–${kmh(hi)}`
  }
  /** The first way of the last run along a track, to show its diagrams. */
  const wayOver = (trackId) => (result?.routes ?? []).find(r => r.pieces.some(p => p.trackId === trackId))

  const show = (route, focus = null) => onShowRide?.({ route, focus })
  const unit = (id) => criteria.get(id)?.unit ?? ''
  const label = (id) => t(`ride_c_${id}`)
  const routes = result?.routes ?? []
  const listed = onlyFlagged ? routes.filter(r => (r.findings ?? []).length) : routes
  const stale = result && ride.tracks !== tracks

  return (
    <>
      <h2>{t('ride_title')}<InfoTip text={t('ride_hint')} /></h2>
      <div className="ride-actions">
        {ride.running
          ? <button type="button" className="ui-btn" onClick={stop}>{t('ride_stop')}</button>
          : <>
            <button type="button" className="ui-btn ui-btn-primary" disabled={!tracks.length || !settings} onClick={run}>{t('ride_run')}</button>
            <button type="button" className="ui-btn" disabled={!tracks.length || !settings} onClick={runVmax} title={t('ride_vmax_hint')}>{t('ride_vmax_run')}</button>
          </>}
        <button type="button" className="ui-btn" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(v => !v)}>{t('ride_settings')}</button>
      </div>
      {ride.running && (
        <div className="ride-progress">
          <progress className="full-width" max={ride.progress?.total || 1} value={ride.progress?.done ?? 0} />
          {ride.progress && <span>{fill('ride_progress', { done: ride.progress.done, total: ride.progress.total })}</span>}
        </div>
      )}
      {ride.error && (
        <p className="form-error">
          {t(ride.error === 'core_missing' ? 'ride_no_core' : 'ride_failed')}
          {ride.errorDetail && ride.errorDetail !== ride.error && <span className="ride-error-detail"> {ride.errorDetail}</span>}
        </p>
      )}
      {settingsOpen && settings && <RideSettingsForm settings={settings} defaults={defaults.settings} onChange={changeSettings} />}

      {vmax && (
        <div className="ride-results">
          <span className="create-element-section">{t('ride_vmax_title')}<InfoTip text={t('ride_vmax_hint')} /></span>
          <p className="ride-summary">
            {fill('ride_vmax_summary', { faster: km(vmax.comparison.faster), equal: km(vmax.comparison.equal), slower: km(vmax.comparison.slower) })}
            {vmaxStale && <span className="form-error"> {t('ride_stale')}</span>}
          </p>
          {vmax.answer.failed?.length > 0 && (
            <p className="form-error" title={vmax.answer.failed.map(f => f.error).join('\n')}>
              {fill('ride_vmax_failed', { n: vmax.answer.failed.length, tracks: [...new Set(vmax.answer.failed.flatMap(f => f.tracks))].map(id => tracks.find(tr => tr.id === id)?.name ?? id).join(', '), error: vmax.answer.failed[0].error })}
            </p>
          )}
          <ul className="ride-list">
            {tracks.filter(tr => vmax.tables[tr.id]).map(tr => {
              const tb = vmax.tables[tr.id]
              const way = wayOver(tr.id)
              return (
                <li key={tr.id}>
                  <details className="ride-vmax-track">
                    <summary>
                      <strong>{trackName(tr)}</strong>
                      <span className="ride-row-sub"> · {num(tb.length, { digits: 0 })} m · {curveSpan(tb.curve)} km/h
                        {' '}({t('ride_vmax_rule_short')} {ruleSpan(tb.rule)} km/h)</span>
                      {tb.none.length > 0 && <span className="form-error"> · {t('ride_vmax_none')}</span>}
                    </summary>
                    <table className="ride-vmax-table">
                      <thead><tr><th>{t('ride_vmax_stretch')}</th><th>{t('ride_vmax_model')}</th></tr></thead>
                      <tbody>
                        {tb.model.map((r, k) => (
                          <tr key={`m${k}`}><td>{num(r.from, { digits: 0 })}–{num(r.to, { digits: 0 })} m</td><td>{stretchText(r)}</td></tr>
                        ))}
                      </tbody>
                      <thead><tr><th>{t('ride_vmax_stretch')}</th><th>{t('ride_vmax_rule')}</th></tr></thead>
                      <tbody>
                        {tb.rule.map((r, k) => (
                          <tr key={`r${k}`}><td>{num(r.from, { digits: 0 })}–{num(r.to, { digits: 0 })} m</td><td>{r.speed ?? '–'} km/h</td></tr>
                        ))}
                      </tbody>
                    </table>
                    {tb.none.map((n, k) => (
                      <p key={`n${k}`} className="form-error">{fill('ride_vmax_none_at', { from: num(n.from, { digits: 0 }), to: num(n.to, { digits: 0 }), criterion: n.criterion ? label(n.criterion) : '–' })}</p>
                    ))}
                    {way && <button type="button" className="ui-btn ride-vmax-show" onClick={() => show(way.index)}>{t('ride_vmax_show')}</button>}
                  </details>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {result && (
        <div className="ride-results">
          <p className="ride-summary">
            {fill('ride_summary', { routes: routes.length, findings: groups.length })}
            {stale && <span className="form-error"> {t('ride_stale')}</span>}
          </p>
          {result.truncated && <p className="form-error">{fill('ride_truncated', { n: routes.length })}</p>}
          {!result.simulated && <p className="selecting-hint">{t('ride_no_sim')}</p>}

          <span className="create-element-section">{t('ride_findings')}</span>
          {!groups.length && <p className="selecting-hint">{t('ride_none')}</p>}
          <ul className="ride-list">
            {groups.map(g => {
              const f = g.first.finding
              const active = shown?.route === g.first.route && shown?.focus?.key === g.key
              return (
                <li key={g.key}>
                  <button type="button" className={`ride-row${active ? ' active' : ''}`}
                    onClick={() => show(g.first.route, { key: g.key, criterion: g.criterion, from: f.from.offset, to: f.to.offset, at: f.at.offset })}>
                    <span className="ride-row-main">
                      <strong>{label(g.criterion)}</strong>
                      <span className="ride-over">{formatValue(g.value, g.criterion, unit(g.criterion), num)} / {formatValue(g.limit, g.criterion, unit(g.criterion), num)}</span>
                    </span>
                    <span className="ride-row-sub">
                      {trackName(tracksById.get(g.trackId))} · {num(g.lo, { digits: 0 })}–{num(g.hi, { digits: 0 })} m
                      {' · '}{g.directions.length > 1 ? t('ride_both_dirs') : t(g.directions[0] === 'down' ? 'ride_dir_down' : 'ride_dir_up')}
                      {' · '}{g.routes.length === 1 ? t('ride_on_route') : fill('ride_on_routes', { n: g.routes.length })}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>

          <span className="create-element-section">{t('ride_routes')}</span>
          <label className="ride-filter">
            <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> {t('ride_only_flagged')}
          </label>
          <ul className="ride-list">
            {listed.map(r => {
              const worst = worstOf(r.summary)
              const n = (r.findings ?? []).length
              return (
                <li key={r.index}>
                  <button type="button" className={`ride-row${shown?.route === r.index && !shown?.focus ? ' active' : ''}`} onClick={() => show(r.index)}>
                    <span className="ride-row-main">
                      <span className="ride-route-title">{routeTitle(r, tracksById)}</span>
                      {worst.criterion && (
                        <span className={`ride-util${worst.utilization > 1 + 1e-9 ? ' over' : ''}`} title={label(worst.criterion)}>
                          {share(worst.utilization)}
                        </span>
                      )}
                    </span>
                    <span className="ride-row-sub">
                      {num(r.length ?? 0, { digits: 0 })} m{routeVia(r, switchesById, t) && ` · ${routeVia(r, switchesById, t)}`}
                      {' · '}{t(`ride_end_${r.end}`)}
                      {n > 0 && ` · ${fill('ride_route_findings', { n })}`}
                      {(r.unchecked ?? []).length > 0 && ` · ${t('ride_route_unchecked')}`}
                      {r.error && ` · ${t('ride_failed')}`}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </>
  )
}
