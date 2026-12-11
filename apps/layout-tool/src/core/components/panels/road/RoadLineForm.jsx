import { useRef, useState } from 'react'
import { currentProject, saveRoad } from '../../../storage'
import { wgs84ToUTM, toWgs, computeStraightValuesUtm, endPointStraightUtm } from '@rail-across/core/geometry'
import { newTrackEpsg } from '@rail-across/core/project'
import { buildLineTrack } from '@rail-across/core/commands'
import { roadOf } from '@rail-across/core/road'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import useDrawPreview from '../../../map/useDrawPreview'
import useMapEvents from '../../../map/useMapEvents'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import RoadNameField from './RoadNameField'

const label = (l) => `L = ${Math.round(l * 100) / 100} m`

/**
 * A new road axis of one straight (decision 0027): its start and end clicked
 * on the map, then its length and bearing as numbers — as the Layout-Tool's
 * "Gerade erstellen", the road's lanes, edges and slopes a new road's.
 */
export default function RoadLineForm({ onDone }) {
  const { t } = useI18n()
  const draw = useDrawPreview()
  const [name, setName] = useState('')
  const [points, setPoints] = useState([])   // [startUtm, endUtm]
  const [first, setFirst] = useState(null)
  const firstRef = useRef(null)
  const [length, setLength] = useState('')
  const [bearing, setBearing] = useState('')

  const apply = (a, b) => {
    const v = computeStraightValuesUtm(a, b)
    setPoints([a, b])
    setLength(String(Math.round(v.length * 1000) / 1000))
    setBearing(String(Math.round(v.bearing * 1e6) / 1e6))
    draw.line([toWgs(a), toWgs(b)], label(v.length))
    draw.markers([toWgs(a), toWgs(b)])
  }

  useMapEvents(points.length < 2, {
    click: (e) => {
      const wgs = [e.lngLat.lng, e.lngLat.lat]
      if (!firstRef.current) {
        const utm = wgs84ToUTM(wgs, newTrackEpsg(currentProject(), wgs))
        firstRef.current = utm
        setFirst(utm)
        draw.markers([wgs])
      } else {
        const a = firstRef.current
        firstRef.current = null
        setFirst(null)
        apply(a, wgs84ToUTM(wgs, a.zone))
      }
    },
    mousemove: (e) => {
      const a = firstRef.current
      if (!a) return
      const v = computeStraightValuesUtm(a, wgs84ToUTM([e.lngLat.lng, e.lngLat.lat], a.zone))
      draw.line([toWgs(a), [e.lngLat.lng, e.lngLat.lat]], label(v.length))
    },
  }, { cursor: 'crosshair' })

  const reshape = (l, b) => {
    if (!(l > 0) || !Number.isFinite(b) || points.length < 2) return
    const end = endPointStraightUtm(points[0], b, l)
    setPoints([points[0], end])
    draw.line([toWgs(points[0]), toWgs(end)], label(l))
    draw.markers([toWgs(points[0]), toWgs(end)])
  }

  const commit = () => {
    saveRoad(roadOf(buildLineTrack({ start: points[0], end: points[1], meta: { name: name.trim() || undefined } })))
    draw.clear()
    onDone?.()
  }

  return (
    <>
      <RoadNameField value={name} onChange={setName} />
      {points.length < 2 && <p className="selecting-hint">{t(first ? 'create_selecting_end' : 'create_selecting_start')}</p>}
      {points.length === 2 && (
        <FormSection title={t('section_geometry')}>
          <div className="form-field">
            <label>{splitUnit(t('field_length')).text}</label>
            <NumberInput step="0.001" value={length} unit="m"
              onChange={e => { setLength(e.target.value); reshape(Number(e.target.value), Number(bearing)) }} />
          </div>
          <div className="form-field">
            <label>{splitUnit(t('bearing')).text}</label>
            <NumberInput step="0.001" min="0" max="360" value={bearing} unit="°"
              onChange={e => { setBearing(e.target.value); reshape(Number(length), Number(e.target.value)) }} />
          </div>
        </FormSection>
      )}
      <CommitBar onCommit={commit} onCancel={() => { draw.clear(); onDone?.() }} disabled={points.length < 2} />
    </>
  )
}
