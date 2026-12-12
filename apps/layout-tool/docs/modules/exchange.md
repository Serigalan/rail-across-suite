# exchange — files in and out

`src/core/utils/exchange/` · needs `geometry`, `track`, `switch`, `rules`, `elevation`, `km`

Reading and writing the file formats other programs use: OSRD's RailJSON and the tool's own alignment
exchange file, Verm.ESN binary axes (TRA/GRA), ProVI interface archives, the Gleislage CSV export and the
DB ASCII interface delivered as an Access database (MDB) or as its text file (GND ASCII), and written as that text file. The project's own format — infra-data-1.0, and the record
the app reads it as — is in the core's `project` and `document` modules and described in
[data format](../data-format.md). The panels for all of this are in
`components/panels/dataExchange/` and `components/panels/ProviImportSection.jsx`; the DB ASCII interface's sections
and worker are server parts (`src/server/panels/`, `src/server/mdb/`): the option *MDB-ASCII (Import/Export)* — the
text file read and written in the browser — in both versions, the MDB import and its conversion to DB_REF only in
the server version, because the Access file is converted on the server (the local version does not show them).

## Files

| File | Direction | Format |
|---|---|---|
| `alignmentCodec.js` | both | The element chain as an exchange file states it, shared by the two RailJSON-shaped writers and their reader |
| `osrdExport.js` | out | OSRD RailJSON (schema 4.0.0) with the alignment in `curves` and `slopes`, for an OSRD instance |
| `exchangeExport.js` | out | The alignment exchange file: RailJSON-shaped, the design data on each track section |
| `osrdImport.js` | in | Both of the above; rebuilds switches, crossings and links from RailJSON nodes |
| `railJsonImport.js` | in | What a parsed RailJSON adds to a project: fresh ids, renamed tracks, repointed switches and buffer stops, passthrough of unmodelled objects |
| `vermEsnImport.js` | in | Verm.ESN TRA (axis) and GRA (gradient) records → elements and heights; a zip of pairs as a batch |
| `vermEsnKmGradient.js` | in | A gradient stationed along the kilometrage line carried over to the track at right angles |
| `fileCants.js` | both | The cant at both ends of each element, between a file's curve-relative values and the model's |
| `vermEsnExport.js` | out | Tracks and routes as TRA + GRA, zipped with a text naming plane and height datum |
| `proviImport.js` | in | ProVI archives: axes (`A…`), gradients (`T…`), turnouts on axes |
| `trackPositionCsvImport.js` | in | The Gleislage CSV export (and cant CSV) |
| `mdbImport.js` | in | The DB ASCII interface (Satzarten 11–41) as converted from Access by the server |
| `mdbGradient.js` | in | MDB gradient (Satzart 22 + 13 + 11) → `track.heights` with its height datum |
| `mdbKmLine.js` | in | MDB kilometrage line (Satzart 24) → `project.kmLines` |
| `mdbAxisCleanup.js` | in | Axis fragments the MDB states twice, left out before switches are placed |
| `mdbSwitchPlacement.js` | in | The MDB's switch inventory placed onto the imported tracks |
| `mdbSwitchDerive.js` | in | Turnouts the inventory does not state, read from the alignment |
| `importFit.js` | in | Imported tracks, kilometrage lines and reference axes fitted to hold together before they are kept (the optimizer's `fit`): a document keeps each plan by column and refuses one that does not hold together within 1 mm — a reference axis read as it stood made the working copy refuse every commit after it |
| `mdbPipeline.js` | in | The whole MDB import: tracks, plane, switches, links, buffer stops, notes |
| `gndAscii.js` | both | The project as the DB ASCII interface's text file (Satzarten 11–13, 21–24, 31; format version 6), and such a file — ours, GND-Edit's or ProVI's — read into the MDB import's payload |
| `speedRanges.js` | out | The highest speeds along a run (a named route or a track) from the elements' design speed, in ranges of at least 800 m laid for the highest average speed — Σ length / speed least, by dynamic programming over the speed changes and a 10 m grid —, in steps of 5 or 10 km/h (rounded down first, so the ranges are laid for the speeds they show), with their kilometres; a CSV table (`;`, decimal comma) or an SVG diagram to scale in millimetres — a length scale (mm per km of the run, 100 = 1:10 000) and a height scale (mm per km/h) |

## Principles

- **Geometry at full precision.** An exported alignment is re-imported by chaining its values, so a rounded
  bearing walks the whole track off course (10⁻⁴ gon ≈ 9 mm over 44 km). Only float noise is trimmed; reference
  values that rebuild nothing are rounded.
- **Native planes.** Imported coordinates, grid bearings and lengths are taken as they are in the plane the
  file is stated in (the user says which, with a plausibility check against the plane's extent); WGS84 is only
  derived for display. A chain is never reprojected silently. Measured on the test database: computed in each
  element's own Lagesystem the closing error stays at 2 mm, forced into one plane outliers reach 5.9 m — so
  each chain stays in its own system, joined by links, unless the user asks for one target plane (then every
  element is refitted to its transformed nodes, see `geometry/planeTransform`, and the cost is reported).
- **One element builder.** The MDB is the DB ASCII interface in Access form, and Verm.ESN is an extract of the
  same interface with the same type keys (down to the "straight with a kink" carrying its angle in gon in the
  radius field) — so the MDB adapter maps its record types onto the Gleislage/Verm.ESN element builder instead
  of laying out the geometry a second time.
- **Checks against the file's own values.** Every chain is closed against the end points and bearings the
  file states; elements that do not start where the previous ended (tolerance 0.3 mm for Verm.ESN, the source's
  quantisation) are reported, not repaired.
- **Imported data is existing track** (status `existing`); only the RailJSON exchange reads back what the app
  itself wrote.
- **Reports, not silence.** Every import writes notes (key + parameters, translated by the page) to the import
  report, kept per project in the browser, outside the record (eight runs of up to 4 000 lines): a report says
  something about an import, not about the alignment, and must not ride through undo snapshots and exports. A
  full storage keeps only the newest report shortened rather than failing the import.

## Formats

### Alignment exchange file and OSRD RailJSON

Both carry the same element chain — what a polyline cannot express: type, station, length, signed radii, cant
at both ends of a ramp (from the neighbours, or the transition's own `cantStart`/`cantEnd`), design speed,
and for a kinked straight its deflection angle. The **OSRD export** writes OSRD's own `track_sections` and gives
their `curves` and `slopes` the design data. `curves` holds one item per arc as OSRD reads it (`radius`, `begin`,
`end`, to be derived from the alignment and replaced by it) and a last item that holds only the track's
`horizontal_alignment`, the element chain from end to end, by column over its N elements — `epsg`, `stationing`
(N+1 stations), `coordinates` (N+1 points), `bearing_gon` (N+1: each element's start, the last its end; a kink is the
step to the next one), `element_type` (`straight`, `arc`, `clothoid`, `bloss`), signed `begin_radius`/`end_radius`,
`begin_cant`/`end_cant` (mm) and `design_speed_kmh` where known. Stations, coordinates and cants are stated to the
millimetre, bearings to 1e-7 gon. `slopes` holds one item per stretch between two height points (`gradient` in ‰,
derived like the curve's values) and a last item with only the `vertical_alignment` by column — `epsg` (the height
datum), `stationing`, `elevation` and `vertical_curve_radius` (null where the gradient simply breaks), to the
millimetre. The import also
reads the earlier DB alignment extension. The **exchange file** is RailJSON-shaped but carries the design data itself on
each track section: the horizontal alignment from a native-CRS anchor and the vertical alignment as height
points; it will not load in OSRD. The `railacross` extension carries line category and track use.

On import a RailJSON switch is a node whose ports only say which ends meet; the app rebuilds the body from the
branch (port B1): its arc gives node, tangent, radius and arc length, and the form is matched by radius and
arc length including a straight end piece (a 190 – 1:9 matched as a bare arc would be drawn 6 m short).
Crossing kinds are rebuilt from their four legs; links from link nodes. What the app does not model is kept
as passthrough (`project.osrd`) and handed back on export. Tracks are re-id'd where the project has the id
already and renamed where the name is taken; buffer stops and switches follow.

### Verm.ESN

**TRA**, 78 bytes per record, little-endian: radius at begin and end, easting, northing, bearing (rad, grid,
from north clockwise), station (float64), type (int16), length, cant at begin and end (mm, relative to the
element's curve — positive raises the outer rail, negative the inner one —, float64), a float32. Types: 0 straight, 1 arc, 2 clothoid, 4 Bloss, 5 straight with a kink at its end (the
junction angle in gon in `radiusB`: `endBearing = bearing + (radiusB − 200) gon`); 3 and 6 are ignored. A
header record counts the elements; the last record only closes the axis. **GRA**, 36 bytes per record:
station, height, vertical curve radius (negative over a crest), tangent length, point number. Neither file
names its plane or height datum, so the export adds a text naming them.

A **batch** reads a zip: each TRA becomes a track named after its file, and the GRA of the same file name
(case and folders ignored) gives its heights. Plane and height datum are chosen once for all pairs. A TRA
whose elements do not join is left out as the single import refuses it; a GRA without a TRA is reported.
Each axis comes in as a track, as a track and a reference axis (Bestandsachse, see `survey`) of the same name
and gradient, to compare the edited track with — in the same undo step —, or only as a reference axis: then no
track, switch or kilometrage line comes into the project. A reference axis is the whole axis with its design
elements and its gradient (decision 0023). The single import offers the same three; the Civil-Tool reads both
as reference axes only (decision 0008).

Verm.ESN states no switches. A batch reads them off its geometry, as the MDB import reads those its inventory
lacks (`vermEsnSwitches`, see derived turnouts below): where one track begins or ends on another and leaves it
at an angle, or two lie on each other up to a toe where one of them leaves on a turnout's arc. Every imported
track is then fitted to hold together (`importFit.js`, the optimizer's `fit`; decision 0006) — the coordinates
fixed, the switches' routes as they are —, as are the tracks of the single import, ProVI, MDB and RailJSON.

A TRA whose name ends in a digit and `S` (`6340S`, `6311-001S`) is a **kilometrage line**, not a track. A
gradient is often stationed along it rather than along its track: each point is then laid off on the line
(beyond its ends along the tangent), a perpendicular is dropped there, and where it meets the track — or
the track's tangent beyond an end — the point takes its height; the vertical curve radii stay, a track
running against the kilometrage takes the points in its own direction. Which reference holds is decided per
gradient by how far its ends lie from the track's ends (the track's own stationing or each line); a
gradient normally spans its track, and in the test delivery every one was unambiguous to within 5 cm.
Ends up to 2 cm apart count as the same. A track whose gradient runs along a line takes its line number
(the first four digits), and the line goes into the project as a `kmLines` entry marked `source: 'vermesn'`
— otherwise the kilometrage sync would drop it again, since it keeps only the lines some track names.

A **route** is exported as one axis: its tracks in its direction, reversed ones turned (radii and cant with
them), stationed from 0; one GRA from its profile; a direction change at a joint is written as a straight
with a kink. A route that is broken, has no elements or spans planes is not exported; one with tracks without
heights or in different height systems goes out as TRA without GRA — a gradient over part of a route would
not be the route's.

### ProVI

An archive of extensionless text files; `A623B` is axis 623B, `T623B` its gradient. An axis is a chain of
main points (`HP`) with an element between each two: `KO`/`FE`/`PU` straight or arc (three ways of
constructing, not three shapes), `UB`/`UV` transitions (`TYP 2` clothoid, `TYP 8` Bloss; with `L2` a reverse
curve), `WE` a switch whose routes are stationed along the host and branch axes. Over the test archive (176
axes, 5 000 elements, 229 switches) every rebuilt element ends within 0.6 mm of the next main point. Turnouts
are offered for placement where both routes exist as axes.

**Cant at both ends** (`fileCants.js`, decision 355). The files state the cant at the start and the end of
every element, and it does not only change across a transition between a straight and an arc: the test axes
(`Test_Achsen` of the data sets outside the repository, RA_TESTDATA) ramp it in records of one radius at both ends (Verm.ESN lays them as type 2),
between two straights (a reverse ramp through 0), hold it across a change of radius, and cant a turnout's
branch against its own curve. The import signs each value by the raised rail: by the element's curve, and
where it has none (a straight, a ramp between two straights) by the cant it continues. A record of one
radius is an arc (both 0: a straight), whatever its cant does; where its two ends differ it keeps both as
`cantStart`/`cantEnd`. A transition keeps its own ends wherever its neighbours do not already imply them.
The export writes the values back relative to the curve, an arc or straight with a ramp as a type 2 record of
its one radius, as the files have it; the six test axes and the two of line 5550 read back record for record. The Gleislage CSV (and through it
the MDB's cant records) and the exchange file keep the ends the same way.

### Gleislage CSV

Rows each carry their own absolute position, bearing and length, so elements are placed independently and
the junctions checked (the source's quantisation is ~1.6 mm). A start bearing of 0 means "continues its
predecessor" and takes the previous tangent. S-shaped transitions have no equivalent in the model. Default
plane DB_REF GK zone 3; the row's system code is not read as a plane — the user states it.

### MDB — the DB ASCII interface

The Access database (GND-Edit, format version 4 or 6 „AGON“) is converted to JSON by the project server (`/api/mdb`,
`mdb-export`: one table per Satzart, records marked deleted dropped); everything else is here, where it
is testable. The ProVI import of the same files (DBGNDIN) served as a reference for code lists and checks;
where it is silent or guesses, the delivered files decide.

- **Lagesystem → EPSG.** Three characters: strip (C 6° … F 15° → GK zone 2…5; G/H/I → UTM 31…33), frame
  (`A` DHDN — the western states, on BeTA2007; `B` PD/83 Thüringen; `C` 42/83; `D` RD/83 Sachsen; `R` DB_REF;
  `S` Soldner Berlin; `U` ETRS89 in the UTM strips), serial character. `ER0` is DB_REF in the 12° strip, `EA0`
  DHDN, `DB0` PD/83, `HU0` ETRS89/UTM32. The key calls a serial character other than `0` „other Cartesian
  coordinates“, but GND_6403 delivers its 42/83 chains as `EC9` and they meet the same points in DB_REF within
  9 cm — so it is read like `0` and named in the report.
- **Packed station** (Satzart 11 `STATION`, 24 `EKAKM`/`EKEKM`): `10⁸ + hectometre · 10⁴ + metres`, with four
  places of metres because a hectometre can be longer than 100 m; below 10⁸ the kilometrage is negative and
  packed as its magnitude; below 10⁵ it is the plain metres of a station track. Read so, every kilometrage
  element of the test database is as long as the difference of its ends.
- **Tracks** by line (Strecke): the Gleisabschnitte of Satzart 33 name their elements. A delivery without
  them is grouped by the line both end points of an element name in Satzart 11 (as ProVI does); the leftovers
  of a file with sections by the route name in `ELTEXT`, else by the operating point — cut by point numbers,
  a planned route falls apart where it runs from a station into the line.
- **Track type from the Richtungskennzeichen** (`STRRIKZ` of 33, else `PSTRRIKZ` of the points). Measured
  against the kilometrage line: 1 lies right of it in the direction of rising km (Richtungsgleis), 2 left
  (Gegenrichtungsgleis), 3 is the kilometrage line itself, 4 a station track, 5 another track. 1/2 become line
  tracks with line number and side, 4 a station track with its track number where that is a number, 5 a line
  track where the number is a line (≥ 1000), else a station track.
- **Checks.** Every element is built from its start point, bearing, length and radii and compared with the
  end point the file states in the same Lagesystem (2 mm, ProVI's limit; the test database: 2 of 9 275). The
  mean point error of Satzart 12 (`MP · 10^MPEXP`) tells surveyed points (3 mm) from digitised ones (2 m);
  tracks on digitised points are named.
- **Axis cleanup** (`mdbAxisCleanup.js`, ProVI's „Gleisachsen bereinigen“): Satzart 33 files an element under
  every Gleisabschnitt it belongs to (68 elements of the test database under two or three track numbers), and a
  planned Trasse or a second survey can lay its own points over a track that is there. A track lying **entirely**
  on another of its plane — every metre within 1 cm of the other's axis, tracks of 3 m and more — is left out
  before any switch is placed (the longer of two stays, between equals the first); one lying on another for half
  its length or more is named, not cut. In the test database 31 copies go, 35 overlaps are named; the switch
  that had taken a copy of its own stem as its branch (551 in 20212746) now takes the real one.
- **Gaps.** A joint within one plane whose two ends are 1 mm to 1 m apart is linked like any other and reported:
  the axis has a gap there. Across a plane boundary the gap is the transformation's and is not.
- **Gradient** (`mdbGradient.js`): Satzart 22 states gradient elements between point addresses with the
  gradient before and after; a rounding has `Rv = 1000·L/Δi`. Satzart 13 gives the point heights per height
  system, Satzart 11 the stations along the line. Height and plan chains share no point address — only the
  station along the line — so the track is located on the line by station, the piece of gradient above it cut
  out and stretched onto the track length with **both ends as anchors** (stationing and geometry measure the
  same stretch slightly differently; anchored at one end the difference would pile up at the other). More
  than 1 % stretch is refused. A rounding becomes one tangent-polygon point at its middle.
- **Height datum.** The Höhensystem of the gradient (`EHSYS`) becomes the track's `heightEpsg`: P DHHN2016
  7837, R DHHN92 5783, V DHHN12 7699, S DHHN85 5784, T HN76 5785. DBRH 2016 (O) and DBRH 2003 (N), the heights
  DB_REF delivers by GNSS, are read as the datum each is tied to — DHHN2016 and DHHN92; where a point is stated
  in both, O lies a median 1.7 cm above N, the step between those two. Systems without an EPSG code (HN56, W,
  X) are not taken. Where several gradients cover a track the current datum wins.
- **Gradient checks.** Every element of Satzart 22 whose two point heights differ from what its gradient and
  length make by more than 5 mm is reported (the test database: 11, the worst 0.47 m) — the heights of the
  points are what the tangent polygon is built from. Two chains of one line and height system meeting at one
  station (10⁻⁵ m) at heights more than 0.1 mm apart are reported as a Höhensprung.
- **Kilometrage line** (`mdbKmLine.js`): Satzart 24 is laid out like the track elements, the kilometrage
  running with the length from `EKAKM` to `EKEKM`; type 6 is the kilometrage jump and ends a run. For every
  line an imported track names, the line is cut to the project and kept in `project.kmLines` with `source:
  'mdb'`, replacing the shipped line of that number — to the millimetre, with the delivery's own jumps.
- **Switches** (`mdbSwitchPlacement.js`): a unit is located by **projecting its point onto the imported
  tracks**, not by topology — 99.4 % of the units lie within 0.5 m of an axis, while the node addresses are in
  a chain only 35 % of the time. The projection finds the turnout shape — one track running through, one
  beginning there — and **no geometry is generated**: both routes are survey, the record only marks them,
  the symbol is derived. The form follows from radius and slope of the Bauform; a frog named behind the slope
  (`EW 60-500-1:12 fb`, `gb`) picks the fb or gb form, none the rigid one. A unit that cannot be built leaves a `switchHint` (form, number, reason) on the
  elements at its point instead of a switch mark, so the track does not read as plain line. The switch number
  comes from the project, the name from the file (the designation on site), the point address as `pad`.
- **Derived turnouts** (`mdbSwitchDerive.js`): an inventory can be short. A track that ends **on** another
  track **and leaves it at an angle** is a turnout — nothing else parts a rail. The form follows from
  curvature, `κ_form = κ_branch − κ_stem` and `1:n = 1/tan(L·|κ_form|)`; ends without angle (a chain cut
  elsewhere, a stretch surveyed twice) are counted, not turned into switches. Crossings are not derived: in
  plan a level crossing and a flyover are the same picture. A measured form the catalogue does not know is
  reported, not bent onto the nearest. The difference is read point by point along the branch against the
  stem as far from the toe — on a joint the element on the branch's side —, so a turnout lying in a curve or a
  transition, its branch surveyed as a transition too, keeps one form; a kink of no length at the toe (Verm.ESN
  type 5) is passed over. The chain runs while the difference holds (2 %), and of the lengths it may end at (a
  bent turnout's closure curve often runs on) the one that names a form. The toe is found on the curve, not on
  the element's chord, which an 80 m transition leaves by metres. Where the ending
  track runs on straight and the track running through leaves on the arc, the roles are the other way round:
  the through track carries the branch and is parted at the toe, the ending track is the main route. A form
  more than 1 % off its catalogue radius or end slope is set and reported with what it measures.
- **Branch against its form.** A stated turnout's surveyed branch is walked from the toe metre by metre and
  measured against the stem — offset and station — and compared with the form's branch at the same distance
  (`switchBranchPointAt`). More than 1 cm across or 5 cm along (ProVI's limits) is reported with both values;
  the switch is set, the survey kept. Not for derived turnouts (their form came from that branch) nor for the
  symmetrical turnout (no through route). Survey branches leave the toe a few centimetres off often enough:
  92 of 1 116 in the test database, 24 of 39 in DSO251194.
- **Buffer stops** from nodes of form "Prellbock"; **links** at the joints between chains of different
  Lagesysteme.

### GND ASCII — the DB ASCII interface as a text file (`gndAscii.js`, page *GND-Export*)

The Übergabedatei GND-Edit imports (Import/Export → Import, „DOS_Zeichensatz“ not ticked), as ProVI's DBGNDOUT
writes it for format version 6 („AGON“, specification „Bearbeiten und Prüfen von Gleisnetzdaten“, 08.07.2020):
one record a line, CR LF, Windows code page 1252, fixed columns. The columns are those DBGNDOUT's printf
patterns state (in ProVI's `PVI_KONVERT.ARX`) — of its two sets the one of standard precision, which a file
ProVI 7.6 wrote for GND-Edit shows (2026-12-03): stations to the millimetre (`%13.3f`), coordinates and
heights to 0.01 mm (`%14.5f`), element parameters to five places (`%12.5f`), the bearing to 10⁻⁶ gon
(`%10.6f`), cant to 0.1 mm (`%7.4f`); the finer set belongs to the header `0099AGON`, and GND-Edit reads a
file of it under `00 6AGON` as errors throughout. The fields are named as GND-Edit's master database
(`GndEditMasterDB_V6.mdb`) names its tables `X_ASC…`; `RECORDS` in the module lists them. Every record ends in
date (`TT.MM.JJ`, the export's), Bearbeiter, Auftrag, Programm and Text, 21 and 24 behind that in the polygon
fields (`  0   0 0` for none). Accuracies as ProVI writes them (`  3-3`: 3 mm), PAR4 of an element 2 as ProVI
writes it (1 on a line track's regular side). The file begins `00 6AGON` and forty blanks.

- **What goes out.** 11 every point per track it belongs to (Punktart BHPG for the alignment, GRAD for the
  gradient, BHPS for the kilometrage line), 12 its coordinates in the track's Lagesystem (`lagesystemForEpsg`,
  mean error 3 mm), 13 its height in the gradient's Höhensystem (7837 P00, 5783 R00, 7699 V00, 5784 S00,
  5785 T00). 21 the elements — types 0/1/2/4 and 5 (a straight with a kink, `200 + deflection` gon), radii
  signed as the model signs them, the bearing in gon, the Richtungskennzeichen as PAR4; 23 their cant
  relative to the curve in metres (constant 0, straight ramp 2, Bloss 4); 22 the gradient as slopes (0) and
  roundings (1) between the tangent points, gradients in ‰, a rounding as long as `Rv · Δi / 1000`; 24 the
  kilometrage lines the project keeps in design elements, a jump between runs as type 6. 31 the nodes: a
  turnout at its toe (type 1, neighbours toe, main route, branch), a Kreuzung at its centre (type 4, `K`), a
  Kreuzungsweiche at the corners where its own elements begin (`A`–`D`, a single one at two opposite
  corners), a free track end (type 2, `E`, „Gleisende“).
- **Runs and point addresses.** A point address is line (4), Nummernbezirk (2, `AA` unless set) and number
  (5). Tracks that carry on each other on one line — through a joint, from a turnout's toe onto its main
  route, straight through a crossing or slip — are one run: their joint is one point, and a run is stationed
  on along it, so the import chains it as the file's own lines are chained. Line and Richtungskennzeichen as
  the import reads them back (`lineOf`, the reverse of trackTypeFields).
- **Stationing.** A line track whose kilometrage line the project keeps is stationed in kilometrage, packed
  (`10⁸ + hectometre · 10⁴ + metres`, below 10⁸ negative); any other in metres along its run.
- **Bauform** (`KNBE`) from the switch: the prefix its label names, else from its kind and how it lies (EW,
  ABW, IBW, SYM ABW, KR, EKW, DKW), radius and slope from the label — `190 – 1:7.5` → `EW 190-1:7.5`,
  `DKW 1:9 – 190` → `DKW 190-1:9` —, a moving frog behind them.
- **Not written:** 14, 25, 32/33 (Gleise, Gleisabschnitte) and 41 (Strecken) — DBGNDOUT writes no topology
  either, and for 32/33/41 there is no layout to go by. Without 33 every element is filed under one line,
  so a turnout whose main route has another line or track number than its toe (a station track leaving the
  line) is no run through the toe, and the MDB import does not place it again.
- **Checked by reading it back.** `readGndAscii` turns such a file into the payload the server makes of an
  Access file; a project imported from the test databases, exported and imported again has every track as
  it was (elements, lengths, end points within 1 mm, cants, gradients within 1 mm, kilometrage lines), its
  turnouts, crossings and slips — but the two of `mdb_slip_switch` at a station track leaving the line.
  Whether GND-Edit's check passes it is open: no file has been through it yet.

### GND ASCII import — the same page as the MDB

The page *Gleisnetzdaten-Import (MDB / ASCII)* (and its DB_REF twin) takes the text file as well as the Access
database: a file not named `.mdb`/`.accdb` is decoded in the Windows code page and, where `isGndAscii` knows it
(the header `00`, version, `AGON`, or — a file without header — records of the Satzarten 11–31 in its first
lines), read by `readGndAscii` in the browser; the server is not asked, so it works while the project server is
down. What comes out is the payload the server makes of an Access file, and from there it is the MDB import:
tracks, plane, gradient, cant, kilometrage, switches, links, buffer stops, notes.

- **Columns by header.** `00 6AGON` is read in the standard set (the one we write), `0099AGON` in ProVI's
  finer one; another version is read in the standard set and said so.
- **Not read:** 14, 25, 32, 33, 41 — counted and named on the page. Without Gleisabschnitte (33) the elements are
  grouped by the line and Richtungskennzeichen their points carry in Satzart 11, as for an MDB without them.
- **Cant on points of its own.** ProVI's DBGNDOUT writes Satzart 23 on RAMP points stationed along the line,
  not on the alignment's main points, so its records name no element. Such records are carried onto the
  elements by the stations of Satzart 11 (`stationedCants` in `mdbImport.js`, same line and
  Richtungskennzeichen): the cant at both ends of each element read off the run — linear along a ramp, Bloss's
  curve along type 4 —, and where it bends inside an element that element is named (kept at its ends only).
  Applies to an MDB stating its cant so as well.
- **Checked** against the file ProVI 7.6 wrote for GND-Edit (`test/fixtures/gnd_provi76.dbb` — a real network's
  data, not in the repository: its tests run where it lies beside them, are skipped elsewhere): one track of
  15 elements, 1 044.223 m, its ramp 0 → 55 mm on the element between 863.597 and 927.444 and 55 mm beyond.
  That file names its Lagesystem `FA0` (GK zone 5) with coordinates of zone 4, which the plausibility check
  refuses — the test reads it as `EA0`.

## Decisions

- **Full precision for geometry; native planes; one element builder.**
- **Chains stay in their survey's Lagesystem**, joined by links; a single target plane only on request.
- **MDB switches by projection, never generated**; unbuildable ones leave hints.
- **ProVI's reading of the MDB as a reference, the files as the judge**: its code lists and its 2 mm check
  are taken; its dropping of elements whose end points name different lines is not.
- **The gradient keeps its own height datum**; DBRH is read as the official datum it is tied to.
- **Track type and side from the Richtungskennzeichen**; a delivery without sections grouped by its points.
- **The kilometrage of the delivery replaces the shipped line** in the project.
- **A copy of an axis is left out, an overlap is named**; gaps, gradient contradictions and branches off their
  form are reported, never repaired.
- **Derived turnouts need an end on a track and an angle**; no derived crossings.
- **Import reports outside the record.**
- **Routes export as one axis or not at all.**
- **Cant at both ends of every element**, curve-relative in the files, by the raised rail in the model;
  a transition states its own ends only where the neighbours do not; one radius is an arc, ramp or not.

## Tests

A test file per importer and exporter, with real-data fixtures in `src/core/test/fixtures/`
(`mdb_*.json`, `provi_excerpt.zip`, `track_optimized.json`), plus `mdbLagesystem.test.js`,
`mdbWithoutSection.test.js` and `mdbAxisCleanup.test.js`.
