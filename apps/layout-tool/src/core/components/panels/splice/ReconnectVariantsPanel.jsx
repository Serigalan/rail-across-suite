import { useEffect, useMemo, useRef, useState } from 'react'
import { loadTracks, commitReconnect, currentProject } from '../../../storage'
import {
  axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest,
  replacedSpan, stretchDefaults, neighbourAxisNear,
} from '@rail-across/core/commands'
import { gaugeProfile } from '@rail-across/core/crossSection'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { trackLabel } from '@rail-across/core/track'
import { runReconnectVariants, VARIANTS } from '../../../utils/optimizer'
import { severityRank } from '@rail-across/core/rules'
import { ZOOM_LINE_WIDTH } from '../../../map/style'
import { TRACKS_HOVER_LAYER } from '../../../map/layerIds'
import usePreview from '../../../map/usePreview'
import useMapPick, { useSelectedOnMap } from '../../../map/useMapPick'
import { useI18n } from '../../../locales/i18nContext'
import { PALETTE } from '../../../styles/palette'
import CommitBar from '../../form/CommitBar'
import CancelButton from '../../form/CancelButton'
import NumberInput from '../../form/NumberInput'
import FormSection from '../../form/FormSection'
import SpliceFindings from './SpliceFindings'
import DeviationBand from '../../chart/DeviationBand'
import ClearanceFields from './ClearanceFields'
import ArcsFound from './ArcsFound'
import { sidesAllowed } from './deviationSides'
import { spacingMessage } from './spacingMessage'

const OLD_AXIS_SOURCE = 'reconnect-variants-old-source'
const NEW_AXIS_SOURCE = 'reconnect-variants-new-source'
const WORST_SOURCE = 'reconnect-variants-worst-source'
const PREVIEW_LAYERS = [{
  sourceId: OLD_AXIS_SOURCE,
  layer: { id: 'reconnect-variants-old-layer', type: 'line', paint: { 'line-color': PALETTE.muted, 'line-width': 2 } },
}, {
  sourceId: NEW_AXIS_SOURCE,
  layer: {
    id: 'reconnect-variants-new-layer', type: 'line',
    paint: { 'line-color': PALETTE.mapHover, 'line-width': ZOOM_LINE_WIDTH, 'line-dasharray': [6, 4] },
  },
}, {
  sourceId: WORST_SOURCE,
  layer: {
    id: 'reconnect-variants-worst-layer', type: 'circle',
    paint: { 'circle-radius': 6, 'circle-color': ['get', 'colour'], 'circle-stroke-color': PALETTE.white, 'circle-stroke-width': 2 },
  },
}]

/** The old axis on the map: one vertex in this many of the centimetre points. */
const MAP_STRIDE = 50
/** The forms a joint may be given, as the optimizer names them. */
const FORMS = ['clothoid', 'bloss', 'none']

const DEFAULTS = {
  speed: '', speedCap: 160, tolerance: 0.1, deviationSide: 'both', toleranceRight: 0.1,
  forms: { clothoid: true, bloss: true, none: true }, count: VARIANTS,
  // The most cant a variant may have [mm], '' the rulebook's; whether a variant may have more arcs than the old curve.
  maxCant: '', moreArcs: true,
  clearanceOn: false, clearanceDMin: 4.0,
}

const featureLine = (coordinates) => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }],
})

/**
 * "Bestehende Elemente neu verbinden" by variants (decision 0029): the straight
 * before a stretch and the one after it are clicked on one track; they stay,
 * and the optimizer module lays many different curves between them — how many
 * arcs (the old count ± 2), at each joint a clothoid, a Bloss curve or no
 * transition, between reverse arcs a straight or a Gleisschere, radii, cants,
 * lengths, design speed —, keeps those that keep the tolerance, the spacing,
 * the speed asked for and the catalogue, refines the fastest and the closest
 * and offers three: the fastest, the closest and the best compromise. The
 * stages run in several workers at once (utils/optimizer/reconnectVariants).
 * Taking one is one commit at the speed it reached (commands/reconnect
 * buildReconnect).
 */
