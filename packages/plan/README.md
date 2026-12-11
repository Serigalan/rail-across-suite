# @rail-across/plan — the plan export of every infrastructure tool

The Zeichenausgabe of the infrastructure editor — Layout-Tool, Civil-Tool, Signalling-Tool, Catenary-Tool,
Noise-Tool —, the same in each: the dialog, the title block and the preview, and the plan model they make.
It needs the core (`geometry`, `track`, `switch`, `rules`, `schematic`, `document`), the basemaps and the
suite's look ([decision 0034](../../docs/decisions/0031-plan-export-in-every-tool.md)).

```js
import '@rail-across/plan/plan.css'        // once, at the app's entry, after @rail-across/ui/ui.css
import { PlanExport, PlanPreview } from '@rail-across/plan'

<PlanExport record={project} saveHeader={save} onPreview={show} extra={own} language={language} t={t} />
<PlanPreview plan={plan} filenameBase={name} onClose={close} language={language} t={t} />
```

`record` is the project as the tool holds it; `saveHeader(header)` keeps the title block in it (without it the
title block is only read); `extra` is what the tool draws of its own (below). The texts are the package's own,
German and English (`ui/texts.js`); the tool's `t` answers for what they lack. Load the module lazily: it brings
jsPDF and MapLibre. `@rail-across/plan/colors` is the speeds' colours alone (`speedScale`), for a map.

