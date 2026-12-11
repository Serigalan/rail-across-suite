import { useState } from 'react'
import { commitImport, loadSwitches, loadTracks } from '../../core/storage'
import { EPSG_OPTIONS } from '@rail-across/core/geometry'
import { ALL_LINES } from '../../core/utils/exchange'
import { importMdb } from '../mdb/mdbImportJob'
import { fitImportedKmLines, fitImportedTracks } from '../../core/utils/exchange'
import { useI18n } from '../../core/locales/i18nContext'
import { useProject } from '../../core/hooks/useStore'
import FilePickButton from '../../core/components/form/FilePickButton'
import MessageList from '../../core/components/form/MessageList'
import ExchangeSection from '../../core/components/panels/dataExchange/ExchangeSection'
import useMdbFile from './useMdbFile'
import useServiceHealth from '../useServiceHealth'
import useElapsed from '../../core/hooks/useElapsed'

/** The DB_REF planes an import can write. */
const DBREF_OPTIONS = EPSG_OPTIONS.filter(o => o.code >= 5681 && o.code <= 5685)

/** The Access database, as the file chooser offers it. */
const ACCESS = '.mdb,.MDB,.accdb,application/x-msaccess'
/** The interface's text file (GND-Edit writes .asc, ProVI .dbb). */
const TEXT = '.asc,.ASC,.dbb,.DBB,.gnd,.GND,.txt,.TXT,.dat,.DAT,text/plain'
/** What each kind of section reads, and what it is called. */
const KINDS = {
  mdb: { accept: ACCESS, title: 'data_exchange_mdb', desc: 'data_exchange_mdb_desc', choose: 'data_exchange_mdb_choose', server: true },
  ascii: { accept: TEXT, title: 'data_exchange_gnd_import', desc: 'data_exchange_gnd_import_desc', choose: 'data_exchange_gnd_choose', server: false },
  dbref: { accept: `${ACCESS},${TEXT}`, title: 'data_exchange_dbref', desc: 'data_exchange_dbref_desc', choose: 'data_exchange_dbref_choose', server: true },
}

/**
 * A file of the DB ASCII interface, one of three ways (`kind`): `mdb` an
 * Access database, converted by the server (the server version only);
 * `ascii` the interface's text file (GND ASCII), read in the browser — both
 * keep every chain in the plane it was surveyed in —; `dbref` either of them,
 * all chains written into one DB_REF plane, for good (planeTransform). Each
 * section has its own file and line picker: they are different questions
 * asked of the same kind of database. `onReport` keeps what each import had
 * to say.
 */
export default function MdbSection({ kind = 'mdb', onReport }) {
  const { t, fill } = useI18n()
  const project = useProject()
  const dbref = kind === 'dbref'
  const look = KINDS[kind]
  const mdb = useMdbFile({ asciiOnly: !look.server })
  const [withSwitches, setWithSwitches] = useState(true)
  const [target, setTarget] = useState('5684')
  // An MDB's conversion needs the project server; without it the section says
  // so (R10.12). A text file is read in the browser all the same.
  const health = useServiceHealth()
  const serverDown = look.server && health.server.ok === false
  const elapsed = useElapsed(mdb.busy)

  const importIt = async () => {
    const payload = mdb.payloadRef.current
    if (!payload || !mdb.strecke || !project) return
    mdb.setBusy(true)
    try {
      const { notes, counts, commit } = await importMdb({
        payload, strecke: mdb.strecke, withSwitches, target: dbref ? Number(target) : null,
        existing: { tracks: loadTracks(), switches: loadSwitches() }, fill, signal: mdb.startRun(),
      })
      // The tracks fitted to hold together before they are kept (decision 0006).
      const fitted = commit?.addTracks?.length ? await fitImportedTracks(commit.addTracks) : null
      if (fitted) notes.push(...fitted.notes)
      const lines = commit?.addKmLines?.length ? await fitImportedKmLines(commit.addKmLines) : null
      if (lines) notes.push(...lines.notes)
      // Every import leaves its report behind, whether it placed anything or
      // not — that is the run whose messages someone comes back to.
      mdb.setErrors(notes)
      onReport?.({
        source: `${mdb.name || 'MDB'} · ${mdb.strecke === ALL_LINES ? t('data_exchange_reports_all') : mdb.strecke}`,
        ...counts, lines: notes,
      })
      // One commit, one undo step — a whole database is thousands of tracks.
      if (commit) {
        commitImport({ ...commit, ...(fitted ? { addTracks: fitted.tracks } : {}), ...(lines ? { addKmLines: lines.lines } : {}) })
      }
    } catch (err) {
      mdb.setErrors([err?.name === 'AbortError' ? t('run_aborted') : `${t('import_parse_error')}: ${err.message}`])
    } finally {
      mdb.setBusy(false)
    }
  }

  return (
    <ExchangeSection title={t(look.title)} description={t(look.desc)}>
      {serverDown && <p className="msg-warn msg-small">{t('data_exchange_mdb_server_down')}</p>}
      <FilePickButton accept={look.accept} disabled={!project || mdb.busy}
        title={serverDown ? t('data_exchange_mdb_server_down') : undefined} onFile={mdb.read}>
        {mdb.busy ? t(mdb.ascii ? 'data_exchange_gnd_reading' : 'data_exchange_mdb_reading') : t(look.choose)}
      </FilePickButton>
      {/* A run of minutes says how long it has been going, and can be stopped. */}
      {mdb.busy && (
        <div className="run-status">
          <span>{fill('run_elapsed', { s: elapsed })}</span>
          <button type="button" className="ui-link" onClick={mdb.stop}>{t('btn_abort')}</button>
        </div>
      )}
      {mdb.counts && <p className="selecting-hint">{fill(mdb.ascii ? 'data_exchange_gnd_counts' : 'data_exchange_mdb_counts', mdb.counts)}</p>}
      {mdb.strecken.length > 0 && (
        <>
          <div className="form-field mt-6">
            <label>{t('data_exchange_csv_line')}</label>
            <select className="settings-select" value={mdb.strecke} onChange={e => mdb.setStrecke(e.target.value)}>
              <option value={ALL_LINES}>{fill('data_exchange_mdb_all', { n: mdb.strecken.length })}</option>
              {mdb.strecken.map(x => <option key={x.strecke} value={x.strecke}>{x.strecke} ({x.count})</option>)}
            </select>
          </div>
          {dbref && (
            <div className="form-field mt-6">
              <label>{t('data_exchange_dbref_target')}</label>
              <select className="settings-select" value={target} onChange={e => setTarget(e.target.value)}>
                {DBREF_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.code} – {o.label}</option>)}
              </select>
            </div>
          )}
          <label className="transition-curve-row">
            <input type="checkbox" checked={withSwitches} onChange={e => setWithSwitches(e.target.checked)} />
            <span>{t('data_exchange_mdb_switches')}</span>
          </label>
          <button className="ui-btn ui-btn-primary ui-btn-block mt-2" disabled={!mdb.strecke || mdb.busy} onClick={importIt}>
            {t('data_exchange_import')}
          </button>
        </>
      )}
      <MessageList items={mdb.errors} className="mt-6 scroll-list" />
    </ExchangeSection>
  )
}
