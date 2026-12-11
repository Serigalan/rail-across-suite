import { useI18n } from '../../core/locales/i18nContext'
import { lengthText } from '../../core/utils/pointCloud'
import { Field } from '@rail-across/ui'
import InfoTip from '../../core/components/form/InfoTip'
import { PLANE_RADII, PLANE_THRESHOLDS, describePlane } from './planes'

/** A plane found, in a line: its tilt, the way it falls or faces, its size, its points and how well they fit it. */
export function PlaneText({ plane }) {
  const { fill } = useI18n()
  const d = describePlane(plane)
  const tilt = d.upright ? fill('cloud3d_plane_upright', { toward: d.toward.toFixed(1) })
    : fill('cloud3d_plane_tilt', { tilt: d.tilt.toFixed(2), slope: d.slope.toFixed(1), toward: d.toward == null ? '–' : d.toward.toFixed(1) })
  return (
    <span>
      {`${tilt} · ${fill('cloud3d_plane_size', {
        a: plane.extent[0].toFixed(2), b: plane.extent[1].toFixed(2), n: plane.count.toLocaleString(), rms: (plane.rms * 1000).toFixed(1),
      })}`}
    </span>
  )
}

/** How far around the click planes are looked for, and how far a point may lie off one. */
export function PlaneOptions({ radius, setRadius, threshold, setThreshold }) {
  const { t, fill } = useI18n()
  return (
    <div className="cloud3d-plane-options">
      <Field label={t('cloud3d_planes_radius')}>
        <select value={radius} onChange={e => setRadius(Number(e.target.value))}>
          {PLANE_RADII.map(r => <option key={r} value={r}>{fill('cloud3d_planes_metres', { m: lengthText(r) })}</option>)}
        </select>
      </Field>
      <Field label={<>{t('cloud3d_planes_threshold')}<InfoTip text={t('cloud3d_planes_threshold_hint')} /></>}>
        <select value={threshold} onChange={e => setThreshold(Number(e.target.value))}>
          {PLANE_THRESHOLDS.map(r => <option key={r} value={r}>{lengthText(r)}</option>)}
        </select>
      </Field>
    </div>
  )
}
