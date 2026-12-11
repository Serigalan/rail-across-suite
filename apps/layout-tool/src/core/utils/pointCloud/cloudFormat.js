import { FILE_CRS_OPTIONS } from '@rail-across/core/geometry'

// How the point cloud dialog states numbers, and which planes it offers.

/** Every plane a cloud may be stated in: any a file may be. */
export const CLOUD_CRS = FILE_CRS_OPTIONS.map(o => o.code)

const oneDecimal = { maximumFractionDigits: 1 }

/** Bytes in MB. */
export const mb = (bytes) => `${(bytes / 1e6).toLocaleString(undefined, oneDecimal)} MB`

/** Bytes in MB, or in GB from one GB on. */
export const sizeText = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toLocaleString(undefined, oneDecimal)} GB` : mb(bytes))

/** A length [m] as the eye reads it: „0,1 mm“, „2,8 mm“, „2 cm“, „1,5 m“. */
export function lengthText(m) {
  const at = (v, unit, digits) => `${v.toLocaleString(undefined, { maximumFractionDigits: digits })} ${unit}`
  if (m < 0.01) return at(m * 1000, 'mm', m < 0.001 ? 2 : 1)
  if (m < 1) return at(m * 100, 'cm', 1)
  return at(m, 'm', 2)
}

/** A count with the thousands grouped. */
export const count = (n) => Number(n).toLocaleString()

/** Seconds as „3 min 05 s“ or „42 s“, „…“ while not known. */
export function duration(s) {
  if (s == null || !Number.isFinite(s)) return '…'
  const m = Math.floor(s / 60), sec = Math.round(s % 60)
  return m ? `${m} min ${String(sec).padStart(2, '0')} s` : `${sec} s`
}

/**
 * The coordinate system an E57 file states, short enough for the dialog: a
 * WKT's name with its EPSG code (the outermost one comes last in WKT 1 and 2),
 * anything else as written, cut.
 */
export function crsHint(text) {
  const name = text.match(/^\s*[A-Z_0-9]+\s*\[\s*"([^"]+)"/)?.[1]
  const code = [...text.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)].at(-1)?.[1]
  if (name) return code ? `${name} (EPSG:${code})` : name
  return text.length > 120 ? `${text.slice(0, 119)}…` : text
}

/** The levels the server makes, their voxel [m] (L0 the original: none). */
export const CLOUD_LEVELS = [
  { level: 0, voxel: null }, { level: 1, voxel: 0.02 }, { level: 2, voxel: 0.08 }, { level: 3, voxel: 0.32 }, { level: 4, voxel: 1.28 },
]

/** Thinning before an upload is suggested once it sends at most this share of the file. */
export const THIN_SUGGESTED = 0.5

/**
 * What thinning a file before it is uploaded gives, at `voxel` (null: every
 * point, only packed as LAZ), from what the upload form has read of it
 * (`resolution`, readFileResolution's, may be missing): whether it is
 * `possible` (not for a LAZ kept whole: nothing to gain), whether it is
 * `suggested` (half the bytes or fewer), the bytes sent about, and for each
 * level whether it is `full` — as fine as its own voxel —, else the spacing
 * its points will have. The levels the runs read (L1) coarser: `runsCoarse`.
 */
export function thinPlan({ header, fileSize, resolution, voxel }) {
  const laz = header?.format !== 'e57' && !!header?.compressed
  const possible = !!header && (voxel != null || !laz)
  const estimate = resolution?.estimates?.find(e => (e.voxel ?? null) === (voxel ?? null))
  const send = estimate ? estimate.laz : null
  const levels = CLOUD_LEVELS.map(({ level, voxel: own }) => ({
    level, voxel: own, full: voxel == null || (own != null && own >= voxel - 1e-9), spacing: voxel,
  }))
  return {
    possible,
    send,
    saving: send != null && fileSize > 0 ? Math.max(0, 1 - send / fileSize) : null,
    suggested: possible && send != null && send <= THIN_SUGGESTED * fileSize,
    levels,
    runsCoarse: voxel != null && voxel > 0.02 + 1e-9,
  }
}

/** The name a delivery thinned before its upload goes under: its own, as a LAZ file. */
export const thinnedName = (name) => `${name.replace(/\.(laz|las|e57)$/i, '')}.laz`
