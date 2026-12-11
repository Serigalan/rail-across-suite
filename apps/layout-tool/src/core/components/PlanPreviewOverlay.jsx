import { PlanPreview } from '@rail-across/plan'
import { useI18n } from '../locales/i18nContext'

/** The plan as it will be printed (@rail-across/plan), over the map. */
export default function PlanPreviewOverlay({ plan, filenameBase, onClose }) {
  const { t, language } = useI18n()
  return <PlanPreview plan={plan} filenameBase={filenameBase} onClose={onClose} language={language} t={t} />
}
