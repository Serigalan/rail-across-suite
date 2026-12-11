import { useSyncExternalStore } from 'react'
import { angleMisfits, currentProject, hiddenKmLines, hiddenTracks, lastStep, mapStage, redoStep, subscribe, undoStep } from '../storage'

// The open project, read through a subscription (R1.4): a component that uses
// one of these renders again after every write and every undo, and only reads
// what is there now. The store is immutable, so each part keeps its identity
// until something changes it — a component reading the switches is not
// re-rendered by a height edit of a track.

const EMPTY = Object.freeze([])

/** The open project (hydrated), or null. */
export function useProject() {
  return useSyncExternalStore(subscribe, currentProject, currentProject)
}

const part = (key) => () => currentProject()?.[key] ?? EMPTY

const tracksOf = part('tracks')
const switchesOf = part('switches')
const platformsOf = part('platforms')
const axisSurveysOf = part('axisSurveys')
const referenceAxesOf = part('referenceAxes')
const routesOf = part('routes')
const roadsOf = part('roads')
const roadBridgesOf = part('roadBridges')
export const useTracks = () => useSyncExternalStore(subscribe, tracksOf, tracksOf)
export const useSwitches = () => useSyncExternalStore(subscribe, switchesOf, switchesOf)
export const usePlatforms = () => useSyncExternalStore(subscribe, platformsOf, platformsOf)
export const useAxisSurveys = () => useSyncExternalStore(subscribe, axisSurveysOf, axisSurveysOf)
export const useReferenceAxes = () => useSyncExternalStore(subscribe, referenceAxesOf, referenceAxesOf)
export const useRoutes = () => useSyncExternalStore(subscribe, routesOf, routesOf)
/** The road axes of the civil layer (decision 0027). */
export const useRoads = () => useSyncExternalStore(subscribe, roadsOf, roadsOf)
/** The bridges where a road crosses a track (decision 0027). */
export const useRoadBridges = () => useSyncExternalStore(subscribe, roadBridgesOf, roadBridgesOf)
const structuresOf = Object.fromEntries(['bridges', 'retainingWalls', 'noiseBarriers'].map(k => [k, part(k)]))
/** The civil structures of a kind: 'bridges', 'retainingWalls' or 'noiseBarriers' (decision 0008). */
export const useStructures = (kind) => useSyncExternalStore(subscribe, structuresOf[kind], structuresOf[kind])
/** The ids of the tracks hidden on the map (a Set, kept on this device). */
export const useHiddenTracks = () => useSyncExternalStore(subscribe, hiddenTracks, hiddenTracks)

/** The construction stage the map shows, or null for all of them (decision 0007). */
export const useMapStage = () => useSyncExternalStore(subscribe, mapStage, mapStage)

/** The line numbers of the project's kilometrage lines hidden on the map (a Set, kept on this device). */
export const useHiddenKmLines = () => useSyncExternalStore(subscribe, hiddenKmLines, hiddenKmLines)
/** The gradient ends whose stated angle and heights disagree, still to be asked about (decision 0019). */
export const useAngleMisfits = () => useSyncExternalStore(subscribe, angleMisfits, angleMisfits)
/** The step undo would take back and the one redo would bring again: { before, after }, or null. */
export const useUndoStep = () => useSyncExternalStore(subscribe, undoStep, undoStep)
export const useRedoStep = () => useSyncExternalStore(subscribe, redoStep, redoStep)
/** The last step taken, undone or redone: { serial, kind, before, after }, or null. */
export const useLastStep = () => useSyncExternalStore(subscribe, lastStep, lastStep)
