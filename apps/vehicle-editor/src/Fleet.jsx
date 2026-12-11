import { useState } from 'react'
import { ConfirmDialog, Message, WorkingCopyBar, Workspace, commitActions } from '@rail-across/ui'
import { fromOsrd, problemsOf } from '@rail-across/vehicles'
import FleetPanel from './FleetPanel.jsx'
import VehicleSheet from './VehicleSheet.jsx'

/**
 * The vehicles: the catalogue in the panel, the vehicle chosen on the page
 * beside it, the bar of what is changed over it — committing and checking in
 * as in every tool (decision 0017). Taken in from RailJSON, the import is
 * the confirmation (decision 0017): the vehicles are committed at once — but
 * a single one with gaps, which opens as a new one to fill in and commit.
 */
export default function Fleet({ t, language, catalogue, editor }) {
  const [imported, setImported] = useState(null)   // { saved, failed } | { error }

  const onImport = async (list) => {
    setImported(null)
    const taken = list.map(raw => { try { return fromOsrd(raw) } catch { return null } })
    const good = taken.filter(Boolean)
    if (!good.length) { setImported({ error: 'not_rolling_stock' }); return }
    if (good.length === 1 && taken.length === 1 && problemsOf(good[0].vehicle).length) {
      const { vehicle, notes } = good[0]
      editor.create(vehicle, notes)
      return
    }
    let saved = 0
    for (const { vehicle } of good) {
      try {
        await catalogue.commit(null, vehicle)
        saved++
      } catch { /* counted below */ }
    }
    setImported({ saved, failed: taken.length - saved })
  }

  return (
    <>
      <FleetPanel t={t} language={language} catalogue={catalogue} editor={editor} onImport={onImport} />
      <Workspace>
        <WorkingCopyBar title={t('section_vehicles')} subtitle={editor.draft ? editor.draft.vehicle.name || t('vehicle_unnamed') : editor.entry?.vehicle.name}
          state={editor.drafted ? 'draft' : editor.changes ? 'local' : 'clean'}
          stateLabel={editor.drafted ? t('draft_changes', { n: editor.drafted }) : editor.changes ? t('local_changes', { n: editor.changes }) : t('all_checked_in')}
          stateTitle={editor.drafted ? t('draft_hint') : editor.changes ? t('local_changes_hint') : undefined}
          actions={commitActions({
            language, draft: editor.drafted, changes: editor.changes, busy: editor.busy,
            onUpdate: editor.update, onDiscard: editor.askDiscard, onCheckIn: editor.checkIn,
          })} />
        <div className="veh-scroll">
          {editor.notice && <div className="veh-notice"><Message tone="ok">{t('check_in_done')}</Message></div>}
          {imported && (
            <div className="veh-notice">
              <Message tone={imported.error || imported.failed ? 'warn' : 'ok'}>
                {imported.error ? t('import_none') : t('import_done', { saved: imported.saved, failed: imported.failed })}
              </Message>
            </div>
          )}
          <VehicleSheet key={editor.draft ? editor.draft.entry?.key ?? 'new' : editor.selected ?? 'none'}
            t={t} language={language} editor={editor} />
        </div>
      </Workspace>
      {editor.ask?.kind === 'discard' && (
        <ConfirmDialog title={t('discard_title')} confirmLabel={t('discard')} cancelLabel={t('keep_editing')} danger
          onConfirm={editor.confirm} onCancel={editor.dismiss}>
          <p className="ui-muted">{t('discard_text')}</p>
        </ConfirmDialog>
      )}
      {editor.ask?.kind === 'discardCommitted' && (
        <ConfirmDialog title={t('discard_title')} confirmLabel={t('discard')} cancelLabel={t('cancel')} danger busy={editor.busy}
          onConfirm={editor.discardCommitted} onCancel={editor.dismiss}>
          <p className="ui-muted">{t('committed_discard_ask', { n: editor.changes })}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
