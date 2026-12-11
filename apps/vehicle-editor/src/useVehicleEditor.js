import { useState } from 'react'
import { useUnloadGuard } from '@rail-across/ui'
import { newVehicle, problemsOf } from '@rail-across/vehicles'

/**
 * The vehicle chosen in the catalogue and the one being edited (decision
 * 0017): a vehicle of the suite's changed, or a new one — empty, copied,
 * imported — lives in the page as a draft until it is committed; committing
 * keeps it in this browser, checking in sends every committed vehicle to the
 * server. Choosing another, or leaving, with changes not committed asks
 * first. A check-in that finds a vehicle saved by someone else meanwhile
 * keeps it committed, on theirs, and says so; checking in again puts it over
 * theirs. `initial` the key of the vehicle chosen first.
 */
export function useVehicleEditor(catalogue, initial = null) {
  const [selected, setSelected] = useState(initial)
  const [draft, setDraft] = useState(null)   // { vehicle, entry (null for a new one), notes }
  const [ask, setAsk] = useState(null)   // { kind: 'discard', then } | { kind: 'delete' } | { kind: 'discardCommitted' }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [showProblems, setShowProblems] = useState(false)

  const entry = catalogue.entries.find(e => e.key === selected) ?? null
  const dirty = Boolean(draft && (!draft.entry || JSON.stringify(draft.vehicle) !== JSON.stringify(draft.entry.vehicle)))
  const problems = draft ? problemsOf(draft.vehicle) : []

  // Closing the tab with changes not committed: the browser asks (leaving by the rail asks in the editor's dialog).
  useUnloadGuard(dirty)

  const guard = (then) => (dirty ? setAsk({ kind: 'discard', then }) : then())
  const open = (next) => { setDraft(next); setError(null); setShowProblems(false) }
  const act = async (work) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
    } catch (err) {
      setError(err.code ?? 'generic')
    } finally {
      setBusy(false)
    }
  }

  return {
    selected, entry, draft, dirty, ask, busy, error, notice, problems: showProblems ? problems : [],
    /** How many changes are not committed (the vehicle edited), how many committed and not checked in. */
    drafted: dirty ? 1 : 0,
    changes: catalogue.changes,
    /** Changes not committed, the way to leave them asked about first. */
    guard,
    select: (key) => guard(() => { open(null); setSelected(key) }),
    edit: () => { if (entry?.mayEdit) open({ vehicle: structuredClone(entry.vehicle), entry, notes: [] }) },
    create: (vehicle = newVehicle(), notes = []) => guard(() => { open({ vehicle, entry: null, notes }); setSelected(null) }),
    copy: (name) => guard(() => { if (entry) open({ vehicle: { ...structuredClone(entry.vehicle), name }, entry: null, notes: entry.notes }) }),
    change: (vehicle) => setDraft(d => ({ ...d, vehicle })),
    cancel: () => guard(() => open(null)),
    /** Verwerfen at the panel's foot: the vehicle edited as it was committed, editing ended. */
    dropDraft: () => open(null),
    confirm: () => { const then = ask?.then; setAsk(null); if (ask?.kind === 'discard') { setDraft(null); then?.() } },
    dismiss: () => setAsk(null),
    askDelete: () => setAsk({ kind: 'delete' }),
    /** Verwerfen: what is not committed asked about and thrown away, else everything committed. */
    askDiscard: () => setAsk(dirty ? { kind: 'discard', then: null } : { kind: 'discardCommitted' }),
    /** The vehicle edited kept in this browser; one with gaps is not, its fields marked. */
    async commit() {
      if (!draft) return
      if (problems.length) { setShowProblems(true); return }
      await act(async () => {
        const kept = await catalogue.commit(draft.entry, draft.vehicle)
        setSelected(kept.key)
        open(null)
      })
    },
    /** Everything committed thrown away: the vehicles as the server holds them. */
    async discardCommitted() {
      await act(async () => {
        await catalogue.discard()
        setAsk(null)
        if (entry?.isNew) setSelected(null)
      })
    },
    /** The server's vehicles anew, with what is committed over them. */
    update: () => act(() => catalogue.reload()),
    /** Every committed vehicle to the server. */
    async checkIn() {
      await act(async () => {
        const { conflicts, failed, keys } = await catalogue.checkIn()
        if (keys.has(selected)) setSelected(keys.get(selected))
        if (conflicts.length) throw Object.assign(new Error('stale_version'), { code: 'stale_version' })
        if (failed.length) throw Object.assign(new Error(failed[0].code), { code: failed[0].code })
        setNotice('checked_in')
      })
    },
    async remove() {
      if (!entry?.mayEdit) return
      setBusy(true)
      setError(null)
      try {
        await catalogue.remove(entry)
        setAsk(null)
        open(null)
        setSelected(null)
      } catch (err) {
        setAsk(null)
        setError(err.code ?? 'generic')
      } finally {
        setBusy(false)
      }
    },
  }
}
