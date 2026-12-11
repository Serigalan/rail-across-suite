# 0017 — Kept only once committed: a change lives in the page until a commit puts it in the working copy; what a button confirmed is committed with it

Status: **accepted** · [`@rail-across/working-copy`](../../packages/working-copy/README.md), the bar `WorkingCopyBar`,
`commitActions`, `CommitFoot` and `useLeaveDraft` of [`@rail-across/ui`](../../packages/ui/README.md), the store of
the [Layout-Tool](../../apps/layout-tool/src/core/storage.js) (`asDraft`), the
[Signalling-Tool](../../apps/signalling-tool/README.md), the [Catenary-Tool](../../apps/catenary-tool/README.md), the
[Noise-Study-Tool](../../apps/noise-tool/README.md), the [Fahrplan-Editor](../../apps/timetable-editor/README.md), the
[Baubetriebs-Sim](../../apps/construction-sim/README.md)'s scenarios, the
[Fahrzeug-Editor](../../apps/vehicle-editor/README.md),
[`@rail-across/timetables`](../../packages/timetables/README.md) and
[`@rail-across/vehicles`](../../packages/vehicles/README.md)

## Decision

1. **Three states of a change, in every tool.** What is changed lives in the page first, kept nowhere. A
   **commit** keeps it in this browser — a variant's in its working copy, the one every tool shares, so the next
   tool opens with it; a timetable or a vehicle in the store of what is committed beside it
   (`@rail-across/working-copy/kept`), which the tools that read them lay over the server's. **Einchecken** sends
   what is committed to the server: a variant's as a revision, a timetable or a vehicle on the version it rests on.
   Everything else is thrown away.
2. **Nothing is written on its own.** No tool writes the working copy behind a change, after a pause, or as the page
   is left. It is written by a commit and by what puts another record in place — checking in, updating, discarding;
   the Layout-Tool keeps a variant as it opens it besides, unchanged.
3. **A confirmed change is committed with its confirmation.** Every write a button makes — a form's commit,
   *Importieren*, a deletion asked about, a dialog answered — is in the working copy at once. No second commit is
   asked for, and leaving the panel afterwards asks nothing. In every tool:
   - *Signalling-Tool*: a station, a switch element (one or all at once), a flank protection, an overlap, a train
     route (made, or made from an itinerary), the track sections laid out, the speeds taken from the elements, the
     magnets equipped, a stopping place, and every deletion asked about (`ops.add`/`replaceAll` with `confirmed`).
     Setting on the plan stays a preview, and a field edited a draft, till the commit.
   - *Catenary-Tool*: a stretch of contact wire or a section insulator laid out, a deletion asked about.
   - *Noise-Study-Tool*: a direction laid out, a deletion asked about. Setting and moving receivers, reversing a
     direction and every field wait for the commit.
   - *Fahrplan-Editor*: a train copied, a Takt made (its dialog's buttons are *Verwerfen* and the commit), a train
     deleted after asking (`keepTrains`). A new train goes into the draft, as what is edited in the train sheet
     does; copying, a Takt and deleting are offered only once nothing is open — each starts from the timetable as
     committed.
   - *Fahrzeug-Editor*: vehicles imported from RailJSON — but a single one with gaps, which opens to be filled in;
     a new vehicle is a form and committed at its foot.
   - *Baubetriebs-Sim*: a scenario added, a scenario deleted after asking; closures and train changes wait.
4. **Only what is edited in place waits for the commit**: a height or point in the Höhenplan and its tabs, a band,
   a cross section's value, a track's plane, the title block typed. The store holds those writes open
   (`asDraft`). **An undo or redo** (one step or several) taken from a committed state is committed with it — its
   button confirmed it; taken while something is open, it stays open, unless it lands on the committed state again.
5. **What follows on its own changes nothing of that.** The kilometrage lines fetched behind a change are committed
   with it where everything was committed, and join what is open where something is.
6. **The commit is at the foot of the panel, not in the bar.** Every panel where something is edited in place has
   at its foot what is not committed yet, said in a line, and *Verwerfen* and the commit under it (`CommitFoot`);
   a form has the two at its own foot. Every tool that changes something has the bar over its map, plan or page:
   its state reads, in this order, changes not committed, the server newer, local changes committed and not checked
   in, all checked in; its actions are *Aktualisieren*, *Verwerfen* and *Einchecken* (`commitActions`), the same
   words, symbols and rules in every tool. While the Höhenplan covers the map the bar steps aside, and the
   Höhenplan's tabs stand at the top edge.
7. **Checking in and updating wait for the commit.** Both work on what is committed; while anything is not, they
   are not offered. *Verwerfen* throws away what is not committed first — back to the last commit, a step an undo
   takes back — and only where everything is committed makes the copy the server's head again.
8. **A change lives only while its tab is open.** Leaving a panel or tab with changes open — another panel of the
   rail, a section, the start page — asks in the suite's own dialog (`useLeaveDraft`, in every tool): *Bleiben*,
   *Verwerfen*, commit; the Baubetriebs-Sim's scenarios, committed at their own foot, offer the first two. Going
   back to the start page asks the same, and the page is then left without the browser asking again
   (`leavePage`); the browser's own question is left for closing or reloading the tab (`useUnloadGuard`). What is
   committed stays in the copy, and the start page counts it at the variant.
9. **The button says it in the interface's language and names what it does.** The commit is *Übernehmen* in German
   (*Commit* in English), its state *übernommen* / *nicht übernommen*; a form whose change is a deletion says
   *Löschen* (or *Gleis löschen*, *Weiche löschen*, *n Elemente löschen*) on a red button with a trash can — a
   commit all the same. A form that changes nothing of the project (a point cloud sent to the server) keeps its own
   words.

What is managed rather than edited stays the server's at once, asked first, as on the start page: making and
deleting a project, a variant, a timetable; deleting a vehicle; the users, shares and point clouds. A timetable or
vehicle someone else saved meanwhile stays committed on a check-in, now resting on theirs: checking in again puts
it over theirs.

## Decided, not built yet

- The Fahrplan-Editor still labels the commit *Committen*; it is to say *Übernehmen* as every other tool does.

## Why

- A working copy written behind every change made each try a state of the project that the next tool, and the
  start page, took as meant. A commit makes the user say what is meant before anything else sees it.
- The commit is the same word in every tool, and a check-in sends only what was committed, as in a version control:
  what goes to the server has been looked at once in this browser.
- A button that confirms a change is a commit. Asking for a second one after it is a step without meaning — and
  what followed a form's write on its own, the kilometrage lines fetched behind a change of the tracks, left the next
  panel asking for a commit of what had just been committed.
- Two commit buttons, one in the bar and one at the foot, said the same thing twice.

## What it costs

- A change not committed is lost with the page — a crash, a closed tab past the question. The bar says so in red.
- One click more between an edit in place and a check-in.
- A change made by a button cannot be looked at before it is kept; an undo takes it back, and that undo is kept at
  once too — a redo brings the change back.
- A vehicle new in this browser has a key of its own until it is checked in; a train that names it meanwhile has to
  be given it again once the server gave it its id.
