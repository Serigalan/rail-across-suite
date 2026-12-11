# document — the infra-data-1.0 document and its door

`packages/core/src/document/` · needs nothing

A project as the Rail-Data-Core keeps it and hands it on: the **infra-data-1.0 document**, in the shape of the
[data model](../../../docs/data-model.md) — the domains `core` and `layout`, and `signalling` where a project has it, each with its version, its JSON
Schema, its fields and its collections; locations as one value each; lifespans by day and the stations as
operational points with ids, as the record states them (decision 0006); named runs of tracks as
`TrackPath`s; bulk point arrays as blobs named by their hash. The schemas are in [`schemas/`](../../../schemas/README.md)
at the root of the repository (linked into the package), with the test vectors that hold the core's Rust crates
(`crates/doc`) to the same results.

The module checks documents (the door), turns the record the Layout-Tool works on into one and back, and
writes canonical JSON and content hashes. The `project` module opens the door for the app and the server
(`parseProjectsPayload`, `projectDocument`).

## Files

| File | What it does |
|---|---|
| `stations.js` | The stations of a record by their ids (decision 0006): `stationRegister` (the record's points, and which point a track or platform names), `pointOf`, `renamedStation` (a point renamed, keeping its id), `stationPoint` (the point a name names, found or made), `withStationPoints` (station texts an importer reads made points), `withStationTexts` (the points' names for a format that names stations by text) |
| `door.js` | The one door, the core's Rust module (`crates/doc`; decision 0005 took its JavaScript out): `checkDocument` (envelope, domain versions and schema hashes — a domain of an earlier schema of its version brought to this one first: core before `designSpeed` and before an end mark's name and speed, signalling's five earlier schemas —, every object against its domain's schema, ids unique per collection, blobs against their hashes), `toDocument` (a record as a checked document, the schemas carried where it travels), `fromDocument` (a checked document as the record) |
| `coreFormat.js` | What the page still works out itself: the default construction stages and the operational point register the station texts make (the record ↔ document conversion, both ways and lossless, is `crates/doc`'s) |
| `crates/doc/src/alignment.rs` | A track's plan by column (core 6.0; decision 0006): `to_columns` (a track's elements as the document states them, each checked from its own start point, a gap within 1 mm closed, what lies further apart refused), `to_rows` (back to the record's elements), `breaches` (what the door finds of columns that do not hold together); `withTracksByRow` gives a document's tracks by row for what reads them element by element |
| `crates/doc/src/schema.rs` | The part of JSON Schema the domain schemas use — no more; a schema with another keyword is refused when it is registered |
| `canonical.js` | Canonical JSON after RFC 8785, content hashes (`sha256:` + hex), ids of UUID form drawn from a text |
| `sha256.js` | SHA-256, synchronous, in plain JavaScript (the browser's `crypto.subtle` only answers asynchronously) |
| `manifest.js` | The manifest of a document — per domain the hash of its fields and of each collection, the hash tree of the data model — and the document's hash |
| `payloadError.js` | `PayloadError`: the code the UI translates, and the breaches found |
| `container.js` | The container `.railacross` (decision 0002): `toContainer` (a file rail-across-1.0 zipped, `mimetype` first and stored so the media type stands at byte 38, then the file itself as the entry project.json), `isContainer` (told by the first bytes), `fileText` (a chosen file's JSON text — the file a container holds, or the bytes as they are) |

## The document

```json
{
  "format": "infra-data",
  "version": "1.0",
  "domains": {
    "core":   { "version": "1.0", "schema": "sha256:…", "fields": { "id": "…" },
                "collections": { "tracks": [ … ], "switches": [ … ], "platforms": [ … ], "endMarks": [ … ],
                                 "kmLines": [ … ], "operationalPoints": [ … ] } },
    "layout": { "version": "1.0", "schema": "sha256:…", "dependsOn": ["core"], "fields": { … },
                "collections": { "trackPaths": [ … ], "axisSurveys": [ … ], "referenceAxes": [ … ] } }
  },
  "schemas": { "sha256:…": { … } },
  "blobs":   { "sha256:…": { … } }
}
```

What each object holds, the schemas say (`schemas/core/1.0.schema.json`, `schemas/layout/1.0.schema.json`,
`schemas/signalling/1.0.schema.json`); how
it differs from the record the app works on in memory:

| the record | infra-data-1.0 (the document) |
|---|---|
| one object with everything | `core`: the net, what stands on it, reference data; `layout`: what only the layout tool needs |
| `lifespan` `{ from?, to? }`, days or `"open"` (decision 0007) | `lifespan`, the same |
| `operationalPoint` (tracks, platforms), `operationalPoints` `{ id, name, rl100?, uic? }` (decision 0006) | the same |
| a platform's `trackId`, `startStation`, `endStation`, `side` | `at`: a `TrackRange` `{ anchor: 'station', trackId, startStation, endStation, side }` |
| an end mark's `trackId`, `endpoint` | `at`: a `TrackEnd` `{ trackId, endpoint }` |
| a switch's `switchId` | `id`, like every object of every collection |
| an element's `speed` | `designSpeed`, as the data format names the design speed beside the speeds the signalling signals |
| `routes` `{ id, name, trackIds }` | `layout.trackPaths` `{ id, name, path: { trackIds } }` |
| `signalling` `{ fields, collections }`, carried as it came, a member that is `undefined` left out as JSON leaves it | the domain `signalling`, `dependsOn: ["core"]` ([signalling](signalling.md)) |
| a survey's `points` inline | `points: "sha256:…"`, the array a blob |
| a reference axis' `elements` by row | `horizontalAlignment` by column, as a track's (civil 3.1, decision 0023) |
| collections in the order they were written | sorted by id, so the same state is the same bytes |

## How it behaves

**One door, both ways.** What comes in is checked (`checkDocument`), and so is what goes out: `toDocument`
checks the document it made, so a record with a field the format does not have is refused when it is saved, not
when someone else opens it.

**Lossless.** A record turned into a document and back is the record; a document turned into a record and back
is the same bytes. Where the record says one thing two ways, the document says it one way: an empty station
text is no station, `null` in a field of a track, switch, platform or end
mark an absent field (in an element, `null` keeps its meaning — a straight end).

**One model.** The record states what the document states (decision 0006): the stations are points with ids,
which tracks and platforms name; a lifespan states its days, and the stages are worked out of them (`stagesOf`).
Nothing is drawn from texts at the door. What an importer reads as station texts is made points of once
(`withStationPoints`), and what writes a format that names stations by text takes them from the points
(`withStationTexts`). A document of before with a register of stages is brought forward by the door.

**Schemas by hash.** A domain names its schema by the hash of its canonical JSON; a document of a known version
must name exactly that schema. A file that travels carries the schemas (`schemas`), each checked against the
hash it is filed under.

## Decisions

- **core 1.0 has the data model's shape from the start** ([decision 0006](../../../docs/decisions/0006-the-format-rail-across-1.0.md)).
- **The record stays the app's working model in phase 1**; files and the project server hold documents.
- **A schema check of our own**, the part of JSON Schema the schemas use, the same in JavaScript and Python.
- **Canonical JSON and SHA-256 written out in plain code**, so both languages make the same bytes and hashes.

## Tests

`canonical.test.js` (SHA-256 against node:crypto, the RFC's examples), `door.test.js`
(the conversion both ways, the door's verdicts, the manifest, the PEK data set losslessly, the shared vectors
current). `node tools/vectors.mjs` writes the shared vectors to `schemas/vectors/`; the Rust crates are held to
them (`crates/doc/tests/vectors.rs`).
