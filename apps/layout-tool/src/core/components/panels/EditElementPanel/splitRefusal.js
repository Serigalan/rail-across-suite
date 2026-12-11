/** The shortest piece a cut leaves (the core's MIN_PIECE), in metres. */
export const MIN_PIECE = 0.01

export const isBloss = (el) => el?.elementType === 'transition' && el.transitionType === 'bloss'

/** Why a cut at `s` metres along `el` cannot be made, as a text key, or null. */
export function splitRefusal(el, s) {
  if (!el) return 'split_element_pick'
  if (el.switchId) return 'split_element_switch'
  if (isBloss(el)) return 'split_element_bloss'
  const length = el.length ?? 0
  if (!Number.isFinite(s) || s < MIN_PIECE || s > length - MIN_PIECE) return 'split_element_range'
  return null
}
