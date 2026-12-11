import { useCallback, useEffect, useState } from 'react'
import { keep, keptOf, unkeep } from '@rail-across/working-copy/kept'
import { timetableApi } from './api.js'

/**
 * A project's timetables as the suite's tools work on them (decision 0017):
 * what the server holds, with what is committed in this browser and not
 * checked in yet laid over it. A change to a timetable lives in the page
 * first; committing keeps it here — the Fahrplan-Editor, the Baubetriebs-Sim
 * and the Kapazitäts-Sim all read it then —, checking in sends what is
 * committed to the server. Making a timetable and deleting one are the
 * server's at once, as a variant's are on the start page.
 */

const KIND = 'timetable'

const byName = (a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })

/** The server's timetables with the committed ones laid over them, each marked `kept`. */
export function withKept(server, kept) {
  const byId = new Map(kept.map(e => [e.id, e]))
  return server.map(tt => {
    const e = byId.get(tt.id)
    return e ? { ...tt, name: e.value.name, data: e.value.data, kept: true } : tt
  }).sort(byName)
}

/**
 * A value as text with the keys of its objects in order: the same train reads
 * the same whatever order its fields came in — the server gives a point's back
 * in the order of its format, not in the editor's.
 */
const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
  : v))

/**
 * How many changes `after` holds against `before` (both { name, data }): a
 * train added, removed or changed counts one, so does another name and
 * another way of dealing with conflicts. The order of the fields counts not.
 */
export function timetableChanges(before, after) {
  if (!before || !after) return 0
  let n = before.name === after.name ? 0 : 1
  const was = new Map((before.data?.trains ?? []).map(tr => [tr.id, canonical(tr)]))
  const now = new Map((after.data?.trains ?? []).map(tr => [tr.id, canonical(tr)]))
  for (const [id, text] of now) if (was.get(id) !== text) n++
  for (const id of was.keys()) if (!now.has(id)) n++
  const rest = (d) => canonical({ ...d, trains: undefined })
  if (rest(before.data ?? {}) !== rest(after.data ?? {})) n++
  return n
}

/** A project's timetables, the committed ones over the server's: { timetables, mayEdit }. For the tools that only read them. */
export async function projectTimetables(projectId) {
  const [{ timetables, mayEdit }, kept] = await Promise.all([timetableApi.list(projectId), keptOf(KIND, projectId)])
  return { timetables: withKept(timetables, kept), mayEdit }
}

/**
 * A project's timetables to work on: { server, list, kept, changes, mayAdd,
 * loading, error, reload, commit, discard, checkIn, create, remove }. `list`
 * the timetables as committed here or on the server; `changes` how many
 * changes are committed and not checked in. Checking in sends each committed
 * timetable on the version it rests on; one someone else saved meanwhile
 * stays committed, now resting on theirs — checking in again puts it over
 * theirs — and is listed in `conflicts`.
 */
export function useProjectTimetables(projectId) {
  const [server, setServer] = useState(null)   // [timetable] | null while loading
  const [kept, setKept] = useState([])
  const [mayAdd, setMayAdd] = useState(false)
  const [error, setError] = useState(null)

  const reload = useCallback(async () => {
    try {
      const [{ timetables, mayEdit }, k] = await Promise.all([timetableApi.list(projectId), keptOf(KIND, projectId)])
      setServer(timetables)
      setKept(k)
      setMayAdd(mayEdit)
      setError(null)
      return withKept(timetables, k)
    } catch (err) {
      setServer(s => s ?? [])
      setError(err.code ?? 'generic')
      return null
    }
  }, [projectId])

  useEffect(() => { reload() }, [reload])

  const list = server ? withKept(server, kept) : []
  const serverOf = (id) => server?.find(tt => tt.id === id) ?? null
  const changes = kept.reduce((n, e) => n + timetableChanges(serverOf(e.id), e.value), 0)

  /** Commit a timetable as it is to be: { id, name, data }. */
  const commit = async ({ id, name, data }) => {
    const before = kept.find(e => e.id === id)
    const base = serverOf(id)
    // nothing left against the server: nothing to keep
    if (base && !timetableChanges(base, { name, data })) {
      if (before) await unkeep(KIND, id)
      setKept(k => k.filter(e => e.id !== id))
      return
    }
    const entry = await keep({ kind: KIND, id, projectId, version: before?.version ?? base?.version ?? null, value: { name, data } })
    setKept(k => [...k.filter(e => e.id !== id), entry])
  }

  /** Throw away what is committed: of one timetable, or of all where `id` is not given. */
  const discard = async (id = undefined) => {
    const gone = kept.filter(e => id === undefined || e.id === id)
    for (const e of gone) await unkeep(KIND, e.id)
    setKept(k => k.filter(e => !gone.includes(e)))
  }

  /** Send every committed timetable: { saved: [timetable], conflicts: [timetable as theirs], failed: [{ id, code }], list: the timetables as they now are }. */
  const checkIn = async () => {
    const saved = [], conflicts = [], failed = []
    for (const e of kept) {
      try {
        const tt = await timetableApi.save(e.id, e.version, e.value.name, e.value.data)
        await unkeep(KIND, e.id)
        saved.push(tt)
      } catch (err) {
        if (err.status === 409 && err.data?.timetable) {
          const theirs = err.data.timetable
          await keep({ ...e, version: theirs.version })
          conflicts.push(theirs)
        } else if (err.status === 404) {
          // deleted on the server meanwhile: there is nothing to put it on
          await unkeep(KIND, e.id)
          failed.push({ id: e.id, code: 'not_found' })
        } else {
          failed.push({ id: e.id, code: err.code ?? 'generic' })
        }
      }
    }
    const list = await reload()
    return { saved, conflicts, failed, list }
  }

  /** A new timetable, made on the server at once. */
  const create = async (name, data) => {
    const tt = await timetableApi.create(projectId, name, data)
    setServer(s => [...(s ?? []), tt])
    return tt
  }

  /** A timetable deleted on the server at once, with what is committed of it. */
  const remove = async (id) => {
    await timetableApi.remove(id)
    if (kept.some(e => e.id === id)) await unkeep(KIND, id)
    setKept(k => k.filter(e => e.id !== id))
    setServer(s => s.filter(tt => tt.id !== id))
  }

  return { server: server ?? [], list, kept, changes, mayAdd, loading: server == null, error, reload, commit, discard, checkIn, create, remove }
}
