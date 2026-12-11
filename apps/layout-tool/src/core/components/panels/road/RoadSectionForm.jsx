import { useState } from 'react'
import { saveRoad } from '../../../storage'
import { ROAD_DEFAULTS } from '@rail-across/core/road'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

const SIDES = ['left', 'right']

/** The form of a road's cross section. */
const formOf = (road) => ({
  lanes: (road.lanes ?? []).map(l => ({ side: l.side, width: String(l.width) })),
  edges: { left: String(road.edges?.left ?? 0), right: String(road.edges?.right ?? 0) },
  fill: String(road.slope?.fill ?? ROAD_DEFAULTS.slope),
  cut: String(road.slope?.cut ?? ROAD_DEFAULTS.slope),
})

/**
 * A road's cross section (decision 0027): its lanes, each on its side of the
 * axis with its width, listed from the axis outwards; the edge beyond the
 * outer lane either side; the slopes beyond the edges as 1:n, for fill (down
 * to the ground) and for cut (up to it). Lanes and edges lie level at the
 * gradient's height.
 */
export default function RoadSectionForm({ road: given, onDone }) {
  const { t, fill, num } = useI18n()
  const [road, setRoad] = useState(given ?? null)
  const [f, setF] = useState(given ? formOf(given) : null)

  useRoadPick({ active: !road, hover: 'track', onPick: ({ road: r }) => { setRoad(r); setF(formOf(r)) } })
  useRoadSelected(road ? { trackId: road.id } : null)

  if (!road) {
    return (
      <>
        <p className="selecting-hint">{t('road_pick_road')}</p>
        <CommitBar onCommit={() => {}} onCancel={onDone} disabled />
      </>
    )
  }

  const lanes = f.lanes.map(l => ({ side: l.side, width: Number(l.width) }))
  const lanesOk = lanes.every(l => l.width > 0)
  const edges = { left: Number(f.edges.left), right: Number(f.edges.right) }
  const edgesOk = SIDES.every(s => edges[s] >= 0)
  const slope = { fill: Number(f.fill), cut: Number(f.cut) }
  const slopeOk = slope.fill > 0 && slope.cut > 0
  const width = (side) => lanes.filter(l => l.side === side).reduce((a, l) => a + (l.width || 0), 0) + (edges[side] || 0)
  const setLane = (i, patch) => setF(prev => ({ ...prev, lanes: prev.lanes.map((l, j) => (j === i ? { ...l, ...patch } : l)) }))
  const addLane = (side) => setF(prev => ({ ...prev, lanes: [...prev.lanes, { side, width: String(ROAD_DEFAULTS.laneWidth) }] }))

  const commit = () => {
    saveRoad({ ...road, lanes, edges, slope })
    onDone?.()
  }

  return (
    <>
      {SIDES.map(side => (
        <FormSection key={side} title={fill(`road_side_${side}`, { width: num(width(side), { digits: 2 }) })}>
          {f.lanes.map((l, i) => (l.side !== side ? null : (
            <div className="form-field road-lane" key={i}>
              <label>{fill('road_lane_n', { n: f.lanes.slice(0, i + 1).filter(x => x.side === side).length })}</label>
              <NumberInput step="0.05" min="0" value={l.width} unit="m" onChange={e => setLane(i, { width: e.target.value })} />
              <button className="ui-btn ui-btn-small" onClick={() => setF(prev => ({ ...prev, lanes: prev.lanes.filter((_, j) => j !== i) }))}
                aria-label={t('road_remove')}>×</button>
            </div>
          )))}
          <button className="ui-btn ui-btn-block" onClick={() => addLane(side)}>{t('road_add_lane')}</button>
          <div className="form-field">
            <label>{splitUnit(t('road_edge')).text}</label>
            <NumberInput step="0.05" min="0" value={f.edges[side]} unit="m" onChange={e => setF(prev => ({ ...prev, edges: { ...prev.edges, [side]: e.target.value } }))} />
          </div>
        </FormSection>
      ))}
      <FormSection title={t('road_slopes')}>
        <div className="form-field">
          <label>{t('road_slope_fill')}</label>
          <span className="road-slope">1 : <NumberInput step="0.1" min="0" value={f.fill} onChange={e => setF(prev => ({ ...prev, fill: e.target.value }))} /></span>
        </div>
        <div className="form-field">
          <label>{t('road_slope_cut')}</label>
          <span className="road-slope">1 : <NumberInput step="0.1" min="0" value={f.cut} onChange={e => setF(prev => ({ ...prev, cut: e.target.value }))} /></span>
        </div>
        <p className="msg-hint">{t('road_slope_hint')}</p>
      </FormSection>
      <p className="msg-info">{fill('road_section_of', { road: roadName(road) })}</p>
      <CommitBar onCommit={commit} onCancel={onDone} disabled={!lanesOk || !edgesOk || !slopeOk}
        reason={!lanesOk ? t('road_lane_width_required') : !slopeOk ? t('road_slope_required') : null} />
    </>
  )
}
