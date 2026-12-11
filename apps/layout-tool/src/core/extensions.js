/**
 * The extension points of core: where the server components dock onto the
 * app. Where a server part has to appear — a tool in a panel, a terrain
 * source, the clouds on the server — core asks here, and
 * src/server/register.js puts it in before the first render. (There was a
 * build without the server, decision 277; since decision 0005 there is one
 * build, and what core reads here is always filled.)
 *
 * Two kinds:
 *
 *   extend(point, entry)        lists, in the order the entries came
 *   provide(name, value)        one value — a hook, a service — or nothing
 *
 * Lists (what an entry holds is documented where core reads it):
 *
 *   panelTools          a tool in a panel's menu      { panel, id, icon, titleKey, section?, Component, props? }
 *   importSections      a format in the data exchange  { id, Component, menu? }:
 *                       with menu { icon, titleKey } an option of its own, else behind the dot
 *   sidebarFoot         beside the sidebar's foot      Component
 *   workspaceAddons     rendered in the map view       Component({ project, crossSectionAt, onShowCrossSection })
 *   terrainSources      a source of ground heights     { id, sample, label }        (elevationSource)
 *   basemaps            a basemap in the layers panel  { id, thumbnail, labelKey, group, style, ... } (basemaps)
 *   cloudProviders      clouds from elsewhere           { list, reader }             (projectClouds, cloudSource)
 *   crossSectionTools   beside the section's cloud      Component({ projectId, clouds, level, onLevel })
 *   localStoreSections  what else the browser keeps     { id, read, deleteAll, ... } (localStore)
 *
 * Provided values:
 *
 *   useCloudServer          the point cloud panel's clouds on the server
 *   useServerRun            long runs over the clouds on the server
 *   useCloudRegistration    a re-referencing the 3D window runs, seen in the section
 *   saveProjectMeta         the project's title and description stored elsewhere too, ({ title, description }, { t }) → Promise
 *   openViewer3d            open the 3D viewer of a project, (projectId) → void
 */

const EMPTY = Object.freeze([])
const lists = new Map()
const values = new Map()

/** Add `entry` to the list `point`. */
export function extend(point, entry) {
  if (!lists.has(point)) lists.set(point, [])
  lists.get(point).push(entry)
}

/** The entries of `point`, in the order they came — empty without the server. */
export const extensionsOf = (point) => lists.get(point) ?? EMPTY

/** Provide the value behind `name` — once, before the first render (a hook has to stay the same). */
export function provide(name, value) {
  values.set(name, value)
}

/** The value behind `name`, or `fallback` where nothing provides it. */
export const provided = (name, fallback) => (values.has(name) ? values.get(name) : fallback)

/** Forget everything — for the tests, which register and look again. */
export function resetExtensions() {
  lists.clear()
  values.clear()
}
