// What the plan module needs of numbers and texts, its own so the package
// depends on no app.

/** `v` rounded to `digits` decimals (as a number). */
const roundTo = (v, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits

/**
 * A number as text: `digits` decimals, a decimal comma when `comma` is set, and
 * with `trim` no trailing zeros (2.500 → 2.5, 3.000 → 3).
 */
export function formatNumber(v, { digits = 3, comma = false, trim = false } = {}) {
  let s = roundTo(v, digits).toFixed(digits)
  if (trim && digits > 0) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return comma ? s.replace('.', ',') : s
}

/** A text with its {placeholders} filled; a placeholder without a value stays as it is. */
export function format(text, params = {}) {
  return String(text ?? '').replace(/\{(\w+)\}/g, (all, name) => (name in params ? String(params[name]) : all))
}

/**
 * 171034.7 → "171,0 + 35" — the kilometrage as the survey data writes it:
 * kilometre, hectometre, and the metres counted from that hectometre mark.
 * Before km 0 both parts negative, as the source writes them.
 */
export function formatKm(metres) {
  const negative = metres < 0
  const total = Math.abs(Math.round(metres))
  const km = Math.floor(total / 1000)
  const rest = total - km * 1000
  return `${negative ? '-' : ''}${km},${Math.floor(rest / 100)} + ${negative ? '-' : ''}${rest % 100}`
}

/** White, as the title block's mark draws its rails. */
export const WHITE = '#ffffff'
