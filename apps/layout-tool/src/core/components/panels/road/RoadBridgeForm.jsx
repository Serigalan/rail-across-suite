import { useEffect, useMemo, useState } from 'react'
import { generateId } from '@rail-across/core/track'
import { utmToWgs84 } from '@rail-across/core/geometry'
import { BRIDGE_DEFAULTS, bridgeCandidates, bridgeDesign, roadHeight } from '@rail-across/core/road'
import { deleteRoadBridge, saveRoad, saveRoadBridge } from '../../../storage'
import { useRoadBridges, useTracks } from '../../../hooks/useStore'
import usePreview from '../../../map/usePreview'
import { PALETTE } from '../../../styles/palette'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import ReadOnlyField from '../../form/ReadOnlyField'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

const SOURCE = 'road-bridge-preview-source'
const LAYERS = [{ sourceId: SOURCE, layer: { id: 'road-bridge-preview', type: 'line', paint: { 'line-color': PALETTE.roadSelected, 'line-width': 3, 'line-dasharray': [3, 2] } } }]
const KINDS = ['halfFrame', 'frame', 'beam', 'other']
const MATERIALS = ['concrete', 'steel', 'composite']
/** A vertical curve put in where the gradient is raised for a bridge [m]. */
const RAISE_RV = 2000

/** The clearance asked where nothing is typed: over the top of rail, or for road traffic. */
const clearanceFor = (over) => (over === 'rail' ? BRIDGE_DEFAULTS.roadClearance : BRIDGE_DEFAULTS.railClearance)

/** A number field's value as the bridge keeps it: a number, or nothing where it is empty. */
const optional = (v) => (v === '' || v == null || !(Number(v) > 0) ? undefined : Number(v))

/**
 * A bridge where a road crosses tracks (decision 0027): the crossings of the
 * road found and grouped, one chosen; the road over the railway or the
 * railway over the road — proposed by the heights —, the tracks it crosses
 * or carries, several at once, all of the road's lanes; the clearance asked,
 * over the top of rail or for road traffic. A reinforced concrete half frame
 * by default, its span from what passes under it, its depth from the span
 * and the load (LM1 for road, LM71 for rail traffic) unless typed. Whether
 * the heights leave the clearance is said, and the gradient can be raised to
 * what the bridge needs.
 */
