import { Suspense, lazy, useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useI18n } from '../locales/i18nContext'
import { MapContext } from '../map/MapContext'
import useMapInstance from '../map/useMapInstance'
import { isElevationBasemap } from '../basemaps'
import TiltToggle from '../map/TiltToggle'
import MapTools from '../map/MapTools'
import { renderTracksOnMap, updateMapColors } from '../map/trackLayers'
import { commitProject, currentProject, deleteKmLine, discardUncommitted, hasUncommitted, loadSwitches, loadTracks, redo, saveKmLine, undo } from '../storage'
import { useHiddenTracks, useMapStage, useProject } from '../hooks/useStore'
import { FILTER_NONE } from '../map/pick'
import { highlightTopology, zoomToTopologyTracks } from '../map/topologyLayer'
import { selectionHighlight } from '@rail-across/core/topology'
import { ensureKmLines } from '../utils/km'
import { fitShippedKmLine } from '../utils/exchange'
import { isMultilineTarget, isProjectRedo, isProjectUndo, loadSettings, saveSettings } from '../utils/common'
import { escapeAction, frontHandler } from './escape'
import useKmLineHover from '../hooks/useKmLineHover'
import useKmOverlays from './useKmOverlays'
import { OVERLAYS_CLOSED, closesTrackTable, overlayReducer } from './overlays'
import { FIRST_PANEL, PANELS, panelById } from './panels'
import Sidebar from './Sidebar'
import StepNotice from './StepNotice'
import MapLegend from './MapLegend'
import { START_REGION } from '../map/style'
import usePanelWidth from './usePanelWidth'
import { extensionsOf, provided } from '../extensions'
import RuleFieldsScope from '../components/form/RuleFieldsScope'
import ConfirmModal from '../components/ConfirmModal'
import Modal from '../components/Modal'
import AngleMisfitDialog from '../components/AngleMisfitDialog'
import ElevationLegend from '../components/ElevationLegend'
import PopoutWindow from '../components/PopoutWindow'

// The overlays and dialogs are chunks of their own (R9.1), loaded when first shown.
const TrackTableOverlay = lazy(() => import('../components/TrackTableOverlay'))
const RulebookOverlay = lazy(() => import('../components/RulebookOverlay'))
const PlanPreviewOverlay = lazy(() => import('../components/PlanPreviewOverlay'))
const ElevationOverlay = lazy(() => import('../components/ElevationOverlay'))
const RoadProfileOverlay = lazy(() => import('../components/RoadProfileOverlay'))
const RoadTableOverlay = lazy(() => import('../components/RoadTableOverlay'))
const BandsOverlay = lazy(() => import('../components/BandsOverlay'))
const RideOverlay = lazy(() => import('../components/RideOverlay'))
const CrossSectionOverlay = lazy(() => import('../components/CrossSectionOverlay'))
const TopologyGraphOverlay = lazy(() => import('../components/TopologyGraphOverlay'))
const CompareOverlay = lazy(() => import('../components/collab/CompareOverlay'))
const ProjectTracksOverlay = lazy(() => import('../components/ProjectTracksOverlay'))
const SwitchDetailOverlay = lazy(() => import('../components/SwitchDetailOverlay'))
import { TRACKS_HOVER_LAYER, TRACKS_LAYER } from '../map/layerIds'
import { PALETTE } from '../styles/palette'

const DEFAULT_COLOR = PALETTE.primaryDefault

/**
 * The open project on the map (R2.3–R2.5): the sidebar and the panel made from
 * the panel register, the map drawing the store, the one overlay and popup
 * over it.
 *
 * What the shell around it adds (Paket L) — the main build the working copy's
 * bar and dialogs:
 *   renderExtras({ mapVersion, setCompare })  drawn over the map
 *   resetKey      a change puts another record in place of the open one: the
 *                 element table's edits were made on the old one and go with it
 *   panelFoot     under every panel where changes are not committed: Verwerfen
 *                 and Committen (decision 0017), null where there are none.
 *   beforeHome()  awaited on the way back to the start page (closing the
 *                 project); `onHome` is called after it, unless it resolved
 *                 false (changes not committed, and the user stays)
 *   homeKey       the name of that way back (the sidebar's), the start page's by default
 * and every `workspaceAddons` entry is rendered with the project and the
 * cross section shown (the 3D window's channel).
 */
