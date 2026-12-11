import { useEffect, useMemo, useState } from 'react'
import { crossoverGroup, crossoverTracks } from '@rail-across/core/switch'
import { pointAtStation, stationOnTrack, trackLength } from '@rail-across/core/track'
import { utmToWgs84, wgs84ToUTM } from '@rail-across/core/geometry'
import { axisHasHeights, comparedLine, heightsComparable, nearestAxis, shiftValues } from '@rail-across/core/survey'
import { setHeightsForTracks } from '../../storage'
import { useProject, useReferenceAxes } from '../../hooks/useStore'
import { regelwertRadius, regelwertSpans, regularVerticalRadius, turnoutAreaInWorker } from '../../utils/elevation'
import useMapPick, { useSelectedOnMap } from '../../map/useMapPick'
import usePreview from '../../map/usePreview'
import { PALETTE } from '../../styles/palette'
import FormSection from '../form/FormSection'
import NumberInput from '../form/NumberInput'
import InfoTip from '../form/InfoTip'
import { useI18n } from '../../locales/i18nContext'

const BOUNDS_SOURCE = 'turnout-area-bounds'
const BOUND_LAYERS = [{
  sourceId: BOUNDS_SOURCE,
  layer: {
    id: 'turnout-area-bounds-layer', type: 'circle',
    paint: { 'circle-radius': 6, 'circle-color': PALETTE.heightPointSelected, 'circle-stroke-width': 2, 'circle-stroke-color': PALETTE.white },
  },
}]
// The settings a computation starts from: new points per track, how far a turnout may be raised or lowered [mm],
// gradient change [‰], how far before each ldS the plane is read [m].
const DEFAULTS = { maxPoints: 8, lift: 50, uniform: true, maxChange: 20, planeBack: 11, bend: true, together: false }
// How far from WA the boundaries are put on each of the four tracks when a crossover is picked [m].
const REACH = 100
// The existing axis' heights are read along a track every this much [m].
const REF_EVERY = 5

const nameOf = (t) => (t ? t.name || String(t.id).slice(0, 8) : '')
// The crossovers worked out with the one picked: it alone, or `together` every one sharing a track with it.
const groupOf = (tracks, switches, id, together) => {
  const g = id ? crossoverGroup(tracks, switches, id, { together }) : null
  return g && !g.error ? g : null
}

/**
 * *Weichenbereich bearbeiten* (decision 0021): a crossover picked — from the
 * list or by a click on its connection on the map — brings its tracks: the
 * connection and, at each turnout, the track before WA and the main route
 * after it. Each crossover is worked out by itself, a boundary on each of its
 * four tracks — on one it shares with a neighbouring crossover no further than
 * before that one's turnout —; asked, the crossovers that share one of those
 * tracks go together, the shared track worked out from turnout to turnout
 * (crossoverGroup). A boundary is picked on the map (or typed); beyond it nothing changes. "Berechnen" works the heights between the boundaries
 * out anew in the core (switch turnoutArea): the points there go; each
 * turnout lies straight from WA to the ldS, raised or lowered no more than set
 * per turnout, both in one plane read at each ldS and some 11 m before it —
 * where the lifts do not allow it and the ldS lie 5 m apart or more, a change
 * between them (below 1 ‰; from 20 m on with its curve between them) —, the
 * connection running on at each ldS without a change; on the four tracks new
 * points join the boundary to the plane, no more than set, each changing the
 * gradient no more than set, its curve at the Regelwert, nearest the existing
 * axis (Bestandsachse) where one with heights lies along the track, else the
 * gradient as it is. It is worked out in 1000 variants — 50 base variants,
 * each its own height of the turnouts at the ldS, and of each 20, each its own
 * height at WA, the search not held to the lifts asked —, shared out among
 * workers (turnoutAreaInWorker): all judged by their planes, the 30 most
 * promising worked out whole; of
 * those that keep the lifts asked, the three with the least deviation are
 * offered, the best shown first, each with its deviation, new points and
 * lifts. The one picked is listed; "Übernehmen" writes it as one step, every
 * new point rounded as the rules ask (regularVerticalRadius).
 */
