import { useCallback, useEffect, useState } from 'react'
import { closeWorkingCopy, commitDraft, currentWorkingCopy, discardDraft, hasDraft } from './workingCopies'
import { adoptUpdate, checkIn, draftChanges, localChanges, openVariant, prepareUpdate, revertToHead, serverHead } from './workingCopySync'
import { useProject } from '../core/hooks/useStore'
import { subscribe } from '../core/storage'
import { errorText } from './collab/errorText'
import { onProjectMeta } from './projectMeta'

// How often the open app asks whether the server has moved on [ms].
const SERVER_POLL = 2 * 60 * 1000
// How long the writes have to rest before the local changes are counted [ms].
const CHANGES_SETTLE = 400

/**
 * The open working copy against the server (AP 10.6, R2.5): which variant it
 * is, its own changes, whether the server has moved on, and checking in and
 * updating, and throwing the local changes away.
 *
 *   wc           { project, variant } — the server's project and variant, or null
 *   changes      the local changes committed, ready to check in (diff entries)
 *   draft        the changes in the page not committed yet (diff entries) —
 *                kept nowhere until they are committed
 *   base         the revision the working copy rests on; serverNewer when the head moved on
 *   syncDialog   { kind: 'checkin', errors } | { kind: 'merge', prepared, then } | { kind: 'discard' } | { kind: 'discardDraft' }
 *                | { kind: 'leave', resolve } | null
 *   busy, note   a sync running; a one-line word about the last one
 *
 *   replaced     counts the updates and discards that put another record in
 *                place of the working copy — whatever held onto the old one
 *                (the element table) has to let go
 */
export default function useWorkingCopy({ t }) {
  const project = useProject()
  const [wc, setWc] = useState(null)
  const [changes, setChanges] = useState([])
  const [draft, setDraft] = useState([])
  const [head, setHead] = useState(null)
  const [syncDialog, setSyncDialog] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const [replaced, setReplaced] = useState(0)
  // Every word of the store, a commit too (decision 0017: forms, imports and the panel's dialog commit in the
  // store itself) — the counts below follow it.
  const [stored, setStored] = useState(0)
  useEffect(() => subscribe(() => setStored(n => n + 1)), [])

  // The working copy's own changes, once the writes have come to rest: the
  // diff runs over the whole project, so a burst of writes (a drag, an
  // import) is counted once at its end rather than after every step (R1.6).
  useEffect(() => {
    if (!wc) { setChanges([]); setDraft([]); return undefined }
    const timer = setTimeout(() => {
      setChanges(localChanges())
      setDraft(hasDraft() ? draftChanges() : [])
    }, CHANGES_SETTLE)
    return () => clearTimeout(timer)
  }, [wc, project, stored])

  // A title or description saved in the project settings is the bar's at once.
  useEffect(() => onProjectMeta(p => setWc(w => (w && w.project.id === p.id ? { ...w, project: { ...w.project, ...p } } : w))), [])

  // Whether the server has moved on: on opening, every few minutes, and when
  // the tab comes back.
  useEffect(() => {
    if (!wc) return undefined
    let alive = true
    const check = () => serverHead(wc.variant.id)
      .then(h => { if (alive) setHead(h) })
      .catch(() => {})
    check()
    const timer = setInterval(check, SERVER_POLL)
    const onFocus = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onFocus)
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onFocus) }
  }, [wc])

  // Leaving the tab with changes not committed asks first (the store's
  // beforeunload); what is committed stays in the working copy, kept in the
  // browser, and the suite's start page says so at the variant.

  const open = useCallback(async (serverProject, variant) => {
    await openVariant(variant.id)
    setWc({ project: serverProject, variant })
    setHead(null)
    setNote(null)
  }, [])

  // Back to the start page: changes not committed are gone then, so it asks
  // first — in the tool's own dialog (kind 'leave', answered with `resolve`);
  // false where the user stays.
  const close = useCallback(async () => {
    if (hasDraft()) {
      const leave = await new Promise(resolve => setSyncDialog({ kind: 'leave', resolve }))
      setSyncDialog(null)
      if (!leave) return false
    }
    setSyncDialog(null)
    await closeWorkingCopy()
    setWc(null)
    return true
  }, [])

  // What was changed in the page goes into the working copy.
  const commit = async () => {
    setBusy(true)
    setNote(null)
    try {
      await commitDraft()
      setDraft([])
      setChanges(localChanges())
      setNote(t('wc_committed'))
    } catch (err) {
      // Why it could not be kept, where the store knows (commitProject): what to put right.
      setNote(err?.detail ? t('wc_commit_refused').replace('{detail}', err.detail) : t('collab_err_generic'))
    } finally {
      setBusy(false)
    }
  }

  // What was changed in the page since the last commit thrown away.
  const discardUncommitted = () => {
    discardDraft()
    setDraft([])
    setSyncDialog(null)
    setNote(t('wc_draft_discarded'))
  }

  const base = wc ? currentWorkingCopy()?.base ?? null : null
  const serverNewer = Boolean(head && base && head.id !== base.id)

  /**
   * Merge the server's head into the working copy and show the result; `then`
   * runs once the user took it over (checking in again, after a stale base).
   */
  const startUpdate = async (then = null) => {
    setBusy(true)
    setNote(null)
    try {
      const prepared = await prepareUpdate()
      if (!prepared) {
        setNote(t('wc_up_to_date'))
        if (then) await then()
        return
      }
      setSyncDialog({ kind: 'merge', prepared, then })
    } catch {
      setNote(t('collab_err_generic'))
    } finally {
      setBusy(false)
    }
  }

  const applyMerge = async (record) => {
    const { prepared, then } = syncDialog
    adoptUpdate(prepared, record)
    setHead(prepared.head)
    setSyncDialog(null)
    setReplaced(n => n + 1)
    if (then) await then()
  }

  // The local changes thrown away: the working copy is the server's head again.
  const discardChanges = async () => {
    setBusy(true)
    setNote(null)
    try {
      const revision = await revertToHead()
      setHead(revision)
      setSyncDialog(null)
      setReplaced(n => n + 1)
      setNote(t('wc_discarded'))
    } catch {
      setSyncDialog(null)
      setNote(t('collab_err_generic'))
    } finally {
      setBusy(false)
    }
  }

  const submitCheckIn = async (message) => {
    setBusy(true)
    try {
      const res = await checkIn(message)
      if (res.stale) {
        // Someone checked in first: merge their head in, then try again.
        setSyncDialog(null)
        setBusy(false)
        await startUpdate(() => submitCheckIn(message))
        return
      }
      setSyncDialog(null)
      setHead(res.revision)
      setChanges(localChanges())
      setNote(t('wc_checked_in'))
    } catch (err) {
      setSyncDialog({ kind: 'checkin', errors: err.body?.errors ?? [] })
      // A working copy the format refuses says where, so it can be found.
      if (!err.body?.errors) setNote([errorText(t, err.code), ...(err.details ?? []).slice(0, 3)].join(' '))
    } finally {
      setBusy(false)
    }
  }

  return {
    wc, changes, draft, base, head, serverNewer, syncDialog, busy, note, replaced,
    open, close, startUpdate, applyMerge, submitCheckIn, discardChanges, commit, discardUncommitted,
    askDiscardDraft: () => setSyncDialog({ kind: 'discardDraft' }),
    askCheckIn: () => setSyncDialog({ kind: 'checkin', errors: [] }),
    askDiscard: () => setSyncDialog({ kind: 'discard' }),
    cancelDialog: () => setSyncDialog(null),
    clearNote: () => setNote(null),
  }
}
