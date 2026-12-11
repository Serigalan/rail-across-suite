import { runOptimizerPool } from './optimizerPool'

// "Bestehende Elemente neu verbinden" by variants (decision 0029): the stages
// of the optimizer's `reconnect_variants` (optimizer/…/reconnect_arcs/variants.rs)
// shared out among the workers — the variants in parts, each chosen refined on
// its own —, what each stage answers handed to the next. Everything computed
// is the module's; here the work is only shared out and gathered.

/** How many variants a run tries. */
export const VARIANTS = 1000
/** How many variants one request lays: small enough to share out, large enough not to read the old axis too often. */
const PART = 40

const REASONS = ['tolerance', 'placed', 'rules', 'spacing']

/**
 * The fastest, the closest and the best compromise of `count` variants for
 * `request` (a `reconnect` request between two straights, with `variants:
 * { speedCap, forms }`): the module's answer — { solutions, tolerance } or
 * { error } — with `stats` { tried, laid, kept, rejected, chosen, refined }.
 * `onProgress({ stage, done, total })` as the stages go: 'sample', 'select',
 * 'refine', 'pick'. `keep`: how many of the fastest and of the closest are
 * refined (the module's 30 unless given). `run(requests, { signal, onDone })` computes the requests
 * (the worker pool unless given).
 */
export async function runReconnectVariants(request, { count = VARIANTS, seed = 1, keep, signal, onProgress, run } = {}) {
  const compute = run ?? ((requests, opts) => runOptimizerPool('reconnect_variants', requests, opts))
  const at = (variants) => ({ ...request, variants: { ...request.variants, ...variants } })
  const progress = (stage) => (done, total) => onProgress?.({ stage, done, total })
  const firstError = (answers) => answers.find(a => a?.error)

  const parts = []
  for (let from = 0; from < count; from += PART) parts.push(at({ stage: 'sample', seed, from, to: Math.min(count, from + PART) }))
  onProgress?.({ stage: 'sample', done: 0, total: parts.length })
  const sampled = await compute(parts, { signal, onDone: progress('sample') })
  const failed = firstError(sampled)
  if (failed) return failed
  // Those kept and those just beyond the tolerance, which refining may bring within.
  const found = sampled.flatMap(a => a.found ?? [])
  const rejected = Object.fromEntries(REASONS.map(k => [k, sampled.reduce((sum, a) => sum + (a.rejected?.[k] ?? 0), 0)]))
  const stats = {
    tried: sampled.reduce((sum, a) => sum + (a.tried ?? 0), 0),
    laid: sampled.reduce((sum, a) => sum + (a.laid ?? 0), 0),
    kept: sampled.reduce((sum, a) => sum + (a.kept ?? 0), 0), rejected, chosen: 0, refined: 0,
  }
  if (!found.length) return { error: 'reconnect_variants_none', stats }

  onProgress?.({ stage: 'select', done: 0, total: 1 })
  const [selected] = await compute([at({ stage: 'select', found, ...(keep ? { keep } : {}) })], { signal })
  if (selected?.error) return { ...selected, stats }
  const chosen = selected.chosen ?? []
  stats.chosen = chosen.length

  onProgress?.({ stage: 'refine', done: 0, total: chosen.length })
  const refinedParts = await compute(chosen.map(c => at({ stage: 'refine', chosen: [c] })), { signal, onDone: progress('refine') })
  const failedRefine = firstError(refinedParts)
  if (failedRefine) return { ...failedRefine, stats }
  const refined = refinedParts.flatMap(a => a.refined ?? [])
  stats.refined = refined.length
  if (!refined.length) return { error: 'reconnect_variants_none', stats }

  onProgress?.({ stage: 'pick', done: 0, total: 1 })
  const [picked] = await compute([at({ stage: 'pick', refined })], { signal })
  return { ...picked, stats }
}
