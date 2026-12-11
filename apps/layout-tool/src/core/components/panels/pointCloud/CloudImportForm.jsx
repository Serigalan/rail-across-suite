import { useRef, useState } from 'react'
import { crsLabel } from '@rail-across/core/geometry'
import { HEIGHT_DATUMS, heightDatumLabel } from '@rail-across/core/track'
import {
  readFileHeader, readFileResolution, probeExtent, previewPoints, formatName, pointsAsText, PREVIEW_POINTS, CLOUD_CRS,
  count, crsHint, duration, lengthText, localCloudBytes, localSpace, mb, sizeText, thinDelivery, thinPlan, thinnedName,
} from '../../../utils/pointCloud'
import { downloadText } from '../../../utils/common'
import { useI18n } from '../../../locales/i18nContext'
import { useTracks } from '../../../hooks/useStore'
import FilePickButton from '../../form/FilePickButton'
import ReadOnlyField from '../../form/ReadOnlyField'
import CommitBar from '../../form/CommitBar'
import AdvancedInfo from '../../form/AdvancedInfo'
import Modal from '../../Modal'
import InfoTip from '../../form/InfoTip'

/** The export file's resolution offered first: one point per 5 mm voxel. */
const DEFAULT_VOXEL = '0.005'
/** The resolutions offered when the file cannot be read for them (resolution.rs's EXPORT_VOXELS). */
const VOXELS = [null, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05]
/** A voxel as the select keeps it: 'all' for every point. */
const voxelKey = (v) => (v == null ? 'all' : String(v))

/**
 * How fine the delivery is, from its first points: the grid its coordinates
 * are stored on, the spacing of its points, the share on the same spot.
 */
function ResolutionLine({ resolution }) {
  const { t, fill } = useI18n()
  if (!resolution) return null
  if (resolution.busy) return <span className="pointcloud-meta">{t('pointcloud_resolution_reading')}</span>
  if (resolution.failed) return <span className="pointcloud-meta">{t('pointcloud_resolution_failed')}</span>
  const grid = resolution.grid ? fill('pointcloud_grid', { step: lengthText(resolution.grid) }) : t('pointcloud_grid_float')
  const parts = [grid]
  if (resolution.spacing != null) parts.push(fill('pointcloud_spacing', { spacing: lengthText(resolution.spacing) }))
  if (resolution.duplicates >= 0.01) parts.push(fill('pointcloud_duplicates', { share: Math.round(resolution.duplicates * 100) }))
  return (
    <span className="pointcloud-meta">
      {`${parts.join(' · ')} `}
      <InfoTip text={fill('pointcloud_resolution_hint', { n: count(resolution.sample) })} />
    </span>
  )
}

/** How big the export file will about be with the settings chosen, as LAZ or as Draco. */
function EstimateLine({ resolution, voxel, compressed }) {
  const { t, fill } = useI18n()
  const e = resolution?.estimates?.find(x => voxelKey(x.voxel) === voxel)
  if (!e) return null
  const [main, other] = compressed ? [e.draco, e.laz] : [e.laz, e.draco]
  return (
    <span className="pointcloud-meta">
      {fill(compressed ? 'pointcloud_estimate_draco' : 'pointcloud_estimate_laz', {
        points: count(e.points), share: Math.round(e.share * 100), size: sizeText(main), other: sizeText(other),
      })}
      {' '}<InfoTip text={t('pointcloud_estimate_hint')} />
    </span>
  )
}

/**
 * Thinning before the upload: the box (suggested when it sends half the file
 * or less), how much less goes over the wire, and which levels the server can
 * still make as fine as their voxel from the points thinned.
 */
