# 0024 — Korbbogen neu verbinden: one arc or several between two straights, each as asked, optimized for the deviation or the highest speed

Status: **accepted** · computed in [`optimizer`](../../optimizer/crates/optimizer/src/reconnect_arcs.rs)
(`reconnect_arcs.rs`, `reconnect_adjust.rs`; for the highest speed `reconnect.rs` `Job::fastest`), the request in the
core's [`commands`](../../packages/core/docs/commands.md) (`reconnect.rs`), the Infrastruktur-Editor's *Korbbogen neu
verbinden* (`ReconnectPanel`, `ArcsFields`, `AdjustFields`) — beside it *Bestehende Elemente neu verbinden*, which
searches the curve's shape too ([0029](0029-reconnecting-by-variants.md))

## Decision

1. **Two straights clicked stay.** In *Korbbogen neu verbinden* two straights of one track with at
   least one element between them are the two ends: they keep their lines and are shortened or lengthened, what
   lies between them is replaced. Any other two clicks choose the stretch (the stretch itself, its neighbours
   reshaped).
2. **Between two straights the planner lays the curve out**: as many arcs as wanted (up to eight), each turning
   the way the **sign of its radii** says — + right, − left, as the track's data has them (both radii of one arc of
   one sign). Arcs all of the corner's sign make a compound curve (Korbbogen); arcs of both signs reverse curves
   (Gegenbögen, point 9). Per arc a **radius range** (minimum and maximum, signed;
   one value for a fixed radius), its **cant** (empty: the one proposed for the radius found) and, optionally,
   the **stretch** of the old axis it is held to (from–to in metres from the stretch's start, as the deviation is
   stationed), and optionally its own **speed** and **cant deficiency**. Per joint — before the first arc, between
   two, after the last — a **transition** of its own form (clothoid or Bloss; to begin with the old transition's,
   a clothoid where there was none) and mode: *ab Regellänge* or *ab Mindestlänge* set its shortest length — the
   length the rules give between its two neighbours for that form —, above which the search chooses it freely, up
   to the flattest ramp the Regelwert allows (LP.UB.08 where the cant changes along it, `transition_lengths`
   `longest`); *entfällt* lays none. To begin with the
   stretch's own arcs are offered (consecutive arcs of one radius as one), each with 0.8–1.25 times its radius,
   signed as it turns, and its cant, and a transition from its Regellänge where the stretch has one. The panel
   shows every radius — asked for and found, the neighbours' too — with its sign.
3. **What is free is searched** so that the new axis lies as close to the old one as it can: each radius within its
   range, how the corner's turn is shared among the arcs and each transition's length — least squares first, then the
   largest deviation, the radii rounded to whole metres and the transitions to centimetres at the end (a transition
   left at its shortest stays there). The search starts from the old transitions' lengths where the stretch had them,
   held while each start's radii and shares are found, then all free together from the best; the largest deviation is
   then reduced with the transitions held as they came out. The largest offset from the existing axis is the tolerance
   set; a solution beyond it, or with an arc outside its stretch or shorter than the rules allow, is shown and not
   taken over. The rule catalogue judges it as any other (point 7).
4. **Optimized for the deviation or for the highest speed**, chosen in the dialog. For the deviation the search
   runs at the speed given. For the highest speed it tries the catalogue's design speeds up to a speed given as
   the most it may reach, by bisection, and takes the fastest at which the best solution fits: within the largest
   offset from the existing axis, every arc in its stretch and long enough, the spacing to a neighbour kept where
   one is named, every new arc permitting the speed at the Regelwert of the cant deficiency (with the cant asked
   for, or the one proposed at that speed) and nothing from *Zustimmung erforderlich* on (point 7). At each speed
   the transitions take the lengths the rules give at it, a radius range is narrowed to the radius the speed needs,
   and the solution is the one nearest the existing axis. An arc that names its own speed must permit it with its
   own deficiency (the Regelwert where only a speed is named): its radius range is narrowed to the radius that
   needs, and a solution that falls short is marked not placed. An arc without its own speed runs at the dialog's,
   or at the speed tried; a transition at the faster of its two neighbours' speeds.
5. **The track is written at those speeds**: each new arc and transition keeps the speed it was laid at, and each
   new arc its own cant; a neighbour faster than the speed found goes at it.
