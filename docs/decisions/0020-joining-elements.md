# 0020 — Joining two elements: a straight and an arc by a transition, two arcs or two transitions by a straight

Status: **accepted** · constructed in the optimizer module
([`optimizer/…/splice.rs`](../../optimizer/crates/optimizer/src/splice.rs)), the pick and the request in
[`crates/commands`](../../crates/commands/src/splice.rs), the Infrastruktur-Editor's *Elemente verbinden → Zwei Gleise
zusammenfügen* ([splice](../../apps/layout-tool/docs/modules/splice.md))

## Decision

1. **A straight and an arc are joined by a transition.** Picked together, the two keep their place: the straight is
   shortened or run on along its line, the arc along its circle, and one transition from curvature 0 to the arc's
   curvature lies between them — in the shape chosen (clothoid or Bloss), its length the one that makes the circle
   it osculates at its end the arc's: the shift `p(L)` equals the distance from the straight to the circle less the
   radius. A circle that touches or cuts the straight, or lies on the side the arc does not curve to, has none, and
   the dialog says so. A new arc of the radius given between the two, transitions either side optional — the
   construction before this decision — stays the other way to choose (*Über einen neuen Bogen*), offered beside
   the transition where a radius is given, and taken over as the setting with *So verbinden*.
2. **Two arcs are joined by a straight**, as before: the common tangent, transitions beside either arc optional;
   one transition straight from one arc to the other stays the other way.
3. **A transition picked at a track's end counts as its arc.** Where a track ends with a transition out of an arc
   down to curvature 0, picking the transition picks the arc, joined at that end, and that side's transition is
   switched on as long and in the shape it had: it is laid again where the construction puts the arc's end. Two
   such transitions picked are two arcs, joined by a straight with the two transitions; a transition and a straight
   are an arc and a straight. A transition at a track's end that leads into nothing (a curvature other than 0
   there) is a point at the end of its track, as before.
4. **The request says which way** (`mixedJoin`: `transition` | `arc`); a request without it — older callers,
   reconnecting — gets the new arc alone, as before.

## Why

- A straight running into an arc is what a transition is for: the planner has both elements where they want them,
  and the one element that follows from them is the transition. A new arc between them changes the curve the
  planner drew.
- A transition at a track's end belongs to the arc before it; joining from it means moving where the arc ends,
  and the transition with it.

## What it costs

- One more construction in the splice, judged by the rule catalogue as every other; the reference answers of the
  former service stay what they were (requests without `mixedJoin`).
- A straight and an arc whose circle does not leave room beside the straight cannot be joined directly; the new arc
  remains for them.
