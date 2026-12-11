# 0023 — Reference axes with their design elements and gradient, not points

Status: **accepted** · domain [`civil` 3.2](../../schemas/civil/3.2.schema.json), computed in
[`crates/survey`](../../crates/survey/src/reference.rs) (`reference.rs`, `shift.rs`), the core's
[`survey`](../../packages/core/docs/survey.md), the Infrastruktur-Editor's Verm.ESN import
([exchange](../../apps/layout-tool/docs/modules/exchange.md))

## Decision

1. **A reference axis keeps what the survey states of it**: its design elements as a track keeps them — straight,
   arc, transition with their nodes, bearings, radii, lengths — and its gradient as height points with their
   vertical curves, both stationed from 0 at its first point; `startStation` is that point's station along the
   survey. In a document its plan stands by column as a track's (`horizontalAlignment`), its gradient as
   `heights`.
2. **The whole axis**, however long: no limit of 2 km, no range to choose, no cutting into stretches. The single
   Verm.ESN import and the batch read it so.
3. **What reads an axis reads its elements**: the shift values take the axis' point and direction at each round
   station from its elements and its height from its gradient with the vertical curves; the map and the
   comparison draw it from its elements (`axisOutline`).
4. **Axes of before are dropped.** A reference axis of points every centimetre (civil 3.0) has no design elements
   to give; the door drops it — and the blobs only it named — as it reads a document of civil 3.0, and a record
   still holding one writes without it. It is to be read in again from its Verm.ESN files.

## Why

- The points were a sampling of the elements the import had in hand: the elements are exact, a few hundred bytes
  where the points were megabytes, and they carry what a planner compares with — radii, transitions, the
  vertical curves — which the points had lost.
- The 2 km limit and the cutting into stretches were there only for the size of the points.

## What it costs

- Domain `civil` 3.1; its schema, the door's step from 3.0, the shared vectors and the types written again.
- Reference axes in projects are gone until they are read in again.
