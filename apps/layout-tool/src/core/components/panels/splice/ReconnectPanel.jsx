import { useEffect, useMemo, useState } from 'react'
import { loadTracks, commitReconnect, currentProject } from '../../../storage'
import {
  axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest,
  replacedSpan, stretchDefaults, neighbourAxisNear,
} from '@rail-across/core/commands'
import { gaugeProfile } from '@rail-across/core/crossSection'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { trackLabel } from '@rail-across/core/track'
import { runOptimizer } from '../../../utils/optimizer'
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
import ReadOnlyField from '../../form/ReadOnlyField'
import AdvancedInfo from '../../form/AdvancedInfo'
import SpliceFindings from './SpliceFindings'
import DeviationBand from '../../chart/DeviationBand'
import ClearanceFields from './ClearanceFields'
import ArcsFields from './ArcsFields'
import AdjustFields, { AdjustedFound } from './AdjustFields'
import { arcsProblem } from './arcsAsk'
import { adjustDefaults, adjustedRange, adjustProblem } from './adjustAsk'
import { spacingMessage } from './spacingMessage'
import ArcsFound from './ArcsFound'
import { sidesAllowed } from './deviationSides'

const OLD_AXIS_SOURCE = 'reconnect-old-source'
const NEW_AXIS_SOURCE = 'reconnect-new-source'
const WORST_SOURCE = 'reconnect-worst-source'
// The tightest place to the neighbouring track: a line across to its axis.
const SPACING_SOURCE = 'reconnect-spacing-source'
const PREVIEW_LAYERS = [{
  sourceId: OLD_AXIS_SOURCE,
  layer: { id: 'reconnect-old-layer', type: 'line', paint: { 'line-color': PALETTE.muted, 'line-width': 2 } },
}, {
  sourceId: NEW_AXIS_SOURCE,
  layer: {
    id: 'reconnect-new-layer', type: 'line',
    paint: { 'line-color': PALETTE.mapHover, 'line-width': ZOOM_LINE_WIDTH, 'line-dasharray': [6, 4] },
  },
}, {
  sourceId: SPACING_SOURCE,
  layer: { id: 'reconnect-spacing-layer', type: 'line', paint: { 'line-color': ['get', 'colour'], 'line-width': 2 } },
}, {
  sourceId: WORST_SOURCE,
  layer: {
    id: 'reconnect-worst-layer', type: 'circle',
    paint: { 'circle-radius': 6, 'circle-color': ['get', 'colour'], 'circle-stroke-color': PALETTE.white, 'circle-stroke-width': 2 },
  },
}]

/** How long the settings must rest before the optimizer module is asked [ms] — a search takes a second or two. */
const DEBOUNCE = 400
/** The old axis on the map: one vertex in this many of the centimetre points. */
const MAP_STRIDE = 50

const DEFAULTS = {
  speed: '', tolerance: 0.1,
  // Which way the new axis may deviate, in travel: both sides, only left, only right, or each side its own (`toleranceRight`).
  deviationSide: 'both', toleranceRight: 0.1,
  transitionType: 'clothoid', radiusMode: 'auto', radius: 500,
  // A spacing to keep to a neighbouring track (Entscheidung 201): the minimum, free to choose.
  clearanceOn: false, clearanceDMin: 4.0,
  // Between two straights (decision 0024): the arcs with their ranges, the n + 1
  // transitions, the old ones' lengths to start from (decision 0024).
  arcs: [], transitions: [], transitionLengths: [], transitionForms: [],
  // Between two arcs that turn opposite ways the straight between them: its length (0 too), null free; the old ones' lengths.
  gaps: [], gapLengths: [],
  // What the search optimizes (decision 0024): the deviation from the old axis, or the highest speed up to `speedCap`.
  objective: 'deviation', speedCap: 250,
  // The arcs beside the stretch adjusted with it — radius and length, a transition beyond each its length —, per side the radius range.
  adjust: { dep: null, arr: null },
}

const featureLine = (coordinates) => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }],
})

/** A solution's variant in words: how its transitions came about, or the direct one between two arcs. */
function variantText(t, variant) {
  if (variant.lengths === 'arcs') return null
  if (variant.arcJoin === 'transition') return t('splice_arc_join_transition')
  return t(`reconnect_lengths_${variant.lengths}`)
}

