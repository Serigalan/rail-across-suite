# Glossary — German ↔ English

Code, documentation and commit messages are in English, but railway planning in Germany is done in German, after
German rules. This list fixes one English word for each German term, so that code, data and texts say the same
thing. Where the data model has an identifier for a term, it is given; `—` means there is none yet.

A German term of art without a good English equivalent stays German, in italics (*Höhenplan*, *Festelement*), as
the Layout-Tool's documentation does.

## Network and alignment

| German | English | In the model | Note |
|---|---|---|---|
| Gleis | track | `tracks` | a chain of elements in one plane |
| Streckengleis | line track | `trackType: 1` | carries `lineNumber`, `lineName`, `side` |
| Bahnhofsgleis | station track | `trackType: 2` | carries `operationalPoint`, `trackNumber` |
| Hauptgleis / Nebengleis | main track / siding | `trackUse: "siding"` for a siding | |
| Strecke, Streckennummer | line, line number | `lineNumber` | |
| Gleisachse | track axis | — | |
| Gleisanfang / Gleisende | track begin / track end | `BEGIN` / `END` | |
| Stoß, Knoten | joint, node | — | where two track ends meet |
| Trassierung | alignment design | — | |
| Lageplan | plan; horizontal alignment | `elements` | |
| *Höhenplan* | vertical alignment | `heights` | the tangent polygon with vertical curves |
| Element | element | `elements[]` | |
| Gerade | straight | `elementType: 'straight'` | |
| Bogen, Kreisbogen | arc, circular curve | `elementType: 'arc'` | |
| Übergangsbogen | transition (curve) | `elementType: 'transition'` | |
| Klothoide / Bloss-Kurve | clothoid / Bloss curve | `transitionType` | |
| Radius | radius | `radius`, `r1`, `r2` | signed, + = right-hand curve |
| Richtungswinkel | bearing | `bearing` | degrees from grid north, clockwise |
| Überhöhung | cant | `cant`, `cantStart`, `cantEnd` | mm |
| Überhöhungsrampe | cant ramp | — | over a transition |
| *Festelement* / *Folgeelement* / *Zwischenelement* | fixed / following / intermediate element | `role` absent / `follow` / `intermediate` | how the element table may change an element |
| Station, Stationierung | station, stationing | `station` | m from the track's begin |
| Kilometrierung | kilometrage | `kmLines` | the line's km, in metres in the data |
| Kilometersprung | km jump | — | |
| Längsneigung | gradient | — | ‰ |
| Neigungswechsel | change of gradient | `heights[]` | a point of the tangent polygon |
| Neigungswechsel am Übergang | gradient change at a joint | `kink` | marked on the end points of the tracks meeting at a node; rounded above 1 ‰ ([decision 0019](decisions/0019-gradients-at-joints.md)) |
| Winkel gegen die Horizontale | angle against the horizontal | `angle` | of a gradient at its first and last point [°]; with the height it sets the next point |
| Ausrundung, Ausrundungshalbmesser | vertical curve, its radius | `rv`, `la` | |
| Entwurfsgeschwindigkeit | design speed | `speed` on an element | km/h |
| zulässige Geschwindigkeit | permitted speed | — | a signalling fact, not the design speed |
| Lagesystem, Meridianstreifen | coordinate system, (meridian) strip | `crsSystem`, `epsg` | the project names the system, a track its strip |
| Höhensystem | vertical datum | `heightEpsg` | default DHHN2016 (EPSG 7837) |
| Streckenkategorie | line category | `lineCategory` | main, secondary, S-Bahn |

## Rules and checks

| German | English | In the model | Note |
|---|---|---|---|
| Regelwerk, Richtlinie (Ril) | rulebook, guideline | `constraints/` | DB Ril 800.0110, 800.0120, 800.0130 |
| Regelwert | standard value | — | |
| Ermessensgrenze | discretionary limit | — | |
| Hinweis / Warnung / Zustimmung / Sonderfall | hint / warning / approval required / special case | rule finding levels | |
| Begründung | justification | `reasons`, `reason` | why a finding is accepted |
| Regellänge / Mindestlänge | standard length / minimum length | — | of transitions |

## Turnouts and track ends

| German | English | In the model | Note |
|---|---|---|---|
| Weiche | switch, turnout | `kind: "switch"` | ports A (toe), B1 (branch), B2 (main track), as OSRD writes a point switch |
| Kreuzung | crossing | `kind: "crossing"` | |
| Einfache / Doppelte Kreuzungsweiche | single / double slip | `single_slip` / `double_slip` | |
| Weichenanfang (WA) | toe of the turnout | port `A` | |
| Weichenende (WE) | end of the turnout | — | |
| letzte durchgehende Schwelle (ldS) | last common sleeper (LCS) | — | the LCS line is derived (`lcsCoords`) |
| gerader Strang / abzweigender Strang | main route / branch | `switchRoute: "main"` / `"branch"` | the turnout's two routes |
| Weichenform, Bauform | switch form | `label`, `formVersion` | from the form tables of Ril 800.0120 |
| Weichenverbindung, Gleisverbindung | switch connection, crossover | — | |
| Verbinder | connector | `kind: "link"` | two track ends joined at a node: where the plane changes, or where a rebuilt part ties in |
| Prellbock | buffer stop | `endMarks`, `kind: "buffer_stop"` | |
| Betrachtungsgrenze, Planungsgrenze | planning-area boundary | `endMarks`, `kind: "boundary"` | a train may begin and end at it, and at a buffer stop |
| Durchfahrgeschwindigkeit (an der Betrachtungsgrenze) | speed crossing it | `speed` of a boundary | km/h, in a simulation; without one, the line's |

