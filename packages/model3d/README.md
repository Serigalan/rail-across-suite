# @rail-across/model3d — the way to the 3D viewer, and the IFC export

The variant in 3D, from every tool, and the same model written as an IFC 4.3 file
([decision 0018](../../docs/decisions/0018-3d-view-and-ifc.md)). The model itself is the core's
([`@rail-across/core/model3d`](../core/docs/model3d.md), computed by `crates/model3d`). It is shown in the 3D
viewer — the layout tool's window `#/cloud3d` (`apps/layout-tool/src/server/cloud3d`), with the project's point
clouds —; this package opens it, and writes and saves the file the viewer exports.

```jsx
import { ModelSection, openViewer } from '@rail-across/model3d'

// in the tool's map layers:
<ModelSection language={language} onOpen={() => openViewer({ projectId: project.id, variantId: variant.id })}
  project={shown} />
```

| Export | What it is |
|---|---|
| `ModelSection` | the 3D model's place in a tool's map layers: the button to the 3D viewer (`onOpen`; none: no section), what it shows behind the ⓘ, and that the IFC export is there; `live` where the viewer shows the tool's own state (the layout tool), else it says the viewer shows the checked-in state |
| `openViewer({ projectId, variantId })`, `viewerUrl` | the 3D viewer of a project, the layout tool beside the tool it is opened from (`../layout/#/cloud3d?project=…&variant=…`), one window per project |
| `exportIfc({ project, domains, day, title, version, kinds, alignments })`, `ifcFileName`, `ifcSummary` | the model written as IFC and saved as the project's title (or the name given) `.ifc` — `kinds` the kinds of body (absent: all), `alignments` false without the alignments; the report counted |
| `MODEL3D_TEXTS`, `model3dText` | the words, German and English |

## The viewer

Opened from the layout tool, the viewer gets the project from its main window as it is edited (a
BroadcastChannel of the project); opened from another tool — or with no layout window open — it reads the
variant's checked-in head. It computes the model in its own plane and origin (`modelScene` with `plane`) and
draws each kind — rails, sleepers, ballast, platforms, signals, masts, contact wire, structures — as its own group,
to be shown or hidden; the points of the clouds within 40 cm of a sleeper may be left out.

Its section *IFC* exports what it shows, set to the kinds of body, the alignments, the state (all, the existing,
the final one, a day) and the file's name, and reads IFC files of other programs beside the model — with
web-ifc, in that window only, laid by their `IfcMapConversion` (`IfcPanel.jsx`, `ifcRead.js` there).

## Tests

`npm test` — the words, the viewer's address, the section, the IFC file of a small record, the kinds asked for.
