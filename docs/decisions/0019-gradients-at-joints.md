# 0019 — Gradients at track joints: the ends set by height and angle, every node a joint

Status: **accepted** · domain [`core` 6.2](../../schemas/core/6.2.schema.json), computed in
[`crates/track`](../../crates/track/src/joints.rs) (`joints.rs`), the core's
[`track`](../../packages/core/docs/track.md), the Infrastruktur-Editor's [elevation
module](../../apps/layout-tool/docs/modules/elevation.md)

## Decision

1. **A gradient's ends are set by height and angle.** Its first and last point state their height and the angle
   of the gradient there against the horizontal (`angle`, degrees, positive rising with the stations, to 10⁻⁹°),
   in the record and in every document. The next point inwards takes the height that follows from them. A write
   that sets the angle, moves an end's height or a station moves that point; a write that sets the point's height
   itself, makes a new end, or leaves an end without an angle has the angle read from the heights. A point that
   is locked or depends on another is not moved: the angle is read instead. *Gradientenenden* — in the profile's
   tab *Achsinformationen*, with the Höhenplan rules — takes the
   angle typed; the profile labels it at the start and the end. A document of core 6.0 gets it on reading.
2. **What a file states is asked about.** Where a file opened or imported states an angle that puts the next
   point more than 0.5 mm off its height, the editor lists those ends and asks: *Anpassen* — the end's height and
   angle hold, the next point takes the height they give — or *Nicht anpassen* — the heights stay, the angle is
   read from them.
3. **Every node is a joint.** Wherever track ends meet — end to end, through a link, at a turnout's or a
   crossing's node — they are one height (to 0.5 mm). Where a train runs straight on — end to end, through a link,
   from a turnout's toe onto its main route, along either line of a crossing or slip — the gradient runs straight
   across too (to 0.05 ‰); a turnout's branch and a slip's curves take the height alone.
4. **The track written leads.** With every height write the store carries it across every joint of the tracks
   written: every end met takes their height, an end the gradient runs through to their angle too; its next point
   follows, its station stays, and a track of two points carries it on to its next joint. A point that is locked
   or depends on another is not moved, and no track is carried to twice.
5. **A turnout holds its branch, nothing more.** From WA to the ldS the branch follows its main route in the plane
   of the turnout's sleepers ([0021](0021-turnouts-hold-their-branch.md)); beyond the ldS it has a gradient of its
   own. No line through WA and ldS, no toe that leads, no design mode; the turnout's area counts for HP.AR.06 and
   HP.AR.07, and a point depending on another "as an ldS" reads the plane its sleepers span. Points depending on
   others are made in the profile's point view.
6. **A gradient change at a joint.** On the joint itself it is marked (`kink` on the end points, set on every
   point of the joint) and rounded with their radius (`rv`); the marked joint carries the height alone. HP.AR.01
   judges it as any gradient change: above 1 ‰ (4.5 ‰ on a siding) it is rounded, up to there not. Beside the
   joint, it is the next point of either track, and the panel says so: "Neigungswechsel 19,54 m hinter dem
   Übergang mit der Höhe von 201,23 m und einem Ausrundungsradius von 5000 m". Either way its vertical curve may
   reach over the joint into the other track: a track's heights are read on its gradient run on into the track a
   train runs straight on to, so both follow the one parabola; a curve beside a joint has room up to the next
   change beyond it, and the curves either side of a joint must not run into each other.
7. **What is apart is found and brought together.** An angle off its heights, a joint apart in height, apart in
   gradient without a mark, a marked change not rounded as HP.AR.01 asks, curves running into each other — each a
   finding, counted in the rules list and told in full under *Gradientenenden*, where *Angleichen* makes the
   joined track take this one's height and angle.

## Why

- A gradient that breaks at a joint without a vertical curve is a kink in the built track; that it comes from two
  records meeting is no reason to allow it. Carrying the gradient across keeps the profile of a line whole however
  its tracks are cut — through a turnout as much as through a rail joint.
- Height and angle at the ends are what a planner ties a gradient in with: the next point is the value continuity
  leaves free. Read back from a file, the angle is a statement of its own; where it disagrees with the heights,
  only the planner knows which is right.
- Lines through WA and ldS, a leading toe and a mode to take heights over one by one make a turnout's heights hard
  to follow and to edit. One height at the node, the main route's gradient through it and the branch in the plane
  of the sleepers (0021) say what matters; beyond the turnout a branch's gradient is a design value like any other,
  judged by the same rules.
- A change marked on purpose stays possible — a track tying in where the gradient has to change —, but then it
  is a gradient change and the rules for one apply. Beside the joint it needs no mark: the joint itself runs
  straight.

## What it costs

- Domain `core` 6.2 (the angle, the mark), the door's steps from 6.0 and 6.1, the shared vectors and the types.
  `toeLead` and `free` are still allowed in a document and no longer read; a project loses them as it opens.
- A curve reaching over a joint is read on both tracks with two points of the track beyond: a third change within
  the curve is not seen.
- The angle in the record next to the heights that make it: kept one with them by every write, and asked about
  where a file brings them apart.

## Open

- The specification rail-across-1.0 (`docs/format`): `angle` and `kink` in its core, with its next version.
- A route's profile across a joint drawn as one line, the curves reaching over it drawn on both sides.
- In the IFC file a curve reaching over a joint in both tracks' vertical layouts.
