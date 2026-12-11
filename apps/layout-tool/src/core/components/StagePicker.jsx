import { useMemo } from 'react'
import { useI18n } from '../locales/i18nContext'
import DayCalendar from './stagePicker/DayCalendar'
import { useMapStage, useProject } from '../hooks/useStore'
import { setMapStage } from '../storage'
import { isDayKey, stageLabel, stageOptions, stageText } from '../utils/stage'

/**
 * The point in time the map shows (decision 0007): every stage at once, as
 * planned — the default —, or what is in service on a day, picked in a
 * calendar that marks the days something changes on; the existing and the
 * final state beside it, and those days as shortcuts. A card at the
 * bottom of the map, opened by the clock below the ruler (MapTools); it stays
 * open while the choice is changed, so the map can be watched.
 */
export default function StagePicker({ onClose }) {
  const { t, language } = useI18n()
  const project = useProject()
  const stage = useMapStage()
  const options = useMemo(() => stageOptions(project), [project])
  if (!project) return null
  const days = options.filter(o => o.date)
  const marked = new Set(days.map(o => o.key))

  return (
    <div className="map-tool-card stage-picker" role="dialog" aria-label={t('stage_picker')}>
      <div className="map-tool-head">
        <strong>{t('stage_picker')}</strong>
        <span className={`stage-picker-current${stage != null ? ' stage-picker-set' : ''}`}>{stageText(stage, t, language)}</span>
        <button type="button" className="map-tool-close" aria-label={t('btn_close')} onClick={onClose}>✕</button>
      </div>
      <p className="stage-picker-note">{t('stage_picker_hint')}</p>
      <DayCalendar value={isDayKey(stage) ? stage : null} start={days[0]?.key} marked={marked} onPick={(day) => setMapStage(day)} />
      <div className="stage-picker-states">
        <button type="button" aria-pressed={stage == null} onClick={() => setMapStage(null)}>{t('stage_all')}</button>
        <button type="button" aria-pressed={stage === 'existing'} onClick={() => setMapStage('existing')}>{t('stage_existing')}</button>
        <button type="button" aria-pressed={stage === 'final'} onClick={() => setMapStage('final')}>{t('stage_final')}</button>
      </div>
      {days.length > 0 && (
        <div className="stage-picker-days">
          <span>{t('stage_days')}</span>
          {days.map(o => (
            <button key={o.key} type="button" aria-pressed={stage === o.key} onClick={() => setMapStage(o.key)}>
              {stageLabel(o, t, language)}
            </button>
          ))}
        </div>
      )}
      <p className="stage-picker-note">{t('stage_day_note')}</p>
    </div>
  )
}
