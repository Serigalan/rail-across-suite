// The colours of the design speeds, the same in the Lageplan of the map
// (Trassenbänder) and in the plan given out (Planausgabe): a gradient blue,
// green, yellow, red, laid over the speeds that are shown — the slowest blue,
// the fastest red and every one between at its own place, evenly apart, so
// that even 60, 70 and 80 km/h are three colours plainly apart.

/** The colours the gradient runs through, evenly apart: blue, green, yellow, red. */
const STOPS = [[0x1c, 0x5f, 0xd6], [0x2e, 0x9e, 0x3a], [0xf2, 0xc2, 0x00], [0xd7, 0x26, 0x1e]]
/** No speed. */
const NONE = '#455a64'

const hex = (rgb) => `#${rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')}`

/** The gradient's colour at `p` from 0 (blue) to 1 (red). */
export function gradientColor(p) {
  const q = Math.min(1, Math.max(0, p)) * (STOPS.length - 1)
  const i = Math.min(STOPS.length - 2, Math.floor(q))
  const k = q - i
  return hex(STOPS[i].map((c, j) => c + (STOPS[i + 1][j] - c) * k))
}

/**
 * The colour of each of the speeds shown [km/h]: a function of a speed. The
 * distinct speeds take the gradient in order, evenly apart — two blue and red,
 * three blue, between green and yellow, red; one alone green. A speed not among
 * them is placed between its neighbours.
 */
export function speedScale(speeds) {
  const steps = [...new Set(speeds.filter(v => Number.isFinite(v) && v > 0))].sort((a, b) => a - b)
  if (!steps.length) return () => NONE
  if (steps.length === 1) return (v) => (Number.isFinite(v) ? gradientColor(1 / 3) : NONE)
  const at = new Map(steps.map((v, i) => [v, i / (steps.length - 1)]))
  return (v) => {
    if (!Number.isFinite(v)) return NONE
    if (at.has(v)) return gradientColor(at.get(v))
    const i = steps.findIndex(s => s > v)
    if (i <= 0) return gradientColor(i === 0 ? 0 : 1)
    const [a, b] = [steps[i - 1], steps[i]]
    return gradientColor((i - 1 + (v - a) / (b - a)) / (steps.length - 1))
  }
}