function ThinBlock({ plan, thin, setThin, voxel, fileSize, disabled }) {
  const { t, fill } = useI18n()
  if (!plan.possible) return null
  const size = voxel == null ? null : lengthText(voxel)
  const levels = plan.levels.map(l => {
    if (l.level === 0) return size ? fill('pointcloud_thin_level_original', { size }) : t('pointcloud_thin_level_original_all')
    const own = lengthText(l.voxel)
    return l.full ? own : fill('pointcloud_thin_level_sparse', { own, size })
  })
  return (
    <>
      <label className="transition-curve-row">
        <input type="checkbox" checked={thin} disabled={disabled} onChange={e => setThin(e.target.checked)} />
        <span>{t('pointcloud_thin')}</span>
        <InfoTip text={<><p>{t('pointcloud_thin_hint')}</p><p>{t('pointcloud_thin_hint_levels')}</p></>} />
      </label>
      {plan.send != null && (
        <span className="pointcloud-meta">
          {thin
            ? fill('pointcloud_thin_saving', { size: sizeText(plan.send), file: sizeText(fileSize), share: Math.round(plan.saving * 100) })
            : fill('pointcloud_thin_would_save', { size: sizeText(plan.send), share: Math.round(plan.saving * 100) })}
        </span>
      )}
      {thin && <span className="pointcloud-meta">{fill('pointcloud_thin_levels', { levels: levels.join(' · ') })}</span>}
      {thin && plan.runsCoarse && <p className="form-error">{fill('pointcloud_thin_runs_coarse', { size })}</p>}
    </>
  )
}

/** A file's name without its point cloud extension. */
const baseName = (name) => name.replace(/\.(laz|las|e57)$/i, '')

/** The first points of the file as text, to read the coordinates before choosing their system. */
function PointsTextModal({ preview, onClose }) {
  const { t, fill } = useI18n()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(preview.text); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <Modal className="pointcloud-text-modal" title={fill('pointcloud_text_title', { n: PREVIEW_POINTS })} onClose={onClose}
      actions={<>
        <button type="button" className="ui-btn" onClick={copy}>
          {copied ? t('pointcloud_text_copied') : t('pointcloud_text_copy')}
        </button>
        <button type="button" className="ui-btn"
          onClick={() => downloadText(preview.text, `${baseName(preview.name)}_${PREVIEW_POINTS}.txt`)}>
          {t('pointcloud_text_save')}
        </button>
        <button type="button" className="ui-btn ui-btn-primary" onClick={onClose}>{t('pointcloud_text_close')}</button>
      </>}>
      <pre className="pointcloud-text">{preview.text}</pre>
    </Modal>
  )
}

/**
 * What loading onto a server asks for besides the datums: the raw file kept,
 * how fine the delivery is, the export file's resolution and encoding, and
 * thinning before it is sent.
 */
function ServerBlock({ keepRaw, setKeepRaw, thin, thinning, resolution, voxel, setVoxel, compressed, setCompressed, plan, setThinChoice, exportVoxel, fileSize }) {
  const { t, fill } = useI18n()
  return (
    <>
        <label className="transition-curve-row">
          <input type="checkbox" checked={keepRaw && !thin} disabled={thin || !!thinning} onChange={e => setKeepRaw(e.target.checked)} />
          <span>{t('pointcloud_keep_raw')}</span>
          <InfoTip text={<><p>{t('pointcloud_upload_levels')}</p><p>{t('pointcloud_keep_raw_hint')}</p></>} />
        </label>
        <ResolutionLine resolution={resolution} />
        <div className="form-field">
          <label>{t('pointcloud_export_resolution')}<InfoTip text={t('pointcloud_export_resolution_hint')} /></label>
          <select value={voxel} disabled={!!thinning} onChange={e => setVoxel(e.target.value)}>
            {(resolution?.estimates?.map(e => e.voxel) ?? VOXELS).map(v => (
              <option key={voxelKey(v)} value={voxelKey(v)}>
                {v == null ? t('pointcloud_export_all') : fill('pointcloud_export_voxel', { size: lengthText(v) })}
              </option>
            ))}
          </select>
        </div>
        <label className="transition-curve-row">
          <input type="checkbox" checked={compressed} disabled={!!thinning} onChange={e => setCompressed(e.target.checked)} />
          <span>{t('pointcloud_compressed')}</span>
          <InfoTip text={t('pointcloud_compressed_hint')} />
        </label>
        <EstimateLine resolution={resolution} voxel={voxel} compressed={compressed} />
        <ThinBlock plan={plan} thin={thin} setThin={setThinChoice} voxel={exportVoxel} fileSize={fileSize} disabled={!!thinning} />
    </>
  )
}

