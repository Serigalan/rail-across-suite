# 0027 — Road axes in the Civil-Tool: drawn as tracks are, their cross section, bridges over tracks and earthwork

Status: **accepted** · domain [`civil` 3.2](../../schemas/civil/3.2.schema.json), computed in
[`crates/road`](../../crates/road/src/lib.rs), the core's [`road`](../../packages/core/docs/road.md), the Civil-Tool's
panel *Straßenachse*

## Decision

1. **A road axis is civil engineering's**, collection `roads` of the layer `civil`, written in the Civil-Tool — not
   a track of the core: no topology, no switches, no rules of the railway, nothing a train runs on. It keeps its
   design elements and gradient as a track keeps them (by column in the document, by row in the record, decision
   0023 did the same for reference axes), so the alignment's commands build and change it as they build tracks.
2. **The Layout-Tool's basic tools, on road axes**: a straight, an arc, a parallel element, a parallel axis, two axes
   joined (the splice of decision 0020, its transitions as long as typed), an axis continued by a straight or an arc
   with a transition before it, its elements edited in a table as a track's are (length and radius by the element's
   role, what follows carried along; no speed, cant or rules), an axis turned round — its gradient with it, its lanes
   and edges on the other side by name, its bridges stationed from the new start —, and the gradient's height points
   with their vertical curves. The table, like the gradient, waits for the commit. The gradient is edited over the map
   as a track's Höhenplan is — the same longitudinal section and table, with the terrain under the axis drawn behind
   it, waiting for the commit as a track's heights do (decision 0017); no locks, no rules. The railway's rules — cant,
   speeds, Regellängen — do not judge a road; its elements carry no cant.
3. **The cross section**: lanes on either side of the axis, each with its width, listed from the axis outwards; an
   edge beyond the outer lane either side; lanes and edges level at the gradient's height. Beyond the edge a slope
   at 1:n — `fill` down to the ground, `cut` up to it, 1:1.5 by default — ends where it meets the ground.
4. **The earthwork is worked out, not kept**: the page fetches the ground's heights across the axis every `step`
   metres in a section every `every` metres from the terrain source chosen, the core works out each section's areas
   exactly for the profile sampled and the volumes by the average of the end areas. Sections with no gradient or no
   ground part the runs and are said; so is a slope that does not meet the ground within the strip asked.
5. **Where a road crosses tracks, a bridge** (`roadBridges`): the road over the railway or the railway over the road,
   one or several tracks crossed or carried, all lanes of the road. It names its road (`civil.roads`) and its tracks
   (`core.tracks`); a road deleted takes its bridges along, a track deleted leaves the bridge without it. A
   reinforced concrete half frame by default. What is not typed is worked out: the clear span from what passes under
   it — the tracks and 3.50 m from each outer axis to the wall, or the road's formation and 1.00 m either side —,
   square and skew by the crossing angle; the deck's depth L/15 (at least 0.50 m) under road traffic, load model 1,
   L/10 (at least 0.70 m) under rail traffic, load model 71 (DIN EN 1991-2); the walls as deep as the deck; the width
   the lanes and caps of 1.75 m, or the tracks and 2.50 m from each outer axis. The clearance asked — 5.70 m over the
   top of rail, 4.70 m for road traffic by default — is checked against the gradients with 0.10 m surfacing on a road
   deck and 0.75 m from the top of rail to a rail deck; the height the gradient would need is said, and it can be
   raised to it. The earthwork leaves out the road on a bridge.

## Why

- A road beside the railway — a crossing replaced, a road moved for the line — is part of the plan, and its
  earthwork is part of the cost; it needs no topology, only its alignment and its cross section.
- One code base per thing (decision 0005): the alignment's construction is the same for a road; the road takes its
  commands and only says what is a road's.
- The earthwork depends on the ground the server fetches, and changes with every edit: kept, it would be a copy.
- A bridge's sizes follow from a few rules of thumb at this stage of a plan; stated, they are to be checked by the
  structural engineer, not worked out here.

## What it costs

- Domain `civil` 3.2: two optional collections; the door's step from 3.1 changes nothing but the version.
- A reference from one civil collection to another: the civil layer no longer names only the core.
- The sizes of a bridge are a preliminary design's; the earthwork counts neither the axis' curvature nor a cross
  fall of the lanes, topsoil or the pavement's depth.

## Open

- A cross fall of the lanes (Dachprofil, one-sided in curves) and its widening in curves.
- Retaining walls on a road; the road in the plan export and the 3D view; a road's own design rules (RAL, RAA).
