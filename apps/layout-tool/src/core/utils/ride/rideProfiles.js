import { pathProperties, requestFrom } from '@rail-across/running-times'

/**
 * The speeds a way is read with (docs/modules/ride.md): for three trains the
 * running time simulation's run over the way, its speed limits the design
 * speeds — the passenger train's as they are, the fastest freight train's
 * capped at the wagon's top speed, the slowest's a share of them (not below
 * a least speed, not above the design speed). Each train enters at the speed
 * the way allows and runs through without stopping.
 */

/** The OSRD vehicles proposed for the three runs: `auto` takes the high-speed train where the way is faster than the intercity runs. */
export const DEFAULT_TRAINS = { coach: 'auto', freight: 'osrd:freight-train' }
const COACH_TRAIN = 'osrd:intercity-train'
const FAST_TRAIN = 'osrd:high-speed-train'

/** How finely the simulation integrates [s]. */
const TIME_STEP = 0.5

/**
 * The limits with what no element states filled in: a stretch without a
 * design speed takes the lower one of its neighbours, so that the train
 * does not run free there (the figures are not read there anyway).
 */
export function filledLimits(limits, length) {
  const sorted = [...limits].filter(l => l.end > l.begin).sort((a, b) => a.begin - b.begin)
  if (!sorted.length) return []
  const out = []
  let at = 0
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i]
    if (l.begin > at + 1e-6) {
      const before = out.length ? out[out.length - 1].speed : l.speed
      out.push({ begin: at, end: l.begin, speed: Math.min(before, l.speed), source: 'filled' })
    }
    out.push(l)
    at = Math.max(at, l.end)
  }
  if (at < length - 1e-6) out.push({ begin: at, end: length, speed: out[out.length - 1].speed, source: 'filled' })
  return out
}

/** The limits of a train `kind` ('coach', 'fast', 'slow') from the design speeds [m/s], the wagon's speeds from `wagon` [km/h]. */
export function limitsFor(kind, limits, wagon) {
  const cap = (wagon?.maxSpeed ?? 100) / 3.6
  const share = wagon?.slowShare ?? 0.5
  const least = (wagon?.slowMin ?? 40) / 3.6
  return limits.map(l => {
    if (kind === 'fast') return { ...l, speed: Math.min(l.speed, cap) }
    if (kind === 'slow') return { ...l, speed: Math.min(l.speed, Math.max(l.speed * share, least)) }
    return l
  })
}

/** The vehicles of the runs, from built-in entries `vehicles` ([{ key, vehicle }]), for a way whose fastest design speed is `top` [km/h]. */
export function trainsFor(vehicles, trains, top) {
  const byKey = (key) => vehicles.find(v => v.key === key)?.vehicle ?? null
  const choice = trains?.coach ?? DEFAULT_TRAINS.coach
  let coach = byKey(choice === 'auto' ? COACH_TRAIN : choice)
  if (choice === 'auto' && coach && top > coach.max_speed * 3.6 + 1e-6) coach = byKey(FAST_TRAIN) ?? coach
  const freight = byKey(trains?.freight ?? DEFAULT_TRAINS.freight)
  return { coach, fast: freight, slow: freight }
}

/** A run's speeds over the way, as evaluateRide takes them, from the simulation's answer. */
export function profileOf(answer, vehicle) {
  const base = answer?.base
  if (!base?.positions?.length || answer.error) return null
  return { positions: base.positions, speeds: base.speeds, trainLength: vehicle?.length ?? 0 }
}

/**
 * The simulation requests of a way over `record` ({ tracks, switches }):
 * { coach, fast, slow } each { request, vehicle } or null where no element
 * of the way states a design speed or no vehicle is found.
 */
export function rideRequests(record, route, settings, vehicles) {
  const properties = pathProperties(record, route.pieces)
  const design = filledLimits(properties.speedLimits, properties.length)
  if (!design.length) return { coach: null, fast: null, slow: null }
  const top = Math.max(...design.map(l => l.speed)) * 3.6
  const trains = trainsFor(vehicles, settings?.trains, top)
  const out = {}
  for (const kind of ['coach', 'fast', 'slow']) {
    const vehicle = trains[kind]
    if (!vehicle) { out[kind] = null; continue }
    const props = { ...properties, speedLimits: limitsFor(kind, design, settings?.wagon) }
    const { request } = requestFrom(props, { vehicle, startSpeed: Infinity, stops: [], timeStep: TIME_STEP })
    out[kind] = { request, vehicle }
  }
  return out
}
