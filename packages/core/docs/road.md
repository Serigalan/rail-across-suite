# road — road axes and their earthwork

The Civil-Tool draws road axes (Straßenachsen, [decision 0027](../../../docs/decisions/0027-road-axes.md)) in the
layer `civil`, collection `roads`. Computed in [`crates/road`](../../../crates/road/src).

## A road as the record keeps it

| Key | What |
|---|---|
| `elements` | its design elements by row, as a track's — in the document by column (`horizontalAlignment`) |
| `epsg`, `heightEpsg` | its plane and height datum |
| `heights` | its gradient at the axis, with the vertical curves, stationed from 0 at its first point |
| `lanes` | `[{ side: 'left' \| 'right', width }]`, listed from the axis outwards |
| `edges` | `{ left, right }`: the edge (Bankett) beyond the outer lane, level with it [m] |
| `slope` | `{ fill, cut }`: the slopes beyond the edges as 1:n |

The alignment's commands build a road as they build a track (`buildLineTrack`, `buildParallelTrack`,
`buildConnectStraight`, …); `roadOf(track, keep)` makes it a road, what the road it replaces states kept.

## The cross section

The formation lies at the gradient's height from the left edge to the right one (lanes and edges). From each
edge a slope runs outwards at 1:n — down where the edge lies above the ground (fill, Damm), up where it lies below
(cut, Einschnitt) — and ends where it first meets the ground. The ground is a profile across the axis, sampled every
`step` metres to `reach` metres beyond the edge and taken as straight between its samples; design and ground are
then both piecewise straight, and the areas of cut and fill between them are exact for them. A slope that does not
meet the ground within the profile ends at its last sample and is counted (`unreached`).

## The earthwork

`terrainRequest(road, { every, reach, step })` says where the ground is wanted — a section every `every` metres and
at the end, each with its points across the axis. The page fetches the heights (`sampleHeights`, the Layout-Tool's
terrain sources) and hands them to `earthwork(road, terrain, opts)`: per section its areas, where its slopes end and
the design and the ground across it; the volumes of cut and fill by the average of the end areas over each run of
sections worked out; the sections missing — no gradient there, or no ground —, which part the runs; and the strips
the slopes cover, for the map.

Where the road runs over a bridge (`gaps`, from `bridgeGap`), no section lies; the bridge's ends are sections, and
the stretch between them parts the runs.

## Bridges where a road crosses tracks

`roadCrossings(road, tracks)` finds where the road's axis crosses the tracks in its plane, sampled every metre;
`bridgeCandidates` groups crossings within 30 m along the road into one bridge. A bridge (`roadBridges`) carries the
road over the tracks (`over: 'road'`) or the tracks over the road (`'rail'`); `bridgeDesign(bridge, road, tracks)`
works out what it does not state:

| | Road over the railway | Railway over the road |
|---|---|---|
| clear span, square | the tracks' spread + 2 × 3.50 m to the walls | the road's formation + 2 × 1.00 m |
| clear span, skew | the square one / sin(crossing angle) | the same |
| deck depth | L/15, at least 0.50 m (load model 1) | L/10, at least 0.70 m (load model 71) |
| width | the lanes + 2 caps of 1.75 m | the tracks' spread + 2 × 2.50 m |
| clearance asked | 5.70 m over the top of rail | 4.70 m for road traffic |
| clearance left | road − 0.10 m surfacing − deck − top of rail | top of rail − 0.75 m track − deck − road |

The walls are as deep as the deck, the length the skew span and two walls; the outline a rectangle round the
crossings along what the bridge carries. A half frame of reinforced concrete is the default build.

Not counted: the curvature of the axis (Guldin's rule), a cross fall of the lanes, topsoil, the pavement's depth.
