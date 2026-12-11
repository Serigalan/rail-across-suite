import { useEffect } from 'react'
import { useI18n } from '../../../locales/i18nContext'
import { nextRoadName } from './roadPick'

/** A road's name: the next free one ("Achse 3") proposed while the field is empty at the start. */
export default function RoadNameField({ value, onChange }) {
  const { t } = useI18n()
  useEffect(() => {
    if (!value) onChange(nextRoadName(t('road_default_name')))
    // proposed once, when the form opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="form-field">
      <label>{t('road_name')}</label>
      <input type="text" value={value} onChange={e => onChange(e.target.value)} />
    </div>
  )
}
