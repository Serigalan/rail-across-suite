import { useMemo, useState } from 'react'
import { commitImport, saveReferenceAxis } from '../../../storage'
import { fitImportedKmLines, fitImportedTracks, fitReferenceElements } from '../../../utils/exchange'
import { EDITS_CIVIL } from '../../../tool'
import { generateId, rebuildCoords, HEIGHT_DATUMS, heightDatumLabel } from '@rail-across/core/track'
import {
  gradientHeightCode, gradientReferences, kmLineEntries, kmLineNumber, parseGradient, readAxis, referencedHeights,
} from '../../../utils/exchange'
import { readFileBuffer } from '../../../utils/common'
import { buildReferenceAxis } from '@rail-across/core/survey'
import { FILE_CRS_OPTIONS, projectCrsOptions } from '@rail-across/core/geometry'
import { useI18n } from '../../../locales/i18nContext'
import { useProject, useTracks } from '../../../hooks/useStore'
import FilePickButton from '../../form/FilePickButton'
import MessageList from '../../form/MessageList'
import ExchangeSection from './ExchangeSection'
import ReferenceAxisList from './ReferenceAxisList'
import VermEsnBatch from './VermEsnBatch'
import VermEsnExport from './VermEsnExport'
import InfoTip from '../../form/InfoTip'

/** One file of the import: a button to choose it, or the chosen `file` ({ name, detail }) with ✕. */
function FileSlot({ label, accept, onFile, file, pickLabel, removeLabel, disabled, onRemove }) {
  return (
    <div className="form-field">
      <label>{label}</label>
      {file ? (
        <div className="row">
          <div className="grow">
            <div className="file-slot-name text-ellipsis" title={file.name}>{file.name}</div>
            <div className="msg-hint msg-small">{file.detail}</div>
          </div>
          <button className="ui-btn ui-btn-primary" onClick={onRemove} title={removeLabel} aria-label={removeLabel}>✕</button>
        </div>
      ) : (
        <FilePickButton accept={accept} disabled={disabled} onFile={onFile}>{pickLabel}</FilePickButton>
      )}
    </div>
  )
}

/**
 * Verm.ESN: a TRA (alignment), an optional GRA (gradient) and an optional
 * kilometrage line (TRA) the gradient may be stationed along — then its points
 * are carried over to the track at right angles to the line (Entscheidung
 * 353), the line goes into the project and the track takes its number. The
 * files are chosen first and imported together, the gradient only with the
 * height datum it is stated in — as a track, as a track and a reference axis
 * (Paket V), or only as a reference axis: the whole axis with its design
 * elements and its gradient, vertical curves included (decision 0023). The
 * Civil-Tool reads it as a reference axis only (decision 0008).
 * Or the batch: all pairs of a zip at once (VermEsnBatch) — one or the
 * other (`source`), with one choice of how the axes come in and one button.
 * Below, the export of the project's tracks into the same files.
 */
