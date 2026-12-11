import { DEFAULT_TRAINS } from './rideProfiles'

/**
 * The settings of the physical figures, kept in this browser per project
 * (localStorage): the core's proposals (rideDefaults) with what the user set
 * over them, and the trains of the runs. A value that is not a number where
 * the proposal is one falls back to the proposal.
 */

const KEY = 'rail-across.ride.'

/** The proposals: the core's settings and the trains. */
export function proposedSettings(defaults) {
  return { ...structuredClone(defaults ?? {}), trains: { ...DEFAULT_TRAINS } }
}

/** `given` over `base`, member by member, keeping the base's kind of value. */
export function mergeSettings(base, given) {
  if (!given || typeof given !== 'object') return structuredClone(base)
  const out = {}
  for (const [k, v] of Object.entries(base)) {
    const g = given[k]
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = mergeSettings(v, g)
    else if (typeof v === 'number') out[k] = Number.isFinite(Number(g)) && g !== '' && g != null ? Number(g) : v
    else out[k] = g != null && typeof g === typeof v ? g : v
  }
  return out
}

/** The settings kept for `projectId`, over the proposals. */
export function loadRideSettings(projectId, defaults, storage = globalThis.localStorage) {
  const base = proposedSettings(defaults)
  try {
    const text = storage?.getItem(KEY + (projectId ?? 'none'))
    return text ? mergeSettings(base, JSON.parse(text)) : base
  } catch {
    return base
  }
}

/** Keeps `settings` for `projectId`. */
export function saveRideSettings(projectId, settings, storage = globalThis.localStorage) {
  try {
    storage?.setItem(KEY + (projectId ?? 'none'), JSON.stringify(settings))
  } catch { /* storage full or blocked: the settings hold for this session */ }
}

/** Settings read from a file exported before, over the proposals; null where it holds none. */
export function settingsFromFile(text, defaults) {
  try {
    const given = JSON.parse(text)
    if (!given || typeof given !== 'object') return null
    return mergeSettings(proposedSettings(defaults), given.rideSettings ?? given)
  } catch {
    return null
  }
}
