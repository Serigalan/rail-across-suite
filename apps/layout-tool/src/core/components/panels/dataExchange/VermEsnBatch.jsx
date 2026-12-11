import { useMemo, useState } from 'react'
import { commitImport, loadSwitches } from '../../../storage'
import { fitImportedKmLines, fitImportedTracks, fitReferenceElements } from '../../../utils/exchange'
import { HEIGHT_DATUMS, heightDatumLabel } from '@rail-across/core/track'
import {
  batchReferences, buildVermEsnBatch, gradientHeightCode, readKmLines, readVermEsnArchive, vermEsnSwitches,
} from '../../../utils/exchange'
import { readFileBuffer } from '../../../utils/common'
import { buildReferenceAxis } from '@rail-across/core/survey'
import { EDITS_CIVIL } from '../../../tool'
import { useI18n } from '../../../locales/i18nContext'
import { useProject, useTracks } from '../../../hooks/useStore'
import FilePickButton from '../../form/FilePickButton'
import MessageList from '../../form/MessageList'
import InfoTip from '../../form/InfoTip'

/**
 * Verm.ESN as a batch: every TRA of a zip as a track, each with the GRA of the
 * same file name as its heights — in the plane chosen above for the section
 * (`epsg`) and the one height datum chosen here, both once for all files.
 * TRAs named like a kilometrage line (`6340S`) are lines, not tracks: a
 * gradient may be stationed along one of them, which is found per track by how
 * well its ends meet the track's and can be changed before the import.
 * Each axis comes in as a track, as a track and a reference axis (Bestandsachse,
 * Paket V) — the same axis with its design elements and its gradient, whole
 * (decision 0023), the one to compare the edited track with —, or only as a
 * reference axis: then nothing else comes into the project, no track, switch
 * or kilometrage line. The Civil-Tool reads reference axes only (decision 0008).
 * How the axes come in (`mode`: 'track', 'both' or 'reference') is chosen in
 * the section, for one axis and a zip alike; `modeField` is that choice, set
 * where this form asks it.
 */