export default function VermEsnSection() {
  const { t, fill, num } = useI18n()
  const project = useProject()
  const tracks = useTracks()
  // The planes the project's tracks already lie in come first and the most
  // used one is preset — a survey usually belongs to the same frame. The track
  // is created in the plane the file is stated in, whichever that is.
  const projectCrs = projectCrsOptions(tracks)
  const otherCrs = FILE_CRS_OPTIONS.filter(o => !projectCrs.some(p => p.code === o.code))
  const [epsg, setEpsg] = useState(() => String(projectCrs[0]?.code ?? 5683))
  const [tra, setTra] = useState(null)              // { name, buffer, count, startStation, length }
  const [gra, setGra] = useState(null)              // { name, points, code }
  const [graHeightEpsg, setGraHeightEpsg] = useState('')   // chosen, never preset
  const [km, setKm] = useState(null)                // { name, buffer, count, from, to }
  const [refChoice, setRefChoice] = useState(null)  // km line name, '' for the track; null: the best fit
  const [errors, setErrors] = useState([])
  const [notes, setNotes] = useState([])
  const [done, setDone] = useState(null)
  // A reference axis is the civil layer's (decision 0008): the Civil-Tool reads the axis only so, the Layout-Tool
  // as a track ('track'), as a track and a reference axis ('both') or as a reference axis only ('reference').
  const [mode, setMode] = useState(EDITS_CIVIL ? 'reference' : 'track')
  const asReference = mode === 'reference'
  // One axis of its files ('single') or every axis of a zip ('zip').
  const [source, setSource] = useState('single')
  const zip = source === 'zip'

  const readTra = async (file) => {
    setDone(null); setNotes([])
    try {
      const buffer = await readFileBuffer(file)
      // Element count and junctions do not depend on the plane: checked here
      // already, so a broken file shows before the import.
      const { elements, errors: errs, startStation, length } = readAxis(buffer, epsg)
      setErrors(elements.length ? errs : [...errs, t('data_exchange_vermesn_tra_empty')])
      const ok = elements.length && !errs.length
      setTra(ok ? { name: file.name, buffer, count: elements.length, startStation, length } : null)
      setRefChoice(null)
    } catch (err) {
      console.error('Verm.ESN import error:', err)
      setTra(null)
      setErrors([t('data_exchange_vermesn_tra_empty')])
    }
  }

  const readGra = async (file) => {
    setDone(null); setNotes([])
    const buffer = await readFileBuffer(file)
    const points = parseGradient(buffer)
    if (points.length < 2) {
      setGra(null)
      setErrors([t('data_exchange_vermesn_gra_empty')])
      return
    }
    setErrors([])
    setRefChoice(null)
    setGra({ name: file.name, points, code: gradientHeightCode(buffer, file.name) })
  }

  const readKm = async (file) => {
    setDone(null); setNotes([])
    try {
      const buffer = await readFileBuffer(file)
      const { elements, errors: errs, startStation, length } = readAxis(buffer, epsg)
      const ok = elements.length && !errs.length
      setErrors(ok ? [] : [...errs, t('data_exchange_vermesn_km_empty')])
      setRefChoice(null)
      setKm(ok ? { name: file.name, buffer, count: elements.length, from: startStation, to: startStation + length } : null)
    } catch (err) {
      console.error('Verm.ESN import error:', err)
      setKm(null)
      setErrors([t('data_exchange_vermesn_km_empty')])
    }
  }

  // What the gradient can be stationed along, best first — only asked where
  // a kilometrage line is there to choose.
  const kmAxis = useMemo(() => (km ? { ...readAxis(km.buffer, epsg), name: km.name.replace(/\.tra$/i, ''), epsg: Number(epsg) } : null), [km, epsg])
  const references = useMemo(() => {
    if (!tra || !gra) return null
    return gradientReferences(readAxis(tra.buffer, epsg), gra.points, kmAxis ? [kmAxis] : [])
  }, [tra, gra, kmAxis, epsg])
  const reference = references
    ? (refChoice == null ? null : references.find(r => (r.ref ?? '') === refChoice)) ?? references[0]
    : null

  const axisEnd = tra ? tra.startStation + tra.length : 0
  const ready = !!project && !!tra && (!gra || !!graHeightEpsg)

  // The axis as a reference axis, whole, with the gradient as it is referenced.
  const referenceAxis = ({ elements, startStation }) => buildReferenceAxis({
    name: tra.name.replace(/\.tra$/i, ''),
    epsg: Number(epsg), elements, startStation,
    gradient: reference?.points ?? null, heightEpsg: gra ? Number(graHeightEpsg) : null,
    tra: tra.name, gra: gra?.name ?? null,
  })

  const importReference = async () => {
    const read = readAxis(tra.buffer, epsg)
    setErrors(read.errors)
    if (read.errors.length || !read.elements.length) return
    // Its elements fitted to hold together, or the project could not be kept with it (decision 0023).
    const fit = await fitReferenceElements([{ id: 'axis', name: tra.name, epsg: Number(epsg), elements: read.elements }])
    const axis = referenceAxis({ elements: fit.elements.get('axis') ?? read.elements, startStation: read.startStation })
    saveReferenceAxis(axis)
    const heights = axis.heights?.length >= 2
    setDone(fill(heights ? 'data_exchange_reference_done_heights' : 'data_exchange_reference_done', {
      name: axis.name, n: num(axis.elements.length, { digits: 0 }), l: num(tra.length, { digits: 1, unit: 'm' }),
    }))
    setNotes([...fit.notes, ...(gra && !heights ? [t('data_exchange_reference_no_heights')] : [])])
    setTra(null)
    setGra(null)
    setKm(null)
  }

  const importIt = async () => {
    if (!ready) return
    if (asReference) { await importReference(); return }
    const axis = readAxis(tra.buffer, epsg)
    const { elements, errors: errs } = axis
    setErrors(errs)
    if (errs.length || !elements.length) return
    const { heights, notes: hNotes } = reference ? referencedHeights(reference, axis) : { heights: null, notes: [] }
    const kmUsed = reference?.ref ? kmAxis : null
    // Fitted to hold together before it is kept (decision 0006).
    const fitted = await fitImportedTracks([{
      id: generateId(), name: tra.name.replace(/\.tra$/i, ''), epsg: Number(epsg), coordinates: rebuildCoords(elements), elements,
      ...(kmUsed ? { lineNumber: kmLineNumber(kmUsed.name) } : {}),
      ...(heights ? { heights, heightEpsg: Number(graHeightEpsg) } : {}),
    }])
    const lines = await fitImportedKmLines(kmUsed ? kmLineEntries([kmUsed]) : [])
    setNotes([...hNotes, ...fitted.notes, ...lines.notes])
    const { name: _name, ...track } = fitted.tracks[0]
    // As a track and a reference axis: both in one undo step — the axis of the track's fitted elements.
    const plainEls = (els) => els.map(({ geometry: _g, renderCoords: _r, ...el }) => el)
    const axes = mode === 'both' ? [referenceAxis({ elements: plainEls(fitted.tracks[0].elements), startStation: axis.startStation })] : []
    commitImport({ addTracks: [track], addKmLines: lines.lines, addReferenceAxes: axes })
    const counts = { name: tra.name, count: elements.length, heights: heights?.length ?? 0 }
    setDone([
      fill(heights ? 'data_exchange_vermesn_done_heights' : 'data_exchange_vermesn_done', counts),
      ...(axes.length ? [fill('data_exchange_vermesn_done_also_reference', { name: axes[0].name })] : []),
    ].join(' '))
    setTra(null)
    setGra(null)
    setKm(null)
  }

  // How the axes come in: one choice for one axis and a zip alike.
  const modeField = EDITS_CIVIL ? null : (
    <div className="form-field">
      <label>{t('data_exchange_vermesn_as')}{zip && <InfoTip text={t('data_exchange_vermesn_batch_as_hint')} />}</label>
      <select className="settings-select" value={mode} onChange={e => setMode(e.target.value)}>
        <option value="track">{t(zip ? 'data_exchange_vermesn_batch_as_tracks' : 'data_exchange_vermesn_as_track')}</option>
        <option value="both">{t(zip ? 'data_exchange_vermesn_batch_as_both' : 'data_exchange_vermesn_as_both')}</option>
        <option value="reference">{t(zip ? 'data_exchange_vermesn_batch_as_reference' : 'data_exchange_vermesn_as_reference')}</option>
      </select>
    </div>
  )

  const referenceLabel = ref => (ref ? fill('data_exchange_vermesn_reference_km', { name: ref }) : t('data_exchange_vermesn_reference_track'))
  const crsOption = o => <option key={o.code} value={o.code}>EPSG {o.code} – {o.label}</option>

  return (
    <ExchangeSection title={t('data_exchange_vermesn')}>
      <div className="form-field">
        <label>{t('data_exchange_vermesn_crs')}</label>
        <select className="settings-select" value={epsg} onChange={e => setEpsg(e.target.value)}>
          {projectCrs.length > 0 && (
            <optgroup label={t('data_exchange_crs_in_project')}>{projectCrs.map(crsOption)}</optgroup>
          )}
          <optgroup label={projectCrs.length > 0 ? t('data_exchange_crs_other') : t('data_exchange_crs_all')}>
            {otherCrs.map(crsOption)}
          </optgroup>
        </select>
      </div>
      <div className="form-field">
        <label>{t('data_exchange_vermesn_source')}{zip && <InfoTip text={t('data_exchange_vermesn_batch_desc')} />}</label>
        <select className="settings-select" value={source} onChange={e => { setSource(e.target.value); setErrors([]); setNotes([]); setDone(null) }}>
          <option value="single">{t('data_exchange_vermesn_source_single')}</option>
          <option value="zip">{t('data_exchange_vermesn_source_zip')}</option>
        </select>
      </div>
      {zip ? <VermEsnBatch epsg={epsg} mode={mode} modeField={modeField} /> : (
        <>
        <FileSlot label={t('data_exchange_vermesn_tra')} accept=".tra,.TRA" onFile={readTra}
          file={tra && { name: tra.name, detail: fill('data_exchange_vermesn_tra_loaded', { count: tra.count }) }}
          pickLabel={t('data_exchange_vermesn_tra_pick')} removeLabel={t('data_exchange_vermesn_tra_remove')}
          disabled={!project} onRemove={() => setTra(null)} />
        <FileSlot label={t('data_exchange_vermesn_gra')} accept=".gra,.GRA" onFile={readGra}
          file={gra && { name: gra.name, detail: fill('data_exchange_vermesn_gra_loaded', { count: gra.points.length }) }}
          pickLabel={t('data_exchange_vermesn_gra_pick')} removeLabel={t('data_exchange_vermesn_gra_remove')}
          disabled={!project} onRemove={() => setGra(null)} />
        <FileSlot label={t('data_exchange_vermesn_km')} accept=".tra,.TRA" onFile={readKm}
          file={km && { name: km.name, detail: fill('data_exchange_vermesn_km_loaded', {
            count: km.count, from: num(km.from, { digits: 3 }), to: num(km.to, { digits: 3 }),
          }) }}
          pickLabel={t('data_exchange_vermesn_km_pick')} removeLabel={t('data_exchange_vermesn_km_remove')}
          disabled={!project} onRemove={() => { setKm(null); setRefChoice(null) }} />
        {km && references && (
          <div className="form-field">
            <label>{t('data_exchange_vermesn_reference')}<InfoTip text={t('data_exchange_vermesn_reference_hint')} /></label>
            <select className="settings-select" value={reference?.ref ?? ''} onChange={e => setRefChoice(e.target.value)}>
              {references.map(r => <option key={r.ref ?? ''} value={r.ref ?? ''}>{referenceLabel(r.ref)}</option>)}
            </select>
            {references.length < 2 && <span className="msg-hint msg-small">{t('data_exchange_vermesn_km_misses')}</span>}
          </div>
        )}
        {gra && (
          <div className="form-field">
            <label>{t('data_exchange_vermesn_height')}</label>
            <select className="settings-select" value={graHeightEpsg} onChange={e => setGraHeightEpsg(e.target.value)}>
              <option value="">{t('pointcloud_choose')}</option>
              {HEIGHT_DATUMS.map(d => <option key={d.epsg} value={d.epsg}>{heightDatumLabel(d.epsg)}</option>)}
            </select>
            {gra.code && (
              <span className="msg-hint msg-small">{fill('data_exchange_vermesn_height_code', { code: gra.code })}</span>
            )}
          </div>
        )}
        {modeField}
        {mode !== 'track' && <p className="msg-hint msg-small">{t('data_exchange_reference_hint')}</p>}
        {mode !== 'track' && tra && (
          <p className="msg-hint msg-small">{fill('data_exchange_reference_axis', {
            from: num(tra.startStation, { digits: 2 }), to: num(axisEnd, { digits: 2 }), l: num(tra.length, { digits: 1, unit: 'm' }),
          })}</p>
        )}
        <button className="ui-btn ui-btn-primary ui-btn-block" disabled={!ready} onClick={importIt}>
          {t(asReference ? 'data_exchange_reference_import' : 'data_exchange_import')}
        </button>
        {done && <p className="msg-ok msg-small">{done}</p>}
        <MessageList items={errors} />
        <MessageList items={notes} kind="warn" />
        </>
      )}
      <ReferenceAxisList />
      <VermEsnExport />
    </ExchangeSection>
  )
}
