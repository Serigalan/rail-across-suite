# optimizer — the track optimizer

`src/core/utils/optimizer/` · needs nothing of the other modules

The computations that build or change an alignment against the rule catalogue (decision 0005 of the suite):
"Zwei Gleise zusammenfügen" with or without a spacing to another track, "Korbbogen neu verbinden", "Bestehende
Elemente neu verbinden" by variants (decision 0029 of the suite),
optimizing a track or one of its curves, the alignment and gradient fit from measured axis points.
They are Rust — `optimizer/` of the repository, built to WebAssembly by `npm run optimizer` into
`public/optimizer-module/` — and run in a worker here, off the page's thread, in both builds. The requests are the
core's (`commands` `spliceRequest`, `reconnectRequest`,
`optimizeRequest` and `survey` `alignRequest` — in Rust, `crates/commands` and `crates/survey`), and so is reading the
answers.

The module rechecks nothing of the app's rules on its own account: the worker hands it the catalogue the app
bundles (`CATALOGUE` of `@rail-across/core/rules`) with the first request, and it applies that. Its rule check
is a second implementation beside `packages/core/src/rules`, held to the same answers by the shared vectors
(`packages/core/constraints/tests/`).

## Files

| File | What it does |
|---|---|
| `optimizerJob.js` | `runOptimizer(op, request, { signal })`: one worker kept between requests; a request given up takes the worker with it. Rejects where the module cannot answer (`optimizer_missing`, `internal`, `invalid_request`) |
| `optimizerWorker.js` | The worker: fetches the module beside the page once, hands it the catalogue, runs each request |
| `optimizerRun.js` | The module's interface without a bindings generator: one message's JSON (`{ op, catalogue?, request }`) into its memory, the answer's out |
| `optimizerPool.js` | `runOptimizerPool(op, requests, { signal, onDone, size })`: several workers at once (the cores less one, 1 to 8), each its own module, kept between runs; the answers in the requests' order. A run given up or failing takes its workers with it |
| `reconnectVariants.js` | `runReconnectVariants(request, { count, seed, signal, onProgress })`: the stages of `reconnect_variants` shared out among the pool — the variants in parts of 40, each chosen refined on its own —, the answer with `stats` |
| `optimizerRulebooks.js` | The catalogue the module applies and its limits at both levels, for the rulebook popup |

## Operations

| `op` | Request | Answer |
|---|---|---|
| `splice` | `spliceRequest`, with `clearance` (`ref`, `dMin`, `profile`, `maximize`, …) where a spacing is kept | `{ solutions, requested? }` or `{ error, params, lengths }` |
| `reconnect` | `reconnectRequest` | `{ solutions, tolerance }` or `{ error, params }` |
| `optimize` | `optimizeRequest` | `{ elements, report, variant, vBestand, vBaseline, vNeu, … }` or `{ error: 'unsupported_topology', message }` |
| `align` | `alignRequest` | `{ stations, kappa, straights, curves, elements, offsets, gradient, elementCants, … }`, with `error` where no chain fits |
| `reconnect_variants` | `reconnectRequest` between two straights with `variants: { stage, speedCap, forms, maxCant?, moreArcs?, … }` (`maxCant` the most cant [mm], `moreArcs: false` no more arcs than the old curve) — `sample` (`seed`, `from`, `to`), `select` (`found`), `refine` (`chosen`), `pick` (`refined`) | per stage `{ found, tried, laid, kept, rejected }` (`found` the kept and those just beyond the tolerance, each with `kept`), `{ chosen }`, `{ refined }`, `{ solutions, tolerance }` (each `reconnect.role` `fastest`, `closest` or `balanced`) or `{ error, params }` |
| `limits` | — | `{ id, name, version, grenzwerte: { reg, discretion } }` |

## Tests

The Rust side is held to what the Python service it replaced answered: 243 splice requests, the spacing cases and the
reconnect round trips, the optimizer on the service's test tracks, the alignment fits
(`optimizer/crates/optimizer/tests/`). Here `splice.test.js`, `optimize.test.js` and
`spliceRemedies.test.js` of [splice](splice.md) run the module cargo built (`src/core/test/optimizerModule.js`, skipped
where there is none) on the app's own cases and build the tracks the answers lead to.
