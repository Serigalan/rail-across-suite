import { useMemo } from 'react'
import { Panel } from '@rail-across/ui'
import { PlanExport } from '@rail-across/plan'
import { signallingPlanExtra } from '../plan/planSheet.js'

/**
 * The Zeichenausgabe, as every tool of the infrastructure editor has it
 * (@rail-across/plan): the plan of the net as a PDF, with its title block,
 * and on the site plan and the scaled overview the signals, train detection
 * and balises as they stand here — what is not committed yet included.
 * The title block is the project's, one for every tool, filled in here as in
 * the others; it is kept in the working copy at once (`saveHeader`).
 */
export default function PlanPanel({ shown, domain, saveHeader, onPreview, readOnly, t, language }) {
  const extra = useMemo(() => signallingPlanExtra(domain, t), [domain, t])
  return (
    <Panel title={t('section_plan')}>
      <PlanExport record={shown} saveHeader={readOnly ? null : saveHeader} onPreview={onPreview}
        extra={extra} language={language} t={t} />
    </Panel>
  )
}
