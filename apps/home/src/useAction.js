import { useState } from 'react'
import { useTexts } from './i18n'

/** What the server's error `code` means, in words: its own text where there is one, the generic one otherwise. */
export function errorText(t, code) {
  const key = `err_${code}`
  const text = t(key)
  return text === key ? t('err_generic') : text
}

/** How many plans that do not hold together a refusal names; the rest it counts. */
const APART_NAMED = 5

/**
 * Why chosen files cannot be imported, in words: for a file whose plans do not
 * hold together (apartPlans) which they are and where, else as errorText.
 */
export function importErrorText({ t, fill, language }, err) {
  if (!err?.apart?.length) return errorText(t, err?.code)
  const mm = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const named = err.apart.slice(0, APART_NAMED).map(a => {
    const what = a.name ?? fill(`import_apart_${a.collection}`, { n: (a.index ?? 0) + 1 })
    return a.mm == null
      ? fill('import_apart_kink', { what, n: a.element + 1 })
      : fill('import_apart_gap', { what, n: a.element + 1, mm: mm.format(a.mm) })
  })
  const more = err.apart.length - named.length
  const list = [...named, ...(more > 0 ? [fill('import_apart_more', { n: more })] : [])].join('; ')
  return fill('err_import_apart', { list })
}

/** Run an async action with busy and error state, for a dialog. */
export function useAction() {
  const { t } = useTexts()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const run = async (fn) => {
    setBusy(true)
    setError(null)
    try { await fn() } catch (err) { setError(errorText(t, err.code)); setBusy(false) }
  }
  return { busy, error, run }
}