## Objects along the track

| German | English | In the model | Note |
|---|---|---|---|
| Lage am Gleis | track location | `TrackLocation` | one value: track, station, side, offset, direction, anchor |
| Abschnitt am Gleis | track range | `TrackRange` | |
| Fahrweg | track path | `TrackPath` | an ordered run of tracks |
| Bahnsteig, Bahnsteigkante, Bahnsteighöhe | platform, platform edge, platform height | `platforms`, `frontOffset`, `height` | |
| Bauwerk: Brücke, Tunnel, Bahnübergang | structure: bridge, tunnel, level crossing | — | planned for the core |
| Betriebsstelle, Bahnhof, Haltepunkt | operational point, station, halt | `operationalPoints` | objects with ids; a track or platform names its own (`operationalPoint`) |
| RL100-Kürzel, UIC-Nummer | RL100 code, UIC number | `rl100`, `uic` of an operational point | attributes, not ids |
| Lichtraum, Lichtraumprofil | clearance, clearance gauge | `gaugeProfile` | |
| Gleisabstand | track spacing | — | |
| Querschnitt | cross section | — | |
| Oberbau, Schiene, Schwelle | superstructure, rail, sleeper | `rails`, `sleepers` | |
| Bestandsachse | reference axis | `referenceAxes` | surveyed axis with its design elements and gradient |
| gemessene Achse | axis survey | `axisSurveys` | traced in point clouds |
| Punktwolke | point cloud | — | outside the project record |

## Catenary

| German | English | In the model | Note |
|---|---|---|---|
| Oberleitung (OL) | overhead contact line, catenary | — | the catenary domain |
| Mast | mast | — | |
| Ausleger | cantilever | — | |
| Fahrdraht, Tragseil | contact wire, messenger wire | — | |
| Fahrdrahthöhe, Seitenverschiebung | contact wire height, stagger | — | |
| Nachspannabschnitt | tension section | — | |
| Streckentrennung, Schutzstrecke | sectioning, neutral section | — | |
| Speiseabschnitt | feeding section | — | |
| El-Signal | electric traction signal | — | placed by the catenary planner |

## Noise

| German | English | In the model | Note |
|---|---|---|---|
| Schalltechnische Untersuchung | noise study | `noise` | the Noise-Study-Tool's layer |
| Zugzahlen | train numbers | `directions[].trains` | by group, by day (06–22) and night (22–06) |
| Richtung | direction | `directions` | from a place to a place, over the way the running time finds |
| Nahverkehr, Fernverkehr, Güterverkehr | regional, long-distance, freight | `regional`, `longDistance`, `freight` | the groups of trains |
| Schutzbedürftiger, Immissionsort | receiver | `receivers` | a point on a building to be protected |
| Einfamilienhaus, Mehrfamilienhaus, Gewerbe/Büro | detached house, apartment building, commerce/offices | `use` | a receiver's use, which sets its limits |
| Emissionspegel | emission level | — | a train's level 25 m from the track |
| Beurteilungspegel | rating level | — | the level at a receiver by day or by night |
| Immissionsgrenzwert | limit | — | after the 16th BImSchV |
| Lärmschutzwand | noise barrier | `noiseBarriers` | the civil layer's |
| Überhöhungsfehlbetrag, -überschuss | cant deficiency, cant excess | — | |
| Kurvenkreischen | curve squeal | — | |

## Control-command and signalling

