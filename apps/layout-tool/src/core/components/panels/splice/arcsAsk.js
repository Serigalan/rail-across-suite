/** The most arcs one curve is laid with — the optimizer module's MAX_ARCS (reconnect_arcs.rs). */
export const MAX_ARCS = 8

const given = (v) => v != null && v !== ''

/** Which way an arc turns, from the sign of its radii: 1 right, −1 left (decision 0024). */
export const arcSign = (a) => (Number(a?.rMin) < 0 ? -1 : 1)

/** Does joint `j` lie between two arcs that turn opposite ways (Gegenbögen)? */
export const reverseJoint = (arcs, j) => j > 0 && j < arcs.length && arcSign(arcs[j - 1]) !== arcSign(arcs[j])

/**
 * Is what the arcs ask for complete — every range from a radius up to one
 * at least as large, both of one sign (+ right, − left), every stretch running
 * forward, a speed of its own above 0 and a cant deficiency not below, every
 * straight between reverse arcs given not shorter than 0 — or the first thing
 * that is not, as a locale key?
 */
export function arcsProblem(arcs, gaps = []) {
  for (const a of arcs) {
    const lo = Number(a.rMin)
    const hi = Number(a.rMax)
    if (!lo || !hi || !Number.isFinite(lo) || !Number.isFinite(hi)) return 'reconnect_arcs_range'
    if (Math.sign(lo) !== Math.sign(hi)) return 'reconnect_arcs_sign'
    if (!(Math.abs(hi) >= Math.abs(lo))) return 'reconnect_arcs_range'
    if (given(a.from) && given(a.to) && !(Number(a.to) > Number(a.from))) return 'reconnect_arcs_stretch'
    if ((given(a.speed) && !(Number(a.speed) > 0)) || (given(a.uf) && !(Number(a.uf) >= 0))) return 'reconnect_arcs_speed'
  }
  for (let j = 1; j < arcs.length; j++) {
    if (reverseJoint(arcs, j) && given(gaps[j]) && !(Number(gaps[j]) >= 0)) return 'reconnect_arcs_gap'
  }
  return null
}
