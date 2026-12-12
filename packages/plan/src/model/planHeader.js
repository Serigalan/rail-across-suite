import { storedImage } from './planImage'

/**
 * The editable fields of a plan's title block. The parties follow the columns
 * of the block from left to right; `signs` is whether a party gets the lines
 * for place, date and signature until the user says otherwise.
 */
export const PARTIES = [
  { key: 'owner',      labelKey: 'plan_party_owner',      signs: true },
  { key: 'lead',       labelKey: 'plan_party_lead',       signs: true },
  { key: 'contractor', labelKey: 'plan_party_contractor', signs: false },
  { key: 'planner',    labelKey: 'plan_party_planner',    signs: true },
]
export const STAFF = [
  { key: 'drawn',    labelKey: 'plan_staff_drawn' },
  { key: 'edited',   labelKey: 'plan_staff_edited' },
  { key: 'checked',  labelKey: 'plan_staff_checked' },
]

const BLOCK_STYLES = ['compact', 'full']

const pad = (n) => String(n).padStart(2, '0')

/** Today as the date input holds it (yyyy-mm-dd), in local time. */
export const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * A date as the calendar input takes it. Earlier versions kept what was
 * typed — 01/2026, 15.01.2026 — which becomes the day it names (the first of
 * the month where only the month was given); anything else stays as it was.
 */
export function toIsoDate(value) {
  const v = String(value ?? '').trim()
  let m = /^(\d{1,2})\/(\d{4})$/.exec(v)
  if (m) return `${m[2]}-${pad(m[1])}-01`
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v)
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`
  return v
}

const emptyHeader = () => ({
  style: 'compact',
  subtitle: '',
  range: '',
  code: '',
  sketch: null,
  // The head of the compact block: an own logo and name (a railway's, say) instead of the suite's.
  // `noName`: with an own logo, the logo alone.
  brand: { name: '', logo: null, logoHeight: null, noName: false },
  // Whether the title block names the reference systems by their EPSG codes.
  showEpsg: true,
  // The compact block's three rows of content in the user's words; an empty one keeps its preset.
  lines: ['', '', ''],
  parties: Object.fromEntries(PARTIES.map(p => [p.key, { address: '', logo: null, signs: p.signs }])),
  staff: Object.fromEntries(STAFF.map(s => [s.key, { date: '', name: '' }])),
})

/** Stored header merged over the empty one, so a field added later is never missing. */
export const normalizeHeader = (stored) => {
  const base = emptyHeader()
  return {
    style: BLOCK_STYLES.includes(stored?.style) ? stored.style : 'compact',
    subtitle: stored?.subtitle ?? '',
    range: stored?.range ?? '',
    code: stored?.code ?? '',
    // The pictures as pictures only: whatever else a member wrote there is none (planImage.js).
    sketch: storedImage(stored?.sketch),
    showEpsg: stored?.showEpsg !== false,
    brand: { ...base.brand, ...stored?.brand, logo: storedImage(stored?.brand?.logo) },
    lines: [0, 1, 2].map(k => String(stored?.lines?.[k] ?? '')),
    parties: Object.fromEntries(PARTIES.map(p => [p.key, {
      ...base.parties[p.key], ...stored?.parties?.[p.key], logo: storedImage(stored?.parties?.[p.key]?.logo),
    }])),
    staff: Object.fromEntries(STAFF.map(s => {
      const row = { ...base.staff[s.key], ...stored?.staff?.[s.key] }
      return [s.key, { ...row, date: toIsoDate(row.date) }]
    })),
  }
}

/**
 * How much of the title block is filled in, as the chosen kind states it:
 * { filled, of } — the compact block its head (own logo or name) and who drew and checked it, the full one
 * besides range, subtitle, code, every party, the sketch and all the staff.
 */
export function headerFilled(header) {
  const staff = (keys) => keys.map(k => !!(header.staff?.[k]?.name || header.staff?.[k]?.date))
  const marks = header.style === 'full'
    ? [!!header.range, !!header.subtitle, !!header.code,
      ...PARTIES.map(p => !!(header.parties?.[p.key]?.address || header.parties?.[p.key]?.logo)),
      !!header.sketch, ...staff(STAFF.map(s => s.key))]
    : [!!(header.brand?.name || header.brand?.logo), ...staff(['drawn', 'checked'])]
  return { filled: marks.filter(Boolean).length, of: marks.length }
}
