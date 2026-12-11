import { useEffect, useMemo, useRef, useState } from 'react'
import { simulate } from '@rail-across/running-times'
import { computeRuns, GONE, KEPT, withClock } from './runsCompute.js'
import { cancelRuns, runsInWorker, runsOfWorker } from './runsJob.js'
import { scenarioRuns } from './scenario.js'
import { runKey, runTrain } from './timetable.js'

/**
 * The runs of a timetable's trains over the net — the Fahrplan-Editor's and
 * the Kapazitäts-Sim's (`@rail-across/timetables/runs`), made in a worker
 * (runsWorker.js), off the page's thread, with the simulation module — where
 * the browser has none, or it failed, on the page: first each train for
 * itself, as they come; then the occupancy of the blocks (occupancy.js) as
 * the timetable's `dispatch` says — the conflicts said, or the routes set as
 * the trains ask for them, a train run again where it waits or takes another
 * route. A run is made again only where what it is run with changed — its
 * points, departure, vehicle, margin, where it waits, the routes it is sent
 * over — or when the net is another. Map train id → { key, rows, route,
 * request, properties, result, blocks, conflicts, waits, delay } | { key,
 * problems } | { key, failedAt } | { key, error }; a train not run yet is
 * not in it, one whose blocks are not known yet has none.
 */
export function useRuns(record, stations, trains, catalogue, dispatch) {
  const [runs, setRuns] = useState(() => new Map())
  // the runs of the trains for themselves, by what they were run with: shown at once when they are asked for again
  const made = useRef({ record: null, byKey: new Map() })
  // the catalogue is new on every load; its vehicles, as they are, decide
  const vehicles = catalogue.loading ? null : catalogue.entries.map(e => `${e.key}@${e.version ?? 0}`).join('|')
  const entries = useMemo(() => catalogue.entries, [vehicles])
  // the dispatch as it reads, not as the object it is on each render
  const rules = JSON.stringify(dispatch)
  const settled = useMemo(() => dispatch, [rules])

  useEffect(() => {
    if (vehicles == null) return undefined
    if (made.current.record !== record) made.current = { record, byKey: new Map() }
    const byKey = made.current.byKey
    const entryOf = (train) => entries.find(e => e.key === train.vehicle) ?? null
    const trainOf = new Map(trains.map(tr => [tr.id, tr]))
    const keep = (run) => {
      if (byKey.size >= KEPT) byKey.delete(byKey.keys().next().value)
      byKey.set(run.key, run)
    }
    let gone = false
    let job = null   // the worker's request for this effect
    const next = new Map()
    for (const train of trains) {
      const key = runKey(train, entryOf(train))
      if (byKey.has(key)) next.set(train.id, byKey.get(key))
    }
    setRuns(new Map(next))
    const onPage = async () => {
      const placed = await computeRuns({
        record, stations, trains, dispatch: settled, entryOf, simulate, byKey,
        onRun: (id, run) => { if (!gone && !next.has(id)) { next.set(id, run); setRuns(new Map(next)) } },
        gone: () => gone,
      })
      if (!gone) setRuns(placed)
    }
    const inWorker = async () => {
      job = runsOfWorker(record, { stations, trains, entries, dispatch: settled }, (list) => {
        if (gone) return
        for (const [id, run] of list) {
          const shown = withClock(run, trainOf.get(id))
          keep(shown)
          next.set(id, shown)
        }
        setRuns(new Map(next))
      })
      const placed = await job
      if (gone || !placed) return
      setRuns(new Map(placed.map(([id, run]) => [id, withClock(run, trainOf.get(id))])))
    }
    ;(async () => {
      try {
        if (runsInWorker()) {
          try {
            await inWorker()
            return
          } catch {
            if (gone || runsInWorker()) return
            // the worker failed: the page makes them itself
          }
        }
        await onPage()
      } catch (err) {
        if (!gone && err !== GONE) throw err
      }
    })()
    return () => {
      gone = true
      // the worker stops what it still does for it: the page left, or a newer request follows at once
      if (job) cancelRuns(job.id)
    }
  }, [record, stations, trains, entries, vehicles, settled])

  return runs
}

/** Whether every train of a timetable has its regular run as useRuns makes it: its blocks known, or why it cannot run. */
export const runsSettled = (trains, runs) => trains.every(t => {
  const r = runs.get(t.id)
  return r && (r.blocks || r.problems || r.error || r.failedAt != null)
})

/**
 * The runs of a timetable in a construction scenario on a day (decision 0014;
 * the Baubetriebs-Sim's), made in the background once the regular runs are
 * settled (`regular`, useRuns's on the same net): { runs, busy } — `runs` as
 * scenarioRuns gives them, or null until made. A train run on the net with
 * what is closed for it is kept by what it is run with, so that changing the
 * scenario runs again only what it changes.
 */
export function useScenarioRuns(record, stations, trains, scenario, day, catalogue, dispatch, regular) {
  const [made, setMade] = useState({ key: null, runs: null })
  const kept = useRef({ record: null, byKey: new Map() })
  const vehicles = catalogue.loading ? null : catalogue.entries.map(e => `${e.key}@${e.version ?? 0}`).join('|')
  const entries = useMemo(() => catalogue.entries, [vehicles])
  const settled = runsSettled(trains, regular)
  const key = settled && vehicles != null && scenario && day ? JSON.stringify([scenario, day, dispatch, vehicles]) : null

  useEffect(() => {
    if (key == null) return undefined
    if (kept.current.record !== record) kept.current = { record, byKey: new Map() }
    const byKey = kept.current.byKey
    const entryOf = (train) => entries.find(e => e.key === train.vehicle) ?? null
    let gone = false
    const run = async (rec, train, holds = [], routes = []) => {
      if (gone) throw new Error('gone')
      const k = JSON.stringify([runKey(train, entryOf(train)), rec.closed ?? [], holds, routes])
      if (byKey.has(k)) return byKey.get(k)
      let out
      try {
        out = { key: k, ...await runTrain(rec, stations, train, entryOf(train)?.vehicle ?? null, simulate, holds, routes) }
      } catch (err) {
        out = { key: k, error: { code: err.code ?? 'internal', message: String(err.message ?? err) } }
      }
      if (byKey.size >= KEPT) byKey.delete(byKey.keys().next().value)
      byKey.set(k, out)
      return out
    }
    scenarioRuns(record, trains, scenario, day, { run, regular, dispatch })
      .then(runs => { if (!gone) setMade({ key, runs }) }, err => { if (!gone) throw err })
    return () => { gone = true }
    // the scenario, the day and the dispatch as they read (`key`), not as the objects they are on each render
  }, [key, record, stations, trains, entries, regular])

  return { runs: made.key === key ? made.runs : null, busy: key != null && made.key !== key }
}