`@rail-across/plan/schematic` is the **schematic view** on the screen, the same in every tool that shows one —
the Signalling-Tool's, the Kapazitäts-Sim's plan of a stretch: `useSchematicNet` lays the net out as the core's
schematic strip ([`@rail-across/core/schematic`](../core/docs/schematic.md)), drawn once to one scale both ways —
a metre along the lanes one unit, two lanes `GAP` apart, every switch a 45° connection —; `useSchematicView`
measures the box and moves the view (the wheel zooms about the pointer, a drag moves, a click that did not move
picks), fitted with `fitView`; `SchematicNet` draws the net in the drawing's units — tracks, switches with their
numbers, platforms (an island's two edges as one), buffer stops, the tracks' names — in the group that zooms it.
The tool draws its own on it. The styles (`.schema-*`) are in `plan.css`.

Scaled site plans (Lagepläne) at 1:500 or 1:1000, a scaled overview of the tracks alone at 1:5000 or 1:10000
and a schematic overview, as PDF or SVG, on long strip
sheets with a DB-style title block. The module turns a project and the dialog's settings into a **plan
model** — a list of four kinds of drawing primitive per sheet, in page millimetres — and two backends draw
that model; the preview in the app shows the SVG, so it shows exactly what is printed.

## Files

`src/schematic/`: `useSchematic.js` (the layout, the view and its moves), `SchematicNet.jsx` (the net).
`src/ui/`: `PlanExport.jsx` (the dialog: `PlanSheetFields`, `PlanContentSection`; the title block's kind in its
section and its fields, `PlanHeaderFields`, on a page of their own opened from there — „Schriftfeld ausfüllen“,
with how much is filled in),
`PlanPreview.jsx`, `usePlanHeader.js` (typing saves once it pauses), `texts.js`, `logoImage.js`, `download.js`.
`src/model/`:

| File | What it does |
|---|---|
| `planAssemble.js` | From dialog settings and project to the plan model: layout, title block fields, backdrop |
| `planExport.js` | The sheet: paper formats, scales, frame, the transform from track plane to page millimetres |
| `planLayout.js` | Where the sheets sit and how they are turned: ranges of the kilometrage, each in the middle of its sheet, along the route or north up |
| `planKmItems.js` | The kilometrage on a sheet: whole kilometres, halves or hectometres where the kilometre line passes them |
| `planGeometry.js` | Everything a plan draws, in the track plane: paths, main points, station marks, switch symbols |
| `planModel.js` | The plan as primitives per sheet; `sheetContext`, what a tool's own objects are drawn with |
| `planItems.js` | Drawing primitives and text metrics: pens, type sizes, text boxes, culling |
| `planTrackItems.js` | What a sheet shows of the tracks: lines, labels, stations, switches, kilometrage, main points, buffer stops |
| `planSheet.js` | Sheet furniture: frame, fold mark (DIN 824), scale bar, north arrow (an arrowhead in outline, its right half filled, turned with the sheet, its N upright) |
| `planTitleBlock.js`, `planSketch.js`, `planHeader.js` | Title blocks (compact and full DB template), the suite's logo (`suiteLogo.js`), location sketch, editable header fields |
| `planSchematicPlan.js` | The schematic strip of the core ([schematic](../core/docs/schematic.md)) as sheets |
| `rasterBasemap.js` | A MapLibre style rendered north-up offscreen and warped onto the sheet as backdrop |
| `vectorBasemap.js` | The vector backdrop: OpenFreeMap's vector tiles (OpenMapTiles schema, OSM data) of each sheet's ground, decoded (`@mapbox/vector-tile`) and drawn as plan items under the tracks — buildings light red areas (in the overviews the settlement areas too), roads grey lines by class, rivers and streams blue lines, the places' names |
| `planPdf.js`, `planSvg.js` | The two backends |
| `svgPath.js`, `speedColors.js`, `text.js` | SVG path data for both backends, the speeds' colours, numbers and texts |

## The model

A sheet is a list of primitives in page millimetres (x right, y down, origin top left):

```
{ type: 'path',  d, stroke, width, dash, fill, opacity }
{ type: 'text',  x, y, angle, size, align, parts: [{ t, sub, color }], color, prio, path, marks? }
{ type: 'image', dataUrl, x, y, w, h, opacity, svg?, markup?, fallback? }   (backdrop, logo)
{ type: 'group', clip: { x, y, w, h }, items }          (clipped areas)
```

A text may have a `halo` ({ color, width }), a rim round its letters — in SVG its own stroke painted under the
fill, in the PDF the letters stroked first. A text with a `path` is set along that page polyline, so a label on a curve bends with it — SVG with a real
`<textPath>`, the PDF backend by placing the glyphs itself (PDF has no such operator).

A backend translates only these, so the same plan goes into PDF or SVG without either knowing anything about
railways. Paths use only absolute `M L C Z`, so shapes drawn elsewhere (a logo, a symbol) reach both backends
(`svgPath.js` normalizes them). Two conventions to keep straight: jsPDF's `lines()` takes deltas and
its font sizes are points while the page is in millimetres; and the model's `angle` is counter-clockwise
positive (jsPDF), SVG's `rotate()` clockwise. The SVG states its physical size, so it opens at true scale in a
drawing program. `renderSvgPages` writes all sheets into one SVG as Inkscape (1.2 and later) opens a document of
many pages: one below the other, each an Inkscape page and a layer, and in each the backdrop (items with
`role: 'backdrop'`) and the plan as two named groups, to lock or hide the one while working on the other. The
document itself is one sheet large — Inkscape takes its width, height and viewBox for the first page; the others
lie below it. An image with `markup` (the suite's logo, `suiteLogo.js`) is set in the SVG as that SVG, nested at
its place, so a drawing program opens it as a drawing. An uploaded SVG logo is too, in the files (not in the
preview in the page, which keeps the image of its data): cleaned first (`svgInline.js` — DOMPurify's SVG profile,
links only to its own parts and embedded raster pictures, its ids prefixed, its style sheet kept to it, at-rules
and outside url()s left out). In the PDF svg2pdf.js draws it as vectors.

## How a plan is laid out

- **Plane data, not display geometry.** A plan draws from the design values in the track's own plane, at
  drawing resolution — never from the WGS84 polylines of the map.
- **Sheets by the kilometrage, no lead track.** The run of the kilometre line most of the tracks lie along is the
  axis (without a kilometre line the longest track's stationing stands in). It is cut into ranges of kilometres
  on whole hectometres, one a sheet, with an overlap so the join is recognisable on both sides, and each range's
  middle kilometre is the middle of its sheet; the sheet states its range in the title block ("km 12,300 –
  13,900"). **Along the route** a sheet is turned so its range runs left to right, the kilometres growing;
  **north up** it is not turned. A range is the longest whose stretch of the line sits whole on its sheet both
  ways, so the ranges are the same whichever way the sheets are turned and always shown whole. Whole means with
  room for the labels: the axis and the tracks along it keep 15 mm (`TRACK_MARGIN`) from the edge of the
  drawing and from the compact title block lying over it; a track too far off the axis for that gets sheets of
  its own. Nothing is drawn or written behind a title block: the full one has its column beside the drawing,
  the compact one is cut out of the drawing's clip (`keepClear`, even-odd in PDF and SVG), and a label that would
  reach under it is left out.
- **Every track of the project on the plan.** A second kilometre line the tracks reach is an axis of its own,
  with sheets of its own; whatever then lies on no sheet — a track along no kilometre line, or beyond it — gets
  sheets along that track, its stations as the range ("Gleis 2: Station 0,000 – 0,800"). The sheets are
  ordered by the kilometres — where a range begins; a sheet along a track by the first kilometre it lies beside —
  and numbered through; the joins carry no notes ("Blatt 2 →") of their own.
- **Formats** are long strips: height 297 mm (A4) or 420 mm (A3), width by the norm 20 + n · 190 mm — n 3: 590, 4: 780, 5: 970,
  6: 1160, 7: 1350, 8: 1540, 9: 1730, 10: 1920 mm; scales 1:500 (2 mm/m) and 1:1000 (1 mm/m), for the scaled
  overview 1:5000 and 1:10000; 20 mm filing margin, 5 mm elsewhere; a 180 mm column on the right is headed by the
  title block and the legend.
- **Kilometrage**: none, whole kilometres only, with the half kilometres, or with the hectometres — a circle on
  the kilometre line (a whole kilometre's larger, with a dot in it) and its kilometre beside it ("km 12,0", "12,5", "12,3"), the finer ones giving way
  first where labels collide. Apart from it the kilometre of a main point can be written beside its station.
- **Status colours**: existing black, new red, removal yellow — as a DB drawing reads them.
- **What is drawn**: track axes, element boundaries and main points with stations, design values per element
  (separated by a spaced pipe — in Helvetica "| l =" would otherwise read as "l l ="), switch symbols with
  designation, kilometrage from the km lines, platforms, buffer stops, justified cant exceptions and justified
  gradient changes. Labels are culled where they collide, by priority.
- **Speeds**, where asked for: under the axis each run of one design speed a band in that speed's colour, its
  speed written once at its middle. The colours are a gradient blue, green, yellow, red laid over the speeds the
  plan's tracks have: the slowest blue, the fastest red, every distinct speed between at its own place, evenly
  apart — so 60, 70 and 80 km/h are three colours plainly apart, and a speed has one colour on every sheet
  (`speedColors.js`). The Trassenbänder in the Lageplan of the map lay it over the speeds of their track.
- **Scaled overview** (`kind` `overview`): laid and drawn as the site plan, at 1:5000 or 1:10000, but the
  tracks alone — no main points, no design values, no turnouts with their stations —, their names and their
  speeds where asked for.
- **Backdrop**: a plain map (OpenFreeMap Positron) by default, or an aerial one faded further; rendered by
  MapLibre offscreen north-up and warped onto the rotated sheet.
- **Backdrop**: none; a **vector map** — buildings, roads and rivers drawn as lines and areas of the plan itself,
  sharp at any zoom, clipped and culled with the tracks; the map's railways black over the roads, never drawn
  lighter, to be left out (`vectorRails`); with the places' names (cities to hamlets, on the site
  plans the quarters too) in black with a white rim, never drawn lighter, which give way to every label of
  the plan. The buildings come only in zoom 14, taken up
  to 1:5000; beyond 1:2000 the settlement areas (housing, trade, industry) are drawn as the buildings, so the
  overview at 1:10000 (zoom 13) shows the built-up land. Each tile is fetched once per plan, for the sheet's
  turned drawing area only; it can be drawn lighter (0–90 %, every colour mixed with white) so the tracks stand
  out — the image backdrops by their opacity; or the map or aerial view as an image. A sheet with a backdrop says whose it
  is at its foot ("© OpenStreetMap-Mitwirkende, OpenFreeMap").
- **Title block**: compact or the full DB template. The compact one is headed by the suite's logo — its
  SVG (`suiteLogo.js`, the drawing of apps/home/public/logo.svg), the profile 8 mm high —, or by an own logo and name (a railway's) where the title block gives them — the logo as
  high as it is set (1 to 9 mm, the head row's room; `logoHeight`), its width following, else as high as the
  name's capitals; on the name's baseline as far as the row's top leaves room. The name can be left out (empty, or `noName`
  with a logo): the logo alone. The EPSG codes of position and heights can be switched
  off (`showEpsg`): the compact block's row "EPSG: …" is left out, the full block names the paper alone. Its three rows of content are free text where the title block
  gives it (`lines`; {i}, {n} and {range} filled per sheet), an empty row its preset (`compactLines`: the
  project's title, the sheet and its range, the heights' datum); parties left to right with signature lines, project
  image and logo (an SVG stays an SVG — cleaned of anything that could run, drawn as vectors in the SVG and,
  by svg2pdf.js, in the PDF, a picture of it kept for where it cannot be —; any other image the browser can show
  is converted to a bounded PNG), a location sketch of the
  whole network with the sheet's part marked (one point every 100 m). The header is a field of the project
  record (`planHeader`), versioned with the variant: one per project, and every tool may fill it in.

## A tool's own objects

The site plan and the scaled overview draw what the tool adds: `extra` = `{ content: [{ key, label }], draw }`.
`content` are checkboxes under the plan's content, on by default; `draw(shown)` — `shown` which of them are on —
gives `buildPlan`'s `extras`, or null: `extras(ctx)` is called per sheet and returns primitives, which are
clipped to the drawing and whose texts are culled with the rest. `ctx.at(trackId, station)` is the page point
there with the track's direction (`angle`, counter-clockwise degrees), `ctx.along(trackId, from, to)` the track
between two stations as a page polyline, `ctx.toPage(e, n)` a plane point on the
page, `ctx.mmPerM` the scale. The primitives (`path`, `line`, `text`, `circlePath`, `STYLE`, `PRIO`,
`pageLeft`, `readable`) come from the package. The Signalling-Tool draws its signals, train detection and
balises this way, the Catenary-Tool its contact wires, masts and section insulators, the Noise-Tool its receivers,
and the Layout-Tool and the Civil-Tool nothing of their own.

## Schematic overview

The track network as a strip: the lines of the layout become horizontal lanes along one reference axis, every
switch joining two lanes a 45° connection. Only the length along the axis is to scale — read by projecting
every track onto the reference within a corridor — so a switch sits where it sits in reality; which lane a
track takes follows from which side of the reference it lies on. The strip is cut into sheets along the
kilometrage and drawn with the same primitives and furniture as the site plan.

## Decisions

- **One model, two backends; the preview is the SVG.**
- **Plans from plane data at drawing resolution.**
- **Sheets by the kilometrage with overlap, each range in the middle of its sheet.**
- **Colours from the planning status** of tracks and switches.

## Tests

`planAssemble.test.js` (the whole model from a project, sheets and texts), `planSchematicPlan.test.js`,
`planTitleBlock.test.js`, `suiteLogo.test.js`, `svgInline.test.js`, `ui/PlanHeaderFields.test.jsx`, `planHeader.test.js`, `planPdfHalo.test.js`, `planSheet.test.js`, `vectorBasemap.test.js`, `ui/PlanExport.test.jsx`, `planLayout.test.js` (the sheets by the kilometrage, its marks), `speedColors.test.js`, `svgPath.test.js`; the network they draw is the core's `test/schematicFixture.js`.
