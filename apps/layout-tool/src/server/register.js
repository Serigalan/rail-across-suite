import { inLocalVersion } from '@rail-across/ui'
import { extend, provide } from '../core/extensions'
import ServiceStatus from './ServiceStatus'
import { dgm1Relief, dgm1Source } from './terrainDgm1'
import { serverClouds } from './cloudsOnServer'
import useCloudServer from './useCloudServer'
import useServerRun from './useServerRun'
import useCloudRegistration from './cloud3d/useCloudRegistration'
import CrossSectionCloudTools from './cloud3d/CrossSectionCloudTools'
import Cloud3dLink from './cloud3d/Cloud3dLink'
import { openCloud3d } from './cloud3d/channel'
import { currentVariantId } from './workingCopies'
import { legacySection, workingCopiesSection } from './localStoreSections'
import { saveProjectMeta } from './projectMeta'
import { GndAsciiExchange, MdbDbrefImport, MdbImport } from './panels/tools'
import { MdbIcon } from '../core/components/icons'

/**
 * The server components dock onto core: everything core offers an extension
 * point for (core/extensions.js) is filled here, once, when the app starts —
 * before the first render.
 */

// The DB ASCII interface in the data exchange. Its text file (MDB ASCII) in and out, read and written in
// the browser, is an option in both versions. The two MDB importers (the service converts the
// database) — the track network data as an option, the conversion to DB_REF behind the dot — are the
// server version's only: the local version (decision 0028), whose server in the browser has no
// mdbtools, does not show them.
extend('importSections', { id: 'gnd', Component: GndAsciiExchange, menu: { icon: MdbIcon, titleKey: 'data_exchange_gnd_ascii' } })
if (!inLocalVersion()) {
  extend('importSections', { id: 'mdb', Component: MdbImport, menu: { icon: MdbIcon, titleKey: 'data_exchange_mdb' } })
  extend('importSections', { id: 'mdb-dbref', Component: MdbDbrefImport })
}

// Whether the services are there, at the sidebar's foot (R10.12).
extend('sidebarFoot', ServiceStatus)

// The Länder's DGM1, read by the service — as ground heights, and drawn as a
// basemap from the service's relief tiles. Not in the local version, whose
// server cannot fetch them: the terrain takes its other sources there.
if (!inLocalVersion()) {
  extend('terrainSources', dgm1Source)
  extend('basemaps', dgm1Relief)
}

// Point clouds on the server: read, listed and uploaded in the panel, long
// runs there, and the 3D window — its link from the map view, its button
// beside the cross section, its re-referencing seen in the section.
extend('cloudProviders', serverClouds)
provide('useCloudServer', useCloudServer)
provide('useServerRun', useServerRun)
provide('useCloudRegistration', useCloudRegistration)
extend('crossSectionTools', CrossSectionCloudTools)
extend('workspaceAddons', Cloud3dLink)
// The 3D viewer (decision 0018) — the model and the clouds — opened from the map layers.
provide('openViewer3d', (projectId) => openCloud3d({ projectId, variantId: currentVariantId() }))

// A title or description saved in the project settings goes to the server's project list too.
provide('saveProjectMeta', saveProjectMeta)

// What the working copies and the stores of version 1 take in this browser.
extend('localStoreSections', workingCopiesSection)
extend('localStoreSections', legacySection)
