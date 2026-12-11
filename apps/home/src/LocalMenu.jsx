import { useRef, useState } from 'react'
import { ConfirmDialog } from '@rail-across/ui'
import { useTexts } from './i18n'
import { errorText } from './useAction'
import { loadDatabase, resetDatabase, saveDatabase } from './localVersion'

/**
 * The local version's menu in the bar across the top (decision 0028): that it
 * runs in this browser alone and its data lies there; saving that data as one
 * file, loading such a file in its place, emptying it; the way to the online
 * version and to the front page.
 */
export default function LocalMenu({ open, onToggle, onClose }) {
  const { t } = useTexts()
  const picker = useRef(null)
  const [ask, setAsk] = useState(null)       // { kind: 'load', file } | { kind: 'reset' }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const act = async (fn) => {
    setBusy(true)
    setError(null)
    try { await fn() } catch (err) { setError(errorText(t, err.code)) } finally { setBusy(false) }
  }
  const replaced = async (fn) => {
    setBusy(true)
    try {
      await fn()
      location.reload()
    } catch (err) {
      setBusy(false)
      setAsk(null)
      setError(errorText(t, err.code))
    }
  }
  return (
    <div className="ui-menu">
      <button type="button" className="ui-btn home-local-version" aria-haspopup="menu" aria-expanded={open}
        title={t('local_version_title')} onClick={onToggle}>
        <span className="home-local-dot" aria-hidden="true" /> {t('local_version_short')}
      </button>
      {open && (
        <div className="ui-menu-list home-local-menu" role="menu">
          <p className="ui-menu-user">{t('local_version_title')}</p>
          <p className="home-local-note">{t('local_version_note')}</p>
          <button type="button" role="menuitem" disabled={busy} onClick={() => act(saveDatabase)}>{t('local_save')}</button>
          <button type="button" role="menuitem" disabled={busy} onClick={() => picker.current?.click()}>{t('local_load')}</button>
          <button type="button" role="menuitem" disabled={busy} onClick={() => { onClose(); setAsk({ kind: 'reset' }) }}>{t('local_reset')}</button>
          <a role="menuitem" href="/">{t('local_to_online')}</a>
          <a role="menuitem" href="/welcome/">{t('local_to_front')}</a>
        </div>
      )}
      <input ref={picker} type="file" accept=".sqlite,.db,application/vnd.sqlite3" hidden
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) { onClose(); setAsk({ kind: 'load', file }) } }} />
      {error && <p className="ui-error home-local-error" role="alert">{error}</p>}
      {ask && (
        <ConfirmDialog danger busy={busy}
          title={t(ask.kind === 'load' ? 'local_load_title' : 'local_reset_title')}
          confirmLabel={t(ask.kind === 'load' ? 'local_load_confirm' : 'local_reset_confirm')} cancelLabel={t('cancel')}
          onCancel={() => setAsk(null)}
          onConfirm={() => replaced(() => (ask.kind === 'load' ? loadDatabase(ask.file) : resetDatabase()))}>
          <p>{t(ask.kind === 'load' ? 'local_load_text' : 'local_reset_text')}</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
