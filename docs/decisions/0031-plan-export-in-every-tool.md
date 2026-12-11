# 0031 — The plan export in every tool of the infrastructure editor, laid by the kilometrage

Status: **accepted** · [`packages/plan`](../../packages/plan/README.md) (`@rail-across/plan`): the plan model
(`src/model/`), the dialog and the preview (`src/ui/`); the Layout-Tool's and the Civil-Tool's `PlanExportPanel`, the
Signalling-Tool's `panels/PlanPanel.jsx` and `plan/planSheet.js`, the Catenary-Tool's and the Noise-Tool's
`PlanPanel.jsx` and `planSheet.js`

## Decision

1. **Every tool of the infrastructure editor has the Zeichenausgabe** — Layout-Tool, Civil-Tool, Signalling-Tool,
   Catenary-Tool, Noise-Tool —, the same in each: site plan, scaled overview, schematic overview, as PDF and SVG,
   with the preview. It lives in a package of its own, `@rail-across/plan`, as an app never imports another
   (decision [0001](0001-one-repository-one-licence.md)); the Layout-Tool's plan module moved there whole, its
   texts with it (German and English, the package's own).
2. **A tool draws its own objects on the sheet.** The site plan and the scaled overview take what a tool adds
   (`extra`: what can be shown, and its drawing per sheet, placed by track and station); its labels are culled
   with the plan's. The Signalling-Tool draws signals, boards and clearance markers, train detection points and
   balises, the Catenary-Tool contact wires in their voltage's colour, masts and section insulators, the
   Noise-Tool its receivers with their levels once computed. What is not committed yet is drawn too: the plan
   shows what the tool shows.
3. **The title block is one per project, and every tool fills it in**, compact or the full DB template. It stays
   the field `planHeader` of the record, in the civil layer; this is the one exception to decision
   [0008](0008-core-and-layers.md)'s rule that a module writes only its own layer and the core. In the Layout-Tool
   and the Civil-Tool typing is a change edited in place (decision [0017](0017-commit-before-keeping.md)); in the
   other tools, which keep their steps to their own layer, it is kept in the working copy as typing pauses.
4. **Sheets by the kilometrage, no lead track.** The kilometre line the tracks lie along is cut into ranges of
   kilometres, one a sheet, each range's middle the middle of its sheet; along the route the sheet is turned so its
   kilometres grow from left to right, north up it is not turned; a range is chosen so that it sits whole on its sheet
   both ways, the ranges the same in either. The kilometrage is written as asked — whole kilometres, halves, or with
   the hectometres, each a circle on the kilometre line. Every track of the project is drawn: what no kilometre line
   reaches gets sheets along its own track. The sheets are ordered by the kilometres. The sheet is 297 mm (A4) or 420
   mm (A3) high and, by the norm, 20 + n · 190 mm wide (n 3 to 10, 590 to 1920 mm). The tracks keep room for their
   labels from the edge.
5. **The compact title block is headed by the suite**, its mark and "Rail-Across-Suite", or by a logo and name
   the project gives (a railway's), filled in with the rest of the title block.

## Why

- The plan is how a discipline hands its work on, and every discipline hands on its own: a signalling plan with
  the signals, a catenary plan with the masts — on the same net, with the same title block.
- One title block per project: the parties, the code and the staff are the project's, not a tool's; a copy per
  tool would drift.
- A railway plan is read by the kilometrage: sheets that cut the line at kilometres and state them are found and
  joined by them, a lead track's stationing is the designer's.

## What it costs

- Five tools depend on one package; a change to the dialog changes all of them.
- A tool other than the Civil-Tool writes a field of the civil layer; two tools filling in the title block at
  once meet in the merge.
- A track along no kilometre line is laid out by its own stationing, its sheets saying so ("Gleis 2: Station
  …"), so every track of the project is on the plan.

## Open

- The schematic overview still runs along a reference track, not the kilometre line.
