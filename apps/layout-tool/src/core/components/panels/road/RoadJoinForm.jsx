import { useEffect, useState } from 'react'
import { loadRoads, replaceRoads } from '../../../storage'
import { buildSplice, secondPickRefusal, spliceFromAnswer, splicePick, spliceRequest } from '@rail-across/core/commands'
import { roadOf } from '@rail-across/core/road'
import { runOptimizer } from '../../../utils/optimizer'
import usePreview from '../../../map/usePreview'
import { ZOOM_LINE_WIDTH } from '../../../map/style'
import { PALETTE } from '../../../styles/palette'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import CancelButton from '../../form/CancelButton'
import { SPLICE_DEFAULTS, spliceMessage } from '../splice/spliceText'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

const SOURCE = 'road-join-preview-source'
const LAYERS = [{
  sourceId: SOURCE,
  layer: { id: 'road-join-preview-layer', type: 'line', paint: { 'line-color': PALETTE.mapHover, 'line-width': ZOOM_LINE_WIDTH, 'line-dasharray': [6, 4] } },
}]
/**
 * The speed the splice is asked at: the rail's rules it judges by do not
 * hold for a road, and every transition here is as long as typed ('fixed'),
 * so it decides nothing but what the findings — not shown — would say.
 */
const ROAD_SPEED = 50
const DEFAULTS = { ...SPLICE_DEFAULTS, speed: ROAD_SPEED, modes: ['fixed', 'fixed'], transitions: [50, 50] }

/**
 * Two road axes joined into one (decision 0027), as the Layout-Tool's "Zwei
 * Gleise zusammenfügen" joins two tracks and by the same construction (the
 * optimizer's splice, decision 0020): two elements are picked, two straights
 * are joined by an arc of the radius given, a straight and an arc by a
 * transition (or a new arc), two arcs by a straight — transitions beside
 * either optional. The road joined keeps the lanes, edges and slopes of the
 * one it departs from, and the gradients joined.
 */
