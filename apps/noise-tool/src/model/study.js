import { noiseStudy } from '@rail-across/core/noise'
import { crossingSpeed, pathLength, pathProperties, placeOf, routeVia, simulationRequest, stationTargets, stationsAlong, stationsOf } from '@rail-across/running-times'
import { GROUPS, countOf } from './noise.js'

/**
 * The noise study of a record, off the page's thread or in a test: every
 * direction's way over the net (the running time's, from its place to its
 * place), each group of its trains run over it by the simulation
 * (`simulate(request)` → its answer, or null where there is none: the design
 * speeds stand in, and no train stops), and the study of all of them in the
 * core's module. Plain functions of what they are given; the worker
 * (noiseWorker.js) loads the modules and hands them in.
 */

/** The vehicles of the groups where the settings name none (the core's proposals, noiseDefaults). */
const VEHICLES = { regional: 'osrd:emu-regional-train', longDistance: 'auto', freight: 'osrd:freight-train' }
const COACH_TRAIN = 'osrd:intercity-train'
const FAST_TRAIN = 'osrd:high-speed-train'
/** How finely the simulation integrates [s]. */
const TIME_STEP = 1

/** The vehicle a group runs with, from built-in entries ([{ key, vehicle }]), on a way whose fastest design speed is `top` [km/h]. */
export function vehicleFor(group, settings, vehicles, top) {
  const byKey = (key) => vehicles.find(v => v.key === key)?.vehicle ?? null
  const key = settings?.[group]?.vehicle ?? VEHICLES[group]
  if (key !== 'auto') return byKey(key)
  const coach = byKey(COACH_TRAIN)
  return coach && top > coach.max_speed * 3.6 + 1e-6 ? byKey(FAST_TRAIN) ?? coach : coach
}

/** The design speeds along a way as a run of the train's head: positions [m], speeds [m/s]. */
function designRun(properties) {
  const positions = [], speeds = []
  for (const l of [...properties.speedLimits].sort((a, b) => a.begin - b.begin)) {
    positions.push(l.begin, l.end)
    speeds.push(l.speed, l.speed)
  }
  return { positions, speeds }
}

/**
 * The way of a direction over `record`: { path, from, to } — from and to its
 * stations —, or { error } 'place_missing' or 'no_way'.
 */
export function wayOf(record, stations, direction) {
  const from = placeOf(stations, direction.from), to = placeOf(stations, direction.to)
  if (!from || !to) return { error: 'place_missing' }
  if (from.id === to.id) return { error: 'same_place' }
  const found = routeVia(record, [stationTargets(from), stationTargets(to)])
  if (!found?.path?.length) return { error: 'no_way' }
  return { path: found.path, from, to }
}

/**
 * Where a regional train stops on a way: at every station and halt it passes
 * between its first and its last — not at an end it passes —, and at its
 * last unless it runs on over a boundary there.
 */
export function stopsOf(way, stations, group, dwell) {
  const length = pathLength(way.path)
  const last = crossingSpeed(way.to) > 0 ? { offset: length } : { offset: length, duration: 0 }
  if (group !== 'regional') return [last]
  const byKey = new Map(stations.map(s => [s.key, s]))
  const between = stationsAlong(way.path, stations)
    .filter(s => s.key !== way.from.key && s.key !== way.to.key && byKey.get(s.key)?.kind !== 'end')
    .filter(s => s.at > 1 && s.at < length - 1)
  return [...between.map(s => ({ offset: s.at, duration: dwell })), last]
}

/**
 * The runs of the layer's directions over `record`: { runs: [{ directionId,
 * group, pieces, positions, speeds, trainLength, day, night }], failed:
 * [{ directionId, group?, error }] }.
 */
export function runsOf(record, domain, settings, vehicles, simulate) {
  const stations = stationsOf(record)
  const runs = [], failed = []
  for (const direction of domain.collections.directions) {
    const groups = GROUPS.filter(g => countOf(direction, g, 'day') > 0 || countOf(direction, g, 'night') > 0)
    if (!groups.length) continue
    const way = wayOf(record, stations, direction)
    if (way.error) { failed.push({ directionId: direction.id, error: way.error }); continue }
    const properties = pathProperties(record, way.path)
    const top = Math.max(0, ...properties.speedLimits.map(l => l.speed)) * 3.6
    for (const group of groups) {
      const vehicle = vehicleFor(group, settings, vehicles, top)
      if (!vehicle) { failed.push({ directionId: direction.id, group, error: 'no_vehicle' }); continue }
      let head = null
      if (simulate) {
        const { request } = simulationRequest(record, way.path, {
          vehicle, stops: stopsOf(way, stations, group, settings?.dwell ?? 30),
          startSpeed: crossingSpeed(way.from), endSpeed: crossingSpeed(way.to) || null, timeStep: TIME_STEP,
        })
        let answer = null
        try { answer = simulate(request) } catch (err) { answer = { error: { message: err.message ?? String(err) } } }
        if (answer?.error || !answer?.base?.positions?.length) {
          failed.push({ directionId: direction.id, group, error: 'simulation', detail: answer?.error?.message ?? null })
          continue
        }
        head = { positions: answer.base.positions, speeds: answer.base.speeds }
      } else {
        head = designRun(properties)
      }
      runs.push({
        directionId: direction.id, group, pieces: way.path, ...head, trainLength: vehicle.length ?? 100,
        day: countOf(direction, group, 'day'), night: countOf(direction, group, 'night'),
      })
    }
  }
  return { runs, failed }
}

/**
 * The whole study of a record: the runs and what the core's module makes of
 * them — { emission, receivers, step, runs: [{ directionId, group, length }],
 * failed, simulated }.
 */
export function studyOf(record, domain, settings, vehicles, simulate) {
  const { runs, failed } = runsOf(record, domain, settings, vehicles, simulate)
  const answer = noiseStudy(record.tracks ?? [], runs, domain.collections.receivers, record.noiseBarriers ?? [], settings ?? {})
  return {
    ...answer,
    runs: runs.map(r => ({ directionId: r.directionId, group: r.group, length: pathLength(r.pieces), top: Math.round(Math.max(0, ...r.speeds) * 36) / 10 })),
    failed,
    simulated: !!simulate,
  }
}