export default function ReconnectVariantsPanel() {
  const { t, fill, num } = useI18n()
  const [first, setFirst] = useState(null)        // { trackId, elementIndex }
  const [range, setRange] = useState(null)        // reconnectRange + trackId
  const [pickError, setPickError] = useState(null)
  const [s, setS] = useState(DEFAULTS)
  const set = (key, value) => setS(prev => ({ ...prev, [key]: value }))
  const [progress, setProgress] = useState(null)  // { stage, done, total } while computing
  const [result, setResult] = useState(null)      // { key, read, stats }
  const [chosen, setChosen] = useState(0)
  const running = useRef(null)                    // the AbortController of the run computing
  const preview = usePreview(PREVIEW_LAYERS, { resetFilters: [TRACKS_HOVER_LAYER], resetCursor: true })

  const track = range ? loadTracks().find(tr => tr.id === range.trackId) ?? null : null
  const [refTrackId, setRefTrackId] = useState(null)
  const [pickingRef, setPickingRef] = useState(false)
  const keeping = !!range && s.clearanceOn && refTrackId != null && Number(s.clearanceDMin) > 0

  useMapPick({
    active: !!range && pickingRef, hover: 'track',
    accept: (p) => p.trackId !== range?.trackId,
    onPick: ({ trackId }) => { setRefTrackId(trackId); setPickingRef(false) },
  })

  useMapPick({
    active: !range, hover: 'element', noSwitchBranch: true,
    accept: (p) => !p.switchId && (!first || p.trackId === first.trackId),
    onPick: ({ trackId, elementIndex }) => {
      if (!first) { setFirst({ trackId, elementIndex }); setPickError(null); return }
      const tr = loadTracks().find(x => x.id === trackId)
      const r = reconnectRange(tr, first.elementIndex, elementIndex)
      if (r.error) { setPickError(t(r.error)); setFirst(null); return }
      // Only between two straights.
      if (!r.straights) { setPickError(t('reconnect_variants_straights')); setFirst(null); return }
      setRange({ ...r, trackId })
      setS(prev => ({ ...prev, speed: stretchDefaults(tr, r).speed || '' }))
      setPickError(null)
    },
  })

  const selected = range
    ? Array.from({ length: range.to - range.from + 1 }, (_, k) => ({ trackId: range.trackId, elementIndex: range.from + k }))
    : first ? [first] : []
  useSelectedOnMap(selected.length ? { elements: selected } : null)

  const picks = useMemo(() => (track && range
    ? [reconnectPick(track, range.dep.idx, 'end', range.dep.fixed), reconnectPick(track, range.arr.idx, 'start', range.arr.fixed)]
    : null), [track, range])
  const points = useMemo(() => {
    if (!track || !range) return null
    const { first: a, last: b } = replacedSpan(range)
    return axisPoints(track, a, b)
  }, [track, range])

  const refTrack = keeping ? loadTracks().find(tr => tr.id === refTrackId) ?? null : null
  const axis = useMemo(() => {
    if (!refTrack || !points || !track) return null
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity
    for (const [e, n] of points.coords) { e0 = Math.min(e0, e); e1 = Math.max(e1, e); n0 = Math.min(n0, n); n1 = Math.max(n1, n) }
    return neighbourAxisNear(refTrack, track.epsg, [{ easting: e0, northing: n0 }, { easting: e1, northing: n1 }])
    // the neighbour and the stretch are what the axis is read from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refTrackId, points, track])

  const sides = sidesAllowed(s)
  const forms = FORMS.filter(f => s.forms[f])
  const speedMin = Number(s.speed)
  const speedCap = Math.max(Number(s.speedCap) || 0, speedMin)
  const maxCant = s.maxCant === '' || !(Number(s.maxCant) >= 0) ? null : Number(s.maxCant)
  const moreArcs = s.moreArcs !== false
  const issue = !(speedMin > 0) ? 'reconnect_need_speed'
    : !(Number(s.tolerance) > 0) || sides.right < 0 ? 'reconnect_variants_tolerance'
      : !forms.length ? 'reconnect_variants_no_form'
        : s.clearanceOn && !keeping ? 'reconnect_clearance_pick' : null
  // What a run is computed from: a result for other settings is no longer offered.
  const key = range && !issue ? JSON.stringify({
    range, speedMin, speedCap, tol: Number(s.tolerance), sides, forms, count: Number(s.count) || VARIANTS, maxCant, moreArcs,
    neighbour: keeping ? [refTrackId, Number(s.clearanceDMin)] : null,
  }) : null

  useEffect(() => () => running.current?.abort(), [])

  const start = async () => {
    if (!key || !picks || !points) return
    running.current?.abort()
    const ctl = new AbortController()
    running.current = ctl
    setResult(null)
    setChosen(0)
    setProgress({ stage: 'sample', done: 0, total: 1 })
    try {
      const defaults = stretchDefaults(track, range)
      const clearance = keeping && axis
        ? { ref: axis, dMin: Number(s.clearanceDMin), profile: gaugeProfile(currentProject()?.gaugeProfile).points }
        : null
      const req = {
        ...reconnectRequest(picks, points, {
          ...defaults, tolerance: s.tolerance, speed: speedMin, toleranceLeft: sides.left, toleranceRight: sides.right,
        }, clearance),
        variants: { speedCap, forms, moreArcs, ...(maxCant != null ? { maxCant } : {}) },
      }
      const answer = await runReconnectVariants(req, { count: Number(s.count) || VARIANTS, signal: ctl.signal, onProgress: setProgress })
      if (ctl.signal.aborted) return
      setResult({ key, read: reconnectFromAnswer(answer, picks, req), stats: answer.stats ?? null })
    } catch (err) {
      if (err?.name !== 'AbortError') setResult({ key, read: { error: err?.code === 'optimizer_missing' ? 'optimizer_missing' : 'splice_error_failed' }, stats: null })
    } finally {
      if (running.current === ctl) { running.current = null; setProgress(null) }
    }
  }
  const stop = () => { running.current?.abort(); running.current = null; setProgress(null) }

  const current = result?.key === key ? result : null
  const read = current?.read ?? null
  const allowedSolution = (sol) => severityRank(sol?.result?.worst ?? 'ok') < severityRank('approval')
  const solutions = read?.solutions?.filter(allowedSolution) ?? null
  const solution = solutions?.length ? solutions[Math.min(chosen, solutions.length - 1)] : null
  const info = solution?.reconnect ?? null
  const spacing = keeping ? info?.spacing ?? null : null

  useEffect(() => {
    const epsg = track?.epsg
    preview.set(OLD_AXIS_SOURCE, points && epsg
      ? featureLine(points.coords.filter((_, i) => i % MAP_STRIDE === 0 || i === points.coords.length - 1).map(p => utmToWgs84(p[0], p[1], epsg)))
      : null)
    preview.set(NEW_AXIS_SOURCE, solution ? featureLine(solution.result.previewCoords) : null)
    preview.set(WORST_SOURCE, info && epsg ? {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', properties: { colour: info.within ? PALETTE.valid : PALETTE.invalid },
        geometry: { type: 'Point', coordinates: utmToWgs84(info.worstAt[0], info.worstAt[1], epsg) },
      }],
    } : null)
  }, [points, solution, info, track, preview])

  const reset = () => {
    stop()
    preview.clear(); setFirst(null); setRange(null); setResult(null); setChosen(0); setPickError(null)
    setRefTrackId(null); setPickingRef(false)
  }

  const handleCommit = () => {
    const built = buildReconnect({ track, range, solution, speed: info?.speed ?? speedMin })
    if (!built) return
    commitReconnect(built.track, built.map)
    reset()
  }

  if (!range) {
    return (
      <>
        <h2>{t('reconnect_variants_title')}</h2>
        <p>{first ? t('reconnect_variants_hint_last') : t('reconnect_variants_hint_first')}</p>
        {pickError && <p className="msg-error">{pickError}</p>}
        {first && <CancelButton className="ui-btn ui-btn-block mt-8" onClick={reset} />}
      </>
    )
  }

  const refName = refTrackId ? (() => { const r = loadTracks().find(tr => tr.id === refTrackId); return r ? r.name || trackLabel(r) : '' })() : null
  const spacingMsg = keeping && solution ? spacingMessage(t, fill, spacing, refName) : null
  const stats = current?.stats
  const stage = progress && fill(`reconnect_variants_stage_${progress.stage}`, { done: String(progress.done), total: String(progress.total) })
  const status = issue ? { msg: t(issue), error: true }
    : progress ? null
      : result && !current ? { msg: t('reconnect_variants_stale'), error: false }
        : read?.error ? { msg: t(read.error), error: true }
          : read && !solution ? { msg: t('reconnect_variants_none'), error: true } : null

  return (
    <>
      <h2>{t('reconnect_variants_title')}</h2>
      <p className="msg-small">{fill('reconnect_stretch_value', {
        track: track ? trackLabel(track) : '', from: String(range.from + 1), to: String(range.to + 1),
        l: num(track.elements.slice(range.from, range.to + 1).reduce((sum, el) => sum + (el.length ?? 0), 0), { digits: 1, unit: 'm' }),
      })}</p>
      <div className="element-form">
        <div className="form-field">
          <label>{t('reconnect_variants_speed_min')}</label>
          <NumberInput min={0} step={10} value={s.speed} onChange={e => set('speed', e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('reconnect_speed_cap')}</label>
          <NumberInput min={0} step={10} value={s.speedCap} onChange={e => set('speedCap', e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t(s.deviationSide === 'separate' ? 'reconnect_tolerance_left' : 'reconnect_tolerance')}</label>
          <NumberInput min={0.001} step={0.01} value={s.tolerance} onChange={e => set('tolerance', e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('reconnect_deviation_side')}</label>
          <select value={s.deviationSide} onChange={e => set('deviationSide', e.target.value)}>
            {['both', 'left', 'right', 'separate'].map(k => <option key={k} value={k}>{t(`reconnect_deviation_side_${k}`)}</option>)}
          </select>
        </div>
        {s.deviationSide === 'separate' && (
          <div className="form-field">
            <label>{t('reconnect_tolerance_right')}</label>
            <NumberInput min={0} step={0.01} value={s.toleranceRight} onChange={e => set('toleranceRight', e.target.value)} />
          </div>
        )}
        <div className="form-field">
          <label>{t('reconnect_variants_count')}</label>
          <NumberInput min={50} step={100} value={s.count} onChange={e => set('count', e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('reconnect_variants_max_cant')}</label>
          <NumberInput min={0} step={5} value={s.maxCant} placeholder={t('reconnect_variants_max_cant_rulebook')}
            onChange={e => set('maxCant', e.target.value)} />
        </div>
      </div>
      <label className="transition-curve-row">
        <input type="checkbox" checked={s.moreArcs !== false} onChange={e => set('moreArcs', e.target.checked)} />
        <span>{t('reconnect_variants_more_arcs')}</span>
      </label>
      <FormSection title={t('reconnect_variants_forms')}>
        {FORMS.map(f => (
          <label key={f} className="transition-curve-row">
            <input type="checkbox" checked={s.forms[f]} onChange={e => set('forms', { ...s.forms, [f]: e.target.checked })} />
            <span>{t(`reconnect_variants_form_${f}`)}</span>
          </label>
        ))}
      </FormSection>
      <ClearanceFields on={s.clearanceOn} onToggle={v => set('clearanceOn', v)} refName={refName}
        picking={pickingRef} onPick={() => setPickingRef(p => !p)} dMin={s.clearanceDMin} onDMin={v => set('clearanceDMin', v)} />

      {progress ? (
        <div className="mt-8">
          <p className="msg-info">{stage}</p>
          <progress className="full-width" max={1} value={progress.total ? progress.done / progress.total : 0} />
          <button type="button" className="ui-btn ui-btn-block mt-8" onClick={stop}>{t('reconnect_variants_stop')}</button>
        </div>
      ) : (
        <button type="button" className="ui-btn ui-btn-primary ui-btn-block mt-8" disabled={!key} onClick={start}>
          {t('reconnect_variants_start')}
        </button>
      )}
      {status && <p className={status.error ? 'msg-error' : 'msg-info'}>{status.msg}</p>}
      {stats && (
        <p className="msg-small">
          {fill('reconnect_variants_stats', { kept: String(stats.kept), tried: String(stats.tried), chosen: String(stats.chosen) })}
          {' '}{fill('reconnect_variants_rejected', {
            tolerance: String(stats.rejected.tolerance), placed: String(stats.rejected.placed),
            rules: String(stats.rejected.rules), spacing: String(stats.rejected.spacing),
          })}
        </p>
      )}
      {solution && (
        <>
          <div className="splice-solutions" role="tablist">
            {solutions.map((sol, i) => (
              <button key={sol.reconnect.role} type="button" role="tab" aria-selected={i === chosen}
                className={`ui-btn ui-btn-small${i === chosen ? ' ui-btn-primary' : ''}`} onClick={() => setChosen(i)}>
                {t(`reconnect_variants_role_${sol.reconnect.role}`)}
              </button>
            ))}
          </div>
          <p className="msg-info"><strong>{fill('reconnect_speed_found', { v: num(info.speed, { digits: 0, unit: 'km/h' }) })}</strong></p>
          {info.arcs && <ArcsFound info={info} />}
          <p className={info.within ? 'msg-info' : 'msg-error'}>
            {fill('reconnect_deviation', {
              max: num(info.max * 100, { digits: 1, unit: 'cm' }),
              at: num(info.worstStation, { digits: 1, unit: 'm' }),
              rms: num(info.rms * 100, { digits: 1, unit: 'cm' }),
            })}
            {' '}{fill('reconnect_deviation_lr', {
              l: num((info.left ?? 0) * 100, { digits: 1, unit: 'cm' }), r: num((info.right ?? 0) * 100, { digits: 1, unit: 'cm' }),
            })}
          </p>
          {spacingMsg && <p className={spacingMsg.error ? 'msg-error' : 'msg-info'}>{spacingMsg.msg}</p>}
          <DeviationBand band={info.band} tolerance={sides.right} toleranceLeft={sides.left} />
          <SpliceFindings result={solution.result} />
        </>
      )}
      <CommitBar onCommit={handleCommit} onCancel={reset} disabled={!solution || !!progress} />
    </>
  )
}