6. **The neighbours may be adjusted with the stretch** (*Angrenzende Elemente anpassen*, off to begin with).
   - **Two straights clicked: the straights may turn.** The arc before the first straight and the one after the
     last — each an arc of no switch, directly beside the straight or after a transition — is laid anew from
     its outer end: the far end of a transition of no switch leading into it from the other side (point,
     bearing, curvature there) stays, else the arc's own outer end. The straight's line is where that curve
     leaves it.
   - **Any other stretch: an arc beside it.** It takes another radius and length, its outer end staying; a
     transition of no switch leading into it from the far side keeps its far end.
   - **Per side the planner chooses** *Kreisbogen und Übergangsbögen* — the radius within a range (0.8–1.25 times
     its own to begin with), the arc's length and both transitions' lengths free — or *nur Übergangsbogen*: the
     radius stays; beyond a straight the far transition stays too, the arc only runs on or stops short on its
     circle and the transition to the straight takes another length; beside an arc that transition is the far one.
   - A straight beside the stretch stays on its line, an element of a switch as it is.
   - **What is free is searched together** with what the stretch leaves free, from the best with the neighbours
     as they are, by least squares against the old axis — the old axis then taken from the far end of what is
     adjusted on. Beyond a straight each curve is first fitted on its own, then all together, the radii rounded
     to whole metres and the lengths fitted again in centimetres; beside an arc the lengths in decimetres. Of
     the two, as they are and adjusted, the better one is the answer.
   - The panel names each neighbour's radius, its arc's length and its transitions'; the elements are written
     anew with what the old ones had, an arc with its cant.

7. **A solution is one only where the rules allow it**: up to a warning (the Regelwert missed, the Ermessensgrenze
   kept); from *Zustimmung erforderlich* on it is not offered and cannot be taken over. The searches steer by it —
   a candidate the rules do not allow costs more than any deviation it might win —, and where none found is
   allowed the panel says so and shows what the closest one breaks. Optimized for speed, the speed found is the
   fastest with such a solution.

8. **Which way the new axis may deviate** is set with the tolerance, in stationing direction: to both sides, to
   the left only, to the right only, or each side its own. A side not allowed is held to 5 mm (what the
   construction's own rounding needs). The deviation is measured either side; where one side is held closer
   than the other, what exceeds either side steers the searches; alike on both sides they stay the least
   squares they are. The answer names the largest deviation to the left and to the right.

9. **Reverse curves (Gegenbögen).** Between two arcs of opposite sign the joint is a transition out of the first
   arc to the straight, the **straight between them** (Zwischengerade) and a transition from it into the second,
   both of the joint's mode and form; either none where the joint asks for none. The straight is **fixed** at the
   length the planner gives — **0 m too**, where two transitions (Bloss, say) meet with no straight between — or
   **free** (empty), its length then searched (≥ 0) from the old one's. Two clothoids meeting at 0 m are
   laid as a **Gleisschere** (LP.UB.10): the second ramp at the first one's gradient (l₂ = l₁·u₂/u₁, each at
   least its shortest), the cants at the joint the lift of both rails, signed as each ramp's own
   (u₁ → Δh | −Δh → −u₂); two Bloss transitions simply meet. Offered from the stretch: free, from the
   old straight's length, or held at 0 where the old arcs' transitions met. Such a curve may join two
   **parallel straights** (a Verschwenkung). It is laid from where it begins on the departure's line and the
   sweeps of the arcs between the first and the last, which the search varies with the radii and the lengths;
   the first and the last arc's sweeps close it onto the arrival's line. The answer names per reverse joint the
   transition out, the straight and the transition in.

## Why

- A curve between two straights is often a compound curve; laying one arc where the old track had two moves the
  axis by decimetres, and the planner knows which radii and which ramps the line is to have.
- The ranges and stretches are the planner's constraints, the closeness to the old axis what the search can
  measure — the same split as for one arc.
- Where a line is to be made faster, the question is how fast the existing corridor allows: the deviation is then
  the limit, not the aim.
- Existing transitions are often longer than the rules ask; held at the Regellänge, a new curve cannot follow them,
  and the deviation it leaves is the search's, not the corridor's.
- A compound curve often carries arcs at different speeds — the slower one the reason for the whole reconnection —,
  and its cant deficiency is the designer's choice within the rules.

## What it costs

- With the neighbours adjusted the search has up to eight more variables; a stretch takes a few seconds,
  optimized for speed several times that. The transitions' lengths are bounded only by the old axis and the
  rule catalogue. A neighbour's arc keeps its cant at another radius — the rule
  catalogue says where it no longer fits.
- Between two arcs of one sign no straight is laid (a broken-back curve); such a stretch is laid as a compound
  curve.
- The search is a local one (Nelder–Mead from a few starts): with many arcs and wide ranges it may miss a better
  layout than it finds. It starts from the old arcs where the stretch has as many as asked for.
- A search for the highest speed is several searches for the deviation, one per speed tried: a few seconds in the
  browser (two arcs between two straights about eight), shown as it runs. Bisection takes the speeds below one that
  fits as fitting; where a faster speed fits again above one that does not — longer transitions happening to lie
  better —, it is not found. The speed found is the fastest at the Regelwert of the cant deficiency; the
  Ermessensgrenze is not used for it.
- Each transition is one more variable. Its upper bound comes from the catalogue's rules that bound a transition
  from above; a longer transition the rule check would judge otherwise for another reason is only found by the
  check. An arc's own deficiency above the Regelwert is the designer's choice; the rule check judges it as it would
  any other.