export default function MapWorkspace({ onHome, beforeHome, homeKey, resetKey = 0, renderExtras, panelFoot = null }) {
  const { t, language } = useI18n()
  const project = useProject()
  // The tracks hidden on the map — a redraw when that changes, like a write.
  const hidden = useHiddenTracks()
  // …and the construction stage it shows (decision 0007).
  const stage = useMapStage()
  const projectRef = useRef(project)
  useEffect(() => { projectRef.current = project }, [project])
  // The map view is light: its panels, plans and tables are drawn for paper.
  // The suite's look follows the system's dark mode elsewhere; here it is kept
  // light while the view is open (data-theme, which @rail-across/ui and the
  // dialogs of the project pages heed).
  useEffect(() => {
    const root = document.documentElement
    const before = root.dataset.theme
    root.dataset.theme = 'light'
    return () => { if (before === undefined) delete root.dataset.theme; else root.dataset.theme = before }
  }, [])

  // The topology view (AP 9.3) is on while its panel is open (AP 9.5): a way of
  // looking, not a setting of the project. The ref is what the map callbacks
  // read. The basemap the view replaced with Liberty is kept to go back to.
  const topologyRef = useRef(false)
  const [basemapBeforeTopology, setBasemapBeforeTopology] = useState(null)
  // What is picked in the topology view: { kind: 'switch'|'track', id } or null.
  const [topologySelection, setTopologySelection] = useState(null)

  // The map, its basemap and the elevation legend's range (R2.1). Every style
  // that loads — the first and each basemap change — gets the project and the
  // kilometrage overlays drawn onto it again.
  const { map, mapContainer, mapVersion, activeBasemap, setBasemap, elevationRange, tilt } = useMapInstance({
    onStyleLoad: ({ fit }) => {
      if (projectRef.current) {
        renderTracksOnMap(map.current, projectRef.current, { fit, topology: topologyRef.current })
        // An empty project is looked at where railways are planned (R10.13).
        if (fit && !(projectRef.current.tracks ?? []).length) map.current.fitBounds(START_REGION, { padding: 40, duration: 0 })
      }
      km.restore()
    },
  })
  const mapCtx = { map, mapVersion }
  // The 3D viewer (decision 0018): a window of its own, the server's (openViewer3d), fed by this one.
  const openViewer3d = provided('openViewer3d', null)
  const km = useKmOverlays(map, project?.kmLines)
  useKmLineHover(map, km.kmOverlays.db || km.kmOverlays.other, t, km.localLines)

  // A panel is always open: a project opens on creating elements.
  const [activePanel, setActivePanel] = useState(FIRST_PANEL)
  const [overlays, dispatch] = useReducer(overlayReducer, OVERLAYS_CLOSED)
  const { overlay, popup, detached } = overlays
  // Two states over each other (AP 10.3): { before, after, beforeLabel, afterLabel, drawUnchanged }.
  const [compare, setCompare] = useState(null)
  const [color, setColorState] = useState(() => loadSettings().color ?? DEFAULT_COLOR)

  // Whether the element table holds edits nobody has written yet, and what to
  // do once the user has said the word on losing them.
  const [tableDirty, setTableDirty] = useState(false)
  const [discardAsk, setDiscardAsk] = useState(null)   // () => void, the way on

  /**
   * Run `action` on the overlays — but closing the element table is the one
   * step that can lose work: nothing it holds is written until Save. Every way
   * out comes by here — its own ✕, the panel's back button, another icon, the
   * way back to the start page — so the question is asked once, in one place,
   * and only when there is something to lose. `then` runs after the action.
   */
  const act = useCallback((action, then) => {
    const go = () => { dispatch(action); then?.() }
    if (tableDirty && closesTrackTable(overlays, action)) setDiscardAsk(() => go)
    else go()
  }, [overlays, tableDirty])

  const openOverlay = useCallback((o) => act({ type: 'open', overlay: o }), [act])
  const closeOverlay = useCallback((kind) => act({ type: 'close', kind }), [act])

  // What the add-ons follow: the cross section shown, over the map or in its
  // own window (the 3D window of the point clouds, AP 13.10).
  const crossSectionAt = [overlay, detached].find(o => o?.kind === 'crossSection')?.at ?? null
  const showCrossSection = useCallback((at) => openOverlay({ kind: 'crossSection', at }), [openOverlay])

  // The cross section in a window of its own: opened here, in the click, so
  // the browser lets it through. A blocked window leaves it over the map.
  const detachOverlay = (kind) => {
    const win = window.open('', `olt-${kind}`, 'popup,width=1100,height=600')
    if (win) dispatch({ type: 'detach', kind, win })
  }

  // Another record in place of the open one (an update or a discard of the
  // working copy): the element table's edits were made on the old one and go with it.
  useEffect(() => {
    if (resetKey) dispatch({ type: 'close', kind: 'trackTable' })
  }, [resetKey])

  // ── panels ──
  const panelSize = usePanelWidth()
  // Leaving a panel — or the tool — with changes edited in place and not committed: asked in the tool's own
  // dialog — stay, throw them away or commit them (decision 0017). { next, then } while it is open, { home } for
  // the start page.
  const [leaveAsk, setLeaveAsk] = useState(null)
  const selectPanel = (next, then, { asked = false } = {}) => {
    // The open panel's icon leaves it open: there is always one.
    if (next === activePanel) { then?.(); return }
    // A change lives only while its panel is open (decision 0017): leaving with one not committed asks first.
    if (!asked && hasUncommitted()) { setLeaveAsk({ next, then }); return }
    const leaving = panelById(activePanel)
    // Entering and leaving may also keep what they replace (the basemap).
    const ctx = { ...shell, basemapBeforeTopology, setBasemapBeforeTopology }
    act({ type: 'panelChange' }, () => {
      leaving?.onLeave?.(ctx)
      setActivePanel(next)
      panelById(next)?.onEnter?.(ctx)
      then?.()
    })
  }

  // Docked again it is the overlay of its panel, so that panel is opened.
  const dockDetached = () => {
    const owner = PANELS.find(p => p.overlay === detached?.kind)
    if (owner) selectPanel(owner.id, () => dispatch({ type: 'dock' }))
  }

  // Back to the start page: what is not committed asked about in the same dialog first, so that neither the
  // working copy nor the browser asks again.
  const leaveHome = () => act({ type: 'closeAll' }, async () => {
    if (await beforeHome?.() === false) return
    setCompare(null)
    onHome()
  })
  const goHome = () => (hasUncommitted() ? setLeaveAsk({ home: true }) : leaveHome())
  // What the leave dialog goes on with once answered.
  const proceed = (ask) => (ask.home ? leaveHome() : selectPanel(ask.next, ask.then, { asked: true }))

  const setColor = (c) => {
    setColorState(c)
    document.documentElement.style.setProperty('--color-primary', c)
    saveSettings({ color: c })
  }

  // What the panel register's entries read and call (see shell/panels.js).
  const shell = {
    activeBasemap, setBasemap,
    kmOverlays: km.kmOverlays, setKmOverlay: km.setKmOverlay, kmLinesError: km.kmLinesError,
    topologySelection, setTopologySelection,
    overlay, openOverlay, closeOverlay, detached,
    showRulebook: (regelwerkId = '') => act({ type: 'popup', popup: { kind: 'regelwerk', regelwerkId } }),
    closePopup: () => act({ type: 'closePopup' }),
    // Picking another track keeps the edits — they are the table's, not one
    // track's — so only closing it (null) has to be asked about.
    showTrackTable: (track, row) => (track
      ? openOverlay({ kind: 'trackTable', track, initialRow: row ?? null })
      : closeOverlay('trackTable')),
    // …or a route's (Entscheidung 381): its tracks one after the other.
    showRouteTable: (routeId) => openOverlay({ kind: 'trackTable', track: null, routeId, initialRow: null }),
    setCompare,
    color, setColor,
    selectPanel,
    threeD: {
      onOpen: openViewer3d && project?.id ? () => openViewer3d(project.id) : null,
      project,
    },
  }

  // ── the map draws the store ──
  useEffect(() => {
    // Not on isStyleLoaded(): that stays false while a tile loads, and the
    // colour would be dropped. updateMapColors only touches layers that exist.
    if (map.current) updateMapColors(map.current, color)
    // The topology symbols carry the colour too.
    if (topologyRef.current && map.current && projectRef.current) {
      renderTracksOnMap(map.current, projectRef.current, { topology: true })
    }
  }, [color, map])

  const topology = activePanel === 'topology'
  useEffect(() => {
    topologyRef.current = topology
    // Drawn as soon as the tracks are on the map — not on isStyleLoaded(),
    // which stays false while any tile is still loading and so skipped the
    // switch on the first open. A style still coming in (the change to
    // Liberty) draws it from its own style.load, through the ref.
    if (map.current?.getLayer(TRACKS_LAYER) && projectRef.current) {
      renderTracksOnMap(map.current, projectRef.current, { topology })
    }
  }, [topology, map])

  // A switch or track picked in the topology view (on the map or in the
  // diagram): a switch with the tracks it connects, a track with the switches
  // it runs into, highlighted.
  useEffect(() => {
    highlightTopology(map.current, selectionHighlight(topologySelection, loadSwitches()))
  }, [topologySelection, map])

  // A pick in the diagram also takes the map to what it highlights: a switch's
  // tracks, or the track itself.
  const pickInTopologyDiagram = (selection) => {
    setTopologySelection(selection)
    if (!selection) return
    const { trackIds } = selectionHighlight(selection, loadSwitches())
    zoomToTopologyTracks(map.current, loadTracks().filter(tr => trackIds.includes(tr.id)))
  }

  // The kilometrage lines the tracks name are fetched in the background,
  // after every change of the tracks and once on opening, and fitted into
  // design elements where their points allow (decision 0006). Nothing on
  // screen waits for them — they are read when a plan is drawn.
  const syncKmLines = useCallback(() => {
    const asked = currentProject()
    ensureKmLines(asked, { fit: fitShippedKmLine })
      .then(({ save, remove, errors }) => {
        // Another project may have been opened while the lines were fetched.
        if (currentProject()?.id !== asked?.id) return
        for (const lineNumber of remove) deleteKmLine(lineNumber)
        for (const line of save) saveKmLine(line)
        if (errors.length) console.warn('[map] Kilometrage lines unavailable:', errors)
      })
      .catch(err => console.warn('[map] Kilometrage lines:', err))
  }, [])

  // Whenever what the map shows changed — a write, an undo, a merge taken
  // over, a track hidden or shown — it is drawn again. Nothing that writes
  // has to say so.
  const drawn = useRef(null)
  useEffect(() => {
    if (!project) { drawn.current = null; return }
    const parts = [project.tracks, project.switches, project.platforms, project.endMarks, project.bridges, project.retainingWalls, project.noiseBarriers, project.roads, project.roadBridges, hidden, stage]
    const before = drawn.current
    drawn.current = parts
    if (before && parts.every((x, i) => x === before[i])) return
    // Before the style has loaded there is nothing to draw on yet; its
    // style.load handler draws the project as it is then.
    if (map.current?.getLayer(TRACKS_LAYER)) {
      renderTracksOnMap(map.current, project, { topology: topologyRef.current })
    }
    if (!before || parts[0] !== before[0]) syncKmLines()
  }, [project, hidden, stage, syncKmLines, map])

  // Element and switch labels are language-dependent, so a language change has
  // to redraw them.
  useEffect(() => {
    if (map.current?.getLayer(TRACKS_LAYER) && projectRef.current) {
      renderTracksOnMap(map.current, projectRef.current, { topology: topologyRef.current })
    }
  }, [language, map])

  // The track the element table shows is outlined on the map — a route's, all of them.
  const tableRoute = overlay?.kind === 'trackTable' && overlay.routeId
    ? (project?.routes ?? []).find(r => r.id === overlay.routeId) : null
  const tableTrackIds = overlay?.kind !== 'trackTable' ? ''
    : (tableRoute?.trackIds ?? (overlay.track ? [overlay.track.id] : [])).join('|')
  useEffect(() => {
    if (!map.current?.getLayer(TRACKS_HOVER_LAYER)) return
    const ids = tableTrackIds ? tableTrackIds.split('|') : []
    map.current.setFilter(TRACKS_HOVER_LAYER, ids.length ? ['in', ['get', 'trackId'], ['literal', ids]] : FILTER_NONE)
  }, [tableTrackIds, map])

  // Ctrl+Z outside a field takes the last project step back.
  useEffect(() => {
    const onKey = (e) => {
      if (isProjectUndo(e)) {
        e.preventDefault()
        undo()
      } else if (isProjectRedo(e)) {
        e.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Escape, in the one order shell/escape states (R10.2). A field keeps its own
  // Escape, and an open dialog handles it itself.
  useEffect(() => {
    const onKey = (e) => {
      // A text area and an open select keep their Escape; a field that handled
      // it already says so (defaultPrevented).
      if (e.key !== 'Escape' || e.defaultPrevented || isMultilineTarget(e.target)) return
      const formCancel = frontHandler()
      const action = escapeAction({
        modalOpen: !!document.querySelector('[aria-modal="true"]'), formCancel, compare, popup, overlay,
      })
      if (!action || action === 'modal') return
      e.preventDefault()
      if (action === 'form') formCancel()
      else if (action === 'compare') setCompare(null)
      else if (action === 'popup') act({ type: 'closePopup' })
      else closeOverlay(overlay.kind)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [compare, popup, overlay, act, closeOverlay])

  const panel = panelById(activePanel)
  const PanelComponent = panel?.Component

  return (
    <MapContext.Provider value={mapCtx}>
      <div className="layout">
        <Sidebar active={activePanel} onSelect={selectPanel} onUndo={undo} onRedo={redo} onHome={goHome} homeKey={homeKey} />

        {PanelComponent && (
          <aside className="sidebar-secondary" style={panelSize.width ? { width: panelSize.width } : undefined}>
            <div className="panel-content">
            <Suspense fallback={<p className="selecting-hint">…</p>}>
              <RuleFieldsScope key={activePanel}>
                <PanelComponent {...(panel.props?.(shell) ?? {})} />
              </RuleFieldsScope>
            </Suspense>
            </div>
            {panelFoot && <div className="panel-commit-foot">{panelFoot}</div>}
            {/* Its width by the right edge, a double click back to the standard one (R10.9). */}
            <div className="panel-resize" onPointerDown={panelSize.onResizeStart} onDoubleClick={panelSize.resetWidth} />
          </aside>
        )}

        {/* The Höhenplan over the whole map: the working copy's bar steps aside — what is edited there is
            committed at the panel's foot (decision 0017). */}
        <div className={`map-pane${overlay?.kind === 'profile' || overlay?.kind === 'roadProfile' ? ' profile-open' : ''}`}>
          <div className="map-container" ref={mapContainer} />
          <TiltToggle tilt={tilt} />
          <MapTools tilt={tilt} />
          {isElevationBasemap(activeBasemap) && <ElevationLegend range={elevationRange} />}
          <StepNotice />
          <MapLegend color={color} />

          <Suspense fallback={null}>
          {overlay?.kind === 'trackTable' && <TrackTableOverlay track={overlay.track} routeId={overlay.routeId ?? null}
            initialRow={overlay.initialRow} onPickTrack={(track) => openOverlay({ kind: 'trackTable', track, initialRow: null })}
            onDirtyChange={setTableDirty} onClose={() => closeOverlay('trackTable')} />}
          {overlay?.kind === 'profile' && <ElevationOverlay trackId={overlay.trackId} routeId={overlay.routeId ?? null}
            section={detached?.kind === 'crossSection' ? detached.at : null} point={overlay.point ?? null}
            onShowPoint={(ref) => openOverlay({ kind: 'profile', trackId: ref.trackId, point: ref })}
            onClose={() => closeOverlay('profile')} />}
          {overlay?.kind === 'roadProfile' && <RoadProfileOverlay roadId={overlay.roadId} onClose={() => closeOverlay('roadProfile')} />}
          {overlay?.kind === 'roadTable' && <RoadTableOverlay roadId={overlay.roadId} row={overlay.row ?? null} asked={overlay.asked ?? 0}
            onClose={() => closeOverlay('roadTable')} />}
          {overlay?.kind === 'projectTracks' && <ProjectTracksOverlay onClose={() => closeOverlay('projectTracks')} />}
          {overlay?.kind === 'switchDetail' && <SwitchDetailOverlay switchId={overlay.switchId ?? null}
            formLabel={overlay.formLabel ?? null} rail={overlay.rail ?? null} onClose={() => closeOverlay('switchDetail')} />}
          {overlay?.kind === 'bands' && <BandsOverlay trackId={overlay.trackId} onClose={() => closeOverlay('bands')} />}
          {overlay?.kind === 'ride' && <RideOverlay route={overlay.route} focus={overlay.focus ?? null} onClose={() => closeOverlay('ride')} />}
          {overlay?.kind === 'crossSection' && <CrossSectionOverlay at={overlay.at}
            onAtChange={(at) => openOverlay({ kind: 'crossSection', at })} onClose={() => closeOverlay('crossSection')}
            onDetach={() => detachOverlay('crossSection')} />}
          {overlay?.kind === 'planPreview' && <PlanPreviewOverlay plan={overlay.plan} filenameBase={overlay.filenameBase}
            onClose={() => closeOverlay('planPreview')} />}
          {overlay?.kind === 'topologyGraph' && topology && <TopologyGraphOverlay
            selection={topologySelection} onSelect={pickInTopologyDiagram}
            onDeleted={() => setTopologySelection(null)}
            onClose={() => closeOverlay('topologyGraph')} />}

          {popup?.kind === 'regelwerk' && <RulebookOverlay regelwerkId={popup.regelwerkId} onClose={shell.closePopup} />}

          {compare && <CompareOverlay mapVersion={mapVersion} {...compare} onClose={() => setCompare(null)} />}
          {renderExtras?.({ mapVersion, setCompare })}
          {extensionsOf('workspaceAddons').map((Addon, i) => (
            <Addon key={i} project={project} crossSectionAt={crossSectionAt} onShowCrossSection={showCrossSection} />
          ))}
          </Suspense>
          {/* The cross section in its own window, beside whatever overlay the
              map shows — under a boundary of its own, so an overlay loading
              for the first time does not blank the window meanwhile. */}
          {detached?.kind === 'crossSection' && (
            <Suspense fallback={null}>
              <PopoutWindow win={detached.win} onClose={() => dispatch({ type: 'closeDetached' })}>
                <CrossSectionOverlay at={detached.at} detached
                  onAtChange={(at) => openOverlay({ kind: 'crossSection', at })}
                  onClose={() => dispatch({ type: 'closeDetached' })} onDock={dockDetached} />
              </PopoutWindow>
            </Suspense>
          )}
          <AngleMisfitDialog />
          {leaveAsk && (
            <Modal className="modal-leave" title={t('panel_leave_title')} onClose={() => setLeaveAsk(null)} initialFocus=".ui-btn-primary"
              actions={<>
                <button type="button" className="ui-btn" onClick={() => setLeaveAsk(null)}>{t('panel_leave_stay')}</button>
                <button type="button" className="ui-btn ui-btn-danger" onClick={() => {
                  const ask = leaveAsk
                  setLeaveAsk(null)
                  discardUncommitted()
                  proceed(ask)
                }}>{t('panel_leave_discard')}</button>
                <button type="button" className="ui-btn ui-btn-primary" onClick={async () => {
                  const ask = leaveAsk
                  setLeaveAsk(null)
                  await commitProject().catch(err => console.error('not committed', err))
                  proceed(ask)
                }}>{t('panel_leave_commit')}</button>
              </>}>
              <p className="modal-message">{t('panel_leave_ask')}</p>
            </Modal>
          )}
          {discardAsk && (
            <ConfirmModal
              message={t('table_discard_confirm')}
              confirmLabel={t('table_discard')}
              onConfirm={() => { const go = discardAsk; setDiscardAsk(null); go() }}
              onCancel={() => setDiscardAsk(null)}
            />
          )}
        </div>
      </div>
    </MapContext.Provider>
  )
}
