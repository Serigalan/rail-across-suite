import { useCallback, useEffect, useState } from 'react'
import { keep, keptOf, newKeptId, unkeep } from '@rail-across/working-copy/kept'
import { BUILT_IN } from './builtIn.js'

/**
 * The suite's vehicles on the project server (decision 0012), same origin as
 * the page — the session is an HttpOnly cookie the browser sends by itself —,
 * and with OSRD's example vehicles the catalogue to choose from. An entry:
 * { key, source: 'osrd' | 'suite', vehicle, notes, id, version, mayEdit, createdBy }.
 */

const BASE = import.meta.env?.VITE_RA_API ?? '/api'

export class VehicleApiError extends Error {
  constructor(status, code, data = null) {
    super(code)
    this.status = status
    this.code = code
    this.data = data
  }
}

async function call(method, path, body) {
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method, credentials: 'same-origin',
      // Every writing request carries JSON — a DELETE an empty object —, or the server refuses it.
      headers: { accept: 'application/json', ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) },
      ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
    })
  } catch {
    throw new VehicleApiError(0, 'offline')
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new VehicleApiError(res.status, data?.error ?? 'generic', data)
  return data
}

const enc = encodeURIComponent

/** /api/vehicles: [{ id, version, data, createdBy, mayEdit }]. A save on an older version fails with 409, the vehicle as it is now in `data.vehicle`. */
export const vehicleApi = {
  list: () => call('GET', '/vehicles').then(r => r.vehicles ?? []),
  create: (data) => call('POST', '/vehicles', { data }).then(r => r.vehicle),
  save: (id, version, data) => call('PUT', `/vehicles/${enc(id)}`, { version, data }).then(r => r.vehicle),
  remove: (id) => call('DELETE', `/vehicles/${enc(id)}`),
}

/** A vehicle of the server as an entry. */
export const suiteEntry = (v) => ({
  key: v.id, source: 'suite', vehicle: v.data, notes: [], id: v.id, version: v.version, mayEdit: v.mayEdit, createdBy: v.createdBy,
})

/** The suite's first, then OSRD's, each by name. */
export function sortedEntries(entries) {
  const name = (e) => e.vehicle.name.toLocaleLowerCase()
  return [...entries].sort((a, b) => (a.source === b.source ? name(a).localeCompare(name(b)) : a.source === 'suite' ? -1 : 1))
}

const KIND = 'vehicle'

/**
 * The server's vehicles with what is committed in this browser laid over
 * them (decision 0017): a vehicle changed here holds the committed state,
 * one new here is an entry of its own (`isNew`, its key made here); each is
 * marked `kept`.
 */
export function withKept(own, kept) {
  const byId = new Map(kept.map(e => [e.id, e]))
  const over = own.map(entry => {
    const e = byId.get(entry.id)
    return e ? { ...entry, vehicle: e.value, kept: true } : entry
  })
  const fresh = kept.filter(e => e.isNew).map(e => ({
    key: e.id, source: 'suite', vehicle: e.value, notes: [], id: e.id, version: null, mayEdit: true, createdBy: null, kept: true, isNew: true,
  }))
  return [...over, ...fresh]
}

/**
 * The catalogue: { entries, loading, error, changes, reload, commit,
 * discard, checkIn, remove }. A change to a vehicle lives in the page until
 * it is committed — kept in this browser then, where the Fahrplan-Editor
 * reads it too — and goes to the server when checked in (decision 0017). The
 * suite's vehicles are loaded once, and again when the page comes back into
 * view with `refreshOnShow` — a vehicle changed in the Fahrzeug-Editor
 * meanwhile. A check-in that finds a vehicle saved by someone else meanwhile
 * keeps it committed, now on theirs: checking in again puts it over theirs.
 */
export function useCatalogue({ refreshOnShow = false } = {}) {
  const [own, setOwn] = useState(null)
  const [kept, setKept] = useState([])
  const [error, setError] = useState(null)

  const reload = useCallback(async () => {
    const k = await keptOf(KIND)
    setKept(k)
    try {
      const list = await vehicleApi.list()
      setOwn(list.map(suiteEntry))
      setError(null)
    } catch (err) {
      setOwn(o => o ?? [])
      setError(err.code ?? 'generic')
    }
  }, [])

  useEffect(() => {
    reload()
    if (!refreshOnShow) return undefined
    const onShow = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [reload, refreshOnShow])

  /** Commit a vehicle as it is to be: of `entry`, or a new one where it is null. The entry as committed. */
  const commit = useCallback(async (entry, vehicle) => {
    const id = entry?.id ?? newKeptId()
    const before = kept.find(e => e.id === id)
    const server = (own ?? []).find(e => e.id === id)
    // back to the server's: nothing to keep
    if (server && JSON.stringify(server.vehicle) === JSON.stringify(vehicle)) {
      if (before) await unkeep(KIND, id)
      setKept(k => k.filter(e => e.id !== id))
      return server
    }
    const e = await keep({ kind: KIND, id, version: before?.version ?? server?.version ?? null, value: vehicle })
    setKept(k => [...k.filter(x => x.id !== id), e])
    return withKept(server ? [server] : [], [e])[0]
  }, [kept, own])

  /** Throw away what is committed: of one vehicle, or of all where `entry` is not given. */
  const discard = useCallback(async (entry = undefined) => {
    const gone = kept.filter(e => !entry || e.id === entry.id)
    for (const e of gone) await unkeep(KIND, e.id)
    setKept(k => k.filter(e => !gone.includes(e)))
  }, [kept])

  /** Every committed vehicle to the server: { saved: [entry], conflicts: [entry as theirs], failed: [{ id, code }], keys: Map(key here → key on the server) }. */
  const checkIn = useCallback(async () => {
    const saved = [], conflicts = [], failed = [], keys = new Map()
    for (const e of kept) {
      try {
        const v = e.isNew ? await vehicleApi.create(e.value) : await vehicleApi.save(e.id, e.version, e.value)
        await unkeep(KIND, e.id)
        saved.push(suiteEntry(v))
        keys.set(e.id, v.id)
      } catch (err) {
        if (err.status === 409 && err.data?.vehicle) {
          await keep({ ...e, version: err.data.vehicle.version })
          conflicts.push(suiteEntry(err.data.vehicle))
        } else if (err.status === 404) {
          // deleted on the server meanwhile: there is nothing to put it on
          await unkeep(KIND, e.id)
          failed.push({ id: e.id, code: 'not_found' })
        } else {
          failed.push({ id: e.id, code: err.code ?? 'generic' })
        }
      }
    }
    await reload()
    return { saved, conflicts, failed, keys }
  }, [kept, reload])

  /** A vehicle deleted: on the server at once, with what is committed of it; one new here only here. */
  const remove = useCallback(async (entry) => {
    if (!entry.isNew) await vehicleApi.remove(entry.id)
    if (kept.some(e => e.id === entry.id)) await unkeep(KIND, entry.id)
    setKept(k => k.filter(e => e.id !== entry.id))
    setOwn(list => list.filter(e => e.key !== entry.key))
  }, [kept])

  return {
    entries: sortedEntries([...withKept(own ?? [], kept), ...BUILT_IN]), loading: own == null, error,
    changes: kept.length, reload, commit, discard, checkIn, remove,
  }
}
