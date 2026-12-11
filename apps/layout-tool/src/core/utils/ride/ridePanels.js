/**
 * The panels of the diagrams: the curves each draws, its limits (by criterion,
 * signed), those that hold instead in the switches' stretches, which
 * findings it shades, `digits` its values are read to; `needs` a curve the panel is drawn only with (the
 * highest speeds, once they are worked out), `compare` two curves whose
 * difference is shaded — the first above the second, the first below it.
 */
export const RIDE_PANELS = [
  { id: 'curvature', unit: '1/km', lines: [['curvature', 'track']], limits: [], criteria: [], digits: 3 },
  { id: 'cant', unit: 'mm', lines: [['cant', 'track']], limits: [], criteria: [], digits: 0 },
  { id: 'vmaxModel', unit: 'km/h', lines: [['vmaxPoint', 'point'], ['vmaxModel', 'model']], limits: [], criteria: [], positive: true, needs: 'vmaxModel', digits: 0 },
  { id: 'vmaxRule', unit: 'km/h', lines: [['vmaxRulePoint', 'rulePoint'], ['vmaxModel', 'modelDashed']], limits: [], criteria: [], positive: true, needs: 'vmaxRulePoint', compare: ['vmaxModel', 'vmaxRulePoint'], digits: 0 },
  { id: 'lateral', unit: 'm/s²', lines: [['lateral', 'coach']], limits: [['lateral', 1], ['lateral', -1]], criteria: ['lateral'] },
  { id: 'step', unit: 'm/s²', lines: [['step', 'coach']], limits: [['step', 1]], switchLimits: [['switchStep', 1]], criteria: ['step'], positive: true },
  { id: 'jerk', unit: 'm/s³', lines: [['jerk', 'coach']], limits: [['jerk', 1], ['jerk', -1]], switchLimits: [['switchJerk', 1], ['switchJerk', -1]], criteria: ['jerk'] },
  { id: 'rollRate', unit: '°/s', lines: [['rollRate', 'coach']], limits: [['rollRate', 1], ['rollRate', -1]], criteria: ['rollRate'] },
  { id: 'rollAcceleration', unit: 'm/s²', lines: [['rollAcceleration', 'coach']], limits: [['rollAcceleration', 1], ['rollAcceleration', -1]], criteria: ['rollAcceleration'] },
  { id: 'force', unit: 'kN', lines: [['forceRigid', 'rigid'], ['force', 'coach']], limits: [['force', 1], ['force', -1]], criteria: ['force'] },
  { id: 'travel', unit: 'mm', lines: [['travel', 'coach']], limits: [['travel', 1], ['travel', -1]], criteria: ['travel'] },
  { id: 'twist', unit: 'mm/m', lines: [['twistPivots', 'pivots'], ['twistWheelbase', 'wheelbase']], limits: [['twist', 1], ['twist', -1]], criteria: ['twist'], everywhere: true },
  { id: 'freightLateral', unit: 'm/s²', lines: [['lateralSlow', 'slow'], ['lateralFast', 'fast']], limits: [['freightLateral', 1], ['excess', -1]], criteria: ['freightLateral', 'excess'] },
  { id: 'freightForce', unit: 'kN', lines: [['forceSlow', 'slow'], ['forceFast', 'fast']], limits: [['freightForce', 1], ['freightForce', -1]], criteria: ['freightForce'] },
]

/** The switches' stretches of a way within [from, to]: [[a, b]] in way metres. */
export function switchZonesIn(answer, from, to) {
  return (answer.switchZones ?? [])
    .map(z => [Math.max(from, z.from.offset), Math.min(to, z.to.offset)])
    .filter(([a, b]) => b > a)
}

/**
 * The limit lines a panel draws over [from, to]: [{ value, from, to, switch }]
 * — its limits along the line, and in the switches' stretches those that hold
 * there instead, where it has such.
 */
export function limitRuns(panel, answer, from, to) {
  const value = ([id, sign]) => (answer.limits?.[id] ?? 0) * sign
  const zones = panel.switchLimits ? switchZonesIn(answer, from, to) : []
  if (!zones.length) return panel.limits.map(l => ({ value: value(l), from, to, switch: false }))
  const outside = []
  let at = from
  for (const [a, b] of zones) {
    if (a > at) outside.push([at, a])
    at = Math.max(at, b)
  }
  if (at < to) outside.push([at, to])
  return [
    ...panel.limits.flatMap(l => outside.map(([a, b]) => ({ value: value(l), from: a, to: b, switch: false }))),
    ...panel.switchLimits.flatMap(l => zones.map(([a, b]) => ({ value: value(l), from: a, to: b, switch: true }))),
  ]
}

/** The panels an answer can draw: those whose curve they need is in its series. */
export function panelsFor(answer) {
  const series = answer?.series ?? {}
  return RIDE_PANELS.filter(p => !p.needs || (series[p.needs] ?? []).some(v => v != null))
}

/**
 * The stretches where the first curve of `compare` lies above the second
 * (`faster`) or below it (`slower`): [{ from, to, kind }] between the stations.
 */
export function compareRuns(xs, a, b) {
  const out = []
  for (let i = 0; i + 1 < xs.length; i++) {
    const p = a?.[i], q = b?.[i]
    if (p == null || q == null || p === q) continue
    const kind = p > q ? 'faster' : 'slower'
    const last = out[out.length - 1]
    if (last && last.kind === kind && Math.abs(last.to - xs[i]) < 1e-9) last.to = xs[i + 1]
    else out.push({ from: xs[i], to: xs[i + 1], kind })
  }
  return out
}
