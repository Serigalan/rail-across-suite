import { useRef, useState } from 'react'
import { currentProject, saveRoad } from '../../../storage'
import { wgs84ToUTM, toWgs, computeCurvedValuesUtm, arcCoordsFromRadiusUtm, signedRadiusFrom3PointsUtm } from '@rail-across/core/geometry'
import { newTrackEpsg } from '@rail-across/core/project'
import { buildCurvedLineTrack } from '@rail-across/core/commands'
import { roadOf } from '@rail-across/core/road'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import useDrawPreview from '../../../map/useDrawPreview'
import useMapEvents from '../../../map/useMapEvents'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import ReadOnlyField from '../../form/ReadOnlyField'
import RoadNameField from './RoadNameField'

const label = (r, l) => `R = ${Math.round(Math.abs(r))} m | L = ${Math.round(l * 100) / 100} m`

/**
 * A new road axis of one arc (decision 0027): its start, its end and a point
 * it passes through clicked on the map, the radius then as a number (signed:
 * + curving right) — as the Layout-Tool's "Bogen erstellen".
 */
export default function RoadArcForm({ onDone }) {
  const { t } = useI18n()
  const draw = useDrawPreview()
  const [name, setName] = useState('')
  const [phase, setPhase] = useState(0)   // clicks made: 0, 1, 2; 3 placed
  const p1 = useRef(null)
  const p2 = useRef(null)
  const [ends, setEnds] = useState(null)   // [startUtm, endUtm]
  const [radius, setRadius] = useState('')

  const show = (a, b, r) => {
    const coords = arcCoordsFromRadiusUtm(a, b, r)
    if (!coords) return false
    draw.line(coords, label(r, computeCurvedValuesUtm(a, b, r).length))
    draw.markers([toWgs(a), toWgs(b)])
    return true
  }

  useMapEvents(phase < 3, {
    click: (e) => {
      const wgs = [e.lngLat.lng, e.lngLat.lat]
      if (phase === 0) {
        p1.current = wgs84ToUTM(wgs, newTrackEpsg(currentProject(), wgs))
        draw.markers([wgs]); setPhase(1)
      } else if (phase === 1) {
        p2.current = wgs84ToUTM(wgs, p1.current.zone)
        draw.markers([toWgs(p1.current), wgs]); setPhase(2)
      } else {
        // Three points in a line make no arc: the third is still to be picked.
        const fitted = signedRadiusFrom3PointsUtm(p1.current, p2.current, wgs84ToUTM(wgs, p1.current.zone))
        const r = fitted != null ? Math.round(fitted) : 0
        if (!r) return
        setEnds([p1.current, p2.current]); setRadius(String(r)); setPhase(3)
        show(p1.current, p2.current, r)
      }
    },
    mousemove: (e) => {
      const mouse = [e.lngLat.lng, e.lngLat.lat]
      if (phase === 1) draw.line([toWgs(p1.current), mouse])
      if (phase !== 2) return
      const r = signedRadiusFrom3PointsUtm(p1.current, p2.current, wgs84ToUTM(mouse, p1.current.zone))
      if (r != null) show(p1.current, p2.current, r)
    },
  }, { cursor: 'crosshair' })

  const r = Number(radius)
  const arc = ends && r ? computeCurvedValuesUtm(ends[0], ends[1], r) : null
  const values = arc && Number.isFinite(arc.length) && arcCoordsFromRadiusUtm(ends[0], ends[1], r) ? arc : null
  const commit = () => {
    saveRoad(roadOf(buildCurvedLineTrack({ start: ends[0], end: ends[1], signedR: r, cant: 0, meta: { name: name.trim() || undefined } })))
    draw.clear()
    onDone?.()
  }

  return (
    <>
      <RoadNameField value={name} onChange={setName} />
      {phase < 3 && <p className="selecting-hint">{t(['create_selecting_start', 'create_selecting_end', 'create_selecting_arc'][phase])}</p>}
      {phase === 3 && (
        <FormSection title={t('section_geometry')}>
          <div className="form-field">
            <label>{splitUnit(t('field_radius')).text}</label>
            <NumberInput step="1" value={radius} unit="m"
              onChange={e => { setRadius(e.target.value); if (Number(e.target.value)) show(ends[0], ends[1], Number(e.target.value)) }} />
          </div>
          {values && <ReadOnlyField type="number" label={t('field_length')} value={Math.round(values.length * 1000) / 1000} />}
        </FormSection>
      )}
      <CommitBar onCommit={commit} onCancel={() => { draw.clear(); onDone?.() }}
        disabled={!values} reason={phase === 3 && !values ? t('arc_radius_required') : null} />
    </>
  )
}
