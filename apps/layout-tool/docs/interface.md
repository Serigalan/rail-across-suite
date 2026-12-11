# The interface layer

Everything in `src/core` that is not a computing module: the store, the map, the shell with its panels and
overlays, the hooks that connect React to the store, translations, styles and the local start page. The
server build adds its own pages and panels from `src/server` (see [server](server.md)).

```
src/core/
  storage.js        the project store: the one open project, undo/redo, commit
  extensions.js     extension points src/server fills
  localStore.js     what this browser keeps for the app (storage dialog)
  basemaps.js       the suite's basemaps (@rail-across/basemaps, shared with the Signalling-Tool) and those of extension point `basemaps`
  hooks/            React access to the store and to shared field logic
  map/              the MapLibre map: instance, project layers, picking, previews, km and topology layers
  shell/            the map workspace: sidebar, panel register, overlay rules, step notice
  components/       panels (sidebar), overlays (over the map), forms, charts, icons
  components/home/  the storage dialog of what the browser keeps
  locales/          de.json, en.json and the i18n context
  styles/           CSS by area, design tokens, palette
  constraints/      the rulebooks as JSON (read by modules and by the optimizer module)
  utils/            the computing modules (see the module pages)
  test/             shared test helpers, invariants, fixtures, architecture tests
```

## The store (`storage.js`)

The one open project is held in memory as the **single source of truth** for every synchronous caller. All
writes go through the store's functions (`saveTrack`, `deleteElements`, `commitSwitchConnection`,
`commitImport`, `setHeightsForTracks`, `updateProject`, …), each one undo step.

- **Immutable record.** Every write makes a new project object and new arrays for what it changes and shares
  the rest. An undo snapshot is therefore just a reference, React can subscribe cheaply, and in development and
  tests the record is deep-frozen so an in-place change fails at once instead of corrupting history.
- **One place for consequences.** After every write the store repairs routes over changed tracks, drops end
  marks whose end is no longer free, keeps the cant of a turnout's two routes together and recomputes
  length-governed vertical curves — all in the same undo step, so no writer has to remember them. Every point
  depending on another is worked out again (`withDependentHeights`, decisions 385, 390), and every gradient's
  ends made whole: an end's height and angle set its next point (`withSettledEnds`, decision 0019). A height
  write carries across the joints of the tracks written — one height at every node, one gradient where a train
  runs straight on (`setHeightsForTracks`).
- **Undo/redo** keep 20 steps; `withUndo` turns several writes into one step (a switch committed piece by piece
  is one Ctrl+Z). The history panel lists the steps by what they did (`project/stepLabel.js`) and jumps several
  at once. The plan header is not part of undo.
- **Id log.** Splits and joins append `{ from, to: [ids] }`; checking in sends it so a merge can carry the
  other side's references.
- **Where the project is kept** is the opener's business (`openStoredProject({ project, meta, key, save })`):
  the working copy of a variant, or memory only. A change is written there only once it is committed
  (`commitProject`, decision 0017): until then it lives in the store, `hasUncommitted()` says so, and
  `discardUncommitted()` goes back to the last commit as one step. The project as it is opened is committed and
  written behind; leaving the page with changes not committed asks first.

React reads the store through `hooks/useStore.js` (`useSyncExternalStore`): `useProject`, `useTracks`,
`useSwitches`, … each return a part that keeps its identity until something changes it, so a component reading
switches is not re-rendered by a height edit.

## The shell

`shell/MapWorkspace.jsx` is the map view of an open project: the map, the sidebar, the open panel, the map
overlay and popups, the step notice.

**Panels** (`shell/panels.js`) are one register, in the order of the work: project settings; layers and
topology (view); create, join two tracks, switches (design); edit; heights; cross sections; check; data exchange;
plan; settings at the foot; history (opened from between the undo/redo arrows). The sidebar and the panel pane
are both made from this list; each panel is a lazily loaded chunk, may bring an overlay that closes with it, and
gets what it needs from the shell through `props(s)`. Server tools appear inside panels through the
`panelTools` extension point.

**Overlays** (`shell/overlays.js`): at most one map overlay and one popup at a time. The overlay belongs to the
open panel — element table (edit), height profile (heights), cross section, bands and a way's physical figures (check), topology diagram,
plan preview, project tracks, switch in detail (switches) — and closes when the panel changes; popups (the rulebooks) belong to no panel
and replace each other. An overlay can be **detached** into its own browser window (the cross section): it stays
part of the same React tree through a portal, reads the same store, and outlives panel changes.

**Switch in detail** (`components/SwitchDetailOverlay.jsx`, page `ConnectSwitchPanel/SwitchDetailPage.jsx`):
a turnout clicked on the map, or a catalogue form on a chosen rail profile, drawn to scale from
`switch.switchDetail` / `switch.formDetail` — sleepers as grey bars with an edge, rails as dark lines, WA, WM,
WE and ldS as dots; the wheel zooms about the pointer, a drag moves, a sleeper under the pointer names itself
and its stations. Around a laid turnout the partners of a switch connection, the turnouts close by and the
tracks there are drawn with it (switch "Surroundings" in the header).

**Switch connections** (`ConnectSwitchPanel/SCurveForm.jsx`, `ExtendedConnectionForm.jsx`, decision 0005 of the
suite): the switch connection is two turnouts and one element between them, on a slider of the first toe that
lays it on a straight between the turnouts first. The extended one takes each turnout of its own form, one to
three elements between them — every sequence, or the ones set with their lengths and radii given or left to it
— and lists what its search finds, nearest to the click first; the search runs in a worker
(`utils/crossover/`) through the module beside the page (`public/crossover/`, built by `npm run crossover`
from `crossover/` of the repository). Both share the picking (`useConnectionPicks`) and the preview
(`connectionPreview.js`); editing a connection opens the one it needs.