export default function RoadBridgeForm({ road: given, onDone }) {
  const { t, fill, num } = useI18n()
  const tracks = useTracks()
  const bridges = useRoadBridges()
  const [road, setRoad] = useState(given ?? null)
  const [draft, setDraft] = useState(null)
  const preview = usePreview(LAYERS, { legend: false })
  const set = (patch) => setDraft(prev => ({ ...prev, ...patch }))

  useRoadPick({ active: !road, hover: 'track', onPick: ({ road: r }) => setRoad(r) })
  useRoadSelected(road ? { trackId: road.id } : null)

  const candidates = useMemo(() => (road ? bridgeCandidates(road, tracks) : []), [road, tracks])
  const mine = bridges.filter(b => b.roadId === road?.id)
  const trackName = (id) => tracks.find(tr => tr.id === id)?.name || id?.slice(0, 8)

  const begin = (c) => {
    // Over whichever lies higher where they cross; the road over the tracks where a height is missing.
    const zr = roadHeight(road, c.station)
    const zt = c.crossings.map(x => tracks.find(tr => tr.id === x.trackId)).map((tr, i) => {
      const h = tr?.heights ?? []
      // A track's gradient read as a road's: its height with the vertical curves.
      return h.length >= 2 ? roadHeight({ heights: h }, c.crossings[i].trackStation) : null
    }).filter(Number.isFinite)
    const over = zr != null && zt.length && zr < Math.max(...zt) ? 'rail' : 'road'
    setDraft({ id: null, station: c.station, trackIds: c.trackIds, over, clearance: String(clearanceFor(over)), kind: BRIDGE_DEFAULTS.kind,
      material: BRIDGE_DEFAULTS.material, span: '', thickness: '', name: '', offered: c.trackIds })
  }
  const edit = (b) => {
    const c = candidates.find(x => Math.abs(x.station - b.station) <= 30)
    setDraft({ ...b, clearance: String(b.clearance ?? clearanceFor(b.over)), span: b.span ?? '', thickness: b.thickness ?? '', name: b.name ?? '',
      offered: [...new Set([...(c?.trackIds ?? []), ...b.trackIds])] })
  }

  const bridge = draft && road ? {
    id: draft.id ?? 'draft', roadId: road.id, station: draft.station, over: draft.over, trackIds: draft.trackIds,
    clearance: optional(draft.clearance), span: optional(draft.span), thickness: optional(draft.thickness),
    kind: draft.kind, material: draft.material, ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
  } : null
  // Worked out again only when the bridge, its road or the tracks change — the draft is a new object every render.
  const bridgeKey = bridge ? JSON.stringify(bridge) : ''
  const design = useMemo(() => {
    const b = bridgeKey ? JSON.parse(bridgeKey) : null
    return b && b.trackIds.length ? bridgeDesign(b, road, tracks) : null
  }, [bridgeKey, road, tracks])
  const ok = design && !design.error

  useEffect(() => {
    if (!ok) { preview.clear(); return }
    const ring = design.outline.map(([e, n]) => utmToWgs84(e, n, road.epsg))
    preview.set(SOURCE, { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [...ring, ring[0]] } })
  }, [ok, design, road, preview])

  const commit = () => {
    const { id: _draft, ...rest } = bridge
    for (const k of ['clearance', 'span', 'thickness']) if (rest[k] == null) delete rest[k]
    saveRoadBridge({ ...rest, id: draft.id ?? generateId() })
    setDraft(null)
  }
  // The gradient raised at the bridge to what it needs: a height point there, with a vertical curve.
  const raise = () => {
    const h = (road.heights ?? []).filter(p => Math.abs(p.station - design.station) > 1)
    const z = Math.ceil(design.needed * 100) / 100
    const heights = [...h, { station: Math.round(design.station * 1000) / 1000, z, rv: RAISE_RV }].sort((a, b) => a.station - b.station)
    if (heights[0].rv) delete heights[0].rv
    if (heights[heights.length - 1].rv) delete heights[heights.length - 1].rv
    const next = { ...road, heights }
    saveRoad(next)
    setRoad(next)
  }

  if (!road) return <p className="selecting-hint">{t('road_pick_road')}</p>

  if (!draft) {
    return (
      <>
        <FormSection title={fill('road_bridge_crossings', { road: roadName(road) })}>
          {!candidates.length && <p className="msg-hint">{t('road_bridge_none')}</p>}
          <div className="create-element-options">
            {candidates.map((c, i) => (
              <button key={i} className="ui-btn ui-btn-option" onClick={() => begin(c)}>
                {fill('road_bridge_candidate', { station: num(c.station, { digits: 1 }), tracks: c.trackIds.map(trackName).join(', '), angle: num(c.crossings[0].angle, { digits: 0 }) })}
              </button>
            ))}
          </div>
        </FormSection>
        {mine.length > 0 && (
          <FormSection title={t('road_bridge_list')}>
            <div className="create-element-options">
              {mine.map(b => (
                <div key={b.id} className="road-bridge-row">
                  <button className="ui-btn ui-btn-option" onClick={() => edit(b)}>
                    {b.name || t(`road_bridge_over_${b.over}`)} — {num(b.station, { digits: 1 })} m
                  </button>
                  <button className="ui-btn ui-btn-small ui-btn-danger" onClick={() => deleteRoadBridge(b.id)} aria-label={t('road_delete')}>×</button>
                </div>
              ))}
            </div>
          </FormSection>
        )}
        <CommitBar onCommit={() => {}} onCancel={onDone} disabled />
      </>
    )
  }

  const m = (x, d = 2) => (Number.isFinite(x) ? `${num(x, { digits: d })} m` : '—')
  return (
    <>
      <div className="form-field">
        <label>{t('road_name')}</label>
        <input type="text" value={draft.name} onChange={e => set({ name: e.target.value })} />
      </div>
      <FormSection title={fill('road_bridge_at', { station: num(draft.station, { digits: 1 }) })}>
        <div className="form-field">
          <label>{t('road_bridge_over')}</label>
          <select className="settings-select" value={draft.over}
            onChange={e => set({ over: e.target.value, clearance: String(clearanceFor(e.target.value)) })}>
            <option value="road">{t('road_bridge_over_road')}</option>
            <option value="rail">{t('road_bridge_over_rail')}</option>
          </select>
        </div>
        <p className="msg-hint">{t(draft.over === 'rail' ? 'road_bridge_tracks_carried' : 'road_bridge_tracks_crossed')}</p>
        {draft.offered.map(id => (
          <label className="transition-curve-row" key={id}>
            <input type="checkbox" checked={draft.trackIds.includes(id)}
              onChange={e => set({ trackIds: e.target.checked ? [...draft.trackIds, id] : draft.trackIds.filter(x => x !== id) })} />
            <span>{trackName(id)}</span>
          </label>
        ))}
        <div className="form-field">
          <label>{splitUnit(t(draft.over === 'rail' ? 'road_bridge_clearance_road' : 'road_bridge_clearance_rail')).text}</label>
          <NumberInput step="0.05" min="0" value={draft.clearance} unit="m" onChange={e => set({ clearance: e.target.value })} />
        </div>
        <div className="form-field">
          <label>{t('road_bridge_kind')}</label>
          <select className="settings-select" value={draft.kind} onChange={e => set({ kind: e.target.value })}>
            {KINDS.map(k => <option key={k} value={k}>{t(`road_bridge_kind_${k}`)}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label>{t('road_bridge_material')}</label>
          <select className="settings-select" value={draft.material} onChange={e => set({ material: e.target.value })}>
            {MATERIALS.map(k => <option key={k} value={k}>{t(`road_bridge_material_${k}`)}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label>{splitUnit(t('road_bridge_span')).text}</label>
          <NumberInput step="0.1" min="0" value={draft.span} unit="m" placeholder={ok ? num(design.span, { digits: 2 }) : ''} onChange={e => set({ span: e.target.value })} />
        </div>
        <div className="form-field">
          <label>{splitUnit(t('road_bridge_thickness')).text}</label>
          <NumberInput step="0.05" min="0" value={draft.thickness} unit="m" placeholder={ok ? num(design.thickness, { digits: 2 }) : ''} onChange={e => set({ thickness: e.target.value })} />
        </div>
        <p className="msg-hint">{t('road_bridge_auto_hint')}</p>
      </FormSection>
      {!draft.trackIds.length && <p className="msg-error">{t('road_bridge_no_track')}</p>}
      {design?.error && <p className="msg-error">{t('road_bridge_no_crossing')}</p>}
      {ok && (
        <FormSection title={t('road_bridge_design')}>
          <ReadOnlyField label={t('road_bridge_angle')} value={`${num(design.angle, { digits: 1 })}°`} />
          <ReadOnlyField label={t('road_bridge_span_square')} value={m(design.spanSquare)} />
          <ReadOnlyField label={t('road_bridge_span_skew')} value={m(design.span)} />
          <ReadOnlyField label={t('road_bridge_deck')} value={m(design.thickness)} />
          <ReadOnlyField label={t('road_bridge_walls')} value={m(design.wall)} />
          <ReadOnlyField label={t('road_bridge_length')} value={m(design.length)} />
          <ReadOnlyField label={t('road_bridge_width')} value={m(design.width)} />
          <p className="msg-hint">{t(`road_bridge_load_${design.load}`)}</p>
          {design.available == null
            ? <p className="msg-hint">{t('road_bridge_heights_missing')}</p>
            : (
              <p className={design.ok ? 'msg-info' : 'msg-error'}>
                {fill(design.ok ? 'road_bridge_clear_ok' : 'road_bridge_clear_short', { available: num(design.available, { digits: 2 }), asked: num(design.clearance, { digits: 2 }) })}
              </p>
            )}
          {design.needed != null && (
            <p className="msg-hint">{fill(design.over === 'road' ? 'road_bridge_needed_road' : 'road_bridge_needed_rail', { z: num(design.needed, { digits: 2 }) })}</p>
          )}
          {design.ok === false && design.over === 'road' && (
            <button className="ui-btn ui-btn-block" onClick={raise}>{t('road_bridge_raise')}</button>
          )}
        </FormSection>
      )}
      <CommitBar onCommit={commit} onCancel={() => setDraft(null)} disabled={!ok} />
    </>
  )
}
