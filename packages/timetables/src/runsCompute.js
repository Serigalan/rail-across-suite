import { occupancy } from './occupancy.js'
import { runClock, runKey, runTrain } from './timetable.js'

/** Runs kept for a net: beyond them the oldest are made again when asked for. */
export const KEPT = 2000

/** Thrown where a newer request took over: the work for the older one stops there. */
export const GONE = Object.freeze({ gone: true })

/**
 * The runs of a timetable's trains (useRuns): first each train for itself,
 * as they come — `onRun(trainId, run)` told of each —, then the occupancy of
 * the blocks as `dispatch` says; the Map train id → run that comes of it.
 * `byKey` the runs made before on the same net, by what they were run with —
 * read and added to. `simulate(request)` the simulation; `entryOf(train)` the
 * catalogue entry of its vehicle. `gone()` true where the work is no longer
 * wanted: it stops with GONE at the next run. `pause()`, where given, is
 * awaited before each run made — the worker lets a newer request in there.
 */
export async function computeRuns({ record, stations, trains, dispatch, entryOf, simulate, byKey, onRun = () => {}, gone = () => false, pause = null }) {
  const runOf = async (train, holds = [], routes = []) => {
    if (gone()) throw GONE
    const key = holds.length || routes.length ? `${runKey(train, entryOf(train))}|${JSON.stringify(holds)}|${JSON.stringify(routes)}` : runKey(train, entryOf(train))
    if (byKey.has(key)) return byKey.get(key)
    if (pause) await pause()
    if (gone()) throw GONE
    let run
    try {
      run = { key, ...await runTrain(record, stations, train, entryOf(train)?.vehicle ?? null, simulate, holds, routes) }
    } catch (err) {
      run = { key, error: { code: err.code ?? 'internal', message: String(err.message ?? err) } }
    }
    if (byKey.size >= KEPT) byKey.delete(byKey.keys().next().value)
    byKey.set(key, run)
    return run
  }
  for (const train of trains) onRun(train.id, await runOf(train))
  return occupancy(record, trains, runOf, dispatch)
}

/**
 * A run as it crosses to and from a worker: without its clock, whose
 * functions do not cross (structured clone) — `withClock` makes it again.
 */
export const portable = (run) => {
  if (!run?.clock) return run
  const { clock: _clock, ...rest } = run
  return rest
}

/** A run that crossed (portable) with its clock again, as runTrain gave it: the train's own, its start waited for. */
export const withClock = (run, train) => {
  if (!run?.result || !run.route || run.clock || !train) return run
  return { ...run, clock: runClock({ ...train, departure: train.departure + (run.startWait ?? 0) }, run, run.result) }
}