**Step notice** (`shell/StepNotice.jsx`): what the last step did, said once over the map ("Track 6340.12393
created") with the way back, and the tracks it touched lit for a moment.

**Hints** stand behind an ⓘ next to the heading, section or field they explain; visible text is kept to what to
do now, states, counts, results, warnings and errors.

## The map (`map/`)

MapLibre with the basemaps of `basemaps.js`. `trackLayers.js` draws the project from the record — one source per
kind (tracks, switch bodies, platforms, buffer stops, markers, labels); the first call adds sources and layers,
later ones only replace data. Tracks hidden on this device are left out with what only they carry. GeoJSON
sources are tiled at zoom 22 (~1.5 mm grid) instead of MapLibre's default 18 (~2.4 cm). Highlight colours keep a
minimum colour distance from the project colour the user picked. Element end markers are signed-distance-field
icons, sharp at any size and angle. `pick.js` answers what lies under a point; panels add preview layers with
`usePreview` that disappear when they unmount. `kmLineLayer.js` draws the DB kilometrage overlays, `localKmLayer.js`
the project's own lines (`project.kmLines`, each hideable on this device), `topologyLayer.js`
the topology view. Every effect checks that the map it captured is still the map (leaving to the start page
removes it before effect cleanups run).

**Tools below the 3D toggle** (`MapTools.jsx`): the ruler and the clock, each opening a card at the bottom of the
map, in the middle (clear of the working copy's bar), one at a time. The clock chooses the point in time the map shows (see [stage](modules/stage.md)).
**Measuring** (`MapMeasure.jsx`, `measure.js`): the ruler's card. While it is open the clicks are its own — `useMapEvents` keeps click, double click and the mouse buttons
from every panel's handlers (`measuring.js`) — and a double click does not zoom. *Distance*: points clicked one by
one, the whole length, the last piece, the piece to the pointer and the area the path closes, as grid distances in
the plane most tracks lie in (without tracks, the UTM zone of the first point); a double click ends, Escape clears.
*Track spacing*: two tracks clicked (or chosen), the distance of the second measured square to the first at its
stations every metre (more coarsely beyond 4 km) where the line square to it meets the second within 100 m — found
on the second track walked in 0.5 m chords, refined onto its own curve by Newton —, drawn over the station with
its smallest, largest and mean value; the pointer over the drawing shows the two points and the distance on the
map, a click centres the map there.

## Components

- `components/panels/` — one folder or file per panel; forms gather input, show previews, findings and
  remedies, and call a command (`utils/commands`) on "apply". `form/` holds shared form parts (number input,
  station slider, switch orientation picker, rule-field markers, commit bar, info tip).
- **Commit anyway** (Entscheidung 361). Where only the rulebook holds Commit back — a rule check with an
  error, a piece shorter than l_min, a cant or cant deficiency over its limit, the comparison radius of a
  switch connection — the form passes `onOverride` and the commit bar puts a link "trotzdem übernehmen"
  under the locked button. Reasons that leave nothing to build (no solution, no room, overlapping
  branches, invalid input, a spacing or tolerance the user asked for) never offer it. What is committed
  this way stays a finding of the track check.
- Overlays: `TrackTableOverlay` (element table of a track or a route — decision 381 — with live rule column; edits a working copy of every track a
  change reaches and writes it back on Save; the rule column's errors and Hinweise open a dialog,
  `trackTable/RuleCell`, the errors listed, each Hinweis with a field for its reason — `reasons`, and a
  turnout's `cantException` for LP.KB.05 —, green once all are written; reasons for findings that no longer
  stand are dropped on Save; decision 374), `ElevationOverlay` (the height profile over the whole map area,
  decision 391: a draggable divider, above it the longitudinal section (`ElevationSection`) or the map seen
  through, below it a second section, `ElevationTable` or `ElevationPointDetails` for the selected point; with the coupling roles and dependencies
  from `elevation`), `CrossSectionOverlay`, `BandsOverlay` (curvature,
  cant, speed, rule findings; the speeds in the Lageplan, each run in its colour — a gradient blue to red laid over the track's speeds, the slowest blue, the fastest red — and labelled once, by
  `map/speedsOnMap`), `RideOverlay` (a way's speeds and physical figures, decision 0015 of the suite), `TopologyGraphOverlay`, `PlanPreviewOverlay`, `ProjectTracksOverlay`,
  `RulebookOverlay` (the read-only rulebooks), `collab/CompareOverlay` (two states on the map).
- `icons.jsx` — all symbols on a 20 px grid; `chart/` — the curvature diagram, deviation band and the physical figures' diagrams (`RideCharts`).

## Languages and styles

All texts come from `locales/de.json` and `en.json` through `t(key)`, `fill(key, params)` with single-brace
placeholders and `num(value, { digits, unit })`; tests check that both files have the same keys and placeholders
and `tools/i18n-unused.mjs` (in CI) that no key is unused. Default language English; the choice is a user setting.
Styles are plain CSS per area with tokens in `tokens.css`; no colour literal in a component (architecture test),
and few inline styles.

## What the browser keeps

`localStore.js` lists and clears what the browser keeps for the app (the cache of the server's clouds, clouds earlier versions read in, settings, import reports,
hidden tracks, the working copies), in the storage dialog (`components/home/LocalStorageDialog.jsx`). The
projects themselves are the server's — the suite's, or the desktop app's own.

## Decisions

- **One store, immutable, the only writer**; consequences (couplings, repairs) applied in the store.
- **Panels from one register, overlays by one set of rules.**
- **Detachable overlays share the store** through portals.
- **Texts only through keys**, both languages complete.
