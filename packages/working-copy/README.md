# @rail-across/working-copy — the local working copy of a variant

What a user changes in a tool of the suite and commits is kept in the browser first, not on the server: one working
copy per variant, in IndexedDB ([decision 0017](../../docs/decisions/0017-commit-before-keeping.md)). Every tool works on the same one — the Layout-Tool on the tracks, the Signalling-Tool on
the signalling — so what one tool changed the next one opens with, and checking in from either sends both. The
suite's start page reads them to say, at each variant, how many changes it holds that are not checked in.

```js
import { getWorkingCopy, putWorkingCopy, localChangeCount } from '@rail-across/working-copy'
```

| Part | What it does |
|---|---|
| `getWorkingCopy(variantId)`, `getAllWorkingCopies()`, `putWorkingCopy(record)`, `deleteWorkingCopy(variantId)` | The store: DB `olt`, version 2, object store `workingCopies`, keyed by `variantId` — the state being edited and that of the revision it rests on, each kept as its infra-data-1.0 document (decision 0006), read and written as `{ variantId, projectId, base, basePayload, project, idLog, updatedAt }` with the records; the splits and joins since. A copy kept before (records marked `oltjson-1.1`) is read once and kept again as documents; one of any other format is not read. |
| `openDb`, `request`, `done`, `WORKING` | The database and two promise helpers, for a tool that lists or empties more of it (the Layout-Tool's local storage dialog). |
| `localChanges(wc)` | What the copy changed against its base, as the core's project diff lists it (`diffEntries`). |
| `localChangeCount(wc)`, `domainChanges(before, after)` | How many changes it holds, the signalling counted object by object. |

A tool writes the copy when the user commits — never behind a change: until then a change lives in the page only,
and leaving the page with one asks first. What is committed stays in the copy until it is checked in or thrown
away.

What has no revisions — a project's timetables, the suite's vehicles — is committed the same way, into a store of
its own (`@rail-across/working-copy/kept`: DB `rail-across-kept`, one entry per thing, `{ key, kind, id, projectId,
version, value }`, `keep`, `keptOf`, `unkeep`); `@rail-across/timetables` and `@rail-across/vehicles` lay it over
what the server holds and check it in.

The name and version of the database are the Layout-Tool's from before this package, so the copies kept then are
still read.
