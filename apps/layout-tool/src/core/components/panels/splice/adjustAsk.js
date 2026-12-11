// The neighbours of a stretch adjusted with it ("Angrenzende Elemente anpassen", ReconnectPanel).

export const SIDES = ['dep', 'arr']

/** How far a neighbour's radius range reaches below and above its radius, to begin with — as an arc's between two straights. */
const RANGE_BELOW = 0.8
const RANGE_ABOVE = 1.25

/**
 * What each side of the stretch starts with (`range.dep/arr.adjustable`):
 * switched off (`on`, each side on its own); switched on, the arc and its
 * transitions adjusted (`mode` 'arc'), the radius range around its radius —
 * or 'transition': the radius held, only the transition.
 */
export function adjustDefaults(range) {
  const out = {}
  for (const side of SIDES) {
    const r = Math.abs(range?.[side]?.adjustable?.radius ?? 0)
    out[side] = r > 0 ? { on: false, mode: 'arc', rMin: Math.floor(r * RANGE_BELOW), rMax: Math.ceil(r * RANGE_ABOVE) } : null
  }
  return out
}

/** Whether a side may hold its radius and adjust only a transition: beyond a straight always, beside an arc where a transition leads into it. */
export function transitionOnly(can) {
  return !!can && (can.arc != null || can.transition != null)
}

/** The stretch as the commands take it with its neighbours adjusted: each adjustable side with its transition and range. */
export function adjustedRange(range, values) {
  const out = { ...range }
  for (const side of SIDES) {
    const can = range[side]?.adjustable
    const v = values?.[side]
    if (!can || !v?.on) continue
    // Only the transition: the radius held where it is.
    const held = v.mode === 'transition' && transitionOnly(can)
    const [rMin, rMax] = held ? [Math.abs(can.radius), Math.abs(can.radius)] : [Number(v.rMin), Number(v.rMax)]
    const { radius: _radius, ...beyond } = can
    out[side] = { ...range[side], adjust: { ...beyond, rMin, rMax } }
  }
  return out
}

/** What is wrong with the ranges asked for, as a message key — or null. */
export function adjustProblem(range, values) {
  for (const side of SIDES) {
    if (!range?.[side]?.adjustable) continue
    const v = values?.[side]
    if (!v?.on) continue
    if (v.mode === 'transition' && transitionOnly(range[side].adjustable)) continue
    if (!v || !(Number(v.rMin) > 0) || !(Number(v.rMax) >= Number(v.rMin))) return 'reconnect_adjust_range'
  }
  return null
}