| German | English | In the model | Note |
|---|---|---|---|
| Leit- und Sicherungstechnik (LST) | control-command and signalling (CCS) | — | the signalling domain |
| Hauptsignal, Vorsignal | main signal, distant signal | — | |
| Signalsystem, logisches Signal | signalling system, logical signal | `logicalSignals` | what a signal is in one system it shows (Ks, Sperrsignal), as OSRD has it; the systems are the catalogue's |
| Einfahrsignal, Trapeztafel | entry signal, trapezoid board | — | mark a station boundary (EBO §4) |
| Bahnhofsgrenze | station boundary | — | stored in the signalling domain as a reference to what marks it |
| Haltetafel, Geschwindigkeitstafel | stop board, speed board | — | |
| Freimeldepunkt, Achszähler | detection point, axle counter | `detectionPoints` | a point bounding track sections: an axle counter or a joint |
| Gleisfreimeldeabschnitt | track section | `trackSections` | track vacancy detection |
| Isolierstoß | insulated rail joint | — | |
| Zugbeeinflussung; Balise, Gleismagnet | train protection; balise, track magnet | `balises` | a track element of a train protection system acting at a point: a PZB magnet or speed check, an ETCS Eurobalise; the system, kind and settings are the catalogue's |
| Fahrstraße | route | — | reserved for this meaning |
| Entwurfsgeschwindigkeit | design speed | `designSpeed` (core, track element) | what the layout is laid out and checked for; set in the Layout-Tool |
| signalisierte Geschwindigkeit | signalled speed | `signallingSpeeds` (a logical signal's, per route) | what a route permits, signalled at its start signal; a speed profile follows from it |
| Standort (eines Signals) | signal's place, physical signal | `signals` | where a signal stands, with its logical signals |
| Durchrutschweg | overlap | — | |
| Flankenschutz | flank protection | — | |
| Blockabschnitt | block section | — | |
| Stellwerk | interlocking | — | |
| Signalsicht | signal sighting | — | |

## Operations

| German | English | In the model | Note |
|---|---|---|---|
| Fahrplan | timetable | — | the operations domain |
| Zugfahrt | train run | — | |
| Halt | stop | — | |
| Fahrzeug, Triebfahrzeug | rolling stock, traction unit | — | |
| Fahrzeit | running time | — | |
| Sperrzeit | blocking time | — | |
| Sperrzeitentreppe | blocking time stairs | — | a train's blocking times along its way |
| Mindestzugfolgezeit | minimum headway | — | |
| Belegungsgrad, verketteter | occupancy rate | — | of a stretch over a period, after UIC 406 |
| Leistungsfähigkeit, Kapazität | capacity | — | |
| Zugbildung | formation | — | traction units and the hauled load |
| Bremsstellung, Bremshundertstel | brake position, braked weight percentage | — | |
| Anschluss | connection | — | |
| Wende | turnaround | — | |
| Einbruchsverspätung | entry delay | — | the delay a train brings into the planning area |

## Planning and data

| German | English | In the model | Note |
|---|---|---|---|
| Fachplanung | discipline | — | layout, catenary, signalling, … |
| Domäne, Fachdomäne | domain, discipline domain | — | unit of ownership, schema and version |
| Kern | core | `core` | the shared domain every other depends on |
| Planungsstatus: Bestand / Neubau / Rückbau / Provisorium | planning status: existing / new / removal / temporary | `status` | derived from the lifespan |
| Löschen | deletion | — | the object never existed (drawn or imported by mistake); not a removal |
| Variante | variant | — | a named state of a project |
| Skizze, Skizzenmodus | sketch, sketch mode | a variant marked as sketch | the core and one domain, for trying; never merged back |
| Umfang (einer Skizze) | scope | — | the domain a sketch is about |
| Übernahme | takeover | — | the only way back from a sketch: a merge limited to its scope |
| Revision | revision | — | an immutable stored state |
| Arbeitskopie | working copy | — | |
| Committen | commit | — | puts what was changed in the page into the working copy — or, for timetables and vehicles, into this browser's store of what is committed ([0017](decisions/0017-commit-before-keeping.md)); the same filled button in every tool |
| Einchecken | check in | — | sends what is committed to the server: a variant's as a revision, timetables and vehicles each on the version it rests on |
| Zusammenführen | merge | — | |
| Bauzustand | construction stage | `stages` | ordered, from the existing to the final state |
| Lebensspanne | lifespan | `lifespan: { from, to }` | the stages an object exists in |
| Ersatz | replacement | `replaces` | a new object taking an old one's place from a stage on |
| Sperrung, Langsamfahrstelle (La) | closure, temporary speed restriction | — | the construction domain |
| Freigabe | approval | — | |
| Befund | finding | — | of a validation or check |
| Koordinationsprüfung | coordination check | — | between disciplines, stores only findings |
| Anker | anchor | `anchor`: `station`, `km`, `plane` | what a location keeps when the track changes |
| Planlage | plane position | `anchor: "plane"` | easting, northing in a plane |
| verwaist | orphaned | — | an object whose track is gone |
| Umhängen | carrying (a reference) | — | the core's remap |
| ID-Protokoll | id log | `idLog` | which tracks and stages became which |
| abgeleitet | derived | — | rebuilt on load, never stored |
| Rückwärtsindex | reverse index | — | what stands on a track |

## 3D model and IFC

| German | English | In the model | Note |
|---|---|---|---|
| 3D-Viewer | 3D viewer | `openViewer`, `#/cloud3d` | the window with the variant's model and the project's point clouds ([decision 0018](decisions/0018-3d-view-and-ifc.md)) |
| Gelände (DGM) | terrain (DEM) | `terrainSource` | DGM5 of the BKG in Germany, MapTiler's terrain elsewhere |
| Schiene, Schwelle, Schotterbett | rail, sleeper, ballast bed | `rail`, `sleepers`, `ballast` | `IfcRail`, `IfcTrackElement` SLEEPER, `IfcCourse` BALLASTBED |
| Trasse (IFC) | alignment | `IfcAlignment` | horizontal, vertical and cant layouts with their segments |
| Ausrundung | vertical curve | `PARABOLICARC` | its radius positive in a sag (Wanne), negative on a crest (Kuppe) |
| Dreiecksnetz | triangle mesh | `IfcTriangulatedFaceSet` | every body in the map and in the file |