export default function RoadJoinForm({ onDone }) {
  const { t, fill } = useI18n()
  const [picks, setPicks] = useState([])
  const [status, setStatus] = useState(null)
  const [s, setS] = useState(DEFAULTS)
  const set = (k, v) => setS(prev => ({ ...prev, [k]: v }))
  const at = (list, k, v) => list.map((x, j) => (j === k ? v : x))
  const [answer, setAnswer] = useState(null)   // { key, splice }
  const preview = usePreview(LAYERS)
  const configuring = picks.length === 2
  const bothArcs = configuring && picks[0].signedR != null && picks[1].signedR != null
  const mixed = configuring && (picks[0].signedR != null) !== (picks[1].signedR != null)
  const needsRadius = configuring && !bothArcs && !(mixed && s.mixedJoin === 'transition')

  useRoadPick({
    active: !configuring,
    onPick: ({ road, elementIndex }) => {
      const pick = splicePick(road, elementIndex)
      if (!pick) return
      if (pick.error) { setStatus(t(pick.error)); return }
      if (picks.length === 1) {
        const why = secondPickRefusal(picks[0], pick)
        if (why === 'same') return
        if (why) { setStatus(t(why)); return }
      }
      setStatus(null)
      setPicks(picks.length === 1 ? [picks[0], pick] : [pick])
    },
  })
  useRoadSelected(picks.length ? { elements: picks.map(p => ({ trackId: p.trackId, elementIndex: p.elIdx })) } : null)

  const key = configuring ? JSON.stringify(spliceRequest(picks[0], picks[1], { ...s, cant: 0 }, null)) : null
  useEffect(() => {
    if (!key) return undefined
    const ctl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const req = JSON.parse(key)
        const a = await runOptimizer('splice', req, { signal: ctl.signal })
        setAnswer({ key, splice: spliceFromAnswer(a, picks, req) })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setAnswer({ key, splice: { error: err?.code === 'optimizer_missing' ? 'optimizer_missing' : 'splice_error_failed' } })
      }
    }, 150)
    return () => { clearTimeout(timer); ctl.abort() }
    // the picks and the settings are what the key is made of
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const splice = answer?.key === key ? answer.splice : null
  const solution = splice?.solutions?.[0] ?? null
  useEffect(() => {
    preview.set(SOURCE, solution ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: solution.result.previewCoords } } : null)
  }, [solution, preview])

  const reset = () => { preview.clear(); setPicks([]); setStatus(null); setAnswer(null) }
  const commit = () => {
    const roads = loadRoads()
    const built = buildSplice({ tracks: roads, solution, speed: ROAD_SPEED, cant: 0 })
    if (!built) return
    const keep = roads.find(r => r.id === (solution.dep?.trackId ?? picks[0].trackId))
    replaceRoads(built.removeTrackIds ?? [], (built.addTracks ?? []).map(tr => roadOf(tr, keep)))
    reset()
    onDone?.()
  }

  if (!configuring) {
    const first = picks[0] && loadRoads().find(r => r.id === picks[0].trackId)
    return (
      <>
        <p className="selecting-hint">{t(picks.length ? 'road_join_second' : 'road_join_first')}</p>
        {first && <p className="msg-info">{t('road_join_first_selected')}: {roadName(first)}</p>}
        {status && <p className="msg-error">{status}</p>}
        {picks.length === 1 ? <CancelButton className="ui-btn ui-btn-block mt-8" onClick={reset} />
          : <CancelButton className="ui-btn ui-btn-block mt-8" onClick={onDone} />}
      </>
    )
  }

  const msg = splice ? spliceMessage(t, fill, splice, solution) : { msg: t('splice_solving'), error: false }
  return (
    <>
      <FormSection title={t('section_geometry')}>
        {mixed && (
          <div className="form-field">
            <label>{t('road_join_how')}</label>
            <select className="settings-select" value={s.mixedJoin} onChange={e => set('mixedJoin', e.target.value)}>
              <option value="transition">{t('splice_mixed_join_transition')}</option>
              <option value="arc">{t('splice_mixed_join_arc')}</option>
            </select>
          </div>
        )}
        {bothArcs && (
          <div className="form-field">
            <label>{t('road_join_how')}</label>
            <select className="settings-select" value={s.arcJoin} onChange={e => set('arcJoin', e.target.value)}>
              <option value="straight">{t('splice_arc_join_straight')}</option>
              <option value="transition">{t('splice_arc_join_transition')}</option>
            </select>
          </div>
        )}
        {needsRadius && (
          <div className="form-field">
            <label>{splitUnit(t('field_radius')).text}</label>
            <NumberInput step="1" min="1" value={s.radius} unit="m" onChange={e => set('radius', Number(e.target.value))} />
          </div>
        )}
        {!(mixed && s.mixedJoin === 'transition') && !(bothArcs && s.arcJoin === 'transition') && [0, 1].map(k => (
          <div key={k}>
            <label className="transition-curve-row">
              <input type="checkbox" checked={s.transitionOn[k]} onChange={e => set('transitionOn', at(s.transitionOn, k, e.target.checked))} />
              <span>{fill('road_join_transition', { road: roadName(loadRoads().find(r => r.id === picks[k].trackId)) })}</span>
            </label>
            {s.transitionOn[k] && (
              <div className="form-field">
                <label>{splitUnit(t('road_transition_length')).text}</label>
                <NumberInput step="0.01" value={s.transitions[k]} unit="m" onChange={e => set('transitions', at(s.transitions, k, Number(e.target.value)))} />
              </div>
            )}
          </div>
        ))}
      </FormSection>
      {msg && <p className={msg.error ? 'msg-error' : 'msg-info'}>{msg.msg}</p>}
      <CommitBar onCommit={commit} onCancel={reset} disabled={!solution} />
    </>
  )
}