/**
 * "Korbbogen neu verbinden" (Paket N; "Bestehende Elemente neu verbinden"
 * until decision 0029 put the search by variants beside it): the first and the last
 * element of a stretch are clicked on one track, everything between is
 * chosen; its axis is held every centimetre, and the optimizer module joins the two
 * neighbours again by the splice construction — the best chain within the
 * tolerance at the speed asked for (optimizer/…/reconnect.rs). Taking it
 * out and joining again is one commit (commands/reconnect buildReconnect).
 * Two straights clicked, they stay and what lies between them is laid again
 * as one arc or several, each within the radius range and the stretch asked
 * for, the transitions between them at least the Regel- or Mindestlänge or
 * none, each clothoid or Bloss (decision 0024; optimizer/…/reconnect_arcs.rs), each arc at its own
 * speed and cant deficiency where it names them (decision 0024). Optimized for speed, the
 * search finds the highest design speed up to the one given at which a
 * solution fits, and the track is written at it (decision 0024).
 */
export default function ReconnectPanel() {
  const { t, fill, num } = useI18n()
  const [first, setFirst] = useState(null)        // { trackId, elementIndex }
  const [range, setRange] = useState(null)        // reconnectRange + trackId
  const [pickError, setPickError] = useState(null)
  const [s, setS] = useState(DEFAULTS)
  const set = (key, value) => setS(prev => ({ ...prev, [key]: value }))
  const [answer, setAnswer] = useState(null)      // { key, read }
  const [chosen, setChosen] = useState(0)
  const preview = usePreview(PREVIEW_LAYERS, { resetFilters: [TRACKS_HOVER_LAYER], resetCursor: true })

  const track = range ? loadTracks().find(tr => tr.id === range.trackId) ?? null : null
  // The neighbouring track the spacing is kept to, and whether it is being picked.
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
      setRange({ ...r, trackId })
      const start = stretchDefaults(tr, r)
      setS(prev => ({
        ...prev, speed: start.speed || '', transitionType: start.transitionType,
        arcs: start.arcs ?? [], transitions: start.transitions ?? [], transitionLengths: start.transitionLengths ?? [],
        transitionForms: start.transitionForms ?? [], gaps: start.gaps ?? [], gapLengths: start.gapLengths ?? [],
        adjust: adjustDefaults(r),
      }))
      setChosen(0)
      setPickError(null)
    },
  })

  // The stretch on the map: the first click alone, then every element it takes out.
  const selected = range
    ? Array.from({ length: range.to - range.from + 1 }, (_, k) => ({ trackId: range.trackId, elementIndex: range.from + k }))
    : first ? [first] : []
  useSelectedOnMap(selected.length ? { elements: selected } : null)

  // Between two straights the arcs are laid as asked (decision 0024).
  const straights = !!range?.straights
  // The arcs beside the stretch — between two straights the curves beyond them — adjusted with it, where asked and where there are any.
  const adjustable = !!range && !!(range.dep.adjustable || range.arr.adjustable)
  const adjusting = adjustable && ['dep', 'arr'].some(side => range[side].adjustable && s.adjust?.[side]?.on)
  const adjustIssue = adjusting ? adjustProblem(range, s.adjust) : null
  // The stretch as the commands take it: with the neighbours adjusted, each with its transition and range.
  const used = useMemo(() => (range && adjusting && !adjustIssue ? adjustedRange(range, s.adjust) : range),
    [range, adjusting, adjustIssue, s.adjust])

  // The two neighbours and the old axis every centimetre, once per stretch (Entscheidung 187).
  const picks = useMemo(() => (track && used
    ? [reconnectPick(track, used.dep.idx, 'end', used.dep.fixed, used.dep.adjust ?? null), reconnectPick(track, used.arr.idx, 'start', used.arr.fixed, used.arr.adjust ?? null)]
    : null), [track, used])
  const points = useMemo(() => {
    if (!track || !used) return null
    const { first: a, last: b } = replacedSpan(used)
    return axisPoints(track, a, b)
  }, [track, used])

  // The neighbour's axis near the old one, read once per neighbour and stretch.
  const refTrack = keeping ? loadTracks().find(tr => tr.id === refTrackId) ?? null : null
  const axis = useMemo(() => {
    if (!refTrack || !points || !track) return null
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity
    for (const [e, n] of points.coords) { e0 = Math.min(e0, e); e1 = Math.max(e1, e); n0 = Math.min(n0, n); n1 = Math.max(n1, n) }
    return neighbourAxisNear(refTrack, track.epsg, [{ easting: e0, northing: n0 }, { easting: e1, northing: n1 }])
    // the neighbour and the stretch are what the axis is read from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refTrackId, points, track])

  const radius = s.radiusMode === 'fixed' ? Number(s.radius) || 0 : 0
  const arcsIssue = straights ? arcsProblem(s.arcs, s.gaps) : null
  const fastest = s.objective === 'speed'
  // The speed the search runs at — or, optimizing for speed, the most it may reach.
  const speedAsked = fastest ? Number(s.speedCap) : Number(s.speed)
  // The deviation allowed to the left and to the right of the old axis; a side not allowed held to nothing.
  const sides = sidesAllowed(s)
  const ready = picks && points && speedAsked > 0 && Number(s.tolerance) > 0 && !(sides.right < 0) && !arcsIssue && !adjustIssue
  // The key names the stretch rather than carrying its points.
  const requestKey = ready ? JSON.stringify({
    range: used, speed: speedAsked, objective: s.objective, tolerance: Number(s.tolerance), sides, radius, tr: s.transitionType,
    neighbour: keeping ? [refTrackId, Number(s.clearanceDMin)] : null,
    arcs: straights ? [s.arcs, s.transitions, s.transitionForms, s.gaps] : null,
  }) : null
  useEffect(() => {
    if (!requestKey) return undefined
    const ctl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const clearance = keeping && axis
          ? { ref: axis, dMin: Number(s.clearanceDMin), profile: gaugeProfile(currentProject()?.gaugeProfile).points }
          : null
        const asked = straights ? s : { ...s, arcs: [], transitions: [] }
        const req = reconnectRequest(picks, points, {
          ...asked, radius, speed: speedAsked, toleranceLeft: sides.left, toleranceRight: sides.right,
        }, clearance)
        const a = await runOptimizer('reconnect', req, { signal: ctl.signal })
        setAnswer({ key: requestKey, read: reconnectFromAnswer(a, picks, req) })
        setChosen(0)
      } catch (err) {
        if (err?.name !== 'AbortError') setAnswer({ key: requestKey, read: { error: err?.code === 'optimizer_missing' ? 'optimizer_missing' : 'splice_error_failed' } })
      }
    }, DEBOUNCE)
    return () => { clearTimeout(timer); ctl.abort() }
    // the key is made of what the request is built from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey])
  const read = answer?.key === requestKey ? answer.read : null
  // A solution is one only where the rules allow it: up to a warning, nothing from "Zustimmung erforderlich" on.
  const allowedSolution = (sol) => severityRank(sol?.result?.worst ?? 'ok') < severityRank('approval')
  const found = read?.solutions ?? null
  const solutions = found ? found.filter(allowedSolution) : null
  // Where none is allowed, the closest found says what the rules object to.
  const rejected = found?.length && !solutions.length ? found[0] : null
  const solution = solutions?.length ? solutions[Math.min(chosen, solutions.length - 1)] : null
  const info = solution?.reconnect ?? null
  const spacing = keeping ? info?.spacing ?? null : null

  useEffect(() => {
    const epsg = track?.epsg
    preview.set(OLD_AXIS_SOURCE, points && epsg
      ? featureLine(points.coords.filter((_, i) => i % MAP_STRIDE === 0 || i === points.coords.length - 1).map(p => utmToWgs84(p[0], p[1], epsg)))
      : null)
    preview.set(NEW_AXIS_SOURCE, solution ? featureLine(solution.result.previewCoords) : null)
    preview.set(SPACING_SOURCE, spacing?.at && spacing?.ref && epsg ? {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', properties: { colour: spacing.kept ? PALETTE.valid : PALETTE.invalid },
        geometry: { type: 'LineString', coordinates: [utmToWgs84(...spacing.at, epsg), utmToWgs84(...spacing.ref, epsg)] },
      }],
    } : null)
    preview.set(WORST_SOURCE, info && epsg ? {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', properties: { colour: info.within ? PALETTE.valid : PALETTE.invalid },
        geometry: { type: 'Point', coordinates: utmToWgs84(info.worstAt[0], info.worstAt[1], epsg) },
      }],
    } : null)
  }, [points, solution, info, spacing, track, preview])

  const reset = () => {
    preview.clear(); setFirst(null); setRange(null); setAnswer(null); setChosen(0); setPickError(null)
    setRefTrackId(null); setPickingRef(false)
  }

  const handleCommit = () => {
    // Optimized for speed, the track is written at the speed found.
    const built = buildReconnect({ track, range: used, solution, speed: info?.speed ?? s.speed })
    if (!built) return
    commitReconnect(built.track, built.map)
    reset()
  }

  if (!range) {
    return (
      <>
        <h2>{t('reconnect_title')}</h2>
        <p>{first ? t('reconnect_hint_last') : t('reconnect_hint_first')}</p>
        {pickError && <p className="msg-error">{pickError}</p>}
        {first && <CancelButton className="ui-btn ui-btn-block mt-8" onClick={reset} />}
      </>
    )
  }

  const els = track?.elements ?? []
  const stretchLength = els.slice(range.from, range.to + 1).reduce((sum, el) => sum + (el.length ?? 0), 0)
  const neighbour = (side) => t(range[side].fixed ? 'reconnect_neighbour_fixed'
    : range[side].adjustable && s.adjust?.[side]?.on ? 'reconnect_neighbour_adjusted' : 'reconnect_neighbour_reshaped')
  const status = !(speedAsked > 0) ? { msg: t('reconnect_need_speed'), error: true }
    : arcsIssue ? { msg: t(arcsIssue), error: true }
      : adjustIssue ? { msg: t(adjustIssue), error: true }
      : !read ? { msg: t(fastest ? 'reconnect_speed_solving' : 'splice_solving'), error: false }
      : read.error ? { msg: t(read.error), error: true }
        : rejected ? { msg: t('reconnect_error_not_allowed'), error: true } : null
  const refName = refTrackId ? (() => { const r = loadTracks().find(tr => tr.id === refTrackId); return r ? r.name || trackLabel(r) : '' })() : null
  const spacingMsg = keeping && solution ? spacingMessage(t, fill, spacing, refName) : null
  // Asked for, a spacing must be kept (Entscheidung 201) — and a neighbour named
  // for it. What the rules do not allow is not offered at all.
  const hardReason = !solution ? null
    : !info.within ? (s.deviationSide === 'both'
      ? fill('reconnect_beyond', { tol: num(Number(s.tolerance) * 100, { digits: 1, unit: 'cm' }) })
      : fill('reconnect_beyond_sides', { l: num(sides.left * 100, { digits: 1, unit: 'cm' }), r: num(sides.right * 100, { digits: 1, unit: 'cm' }) }))
      : info.placed === false ? t('reconnect_arcs_not_placed')
      : s.clearanceOn && !keeping ? t('reconnect_clearance_pick')
        : keeping && !spacing?.kept ? t('reconnect_clearance_short')
          : null
  const reason = hardReason
  const lengths = solution?.result?.lengths?.filter(l => l.length > 0) ?? []

  return (
    <>
      <h2>{t('reconnect_title')}</h2>
      <div className="element-form">
        {range.widened.length > 0 && (
          <p className="msg-hint msg-small">{fill('reconnect_widened', { list: range.widened.map(i => i + 1).join(', ') })}</p>
        )}
        <div className="form-field">
          <label>{t('reconnect_objective')}</label>
          <select value={s.objective} onChange={e => set('objective', e.target.value)}>
            <option value="deviation">{t('reconnect_objective_deviation')}</option>
            <option value="speed">{t('reconnect_objective_speed')}</option>
          </select>
        </div>
        {fastest ? (
          <div className="form-field">
            <label>{t('reconnect_speed_cap')}</label>
            <NumberInput min={0} step={10} value={s.speedCap} onChange={e => set('speedCap', e.target.value)} />
          </div>
        ) : (
          <div className="form-field">
            <label>{t('field_speed')}</label>
            <NumberInput min={0} step={10} value={s.speed} onChange={e => set('speed', e.target.value)} />
          </div>
        )}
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
        {/* Between two straights each transition has its own form, chosen with it. */}
        {!straights && (
          <div className="form-field">
            <label>{t('type')}</label>
            <select value={s.transitionType} onChange={e => set('transitionType', e.target.value)}>
              <option value="clothoid">{t('transition_type_clothoid')}</option>
              <option value="bloss">{t('transition_type_bloss')}</option>
            </select>
          </div>
        )}
        {!straights && !(picks?.[0]?.signedR != null && picks?.[1]?.signedR != null) && (
          <div className="form-field">
            <label>{t('field_radius')}</label>
            <select value={s.radiusMode} onChange={e => set('radiusMode', e.target.value)}>
              <option value="auto">{t('reconnect_radius_auto')}</option>
              <option value="fixed">{t('reconnect_radius_fixed')}</option>
            </select>
            {s.radiusMode === 'fixed' && (
              <NumberInput min={1} step={10} value={s.radius} onChange={e => set('radius', e.target.value)} />
            )}
          </div>
        )}
        <AdvancedInfo>
          <ReadOnlyField label={t('reconnect_stretch')} value={fill('reconnect_stretch_value', {
            track: track ? trackLabel(track) : '', from: String(range.from + 1), to: String(range.to + 1),
            l: num(stretchLength, { digits: 1, unit: 'm' }),
          })} />
          <ReadOnlyField label={t('splice_departure')} value={neighbour('dep')} />
          <ReadOnlyField label={t('splice_arrival')} value={neighbour('arr')} />
        </AdvancedInfo>
      </div>
      {straights && (
        <ArcsFields arcs={s.arcs} transitions={s.transitions} forms={s.transitionForms} gaps={s.gaps}
          onChange={(arcs, transitions, transitionForms, gaps) => setS(prev => ({ ...prev, arcs, transitions, transitionForms, gaps }))} />
      )}
      <AdjustFields range={range} values={s.adjust} onChange={adjust => set('adjust', adjust)} />
      <ClearanceFields on={s.clearanceOn} onToggle={v => set('clearanceOn', v)} refName={refName}
        picking={pickingRef} onPick={() => setPickingRef(p => !p)} dMin={s.clearanceDMin} onDMin={v => set('clearanceDMin', v)} />

      {status && <p className={status.error ? 'msg-error' : 'msg-info'}>{status.msg}</p>}
      {solution && (
        <>
          {solutions.length > 1 && (
            <div className="splice-solutions">
              <button type="button" className="ui-btn ui-btn-small ui-btn-primary" aria-label={t('splice_solution_prev')}
                onClick={() => setChosen((chosen + solutions.length - 1) % solutions.length)}>◀</button>
              <span>{fill('splice_solution', { i: String(chosen + 1), n: String(solutions.length) })}{variantText(t, info.variant) ? `: ${variantText(t, info.variant)}` : ''}</span>
              <button type="button" className="ui-btn ui-btn-small ui-btn-primary" aria-label={t('splice_solution_next')}
                onClick={() => setChosen((chosen + 1) % solutions.length)}>▶</button>
            </div>
          )}
          {solutions.length === 1 && variantText(t, info.variant) && <p className="msg-small">{variantText(t, info.variant)}</p>}
          {info.speed != null && (
            <p className="msg-info"><strong>{fill('reconnect_speed_found', { v: num(info.speed, { digits: 0, unit: 'km/h' }) })}</strong></p>
          )}
          {info.arcs && <ArcsFound info={info} />}
          {info.adjusted && <AdjustedFound adjusted={info.adjusted} />}
          <AdvancedInfo>
            {!info.arcs && info.radius != null && <ReadOnlyField label={t('field_radius')} value={num(info.radius, { digits: 0, unit: 'm' })} />}
            {!info.arcs && info.radius != null && <ReadOnlyField label={t('cant')} value={num(info.cant, { digits: 0, unit: 'mm' })} />}
            {lengths.length > 0 && (
              <ReadOnlyField label={t('transition_curve')}
                value={solution.result.lengths.map(l => num(l.length, { digits: 1, unit: 'm' })).join(' / ')} />
            )}
            {solution.result.transitionLength != null && (
              <ReadOnlyField label={t('transition_curve')} value={num(solution.result.transitionLength, { digits: 1, unit: 'm' })} />
            )}
          </AdvancedInfo>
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
      {rejected && <SpliceFindings result={rejected.result} />}
      <CommitBar onCommit={handleCommit} onCancel={reset} disabled={!solution || !!reason} reason={reason} />
    </>
  )
}
