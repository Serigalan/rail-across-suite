import { WorkingCopyBar as Bar, commitActions } from '@rail-across/ui'
import { useI18n } from '../../core/locales/i18nContext'

/**
 * The status of the open working copy, at the top of the app (AP 10.6):
 * which project and variant, the revision it rests on, and whether it holds
 * changes not committed yet (`draft`), is all checked in, has local changes,
 * or the server has moved on — with the ways to act on that: update, throw
 * away, check in. Committen is not here (decision 0017): a button that
 * confirms a change commits it, and what is edited in place is committed at
 * the foot of its panel; what is not committed, Verwerfen throws away first,
 * and checking in and updating wait for the commit. The bar is the suite's (@rail-across/ui), the other
 * tools' too. `aside` beside it, where something belongs there (the point in
 * time the map shows is the clock among the map's controls, MapTools).
 */
export default function WorkingCopyBar({
  projectTitle, variantName, base, changes, draft = 0, serverNewer, busy, onCheckIn, onUpdate, onDiscard, onShowChanges, aside = null,
}) {
  const { t, fill, language } = useI18n()
  const state = draft > 0 ? 'draft' : serverNewer ? 'newer' : changes > 0 ? 'local' : 'clean'
  return (
    <Bar title={projectTitle} subtitle={variantName} revision={base ? fill('wc_rev', { n: base.number }) : null}
      state={state}
      stateLabel={draft > 0 ? fill('wc_draft', { n: draft }) : changes > 0 ? fill('wc_changes', { n: changes }) : t('wc_clean')}
      stateTitle={draft > 0 ? t('wc_draft_hint') : undefined}
      stateNote={serverNewer ? t('wc_server_newer') : null}
      onState={changes && !draft ? onShowChanges : undefined} aside={aside}
      actions={commitActions({ language, draft, changes, busy, onUpdate, onDiscard, onCheckIn })} />
  )
}
