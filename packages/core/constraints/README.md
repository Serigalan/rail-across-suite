# Rule catalogues

The rules the suite checks a design against, one catalogue per guideline, read by the core's JavaScript and by its
Rust crates (`crates/rules`) alike ([decision 0005](../../../docs/decisions/0005-rust-computes-javascript-shows.md)):

| File | Catalogue |
|---|---|
| `db-ril-800-0110.json` | alignment: straights, arcs and cant, transitions, curvature steps, the vertical alignment |
| `db-ril-800-0120.json` | turnouts and crossings |
| `db-ril-800-0130.json` | cross sections and clearance |
| `db-ril-301.json` | the signal aspects ([decision 0009](../../../docs/decisions/0009-signalling.md)) |
| `physics.json` | the physics and the derived values the catalogues use |
| `tests/` | shared vectors: the JavaScript check and the Rust one held to the same answers |

**Not the official values.** The catalogues are based on the values of the DB guidelines they are named after,
and changed in places. They state the state of the art as the project sees it, not the guidelines' official
values; a finding of the rule check is a hint for the planner, not a statement of what a guideline requires.
Binding are the guidelines of DB InfraGO in their current version.

**Nicht die offiziellen Werte.** Die Kataloge beruhen auf den Werten der DB-Richtlinien, nach denen sie benannt
sind, und sind an manchen Stellen verändert. Sie geben den Stand der Technik wieder, wie das Projekt ihn sieht,
nicht die offiziellen Werte der Richtlinien; ein Befund der Regelprüfung ist ein Hinweis für die Planung, keine
Aussage darüber, was eine Richtlinie verlangt. Verbindlich sind die Richtlinien der DB InfraGO in ihrer jeweils
gültigen Fassung.
