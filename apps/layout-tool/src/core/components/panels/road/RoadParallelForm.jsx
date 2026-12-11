import { useEffect, useMemo, useState } from 'react'
import { saveRoad } from '../../../storage'
import { offsetTrackElements } from '@rail-across/core/geometry'
import { rebuildCoords } from '@rail-across/core/track'
import { buildParallelTrack } from '@rail-across/core/commands'
import { formation, roadOf } from '@rail-across/core/road'
import { useI18n } from '../../../locales/i18nContext'
import { splitUnit } from '../../../locales/i18n'
import useDrawPreview from '../../../map/useDrawPreview'
import CommitBar from '../../form/CommitBar'
import FormSection from '../../form/FormSection'
import NumberInput from '../../form/NumberInput'
import RoadNameField from './RoadNameField'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

/**
 * A new road axis beside one that is there (decision 0027): `whole` the whole
 * axis offset ("Parallele Achse"), else one element of it ("Paralleles
 * Element"). The offset is signed, positive to the right; the new road takes
 * the lanes, edges and slopes of the one it is drawn beside, no gradient.
 */
export default function RoadParallelForm({ whole, onDone }) {
  const { t, fill } = useI18n()
  const draw = useDrawPreview()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState(null)   // { road, elementIndex }
  const [offset, setOffset] = useState('')

  useRoadPick({
    active: !picked, hover: whole ? 'track' : 'element',
    onPick: (hit) => {
      setPicked(hit)
      // Beside it as wide as both roads' formations, where nothing is typed.
      if (offset === '') setOffset(String(formation(hit.road, 'right') * 2))
    },
  })
  useRoadSelected(picked ? (whole ? { trackId: picked.road.id } : { trackId: picked.road.id, elementIndex: picked.elementIndex }) : null)

  const elements = useMemo(() => {
    const d = Number(offset)
    if (!picked || !Number.isFinite(d) || d === 0) return null
    const source = whole ? picked.road.elements : [picked.road.elements[picked.elementIndex]]
    return offsetTrackElements(source ?? [], d, picked.road.epsg) || null
  }, [picked, offset, whole])

  useEffect(() => {
    if (!elements) { draw.clear(); return }
    const coords = rebuildCoords(elements)
    draw.line(coords)
    draw.markers([coords[0], coords[coords.length - 1]])
  }, [elements, draw])

  const commit = () => {
    const { lanes, edges, slope } = picked.road
    saveRoad(roadOf(buildParallelTrack({ elements, epsg: picked.road.epsg, meta: { name: name.trim() || undefined } }), { lanes, edges, slope }))
    draw.clear()
    onDone?.()
  }

  return (
    <>
      <RoadNameField value={name} onChange={setName} />
      {!picked && <p className="selecting-hint">{t(whole ? 'road_pick_road' : 'road_pick_element')}</p>}
      {picked && (
        <FormSection title={fill('road_beside', { road: roadName(picked.road) })}>
          <div className="form-field">
            <label>{splitUnit(t('field_offset')).text}</label>
            <NumberInput step="0.01" value={offset} unit="m" onChange={e => setOffset(e.target.value)} />
          </div>
          <p className="msg-hint">{t('road_offset_hint')}</p>
        </FormSection>
      )}
      {picked && !elements && Number(offset) !== 0 && <p className="form-error">{t('parallel_track_invalid')}</p>}
      <CommitBar onCommit={commit} onCancel={() => { draw.clear(); onDone?.() }} disabled={!elements} />
    </>
  )
}
