import { useRef, useState } from 'react'
import { parseMdbPayload, listMdbLines, ALL_LINES, isGndAscii, readGndAscii } from '../../core/utils/exchange'
import { convertMdbOnServer, ServiceError } from '../dataServices'
import { useI18n } from '../../core/locales/i18nContext'

/** What an Access file is called; anything else is looked at as text first. */
const ACCESS = /\.(mdb|accdb)$/i

/**
 * A file of the DB ASCII interface as the Satzarten the import consumes. The
 * browser cannot read an Access file, so it goes to the server, is converted
 * there and deleted again (ROADMAP decision 11). The interface's own text file
 * (GND ASCII, Windows code page) is read here, needing no server
 * (gndAscii.js). `asciiOnly`: the text file only — anything else is refused,
 * never sent. Returns `{ payload, ascii, skipped }`.
 */
async function readPayload(file, signal, asciiOnly) {
  if (asciiOnly || !ACCESS.test(file.name)) {
    const text = new TextDecoder('windows-1252').decode(await file.arrayBuffer())
    if (isGndAscii(text)) {
      const { skipped, ...payload } = readGndAscii(text)
      return { payload, ascii: true, skipped }
    }
    // Not the interface's text, and not binary either: an Access file it is not.
    if (asciiOnly || !text.slice(0, 4000).includes('\u0000')) throw new ServiceError('not_gnd_ascii')
  }
  return { payload: await convertMdbOnServer(file, { signal }), ascii: false }
}

/**
 * A file of the DB ASCII interface — an MDB or its ASCII text file — read for
 * an import: the Satzarten, kept out of state, with the line numbers in them
 * and a count of what the file holds. `asciiOnly`: the text file only, read
 * in the browser (the local version has no server to convert an Access file).
 */
export default function useMdbFile({ asciiOnly = false } = {}) {
  const { t, fill } = useI18n()
  const payloadRef = useRef(null)
  const abortRef = useRef(null)   // the run under way, to stop it (R10.12)
  const [name, setName] = useState('')
  const [strecken, setStrecken] = useState([])
  const [strecke, setStrecke] = useState('')
  const [counts, setCounts] = useState(null)
  const [errors, setErrors] = useState([])
  const [busy, setBusy] = useState(false)
  const [ascii, setAscii] = useState(false)

  const read = async (file) => {
    setErrors([]); setBusy(true); setStrecken([]); setCounts(null)
    setName(file.name)
    setAscii(asciiOnly || !ACCESS.test(file.name))
    try {
      abortRef.current = new AbortController()
      const read = await readPayload(file, abortRef.current.signal, asciiOnly)
      const payload = parseMdbPayload(read.payload)
      payloadRef.current = payload
      setAscii(read.ascii)
      setCounts(payload.elements.length ? {
        elements: payload.elements.length, tracks: payload.tracks.length, nodes: payload.nodes.length,
        km: payload.km.length, version: payload.version ?? '?',
        points: payload.points.length, gradients: payload.gradients.length, cants: payload.cants.length,
      } : null)
      const list = listMdbLines(payload)
      setStrecken(list)
      setStrecke(ALL_LINES)
      // What a text file holds beyond what is read, and a header of another version.
      const said = []
      if (read.ascii && payload.version != null && payload.version !== 6) said.push(fill('data_exchange_gnd_version', { version: payload.version }))
      const skipped = Object.entries(read.skipped ?? {})
      if (skipped.length) said.push(fill('data_exchange_gnd_skipped', { list: skipped.map(([sa, n]) => `Satzart ${sa.trim() || '?'} (${n})`).join(', ') }))
      if (!list.length) said.push(t('data_exchange_mdb_err_empty'))
      setErrors(said)
    } catch (err) {
      payloadRef.current = null
      if (err?.name === 'AbortError') { setErrors([t('run_aborted')]); return }
      const code = err instanceof ServiceError ? err.code : 'internal'
      setErrors([t(`data_exchange_mdb_err_${code}`) ?? code, ...(err?.detail ? [err.detail] : [])])
    } finally {
      setBusy(false)
    }
  }

  /** A new run that can be stopped: its signal. */
  const startRun = () => { abortRef.current = new AbortController(); return abortRef.current.signal }
  const stop = () => abortRef.current?.abort()

  return { payloadRef, startRun, stop, name, ascii, strecken, strecke, setStrecke, counts, errors, setErrors, busy, setBusy, read }
}
