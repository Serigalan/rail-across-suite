// Whether the map's measuring tool (MapMeasure) holds the clicks: while it
// does, what a panel listens for through useMapEvents — placing, picking,
// dragging — hears none of them, and only the tool's own handlers do.

let active = false
/** Whether measuring holds the map's clicks now. */
export const measuringNow = () => active
/** Measuring takes the clicks (true) or gives them back. */
export const setMeasuring = (on) => { active = !!on }

/** The events measuring keeps from everyone else. */
export const HELD_EVENTS = new Set(['click', 'dblclick', 'mousedown', 'mouseup', 'contextmenu', 'touchstart', 'touchend'])