export default function TurnoutAreaPanel({ onShowProfile }) {
  const { t, fill, num } = useI18n()
  const project = useProject()
  const axes = useReferenceAxes()
  const tracks = useMemo(() => project?.tracks ?? [], [project])
  const switches = useMemo(() => project?.switches ?? [], [project])
  const byId = useMemo(() => new Map(tracks.map(tr => [tr.id, tr])), [tracks])
  const [connection, setConnection] = useState(null)
  const [bounds, setBounds] = useState({})   // trackId → station
  const [lifts, setLifts] = useState({})     // switchId → { up, down } [mm], blank: the uniform value
  const [s, setS] = useState(DEFAULTS)
  const [result, setResult] = useState(null)
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)   // { stage, done, of } while the variants are worked out
  const [pick, setPick] = useState(0)              // which of the best variants is shown — and adopted

  // Every crossover of the project, by its connection; the one picked worked out alone or with those that share a
  // track with it (crossoverGroup).
  const crossovers = useMemo(() => tracks
    .map(tr => crossoverTracks(tracks, switches, tr.id))
    .filter(c => !c.error), [tracks, switches])
  const found = useMemo(() => groupOf(tracks, switches, connection, s.together), [tracks, switches, connection, s.together])
  const outer = found ? found.tracks.map(x => x.trackId) : []
  const swName = (id) => { const sw = switches.find(x => x.switchId === id); return sw?.name || String(id).slice(0, 8) }
  // Where WA lies on a track that takes a boundary, and how long it is: which way the boundary lies.
  const waIn = (entry) => {
    const len = trackLength(byId.get(entry.trackId))
    return { len, wa: entry.waAtEnd ? len : 0 }
  }
  const entryOf = (id) => found?.tracks.find(x => x.trackId === id)
  const roleOf = (entry) => fill(entry.side === 'before' ? 'turnout_area_before' : 'turnout_area_after', { sw: swName(entry.switchId) })
  const crossoverLabel = (c) => `${c.switches.map(swName).join(' / ')} · ${nameOf(byId.get(c.connection))}`
  // How far from WA the boundary may lie on a track: before a neighbouring turnout, else the track's length.
  const farthestOf = (entry) => {
    const { len } = waIn(entry)
    return Number.isFinite(entry.farthest) ? Math.min(entry.farthest, len) : len
  }

  // A crossover picked (alone or with its neighbours): the boundaries put REACH from WA on each track, no further
  // than the track goes or a neighbouring turnout begins.
  const choose = (id, together = s.together) => {
    const g = groupOf(tracks, switches, id, together)
    const start = {}
    for (const entry of g?.tracks ?? []) {
      const { len, wa } = waIn(entry)
      const d = Math.min(REACH, farthestOf(entry))
      if (Number.isFinite(len)) start[entry.trackId] = Math.round((wa > 0 ? Math.max(0, len - d) : Math.min(len, d)) * 100) / 100
    }
    setConnection(id); setBounds(start); setResult(null); setNote(null)
  }

  // A click on the map: the connection of a crossover picks its group; once picked, a click on one of the tracks
  // that take a boundary sets it there.
  useMapPick({
    hover: 'track',
    onPick: ({ trackId }, e) => {
      if (found && outer.includes(trackId)) {
        const tr = byId.get(trackId)
        const foot = tr && stationOnTrack(tr, wgs84ToUTM([e.lngLat.lng, e.lngLat.lat], tr.epsg))
        if (foot) { setBounds(b => ({ ...b, [trackId]: Math.round(foot.station * 100) / 100 })); setResult(null) }
        return
      }
      if (crossovers.some(c => c.connection === trackId)) choose(trackId)
      else setNote(t('turnout_area_pick_hint'))
    },
  })
  const groupTracks = found ? [...found.connections, ...outer, ...found.shared] : []
  useSelectedOnMap(found ? { elements: groupTracks.flatMap(id => (byId.get(id)?.elements ?? []).map((_, i) => ({ trackId: id, elementIndex: i }))) } : null)
  const preview = usePreview(BOUND_LAYERS, { legend: false })
  useEffect(() => {
    const features = Object.entries(bounds).map(([id, st]) => {
      const tr = byId.get(id)
      const at = tr && pointAtStation(tr, st)
      if (!at) return null
      return { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: utmToWgs84(at.utm.easting, at.utm.northing, tr.epsg) } }
    }).filter(Boolean)
    preview.set(BOUNDS_SOURCE, features.length ? features : null)
  }, [bounds, byId, preview])

  // The existing axis' heights along a track, where an axis with comparable heights lies along it: [[station, z]].
  const referenceOf = (tr) => {
    const inPlane = axes.filter(a => Number(a.epsg) === Number(tr.epsg))
    if (!inPlane.length) return null
    const line = comparedLine(tr.elements, tr.epsg)
    const axis = nearestAxis(inPlane, line, tr.epsg)
    if (!axisHasHeights(axis) || !heightsComparable(axis, tr.heightEpsg)) return null
    const rows = shiftValues(axis, line, { every: REF_EVERY, withHeights: false })
    const pts = rows.filter(r => r.zRef != null && Number.isFinite(r.along)).map(r => [r.along, r.zRef])
    return pts.length >= 2 ? { axis: axis.name, pts } : null
  }

  const ready = found && outer.every(id => Number.isFinite(bounds[id]))
  const compute = async () => {
    if (!ready || busy) return
    const references = {}, refNames = {}, radius = {}, radiusSpans = {}
    for (const id of groupTracks) {
      const tr = byId.get(id)
      const entry = entryOf(id)
      const ref = found.connections.includes(id) ? null : referenceOf(tr)
      if (ref) { references[id] = ref.pts; refNames[id] = ref.axis }
      // The Regelwert by the speed between the boundary and WA (on a connection or a shared track along all of
      // it), not by the fastest stretch of a long track.
      const len = trackLength(tr)
      const { wa } = entry ? waIn(entry) : { wa: len }
      const from = entry ? bounds[id] : 0
      const r = regelwertRadius(tr, (from + wa) / 2, Math.abs(wa - from) / 2)
      if (r) radius[id] = r
      // …and where it lies, for a new point's curve: the Regelwert by the speed there (a little beyond the boundary).
      if (!found.connections.includes(id)) radiusSpans[id] = regelwertSpans(tr, Math.min(from, wa) - 100, Math.max(from, wa) + 100)
    }
    // Per turnout how far up and how far down [m]: one value for all, or each its own (blank: that value).
    const way = (v) => (!s.uniform && v !== undefined && v !== '' && Number(v) >= 0 ? Number(v) : s.lift) / 1000
    const lift = Object.fromEntries(found.switches.map(id => [id, { up: way(lifts[id]?.up), down: way(lifts[id]?.down) }]))
    // In workers: the core works out its variants — base variants by the height at the ldS, of each variants by the
    // height at WA — and ranks those that keep the lifts asked by their deviation; the best three are offered, the
    // best shown first. Seconds, not a frame.
    setBusy(true)
    setNote(null)
    setProgress(null)
    try {
      const r = await turnoutAreaInWorker(tracks, switches, {
        connection: connection, bounds, maxPoints: Math.max(2, Math.round(s.maxPoints)), maxChange: s.maxChange / 1000,
        lift, defaultLift: s.lift / 1000, planeBack: s.planeBack, bend: s.bend, together: s.together, radius, defaultRadius: Math.max(...Object.values(radius), 5000), radiusSpans, references,
      }, { onProgress: setProgress })
      setResult({ ...r, refNames })
      setPick(0)
    } catch (err) {
      setResult(null)
      setNote(err?.message ?? String(err))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  // Written as one step, every new point rounded as the rules ask; the points beyond the boundaries keep their
  // curves.
  const adopt = () => {
    if (!shown?.heights) return
    const out = new Map()
    for (const [id, hs] of Object.entries(shown.heights)) {
      const tr = byId.get(id)
      const was = new Set((tr.heights ?? []).map(p => p.station))
      const rounded = hs.map((p, i) => {
        if (i === 0 || i === hs.length - 1 || was.has(p.station)) return p
        const r = regularVerticalRadius({ ...tr, heights: hs }, i, { switches })
        if (!r || r.noSpeed || r.rv == null) return p
        return { ...p, rv: r.rv, ...(r.la != null ? { la: r.la } : {}) }
      })
      out.set(id, rounded)
    }
    setHeightsForTracks(out, { carry: false })
    setResult(null)
    setNote(t('turnout_area_adopted'))
  }

  const mm = (v) => num(v * 1000, { digits: 0 })
  // The variant shown: the one picked of the best, else the answer itself (an error, or none kept the lifts).
  const variants = result?.variants ?? []
  const shown = variants[pick] ?? (result?.report ? result : null)
  const summaryOf = (v) => fill('turnout_area_variant_summary', {
    dev: mm(v.worst ?? 0),
    points: v.report.tracks.reduce((n, r) => n + (r.newPoints ?? 0), 0),
    lift: mm(Math.max(0, ...v.report.turnouts.map(w => Math.max(w.liftUp ?? 0, w.liftDown ?? 0)))),
  })
  const kinds = (r) => (r.detail?.broken ?? []).map(b => t(`turnout_area_broken_${b.kind}`)).join(', ')
  const errorText = (r) => {
    const name = nameOf(byId.get(r.detail?.trackId))
    const base = t(`turnout_area_error_${r.error}`)
    if (r.error === 'boundary_close') return fill('turnout_area_error_boundary_close', { track: name, least: num(r.detail.least, { digits: 1 }) })
    if (r.error === 'boundary_far') return fill('turnout_area_error_boundary_far', { track: name, most: num(r.detail.most, { digits: 1 }) })
    if (r.error === 'plane') {
      const ids = r.detail.switchIds ?? []
      // Each turnout's lift as [up, down].
      const list = (values) => ids.map((id, i) => { const [up, down] = values[i] ?? []; return `${swName(id)} +${mm(up)}/−${mm(down)} mm` }).join(', ')
      const text = fill('turnout_area_error_plane', { list: list(r.detail.lift ?? []) })
      return r.detail.need?.length ? `${text} ${fill('turnout_area_error_plane_need', { list: list(r.detail.need) })}` : `${text} ${t('turnout_area_error_plane_none')}`
    }
    if (r.error === 'lifts') {
      const ids = r.detail.switchIds ?? []
      const list = (values) => ids.map((id, i) => { const [up, down] = values?.[i] ?? []; return `${swName(id)} +${mm(up ?? 0)}/−${mm(down ?? 0)} mm` }).join(', ')
      return fill('turnout_area_error_lifts', { tried: r.tried, need: list(r.detail.need), worst: mm(r.detail.worst ?? 0) })
    }
    if (r.error === 'approach') return fill('turnout_area_error_approach', { track: name, length: num(r.detail.length, { digits: 1 }), broken: kinds(r) })
    if (r.error === 'locked') return fill('turnout_area_error_locked', { track: name, station: num(r.detail.station, { digits: 2 }) })
    if (r.error === 'shared_short') return fill('turnout_area_error_shared_short', { track: name })
    return name ? `${base} (${name})` : base
  }
  const connectionText = (c) => {
    const name = nameOf(byId.get(c.trackId))
    if (c.mode === 'plane') return fill('turnout_area_connection_plane', { name, grade: num(c.grade, { digits: 2 }), apart: num(c.apart, { digits: 1 }) })
    return fill(`turnout_area_connection_${c.mode}`, { name, a: num(c.grade, { digits: 2 }), b: num(c.gradeTo, { digits: 2 }), change: num(c.change, { digits: 2 }), apart: num(c.apart, { digits: 1 }) })
  }

  return (
    <>
      <h2>{t('turnout_area_title')}<InfoTip text={t('turnout_area_hint')} /></h2>
      <FormSection title={t('turnout_area_crossover')}>
        {!crossovers.length && <p className="selecting-hint">{t('turnout_area_none')}</p>}
        <div className="turnout-area-list">
          {crossovers.map(c => (
            <button key={c.connection} type="button" className={`ui-btn ui-btn-small${found?.connections.includes(c.connection) ? ' ui-btn-primary' : ''}`}
              onClick={() => choose(c.connection)}>
              {crossoverLabel(c)}
            </button>
          ))}
        </div>
        {crossovers.length > 1 && (
          <label className="transition-curve-row">
            <input type="checkbox" checked={s.together} onChange={ev => { const together = ev.target.checked; setS(v => ({ ...v, together })); if (connection) choose(connection, together) }} />
            <span>{t('turnout_area_together')}</span>
            <InfoTip text={t('turnout_area_together_hint')} />
          </label>
        )}
      </FormSection>
      {found && (
        <FormSection title={t('turnout_area_bounds')} info={t('turnout_area_bounds_hint')}>
          <table className="turnout-area-table">
            <thead>
              <tr><th>{t('turnout_area_track')}</th><th>{t('turnout_area_bound')}</th></tr>
            </thead>
            <tbody>
              {found.tracks.map(entry => { const id = entry.trackId, w = waIn(entry); return (
                <tr key={id}>
                  <td>
                    <button type="button" className="turnout-area-link" onClick={() => onShowProfile?.(id)}>{nameOf(byId.get(id))}</button>
                    <div className="selecting-hint" data-wa={w.wa} data-len={w.len} data-farthest={farthestOf(entry)}>{roleOf(entry)}</div>
                  </td>
                  <td>
                    <NumberInput step={1} digits={2} unit="m" value={bounds[id] ?? ''} placeholder={t('turnout_area_on_map')}
                      onChange={ev => { const v = ev.target.value === '' ? undefined : Number(ev.target.value); setBounds(b => ({ ...b, [id]: v })); setResult(null) }} />
                  </td>
                </tr>
              ) })}
            </tbody>
          </table>
          {found.shared.length > 0 && <p className="selecting-hint">{fill('turnout_area_shared', { names: found.shared.map(id => nameOf(byId.get(id))).join(', ') })}</p>}
        </FormSection>
      )}
      {found && (
        <FormSection title={t('turnout_area_settings')} info={t('turnout_area_turnouts_hint')}>
          <label className="form-field">
            <span>{t('turnout_area_max_points')}</span>
            <NumberInput step={1} min={2} digits={0} value={s.maxPoints} onChange={ev => { setS(v => ({ ...v, maxPoints: Number(ev.target.value) || 2 })); setResult(null) }} />
          </label>
          <label className="transition-curve-row">
            <input type="checkbox" checked={s.uniform} onChange={ev => { setS(v => ({ ...v, uniform: ev.target.checked })); setResult(null) }} />
            <span>{t('turnout_area_lift_uniform')}</span>
          </label>
          {s.uniform ? (
            <label className="form-field">
              <span>{t('turnout_area_lift_default')}</span>
              <NumberInput step={5} min={0} digits={0} unit="mm" value={s.lift} onChange={ev => { setS(v => ({ ...v, lift: Math.max(0, Number(ev.target.value) || 0) })); setResult(null) }} />
            </label>
          ) : (
            <table className="turnout-area-table turnout-area-lifts">
              <thead>
                <tr><th>{t('turnout_area_turnout')}</th><th>{t('turnout_area_raise')}</th><th>{t('turnout_area_lower')}</th></tr>
              </thead>
              <tbody>
                {found.switches.map(id => (
                  <tr key={id}>
                    <td>{swName(id)}</td>
                    {['up', 'down'].map(dir => (
                      <td key={dir}>
                        <NumberInput step={5} min={0} digits={0} unit="mm" value={lifts[id]?.[dir] ?? ''} placeholder={String(s.lift)}
                          onChange={ev => { const value = ev.target.value; setLifts(l => ({ ...l, [id]: { ...l[id], [dir]: value } })); setResult(null) }} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <label className="form-field">
            <span>{t('turnout_area_max_change')}</span>
            <NumberInput step={0.1} min={0.1} digits={2} unit="‰" value={s.maxChange} onChange={ev => { setS(v => ({ ...v, maxChange: Number(ev.target.value) || 0.1 })); setResult(null) }} />
          </label>
          <label className="transition-curve-row">
            <input type="checkbox" checked={s.bend} onChange={ev => { setS(v => ({ ...v, bend: ev.target.checked })); setResult(null) }} />
            <span>{t('turnout_area_bend')}</span>
            <InfoTip text={t('turnout_area_bend_hint')} />
          </label>
          {s.bend && (
            <label className="form-field">
              <span>{t('turnout_area_plane_back')}</span>
              <NumberInput step={1} min={0} digits={1} unit="m" value={s.planeBack} onChange={ev => { setS(v => ({ ...v, planeBack: Math.max(0, Number(ev.target.value) || 0) })); setResult(null) }} />
            </label>
          )}
          <button type="button" className="ui-btn ui-btn-primary ui-btn-block mt-4" disabled={!ready || busy} onClick={compute}>
            {busy
              ? (progress ? fill(`turnout_area_computing_${progress.stage}`, { done: progress.done, of: progress.of }) : t('turnout_area_computing'))
              : t('turnout_area_compute')}
          </button>
          {!ready && <p className="selecting-hint">{t('turnout_area_need_bounds')}</p>}
        </FormSection>
      )}
      {result?.error && (
        <p className="form-error">
          {result.tried && result.error !== 'lifts' ? `${fill('turnout_area_variants_failed', { tried: result.tried, kept: result.kept })} ` : ''}{errorText(result)}
        </p>
      )}
      {shown && (
        <FormSection title={t('turnout_area_result')}>
          {variants.length > 0 ? (
            <>
              <p className="selecting-hint">{fill('turnout_area_variants_tried', { tried: result.tried, kept: result.kept, n: variants.length })}</p>
              <div className="turnout-area-variants" role="radiogroup" aria-label={t('turnout_area_result')}>
                {variants.map((v, i) => (
                  <button key={v.variant?.index ?? i} type="button" role="radio" aria-checked={i === pick}
                    className={`turnout-area-variant${i === pick ? ' active' : ''}`} onClick={() => setPick(i)}>
                    <strong>{fill('turnout_area_variant', { n: i + 1 })}{i === 0 ? ` · ${t('turnout_area_variant_best')}` : ''}</strong>
                    <span>{summaryOf(v)}</span>
                    {v.variant?.base != null && (
                      <span className="turnout-area-variant-from">{fill('turnout_area_variant_from', { base: v.variant.base + 1, sub: v.variant.sub + 1 })}</span>
                    )}
                    {v.variant?.adjusted && <span className="turnout-area-variant-from">{t('turnout_area_variant_adjusted')}</span>}
                    {(v.kinks ?? []).map(k => (
                      <span key={`${k.trackId}-${k.station}`} className="msg-warn msg-small">
                        {fill('turnout_area_variant_kink', { track: nameOf(byId.get(k.trackId)), station: num(k.station, { digits: 2 }), change: num(k.change, { digits: 2 }) })}
                      </span>
                    ))}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <table className="turnout-area-table">
            <thead>
              <tr><th>{t('turnout_area_track')}</th><th>{t('turnout_area_new_points')}</th><th>{t('turnout_area_worst')}</th></tr>
            </thead>
            <tbody>
              {shown.report.tracks.map(r => (
                <tr key={r.trackId}>
                  <td>{nameOf(byId.get(r.trackId))}</td>
                  <td>{r.newPoints}</td>
                  <td>
                    {mm(r.maxDeviation)} mm
                    <div className="selecting-hint">{result.refNames[r.trackId] ? fill('turnout_area_ref_axis', { axis: result.refNames[r.trackId] }) : t('turnout_area_ref_gradient')}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="turnout-area-table">
            <thead>
              <tr><th>{t('turnout_area_turnout')}</th><th>{t('turnout_area_grade')}</th><th>{t('turnout_area_lifted')}</th></tr>
            </thead>
            <tbody>
              {shown.report.turnouts.map(w => (
                <tr key={w.switchId}>
                  <td>{swName(w.switchId)}</td>
                  <td>{num(w.grade, { digits: 2 })} ‰</td>
                  <td>
                    {fill('turnout_area_lifted_at', { wa: mm(w.liftWa), lds: mm(w.liftLds) })}
                    {w.bends.map(b => (
                      <div key={b.at} className="msg-warn msg-small">{fill('turnout_area_bent', { at: num(b.at, { digits: 2 }), change: num(b.change, { digits: 2 }) })}</div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.report.connections.map(c => <p key={c.trackId}>{connectionText(c)}</p>)}
          {shown.report.shared.filter(x => x.coupled).map(x => (
            <p key={x.trackId} className="selecting-hint">{fill('turnout_area_shared_result', { name: nameOf(byId.get(x.trackId)), length: num(x.length, { digits: 1 }), change: num(x.change, { digits: 2 }) })}</p>
          ))}
          <button type="button" className="ui-btn ui-btn-primary ui-btn-block mt-4" onClick={adopt}>
            {variants.length > 1 ? fill('turnout_area_adopt_variant', { n: pick + 1 }) : t('turnout_area_adopt')}
          </button>
        </FormSection>
      )}
      {note && <p className="selecting-hint">{note}</p>}
    </>
  )
}
