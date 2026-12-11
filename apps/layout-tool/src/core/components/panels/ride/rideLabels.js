import { switchDesignation, switchNumberOf, switchRouteLabelKey, trackLabel } from '@rail-across/core/track'

/** The criteria in their order, with the panel of the diagrams each belongs to and how many decimals it is shown with. */
export const CRITERION_DIGITS = {
  lateral: 2, step: 2, jerk: 2, rollRate: 2, rollAcceleration: 3, rollAngle: 2, force: 1, travel: 1,
  twist: 2, excess: 2, freightLateral: 2, freightForce: 1,
}

/** A track's name as the lists show it. */
export const trackName = (track) => (track ? trackLabel(track) || track.id.slice(0, 8) : '?')

/** A switch's designation as the lists show it. */
function switchName(sw) {
  if (!sw) return '?'
  if (sw.label) return sw.label
  const n = switchNumberOf(sw)
  return n != null ? switchDesignation(n, sw.kind) : (sw.name || String(sw.switchId ?? sw.id ?? '?').slice(0, 8))
}

/** A way as one line: its tracks in running order. */
export function routeTitle(route, tracksById) {
  return route.pieces.map(p => trackName(tracksById.get(p.trackId))).join(' → ')
}

/** The switches a way passes and the route it takes through each, as one line. */
export function routeVia(route, switchesById, t) {
  const parts = (route.junctions ?? []).filter(j => j && j.route !== 'link').map(j => {
    const sw = switchesById.get(j.switchId)
    const key = sw ? switchRouteLabelKey(sw.kind, j.route) : null
    return `${switchName(sw)}${key ? ` (${t(key)})` : ''}`
  })
  return parts.join(', ')
}

/** A value with its unit, as many decimals as the criterion is shown with; `num` the language's number format (useI18n). */
export function formatValue(value, criterion, unit, num) {
  const digits = CRITERION_DIGITS[criterion] ?? 2
  return `${num(value, { digits })} ${unit}`.trim()
}
