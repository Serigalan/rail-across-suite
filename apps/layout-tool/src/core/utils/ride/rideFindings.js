/**
 * The findings of all ways together (docs/modules/ride.md): the same stretch
 * found on several ways is one finding — same criterion, same track of its
 * peak, overlapping stretches (5 m apart at most) —, with the ways it was
 * found on and the directions they run it; the worst first.
 */

const SLACK = 5

/** The direction a way runs `trackId`: 'up', 'down', or null where it does not. */
function directionOn(route, trackId) {
  const p = route?.pieces?.find(x => x.trackId === trackId)
  return p ? (p.end >= p.start ? 'up' : 'down') : null
}

/** A finding's stretch on the track of its peak: [lo, hi] stations. */
function stretchOf(f) {
  const t = f.at?.trackId
  const s = f.at?.station ?? f.at?.offset ?? 0
  const ends = [f.from, f.to].filter(e => e?.trackId === t).map(e => e.station)
  return [Math.min(s, ...ends), Math.max(s, ...ends)]
}

/** The findings of `results` ([{ index, pieces, findings }]) by place: [{ key, criterion, trackId, lo, hi, value, limit, utilization, routes, directions, first }]. */
export function groupFindings(results) {
  const groups = []
  for (const r of results ?? []) {
    for (const f of r.findings ?? []) {
      const trackId = f.at?.trackId ?? null
      const [lo, hi] = stretchOf(f)
      let g = groups.find(x => x.criterion === f.criterion && x.trackId === trackId && lo <= x.hi + SLACK && hi >= x.lo - SLACK)
      if (!g) {
        g = { key: `${f.criterion}|${trackId}|${groups.length}`, criterion: f.criterion, trackId, lo, hi, value: f.value, limit: f.limit, routes: [], directions: new Set(), first: { route: r.index, finding: f } }
        groups.push(g)
      }
      g.lo = Math.min(g.lo, lo)
      g.hi = Math.max(g.hi, hi)
      if (f.value > g.value) {
        g.value = f.value
        g.first = { route: r.index, finding: f }
      }
      if (!g.routes.includes(r.index)) g.routes.push(r.index)
      const dir = trackId ? directionOn(r, trackId) : null
      if (dir) g.directions.add(dir)
    }
  }
  return groups
    .map(g => ({ ...g, station: g.first.finding.at?.station ?? g.lo, directions: [...g.directions].sort(), utilization: g.limit > 0 ? g.value / g.limit : 0 }))
    .sort((a, b) => b.utilization - a.utilization)
}

/** The worst utilization of a way's figures (value / limit), and of which criterion. */
export function worstOf(summary) {
  let worst = { criterion: null, utilization: 0 }
  for (const [criterion, s] of Object.entries(summary ?? {})) {
    if (s && s.utilization > worst.utilization) worst = { criterion, utilization: s.utilization }
  }
  return worst
}
