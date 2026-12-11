import useMapPick, { useSelectedOnMap } from '../../../map/useMapPick'
import { ROADS_AXIS_LAYER, ROADS_HOVER_LAYER, ROADS_SELECTED_LAYER } from '../../../map/roadLayers'
import { loadRoads } from '../../../storage'

/**
 * Picking a road axis on the map (decision 0027), as a track is picked:
 * `onPick({ road, elementIndex }, event)` while `active`; `hover` 'element'
 * or 'track' draws what is under the cursor.
 */
export function useRoadPick({ active = true, onPick, hover = 'element' }) {
  useMapPick({
    active, hover, layers: [ROADS_AXIS_LAYER], hoverLayer: ROADS_HOVER_LAYER,
    onPick: ({ trackId, elementIndex }, e) => {
      const road = loadRoads().find(r => r.id === trackId)
      if (road) onPick?.({ road, elementIndex }, e)
    },
  })
}

/** A road (`{ trackId: road.id }`) or one of its elements drawn as picked while the panel shows it. */
export const useRoadSelected = (selection) => useSelectedOnMap(selection, ROADS_SELECTED_LAYER)

/** The next free name of a road: "Achse 1", "Achse 2", … in the words of `base`. */
export function nextRoadName(base) {
  const taken = new Set(loadRoads().map(r => r.name))
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** How a road is named in a list: its name, else the start of its id. */
export const roadName = (road) => road?.name || road?.id?.slice(0, 8) || '—'
