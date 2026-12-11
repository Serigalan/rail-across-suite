import { PlanExport } from '@rail-across/plan'
import { savePlanHeader as savePlanHeaderKept, drafted } from '../../storage'
import { useI18n } from '../../locales/i18nContext'
import { useProject } from '../../hooks/useStore'

// Edited in place: not committed until Committen at the panel's foot (decision 0017).
const savePlanHeader = drafted(savePlanHeaderKept)

/**
 * The plan of the project as a PDF: the suite's plan export (@rail-across/plan),
 * the same in every tool of the infrastructure editor, title block included.
 */
export default function PlanExportPanel({ onShowPlanPreview }) {
  const { t, language } = useI18n()
  const project = useProject()
  if (!project) return null
  return (
    <>
      <h2>{t('plan_title')}</h2>
      <PlanExport record={project} saveHeader={savePlanHeader} language={language} t={t}
        onPreview={onShowPlanPreview} />
    </>
  )
}
