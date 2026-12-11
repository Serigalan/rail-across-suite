# 0029 — Reconnecting by variants: many curves laid, the fastest, the closest and a compromise offered

Status: **accepted** · computed in [`optimizer`](../../optimizer/crates/optimizer/src/reconnect_arcs/variants.rs)
(`reconnect_arcs/variants.rs`, op `reconnect_variants`), shared out among several workers by
`apps/layout-tool/src/core/utils/optimizer/` (`optimizerPool.js`, `reconnectVariants.js`), the Infrastruktur-Editor's
*Bestehende Elemente neu verbinden* (`ReconnectVariantsPanel`)

## Decision

1. **Two dialogs.** In *Korbbogen neu verbinden* ([0024](0024-reconnecting-with-several-arcs.md)) the arcs, their
   ranges and transitions are laid out by hand and one search fits them. *Bestehende Elemente neu verbinden* is a
   dialog of its own below it: it searches the shape of the curve too, by variants.
2. **Only between two straights.** The straight before the stretch and the one after it are clicked; they stay.
3. **A variant** is a topology and a start: how many arcs — the old count ± 2, 1 to 8, each run of arcs turning
   one way kept (an S-curve stays one); none more than the old count where the dialog does not allow arcs to be
   added —, a design speed between the one asked for and the cap (half the variants
   at the one asked for, where the closest curves lie; the others the slower the likelier), between reverse arcs
   a straight or none (two clothoids then laid as a Gleisschere, LP.UB.10), and a start near the old curve,
   shaken, the transitions' stretches drawn. The cants, the joints' forms and their shortest lengths are each
   chosen **one way for the whole variant**, so that what belongs together comes together:
   - the cants — none above the most the dialog allows, where it gives one, the model's proposals included —: the
     model's; half the arcs about the model's (± 30 mm); each arc the least that permits the speed at its old radius;
     or — the likeliest — one cant through each run of arcs turning one way, from its first arc needing cant to its
     last, the most of their least (the transitions between them then turn only and are short); the least ones at
     times up to 10 mm lower (the radii then a little wider) or higher;
   - the forms (as the dialog allows): each joint drawn (a clothoid, a Bloss curve or none); all one; or a Bloss
     curve where the cant changes and a clothoid where it does not;
   - the shortest lengths: each drawn, all at the Regellänge or all at the Mindestlänge.

   Variants are drawn from a seeded generator: a run gives the same answer every time.
4. **Each variant is fitted briefly** (the radii and the shape, the transitions as drawn, against the old axis
   every 5 m) and **kept** where, measured every 0.5 m, it lies within the deviation allowed (either side its own),
   its arcs are long enough and permit the speed at the Regelwert, the spacing to a neighbour is kept where one is
   named and the catalogue finds nothing from *Zustimmung erforderlich* on. A curve kept is credited with the
   highest catalogue speed up to the cap it permits as laid — its arcs with their cants, every element judged at
   that speed. One that misses only the deviation allowed, by no more than three times it, is not kept but may
   still be refined (point 5): a brief fit leaves a good topology often a few centimetres too far.
5. **The 30 fastest of those kept and the 30 closest of all** — those just beyond the deviation allowed too —
   (how much of the deviation allowed they take) are refined. One chosen for its closeness is first brought
   closer: 12 changes tried one after the other — at a joint the other form, the other shortest length, a
   transition or none; the cants all 5 mm higher or lower; an arc its neighbour's cant —, each fitted briefly and
   taken on where it lies closer (one chosen for its speed too only where it is not slower). Then **5
   sub-variants**: at the speed it reached with its cants as laid, its cants lowered alike by 5 and by 10 mm where
   its arcs at their widest still permit the speed (shorter ramps; else shaken), with the cants the model
   proposes there, and one speed higher — and where it was changed, as chosen too. Each is fitted by least
   squares with its transitions' lengths free, then for the largest deviation. The best of them that is kept —
   the fastest for one chosen for its speed, else the closest — is finished: radii to whole metres, transitions
   to centimetres, kept only if still kept.
6. **Three are offered**: the fastest, the closest, and the best compromise — of the Pareto front between speed
   and deviation the one furthest on both, each scaled to what lies between the closest and the fastest. Each is
   written at its speed.
7. **The work is shared out**: the stages answer what the next is handed (`sample` variants `from..to`, `select`,
   `refine` each chosen, `pick`), so that the app runs them in several workers at once — the cores less one, 1 to
   8, each its own module. The module computes everything; the app only shares out and gathers. No WebAssembly
   threads (they would need cross-origin isolation of the page) and nothing on a server.

## Why

- A hand-laid topology finds the best curve of that topology; whether two arcs or three, a Bloss curve or a
  clothoid, a Gleisschere or a straight would do better is what the user had to try out. Many variants try it.
- Speed and closeness pull apart; offering the two ends and the middle lets the user choose with the trade-off in
  view.

## What it costs

- 1000 variants are some 40–110 s of one core (about 40–110 ms each, the more arcs the longer) and the refining
  some 4 s per chosen (the 12 changes, then least squares and the largest deviation for each sub-variant); on six
  cores a run takes one to two minutes, shown stage by stage and stoppable.
- Variants are drawn, not enumerated: a topology may go untried, and a run with a different seed may find another
  curve. Where the old axis leaves little room most variants miss the deviation allowed (the counts of what was
  dropped, and why, are shown).
- A variant's cants and transitions are judged at the speed it is credited with only as laid; refining lays it
  again at that speed.
