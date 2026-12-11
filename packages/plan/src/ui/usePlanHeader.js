import { useEffect, useRef, useState } from 'react'
import { normalizeHeader } from '../model'

/** Pause in typing after which the title block is saved to the project [ms]. */
const HEADER_SAVE_DELAY = 500

/**
 * The title block's fields, kept in the project (`record.planHeader`): one per
 * project, the same in every tool. `stored` is the header as the project has
 * it; `save(header)` keeps it there — false when it could not, and
 * `onSaveFailed` hears of it. Typing saves once the typing pauses rather than
 * writing the whole project on every key, and whatever is pending is saved
 * when the dialog closes.
 */
export default function usePlanHeader(stored, save, onSaveFailed) {
  const [header, setHeader] = useState(() => normalizeHeader(stored))
  const pendingRef = useRef(null)
  const timerRef = useRef(null)
  const saveRef = useRef(save)
  const failedRef = useRef(onSaveFailed)
  useEffect(() => { saveRef.current = save; failedRef.current = onSaveFailed })

  const flush = () => {
    clearTimeout(timerRef.current)
    timerRef.current = null
    if (!pendingRef.current) return
    const ok = saveRef.current?.(pendingRef.current)
    pendingRef.current = null
    if (ok === false) failedRef.current?.()
  }
  const flushRef = useRef(flush)
  useEffect(() => { flushRef.current = flush })
  useEffect(() => () => flushRef.current(), [])

  const change = (next) => {
    setHeader(next)
    pendingRef.current = next
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => flushRef.current(), HEADER_SAVE_DELAY)
  }
  return [header, change]
}
