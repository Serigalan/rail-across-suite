/**
 * What a track's gradient says at its two ends (decision 0019): the height
 * and angle an end is set by, and of every track end met there — end to end,
 * through a link, at a turnout or crossing — whether the joint is one height
 * and, where a train runs straight on (`through`: end to end, a link, a
 * turnout's toe onto its main route, a crossing's line), one gradient. A
 * gradient change on the joint is marked there and judged by HP.AR.01: a
 * change of more than 1 ‰ (4.5 ‰ on a siding) rounded, one of no more not.
 * A gradient change beside the joint is the next point of either track, its
 * curve free to reach over the joint — the two curves either side must not
 * run into each other there, nor into a marked change's.
 *
 * The ends and joints themselves are the core's (`trackEnds`, crates/track
 * joints.rs); the store carries a written gradient across every joint
 * (storage.setHeightsForTracks), so what is found here is what a file brought
 * in, a lock or a dependency left apart.
 */

import { evaluateRules, ruleById } from '@rail-across/core/rules'
import { trackEnds } from '@rail-across/core/track'

/** Two heights at a joint are one to 0.5 mm — what heights to 0.1 mm leave. */
const JOINT_HEIGHT_TOL = 0.0005
/** Two gradients at a joint are one to 0.05 ‰ — what heights to 0.1 mm leave over a few metres. */
const JOINT_GRADE_TOL = 0.05

const round2 = (x) => Math.round(x * 100) / 100
const EPS = 1e-6

/** How far the next point lies off the height an end's height and angle give it [m]. */
function angleOffset(e) {
  if (e.angle == null || e.angleOfHeights == null || !e.next) return 0
  const run = e.next.distance
  return run * (Math.tan(e.angle * Math.PI / 180) - Math.tan(e.angleOfHeights * Math.PI / 180))
}

/**
 * Both ends of `track`'s gradient with the angle there and every joint
 * judged: `[{ end, station, z, angle, angleOfHeights, angleOff, kink, rv,
 * next, joints: [{ trackId, name, endpoint, through, switchId, switchName, dz,
 * change, kink, rv, next, ds, heightOff, gradeOff, curve, tangent, fits,
 * overlap }] }]` — `next` the point next to the joint on that side
 * ({ distance, z, change, rv, tangent, over }), `angleOff` where the angle an
 * end states puts its next point more than 0.5 mm off, `ds` the gradient
 * change crossing into the joined track [‰], `heightOff` / `gradeOff` where
 * they are not one (the gradient only where it runs through and no change is
 * marked), `curve` HP.AR.01's verdict on a marked change ({ severity, free }),
 * `tangent` its curve's tangent length and `fits` whether it leaves room for
 * the curves of the points either side, `overlap` where — no change marked —
 * the curves of the points either side run into each other over the joint.
 */
export function trackJoints(project, track) {
  if (!project || !track) return []
  const tracks = project.tracks ?? []
  const rule = ruleById('HP.AR.01')
  return trackEnds(tracks, project.switches ?? [], track).map(e => {
    const off = angleOffset(e)
    return {
      ...e,
      angleOff: Math.abs(off) > JOINT_HEIGHT_TOL,
      joints: e.joints.map(j => {
        const other = tracks.find(t => t.id === j.trackId)
        const ds = j.change == null ? null : j.change * 1000
        const heightOff = j.dz != null && Math.abs(j.dz) > JOINT_HEIGHT_TOL
        const gradeOff = j.through && !j.kink && ds != null && Math.abs(ds) > JOINT_GRADE_TOL
        const here = e.next, there = j.next
        let curve = null, tangent = 0, fits = true, overlap = false
        if (j.through && j.kink && ds != null && rule) {
          const siding = track.trackUse === 'siding' || other?.trackUse === 'siding'
          const rv = j.rv > 0 ? j.rv : 0
          const verdict = evaluateRules([rule], {
            'physics.gradient_change': round2(Math.abs(ds)),
            'point.vertical_radius': rv,
          }, { inContext: (id) => id === 'siding' && siding })
          curve = { severity: verdict.severity, free: siding ? 4.5 : 1 }
          tangent = rv * Math.abs(ds) / 1000 / 2
          fits = (!here || tangent + (here.tangent ?? 0) <= here.distance + EPS)
            && (!there || tangent + (there.tangent ?? 0) <= there.distance + EPS)
        } else if (j.through && here && there) {
          overlap = (here.tangent ?? 0) + (there.tangent ?? 0) > here.distance + there.distance + EPS
        }
        return { ...j, ds, heightOff, gradeOff, curve, tangent, fits, overlap }
      }),
    }
  })
}

/** How many findings a track's ends have: an angle off its heights, heights or gradients apart, a change not rounded as it should be, curves running into each other. */
export function jointFindingCount(ends) {
  let n = 0
  for (const e of ends ?? []) {
    if (e.angleOff) n++
    for (const j of e.joints) {
      if (j.heightOff) n++
      if (j.gradeOff) n++
      if (j.curve && j.curve.severity !== 'ok') n++
      if (!j.fits) n++
      if (j.overlap) n++
    }
  }
  return n
}
