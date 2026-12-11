/**
 * The deviation allowed to the left and to the right of the old axis [m], in
 * travel: the tolerance either side, or on one side only (the other held to
 * nothing), or each its own.
 */
export function sidesAllowed(s) {
  const tol = Number(s.tolerance)
  switch (s.deviationSide) {
    case 'left': return { left: tol, right: 0 }
    case 'right': return { left: 0, right: tol }
    case 'separate': return { left: tol, right: s.toleranceRight === '' ? -1 : Number(s.toleranceRight) }
    default: return { left: tol, right: tol }
  }
}
