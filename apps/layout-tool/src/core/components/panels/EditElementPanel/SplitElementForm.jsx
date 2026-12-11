import { useEffect, useState } from 'react'
import { splitElement } from '../../../storage'
import { elementStations, pointOnElement, stationFromClick } from '@rail-across/core/track'
import { utmToWgs84, wgs84ToUTM } from '@rail-across/core/geometry'
import { useI18n } from '../../../locales/i18nContext'
import { formatNum } from '../../../locales/i18n'
import { useTracks } from '../../../hooks/useStore'
import useMapPick, { useSelectedOnMap } from '../../../map/useMapPick'
import usePreview from '../../../map/usePreview'
import { PALETTE } from '../../../styles/palette'
import CommitBar from '../../form/CommitBar'
import CancelButton from '../../form/CancelButton'
import NumberInput from '../../form/NumberInput'
import InfoTip from '../../form/InfoTip'
import { isBloss, splitRefusal } from './splitRefusal'

const CUT_SOURCE = 'split-element-cut-source'
const CUT_LAYERS = [{
  sourceId: CUT_SOURCE,
  layer: {
    id: 'split-element-cut-layer', type: 'circle',
    paint: {
      'circle-radius': 6,
      'circle-color': PALETTE.mapHover,
      'circle-stroke-color': PALETTE.white,
      'circle-stroke-width': 1.5,
    },
  },
}]

const round = (v) => Math.round(v * 1000) / 1000
const kindKey = (el) => (isBloss(el) ? 'table_type_bloss' : `table_type_${el?.elementType ?? 'straight'}`)

/**
 * Splitting an element (splitElement): pick an element on the map, where the
 * click lands is the cut; the distance from the element's start can be typed
 * as well. The track stays one track with one element more — a straight
 * parts into two straights, an arc into two arcs of its radius, a clothoid
 * into two clothoids of its parameter.
 */
export default function SplitElementForm({ onCommitted }) {
  const { t, fill, language } = useI18n()
  const tracks = useTracks()
  const [pick, setPick] = useState(null)   // { trackId, elementIndex }
  const [cutText, setCutText] = useState('')

  const track = pick ? tracks.find(tr => tr.id === pick.trackId) : null
  const el = track?.elements?.[pick?.elementIndex]
  const length = el?.length ?? 0
  const s = Number(cutText)
  const refusal = pick && !el ? 'split_element_pick' : splitRefusal(el, s)

  useMapPick({
    noSwitchBranch: true, hover: 'element',
    accept: (p) => !p.switchId,
    onPick: ({ trackId, elementIndex }, e) => {
      const tr = tracks.find(x => x.id === trackId)
      const piece = tr?.elements?.[elementIndex]
      if (!piece) return
      let along = piece.length / 2
      if (e?.lngLat && tr.epsg) {
        const station = stationFromClick(tr, elementIndex, wgs84ToUTM([e.lngLat.lng, e.lngLat.lat], tr.epsg))
        const start = elementStations(tr)[elementIndex]?.start ?? 0
        if (Number.isFinite(station)) along = station - start
      }
      setPick({ trackId, elementIndex })
      setCutText(String(round(along)))
    },
    onMiss: () => { setPick(null); setCutText('') },
  })
  useSelectedOnMap(pick)

  // The cut on the map, where the typed or clicked distance puts it.
  const preview = usePreview(CUT_LAYERS)
  useEffect(() => {
    if (!el || !track?.epsg || !Number.isFinite(s) || s < 0 || s > length) { preview.set(CUT_SOURCE, null); return }
    const { utm } = pointOnElement(el, track.epsg, s)
    const coordinates = utmToWgs84(utm.easting, utm.northing, track.epsg)
    preview.set(CUT_SOURCE, { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } })
  }, [el, track, s, length, preview])

  const handleCommit = () => {
    if (refusal) return
    if (splitElement(pick.trackId, pick.elementIndex, s)) onCommitted?.()
  }

  const m = (v) => formatNum(String(round(v)), language, { digits: 2 })

  return (
    <>
      <p>{t('split_element_pick')} <InfoTip text={t('split_element_hint')} /></p>
      {el ? (
        <>
          <p className="msg-info">
            {fill('split_element_row', {
              track: track.name || track.id.slice(0, 8),
              n: String(pick.elementIndex + 1),
              kind: t(kindKey(el)),
              length: m(length),
            })}
          </p>
          <div className="form-field">
            <label>{t('split_element_at')}</label>
            <div className="split-cut-row">
              <NumberInput min="0" max={length} step="1" value={cutText} unit="m"
                onChange={e => setCutText(e.target.value)} aria-label={t('split_element_at')} />
              <button type="button" className="ui-btn" onClick={() => setCutText(String(round(length / 2)))}>
                {t('split_element_half')}
              </button>
            </div>
          </div>
          {Number.isFinite(s) && s > 0 && s < length && (
            <p className="selecting-hint">{fill('split_element_parts', { a: m(s), b: m(length - s) })}</p>
          )}
          <CommitBar onCommit={handleCommit} onCancel={onCommitted} commitLabel={t('split_element_btn')}
            reason={refusal && refusal !== 'split_element_pick' ? t(refusal) : null} />
        </>
      ) : (
        <CancelButton className="ui-btn ui-btn-block mt-8" onClick={onCommitted} />
      )}
    </>
  )
}
