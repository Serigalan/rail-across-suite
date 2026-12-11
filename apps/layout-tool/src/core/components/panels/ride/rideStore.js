import { useSyncExternalStore } from 'react'

/**
 * What the physical figures hold while the app runs (Prüfen › Physikalische
 * Kennwerte): the last run — for one project, on the net it was run on —,
 * the settings it used, whether one is under way and how far. The page and
 * the diagram overlay over the map both read it; leaving the page keeps it.
 */

let state = { projectId: null, result: null, settings: null, tracks: null, running: false, progress: null, error: null }
const listeners = new Set()

export const getRide = () => state

export function setRide(patch) {
  state = { ...state, ...patch }
  for (const l of [...listeners]) l()
}

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l) }

/** The figures' state, re-rendered on every change. */
export const useRide = () => useSyncExternalStore(subscribe, getRide, getRide)
