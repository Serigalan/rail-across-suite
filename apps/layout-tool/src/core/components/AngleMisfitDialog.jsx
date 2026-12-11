import { resolveAngleMisfits } from '../storage'
import { useAngleMisfits } from '../hooks/useStore'
import { useI18n } from '../locales/i18nContext'
import Modal from './Modal'

/**
 * The question a file brings whose gradients state an angle at an end that
 * puts the next point more than 0.5 mm off its height (decision 0019): the
 * heights brought in line with the angles — end height and angle set, the
 * next point following —, or the angles read from the heights. Asked as the
 * project opens or an import comes in, answered as one undo step.
 */
export default function AngleMisfitDialog() {
  const { t, fill, num } = useI18n()
  const misfits = useAngleMisfits()
  if (!misfits.length) return null
  const deg = (a) => (a == null ? '–' : `${num(a, { digits: 4 })}°`)
  return (
    <Modal title={t('angle_misfit_title')} onClose={() => {}} initialFocus=".ui-btn-primary"
      actions={<>
        <button type="button" className="ui-btn" onClick={() => resolveAngleMisfits(false)}>{t('angle_misfit_read')}</button>
        <button type="button" className="ui-btn ui-btn-primary" onClick={() => resolveAngleMisfits(true)}>{t('angle_misfit_keep')}</button>
      </>}>
      <p className="modal-message">{fill('angle_misfit_message', { n: misfits.length })}</p>
      <table className="angle-misfits">
        <thead>
          <tr>
            <th>{t('angle_misfit_track')}</th>
            <th>{t('angle_misfit_end')}</th>
            <th>{t('angle_misfit_file')}</th>
            <th>{t('angle_misfit_heights')}</th>
            <th>{t('angle_misfit_dz')}</th>
          </tr>
        </thead>
        <tbody>
          {misfits.map(m => (
            <tr key={`${m.trackId}|${m.end}`}>
              <td>{m.name || String(m.trackId).slice(0, 8)}</td>
              <td>{t(`elevation_end_${m.end}`)}</td>
              <td>{deg(m.angle)}</td>
              <td>{deg(m.angleOfHeights)}</td>
              <td>{num(m.dz * 1000, { digits: 1 })} mm</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="selecting-hint">{t('angle_misfit_hint')}</p>
    </Modal>
  )
}
