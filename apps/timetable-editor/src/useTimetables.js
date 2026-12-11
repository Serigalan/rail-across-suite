import { useCallback, useEffect, useRef, useState } from 'react'
import { newTimetable, withScenariosOfItsTrains } from '@rail-across/timetables'
import { timetableChanges, useProjectTimetables } from '@rail-across/timetables/kept'

/** No trains, one and the same list every time: the runs are made again only when the trains are others. */
const NO_TRAINS = []

/**
 * The timetables of a project and the one being edited (decision 0017): the
 * list — as committed in this browser, else as on the server —, the one
 * chosen, and its draft — what is changed and not committed yet, kept nowhere.
 * Committing keeps the draft in this browser; checking in sends every
 * committed timetable of the project to the server. Choosing another, or
 * leaving, with changes not committed asks first (`guard`). A check-in that
 * finds a timetable saved by someone else meanwhile keeps it committed, on
 * theirs, and says so (`conflict`); checking in again puts it over theirs.
 * `initial` the id of the timetable chosen first.
 */
export function useTimetables(projectId, initial = null) {
  const store = useProjectTimetables(projectId)
  const [selected, setSelected] = useState(initial)
  const [draft, setDraft] = useState(null)   // { id, name, data } — the timetable chosen, as edited
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [conflict, setConflict] = useState(null)   // a timetable as someone else saved it
  const [ask, setAsk] = useState(null)   // { then } — changes not committed, to leave?
  // Set once the user agreed to drop the changes: leaving the page right after
  // (back, start page) asks nothing more — the changes count as not committed
  // until the next render, and the browser would ask a second time.
  const dropped = useRef(false)

  const current = store.list.find(tt => tt.id === selected) ?? null
  const drafted = draft && current ? timetableChanges(current, draft) : 0

  const open = useCallback((tt) => {
    setSelected(tt?.id ?? null)
    setDraft(tt ? { id: tt.id, name: tt.name, data: structuredClone(tt.data) } : null)
  }, [])

  // The first one shown once the list is there.
  const shown = useRef(false)
  useEffect(() => {
    if (shown.current || store.loading) return
    shown.current = true
    open(store.list.find(tt => tt.id === initial) ?? store.list[0] ?? null)
  }, [store.loading, store.list, initial, open])

  // Leaving the page with changes not committed: the browser asks — unless the
  // editor's own question just had them dropped.
  useEffect(() => {
    if (!drafted) return undefined
    dropped.current = false
    const stay = (e) => { if (dropped.current) return; e.preventDefault(); e.returnValue = '' }
    addEventListener('beforeunload', stay)
    return () => removeEventListener('beforeunload', stay)
  }, [drafted])

  const act = async (work) => {
    setBusy(true)
    setError(null)
    try {
      return await work()
    } catch (err) {
      setError(err.code ?? 'generic')
      return null
    } finally {
      setBusy(false)
    }
  }
  const guard = (then) => (drafted ? setAsk({ then }) : then())
  /** The draft opened again on the timetable as it now is, where one is chosen. */
  const reopen = (list) => open(list?.find(tt => tt.id === selected) ?? list?.[0] ?? null)

  return {
    list: store.list, loading: store.loading, mayAdd: store.mayAdd, error: error ?? store.error, selected, current, draft, busy, conflict, ask,
    /** How many changes are not committed (the draft against the timetable as committed), how many committed and not checked in. */
    drafted, changes: store.changes,
    dirty: drafted > 0,
    mayEdit: Boolean(current?.mayEdit),
    trains: draft?.data.trains ?? NO_TRAINS,
    guard,
    confirm: () => { const then = ask?.then; dropped.current = true; setAsk(null); open(current); then?.() },
    dismiss: () => setAsk(null),
    select: (id) => guard(() => open(store.list.find(tt => tt.id === id) ?? null)),
    /** The trains changed: `fn(trains)` gives them as they are to be. */
    changeTrains: (fn) => setDraft(d => (d ? { ...d, data: withScenariosOfItsTrains({ ...d.data, trains: fn(d.data.trains) }) } : d)),
    rename: (name) => setDraft(d => (d ? { ...d, name } : d)),
    /** How conflicts of blocks are dealt with (occupancy.js): the timetable's `dispatch`. */
    changeDispatch: (dispatch) => setDraft(d => (d ? { ...d, data: { ...d.data, dispatch } } : d)),
    /** What is not committed thrown away: the draft as the timetable was committed. */
    dropDraft: () => open(current),
    /**
     * A change of the trains a button confirmed — a train copied, repeated in a Takt, deleted after asking —
     * committed with it (decision 0017). The editor offers them only with nothing open in the timetable.
     */
    async keepTrains(fn) {
      if (!draft || !current) return
      const next = { ...draft, data: withScenariosOfItsTrains({ ...draft.data, trains: fn(draft.data.trains) }) }
      setDraft(next)
      await act(() => store.commit({ id: next.id, name: next.name.trim() || current.name, data: next.data }))
    },
    /** The draft kept in this browser. */
    async commit() {
      if (!draft || !current) return
      await act(() => store.commit({ id: draft.id, name: draft.name.trim() || current.name, data: draft.data }))
    },
    /** Everything committed thrown away: the timetables as the server holds them. */
    async discardCommitted() {
      await act(async () => {
        await store.discard()
        setConflict(null)
        reopen(await store.reload())
      })
    },
    /** What the server holds now, with what is committed over it. */
    async update() {
      await act(async () => reopen(await store.reload()))
    },
    /** Every committed timetable to the server: true where all went. */
    async checkIn() {
      return act(async () => {
        const { conflicts, failed, list } = await store.checkIn()
        // the draft opened on what the server now holds: it gives the trains back as it keeps them
        if (list) reopen(list)
        setConflict(conflicts[0] ?? null)
        if (failed.length) throw Object.assign(new Error(failed[0].code), { code: failed[0].code })
        return !conflicts.length
      })
    },
    async create(name) {
      return act(async () => {
        const tt = await store.create(name, newTimetable())
        open(tt)
        return tt
      })
    },
    async remove() {
      if (!current) return null
      return act(async () => {
        await store.remove(current.id)
        open(store.list.filter(x => x.id !== current.id)[0] ?? null)
        return true
      })
    },
  }
}