/** Points the page prepares a second, with the original and without (measured 0.31 and 0.57 million). */
const LOCAL_RATE = { original: 300000, voxels: 550000 }

/**
 * What preparing in the browser's local version takes (decision 0030): the
 * original kept or not, the space it will about take against what the browser
 * still has, how long, and whether the file has more points than the page
 * prepares.
 */
function LocalBlock({ local, header, original, setOriginal, space }) {
  const { t, fill } = useI18n()
  const points = header.pointCount
  if (points > local.points) {
    return <p className="form-error">{fill('pointcloud_local_limit', { points: count(points), limit: count(local.points) })}</p>
  }
  const bytes = localCloudBytes(points, original)
  const seconds = points / (original ? LOCAL_RATE.original : LOCAL_RATE.voxels)
  return (
    <>
      <label className="transition-curve-row">
        <input type="checkbox" checked={original} onChange={e => setOriginal(e.target.checked)} />
        <span>{t('pointcloud_local_original')}</span>
        <InfoTip text={t('pointcloud_local_original_hint')} />
      </label>
      <span className="pointcloud-meta">{fill('pointcloud_local_estimate', { size: sizeText(bytes), time: duration(seconds) })}</span>
      {space != null && bytes > space && <p className="form-error">{fill('pointcloud_local_space', { free: sizeText(space) })}</p>}
    </>
  )
}

/** Whether the browser's local version cannot prepare the file. */
const localBlocked = (local, header, original, space) =>
  header.pointCount > local.points || (space != null && localCloudBytes(header.pointCount, original) > space)

/**
 * A LAS, LAZ or E57 file, loaded onto the project server (AP 13.2) — on the
 * server, or in the desktop app the server in its own process; the server
 * makes every level of it in the file's plane. It asks for the horizontal and
 * the vertical datum of the file before anything is sent — both required,
 * neither preselected (Entscheidung 118), "local / unknown" allowed (decision
 * 214) — and checks the box the file states for itself against the tracks, so
 * a wrong choice shows before an hour of preparing. `onLoad` gets what loading
 * needs and runs it (useCloudServer's upload); `onMessage` reports what went
 * wrong reading the file.
 *
 * In the browser's local version (`local`: `{ points }`, the most a delivery may
 * have) the page prepares the file itself (decision 0030): nothing is sent, so
 * no raw file, export file or thinning is asked for — only whether the
 * original level is kept, with the space and time it takes.
 */
