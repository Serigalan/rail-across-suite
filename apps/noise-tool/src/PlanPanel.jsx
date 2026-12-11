import { useMemo } from 'react'
import { Panel } from '@rail-across/ui'
import { PlanExport } from '@rail-across/plan'
import { noisePlanExtra } from './planSheet.js'

/**
 * The Zeichenausgabe, as every tool of the infrastructure editor has it
 * (@rail-across/plan): the plan of the net as a PDF, with its title block,
 * and on the site plan and the scaled overview what this tool holds
 * (`extra`, planSheet.js), what is not committed yet included. The title
 * block is the project's, one for every tool, filled in here as in the
 * others; it is kept in the working copy at once (`saveHeader`).
 */
export default function PlanPanel({ record, domain, levels, receiverName, saveHeader, onPreview, readOnly, t, language }) {
  const epsg = (record.tracks ?? []).find(tr => tr.epsg)?.epsg ?? null
  const extra = useMemo(() => noisePlanExtra(domain, { epsg, levels, name: receiverName, t }), [domain, epsg, levels, receiverName, t])
  return (
    <Panel title={t('section_plan')}>
      <PlanExport record={record} saveHeader={readOnly ? null : saveHeader} onPreview={onPreview}
        extra={extra} language={language} t={t} />
    </Panel>
  )
}