export default function VermEsnBatch({ epsg, mode: asked, modeField = null }) {
  const { t, fill } = useI18n()
  const project = useProject()
  const tracks = useTracks()
  const [heightEpsg, setHeightEpsg] = useState('')   // chosen, never preset
  const [batch, setBatch] = useState(null)           // { name, pairs, kmLines, orphans, duplicates, codes }
  const [chosen, setChosen] = useState(() => new Map())   // track name → km line name, '' for the track
  // 'tracks', 'both' (each track also as a reference axis) or 'reference' (reference axes only).
  const mode = EDITS_CIVIL ? 'reference' : asked === 'track' ? 'tracks' : asked
  const [errors, setErrors] = useState([])
  const [notes, setNotes] = useState([])
  const [done, setDone] = useState(null)
  const [working, setWorking] = useState(false)

  const readZip = async (file) => {
    setDone(null); setErrors([]); setNotes([])
    try {
      const archive = readVermEsnArchive(await readFileBuffer(file))
      if (!archive.pairs.length) {
        setBatch(null)
        setErrors([t('data_exchange_vermesn_batch_empty')])
        return
      }
      const codes = [...new Set(archive.pairs.filter(p => p.gra).map(p => gradientHeightCode(p.gra, p.graFile)).filter(Boolean))]
      setChosen(new Map())
      setBatch({ name: file.name, ...archive, codes })
    } catch (err) {
      console.error('Verm.ESN batch error:', err)
      setBatch(null)
      setErrors([t('data_exchange_vermesn_batch_unreadable')])
    }
  }

  const withGra = batch?.pairs.filter(p => p.gra).length ?? 0
  // The kilometrage lines in the plane chosen, and per track what its
  // gradient can be stationed along, best first.
  const km = useMemo(() => (batch ? readKmLines(batch.kmLines, epsg) : { axes: [], errors: [] }), [batch, epsg])
  const references = useMemo(() => (batch && km.axes.length ? batchReferences(batch.pairs, km.axes, epsg) : new Map()),
    [batch, km, epsg])
  const refOf = (name) => (chosen.has(name) ? chosen.get(name) : references.get(name)?.[0] ?? '') || ''
  const ready = !!project && !!batch && (!withGra || !!heightEpsg)

  const importIt = async () => {
    if (!ready || working) return
    const onlyAxes = mode === 'reference'
    const { tracks: built, kmLines, files } = buildVermEsnBatch(batch.pairs, {
      epsg: Number(epsg), heightEpsg: withGra ? Number(heightEpsg) : null,
      // An axis keeps its file's name; a track takes another where the project has one of that name.
      takenNames: onlyAxes ? [] : tracks.map(tr => tr.name).filter(Boolean),
      kmAxes: km.axes, references: new Map([...references.keys()].map(name => [name, refOf(name) || null])),
    })
    // Verm.ESN states no switches: they are read off where one track leaves another, then every track is
    // fitted to hold together, the routes of the switches as they are (decision 0006).
    const none = { tracks: [], switches: [], notes: [], lines: [] }
    setWorking(true)
    // Each track also as a reference axis, whole, with its design elements and gradient (decision 0023) — its
    // elements fitted to hold together, or the project could not be kept with it.
    const asAxes = mode !== 'tracks' ? files.filter(f => f.imported) : []
    const elementsOf = (f) => built.find(tr => tr.id === f.trackId).elements
    const axisFit = await fitReferenceElements(asAxes.map(f => ({ id: f.trackId, name: f.name, epsg: Number(epsg), elements: elementsOf(f) })))
    const axes = asAxes.map(f => buildReferenceAxis({
      name: f.name, epsg: Number(epsg), elements: axisFit.elements.get(f.trackId) ?? elementsOf(f), startStation: f.startStation,
      gradient: f.gradient, heightEpsg: f.gradient ? Number(heightEpsg) : null, tra: f.traFile, gra: f.graFile,
    }))
    const sw = built.length && !onlyAxes ? vermEsnSwitches(built, { existingSwitches: loadSwitches() }) : none
    const fitted = onlyAxes ? none : await fitImportedTracks(sw.tracks)
    const lines = onlyAxes ? none : await fitImportedKmLines(kmLines)
    setWorking(false)
    if (fitted.tracks.length || axes.length) {
      commitImport({ addTracks: fitted.tracks, addSwitches: sw.switches, addKmLines: lines.lines, addReferenceAxes: axes })
    }
    const failed = files.filter(f => !f.imported)
    const counts = { tracks: built.length, heights: files.filter(f => f.heights > 0).length, axes: axes.length }
    const doneKey = { tracks: 'data_exchange_vermesn_batch_done', both: 'data_exchange_vermesn_batch_done_axes', reference: 'data_exchange_vermesn_batch_done_reference' }[mode]
    setDone(built.length ? fill(doneKey, counts) : null)
    setErrors(failed.map(f => fill('data_exchange_vermesn_batch_refused', {
      file: f.traFile, reason: f.errors.length ? f.errors.join('; ') : t('data_exchange_vermesn_tra_empty'),
    })))
    setNotes([
      ...(kmLines.length && !onlyAxes ? [fill('data_exchange_vermesn_km_lines', { lines: kmLines.map(l => l.lineNumber).join(', ') })] : []),
      ...files.flatMap(f => f.notes.map(note => `${f.graFile}: ${note}`)),
      ...(sw.switches.length ? [fill('data_exchange_vermesn_switches', { n: sw.switches.length })] : []),
      ...sw.notes,
      ...fitted.notes,
      ...axisFit.notes,
      ...lines.notes,
    ])
    setBatch(null)
  }

  return (
    <>
      <div className="form-field">
        <label>{t('data_exchange_vermesn_batch_height')}</label>
        <select className="settings-select" value={heightEpsg} onChange={e => setHeightEpsg(e.target.value)}>
          <option value="">{t('pointcloud_choose')}</option>
          {HEIGHT_DATUMS.map(d => <option key={d.epsg} value={d.epsg}>{heightDatumLabel(d.epsg)}</option>)}
        </select>
        {batch?.codes.length > 0 && (
          <span className="msg-hint msg-small">{fill('data_exchange_vermesn_batch_height_codes', { codes: batch.codes.join(', ') })}</span>
        )}
      </div>
      {batch ? (
        <div className="form-field">
          <div className="row">
            <div className="grow">
              <div className="file-slot-name text-ellipsis" title={batch.name}>{batch.name}</div>
              <div className="msg-hint msg-small">
                {fill('data_exchange_vermesn_batch_loaded', { tracks: batch.pairs.length, gradients: withGra })}
              </div>
              {km.axes.length > 0 && (
                <div className="msg-hint msg-small">
                  {fill('data_exchange_vermesn_batch_km', { names: km.axes.map(a => a.name).join(', ') })}
                </div>
              )}
            </div>
            <button className="ui-btn ui-btn-primary" onClick={() => setBatch(null)}
              title={t('data_exchange_vermesn_batch_remove')} aria-label={t('data_exchange_vermesn_batch_remove')}>✕</button>
          </div>
        </div>
      ) : (
        <FilePickButton accept=".zip,application/zip" disabled={!project} onFile={readZip}>
          {t('data_exchange_vermesn_batch_pick')}
        </FilePickButton>
      )}
      {batch && (
        <MessageList kind="warn" items={[
          ...(batch.orphans.length ? [fill('data_exchange_vermesn_batch_orphans', { files: batch.orphans.join(', ') })] : []),
          ...(batch.duplicates.length ? [fill('data_exchange_vermesn_batch_duplicates', { files: batch.duplicates.join(', ') })] : []),
          ...(withGra && !heightEpsg ? [t('data_exchange_vermesn_batch_height_missing')] : []),
          ...km.errors.map(e => fill('data_exchange_vermesn_batch_km_refused', {
            file: e.file, reason: e.errors.length ? e.errors.join('; ') : t('data_exchange_vermesn_tra_empty'),
          })),
        ]} />
      )}
      {references.size > 0 && (
        <div className="form-field">
          <label>{t('data_exchange_vermesn_reference')}<InfoTip text={t('data_exchange_vermesn_reference_hint')} /></label>
          <div className="stack-tight">
            {[...references].map(([name, refs]) => (
              <div key={name} className="row vermesn-ref-row">
                <span className="grow text-ellipsis" title={name}>{name}</span>
                <select className="settings-select" value={refOf(name)} aria-label={name}
                  onChange={e => setChosen(prev => new Map(prev).set(name, e.target.value))}>
                  {refs.map(ref => (
                    <option key={ref ?? ''} value={ref ?? ''}>
                      {ref ?? t('data_exchange_vermesn_reference_track')}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
      {modeField}
      <button className="ui-btn ui-btn-primary ui-btn-block mt-6" disabled={!ready || working} onClick={importIt}>
        {batch ? fill('data_exchange_vermesn_batch_import_n', { n: batch.pairs.length }) : t('data_exchange_import')}
      </button>
      {done && <p className="msg-ok msg-small">{done}</p>}
      <MessageList items={errors} />
      <MessageList items={notes} kind="warn" />
    </>
  )
}