export default function CloudImportForm({ onMessage, onLoad, local = null }) {
  const { t, fill } = useI18n()
  const tracks = useTracks()
  const [pick, setPick] = useState(null)        // { file, header } once a file is chosen
  const [crs, setCrs] = useState('')
  const [heightEpsg, setHeightEpsg] = useState('')
  const [keepRaw, setKeepRaw] = useState(false)
  const [compressed, setCompressed] = useState(false)
  const [voxel, setVoxel] = useState(DEFAULT_VOXEL)
  const [resolution, setResolution] = useState(null) // { busy } while reading, { failed }, or what resolution.rs says
  const chosen = useRef(null)                       // the file whose resolution is being read
  const [preview, setPreview] = useState(null)  // { busy } while reading, then { text, name }
  const [thinChoice, setThinChoice] = useState(null) // null: as suggested; true or false once ticked
  const [thinning, setThinning] = useState(null)     // { share, abort } while the file is thinned
  const [original, setOriginal] = useState(false)    // local version: the original level kept too
  const [space, setSpace] = useState(null)           // local version: free bytes the browser says it has

  const choose = async (file) => {
    onMessage(null)
    try {
      setPick({ file, header: await readFileHeader(file) })
      setCrs('')
      setHeightEpsg('')
      setKeepRaw(false)
      setCompressed(false)
      setVoxel(DEFAULT_VOXEL)
      setThinChoice(null)
      setOriginal(false)
      if (local) {
        localSpace().then(setSpace)
        return
      }
      // How fine it is and how big its export file would be, read beside (a few seconds for a big LAZ).
      chosen.current = file
      setResolution({ busy: true })
      readFileResolution(file).then(
        r => { if (chosen.current === file) setResolution(r) },
        () => { if (chosen.current === file) setResolution({ failed: true }) },
      )
    } catch (err) {
      setPick(null)
      onMessage({ kind: 'error', text: `${t('pointcloud_not_las')} (${err.message})` })
    }
  }

  const showPreview = async () => {
    setPreview({ busy: true })
    try {
      const { header, points } = await previewPoints(pick.file, PREVIEW_POINTS)
      const labels = {
        format: t('pointcloud_text_format'), points: t('pointcloud_text_points'),
        scale: t('pointcloud_text_scale'), offset: t('pointcloud_text_offset'),
        first: t('pointcloud_text_first'), intensity: t('pointcloud_text_intensity'),
        scans: t('pointcloud_text_scans'), crs: t('pointcloud_text_crs'),
      }
      setPreview({ name: pick.file.name, text: pointsAsText(header, points, { name: pick.file.name, labels }) })
    } catch (err) {
      setPreview(null)
      onMessage({ kind: 'error', text: `${t('pointcloud_text_failed')}: ${err.message}` })
    }
  }

  const localCrs = crs === 'local'

  const exportVoxel = voxel === 'all' ? null : Number(voxel)
  const plan = thinPlan({ header: pick?.header, fileSize: pick?.file.size ?? 0, resolution: resolution?.estimates ? resolution : null, voxel: exportVoxel })
  const thin = plan.possible && (thinChoice ?? plan.suggested)

  const begin = async () => {
    if (!pick || !crs || !heightEpsg || thinning) return
    const { file, header } = pick
    if (local) {
      if (localBlocked(local, header, original, space)) return
      setPick(null)
      onLoad({ file, header, name: baseName(file.name), crs: localCrs ? null : Number(crs), heightEpsg: Number(heightEpsg), original })
      return
    }
    const load = { name: baseName(file.name), crs: localCrs ? null : Number(crs), heightEpsg: Number(heightEpsg), keepRaw, compressed, exportVoxel }
    if (!thin) {
      setPick(null)
      onLoad({ file, header, ...load })
      return
    }
    // Thinned here first, in a worker; only the export file goes to the server.
    const ctl = new AbortController()
    setThinning({ share: 0, abort: () => ctl.abort() })
    try {
      const thinned = await thinDelivery(file, exportVoxel, {
        signal: ctl.signal, onProgress: ({ share }) => setThinning(s => s && { ...s, share }),
      })
      setPick(null)
      onLoad({
        file: new File([thinned.blob], thinnedName(file.name), { lastModified: file.lastModified }),
        header: { ...header, pointCount: thinned.points }, ...load, keepRaw: false, thinned: true,
      })
    } catch (err) {
      if (err?.name !== 'AbortError') onMessage({ kind: 'error', text: `${t('pointcloud_thin_failed')}: ${err.message}` })
    } finally {
      setThinning(null)
    }
  }

  if (!pick) {
    return (
      <div className="pointcloud-actions">
        <FilePickButton accept=".laz,.las,.e57" onFile={choose} className="ui-btn ui-btn-primary" title={t(local ? 'pointcloud_local_upload_hint' : 'pointcloud_upload_hint')}>
          {t('pointcloud_upload')}
        </FilePickButton>
      </div>
    )
  }

  const probe = crs && !localCrs ? probeExtent(pick.header, Number(crs), tracks) : null
  return (
    <div className="pointcloud-import">
      <AdvancedInfo>
        <ReadOnlyField label={t('pointcloud_file')} value={`${pick.file.name} · ${mb(pick.file.size)}`} />
      </AdvancedInfo>
      <span className="pointcloud-meta">
        {`${formatName(pick.header)} · `
          + (pick.header.format === 'e57' ? `${fill('pointcloud_scans', { n: count(pick.header.scans.length) })} · ` : '')
          + `${fill('pointcloud_points', { n: count(pick.header.pointCount) })}`
          + (pick.header.rgb ? ` · ${t('pointcloud_rgb')}` : '')}
      </span>
      {pick.header.coordinateMetadata && (
        <span className="pointcloud-meta">{fill('pointcloud_file_crs', { crs: crsHint(pick.header.coordinateMetadata) })}</span>
      )}
      <button className="ui-btn pointcloud-text-btn" disabled={preview?.busy} onClick={showPreview}>
        {preview?.busy ? t('pointcloud_text_reading') : fill('pointcloud_text_show', { n: PREVIEW_POINTS })}
      </button>
      <div className="form-field">
        <label>{t('pointcloud_crs')}{localCrs && <InfoTip text={t('pointcloud_crs_local_hint')} />}</label>
        <select value={crs} onChange={e => setCrs(e.target.value)}>
          <option value="">{t('pointcloud_choose')}</option>
          {CLOUD_CRS.map(code => <option key={code} value={code}>{crsLabel(code)}</option>)}
          <option value="local">{t('pointcloud_crs_local')}</option>
        </select>
      </div>
      <div className="form-field">
        <label>{t('pointcloud_height')}</label>
        <select value={heightEpsg} onChange={e => setHeightEpsg(e.target.value)}>
          <option value="">{t('pointcloud_choose')}</option>
          {HEIGHT_DATUMS.map(d => <option key={d.epsg} value={d.epsg}>{heightDatumLabel(d.epsg)}</option>)}
        </select>
      </div>
      {local
        ? <LocalBlock local={local} header={pick.header} original={original} setOriginal={setOriginal} space={space} />
        : (
          <ServerBlock keepRaw={keepRaw} setKeepRaw={setKeepRaw} thin={thin} thinning={thinning} resolution={resolution}
            voxel={voxel} setVoxel={setVoxel} compressed={compressed} setCompressed={setCompressed} plan={plan}
            setThinChoice={setThinChoice} exportVoxel={exportVoxel} fileSize={pick.file.size} />
        )}
      {probe?.ok === true && <p className="selecting-hint">{t('pointcloud_probe_ok')}</p>}
      {probe?.ok === false && <p className="form-error">{t('pointcloud_probe_off')}</p>}
      {probe && probe.ok === null && <p className="selecting-hint">{t('pointcloud_probe_no_tracks')}</p>}
      {thinning
        ? (
          <div className="pointcloud-thinning">
            <progress max={1} value={thinning.share} />
            <span className="pointcloud-meta">{fill('pointcloud_thin_busy', { share: Math.round(thinning.share * 100) })}</span>
            <button type="button" className="ui-btn" onClick={thinning.abort}>{t('pointcloud_thin_cancel')}</button>
          </div>
        )
        : (
          <CommitBar plain onCommit={begin} onCancel={() => setPick(null)}
            disabled={!crs || !heightEpsg || (local && localBlocked(local, pick.header, original, space))}
            commitLabel={t(local ? 'pointcloud_local_start' : thin ? 'pointcloud_thin_start' : 'pointcloud_upload_start')} className="" />
        )}
      {preview?.text && <PointsTextModal preview={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}
