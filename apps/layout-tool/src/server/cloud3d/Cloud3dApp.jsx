import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { api, setShareLink } from '../api/client'
import I18nProvider from '../../core/locales/I18nProvider'
import { useI18n } from '../../core/locales/i18nContext'
import { languageLabels } from '../../core/locales/i18n'
import { serverLevel, readableOnServer } from '../cloudsOnServer'
import { projectPlane, planeMapper, cloudPlane } from '../../core/utils/pointCloud'
import { loadGridsFor, crsDatum, crsName, utmToWgs84 } from '@rail-across/core/geometry'
import { heightDatumLabel, trackLabel, resolveRoute, routeStationOf } from '@rail-across/core/track'
import {
  GAUGE_PROFILES, gaugeProfile, gaugeProfileRing, gaugeProfileLabelKey, DEFAULT_GAUGE_PROFILE,
} from '@rail-across/core/crossSection'
import { surveyPoints } from '@rail-across/core/survey'
import { holdProject } from '@rail-across/core/project'
import { decodeScene, modelScene } from '@rail-across/core/model3d'
import { Viewer } from './viewer'
import { COLORINGS, CLOUD_COLORS } from './shaders'
import { cloud3dParams, cloud3dShareUrl, cloud3dUrl, openChannel } from './channel'
import { trackSamples, trackLines, nearestOnTracks, sectionPlane, routeSamples, CLEARANCE_LENGTH, CLEARANCE_AHEAD } from './trackGeometry'
import { cloudPlacement } from './placement'
import useRegistration from './useRegistration'
import RegistrationPanel from './RegistrationPanel'
import SharePanel from './SharePanel'
import IfcPanel from './IfcPanel'
import useIfcModels from './useIfcModels'
import LinkLanguage from './LinkLanguage'
import { originalPoint, between } from './measure'
import { PLANE_RADIUS, PLANE_THRESHOLD, angleBetween, findPlanes, planeDistance, planeQuad } from './planes'
import { PlaneOptions, PlaneText } from './PlaneParts'
import { MODEL_KINDS, SLEEPER_CLEARANCE, modelGroups, sleeperBoxes, sleeperMask } from './model'
import { PALETTE } from '../../core/styles/palette'
import './cloud3d.css'
import InfoTip from '../../core/components/form/InfoTip'
import { Button, Checkbox, Field, Message, OnlineOnly, Panel, Rail, RailBrand, RailButton, Section, Shell, Tabs, Workspace } from '@rail-across/ui'
import { CameraIcon, LogoIcon, MeasureIcon, ModelIcon, ReferenceIcon, SettingsIcon, ShareIcon } from '../../core/components/icons'

/** How long the 3D window waits for the main window before it reads the server's head [ms]. */
const MAIN_WAIT = 1200
/** The main window counts as gone when it has not answered for this long [ms]. */
const MAIN_TIMEOUT = 7000

const LOOK = {
  survey: PALETTE.view3dSurvey,
  plane: PALETTE.view3dPlane, outline: PALETTE.view3dOutline, pick: PALETTE.view3dPick,
  pairRef: PALETTE.view3dPairRef, pairSrc: PALETTE.view3dPairSrc,
  planes: PALETTE.view3dPlanes, chosen: PALETTE.view3dPlaneChosen,
}

/**
 * How the tracks are drawn — the colours of axis and rails and the width of
 * the lines [px]: the viewer's own choice, kept in this browser (v2: the
 * defaults changed, a light yellow axis and red rails).
 */
const TRACK_LOOK_KEY = 'olt.cloud3d.trackLook.v2'
const TRACK_LOOK = { axis: PALETTE.view3dAxis, left: PALETTE.view3dRail, right: PALETTE.view3dRail, width: 3, lines: true, hidden: [] }
/** How long the project rests before its model is computed anew [ms]. */
const MODEL_SETTLE = 300
/** The axis is drawn dashed, as on a plan: dash and gap along it [m]. */
const AXIS_DASH = [1.5, 1]

function loadTrackLook() {
  try {
    return { ...TRACK_LOOK, ...JSON.parse(localStorage.getItem(TRACK_LOOK_KEY) ?? '{}') }
  } catch {
    return { ...TRACK_LOOK }
  }
}

function saveTrackLook(look) {
  try { localStorage.setItem(TRACK_LOOK_KEY, JSON.stringify(look)) } catch { /* kept for this window only */ }
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return value
}

/**
 * The project shown, frozen and held by the core's module as the main
 * window's store does with its record (storage.js): a call on its tracks then
 * names them instead of carrying the project across as JSON, and its answers
 * are matched against keys worked out once. Without, sampling the tracks of a
 * small project took minutes.
 */
function holdRecord(data) {
  holdProject(deepFreeze(data))
}

export default function Cloud3dApp() {
  // A link made in a language opens in it.
  return <I18nProvider initial={cloud3dParams()?.lang}><Cloud3dPage /></I18nProvider>
}

/**
 * The 3D view in a window of its own (phase 13, AP 13.8–13.11, decision
 * 0018): the project's model — rails, sleepers, ballast and what stands along
 * the tracks, each kind to be shown or hidden —, its clouds on the server
 * (where it has any; the points close to the sleepers may be left out), the
 * planned tracks and the measured axes in them, the cross section of the main
 * window as a plane, walking along a track and measuring points of the
 * original; the model's IFC export, with its settings, and IFC models read in
 * beside it (IfcPanel).
 */


function Cloud3dPage() {
  const { t, fill, num, language, setLanguage } = useI18n()
  // Opened through a share link, the project is learnt from the link.
  const [params, setParams] = useState(cloud3dParams)
  const shared = Boolean(params?.share)
  const [shareInfo, setShareInfo] = useState(null)   // { projectTitle, variantName, label, expiresAt } through a link
  const [state, setState] = useState({ phase: 'loading' })   // loading | anon | none | error | ready
  const [project, setProject] = useState(null)   // { data, from: 'main' | 'server' }
  const [mainSeen, setMainSeen] = useState(0)
  const [section, setSection] = useState(null)
  const [clouds, setClouds] = useState([])        // rows shown, with { key, color, visible, l0 }
  const [cloudsKnown, setCloudsKnown] = useState(false)   // the clouds asked for — maybe none
  const [model, setModel] = useState({ busy: false, error: null, counts: null })   // the model shown (model.js)
  const [hideNear, setHideNear] = useState(true)   // the points close to the sleepers left out
  const [allRows, setAllRows] = useState([])      // every ready cloud of the project, local systems too (AP 13.13)
  const [mayEdit, setMayEdit] = useState(false)
  const [user, setUser] = useState(null)
  const [options, setOptions] = useState({ coloring: null, budget: 6, sizeFactor: 1, edl: true, edlStrength: 0.6 })
  const [status, setStatus] = useState(null)
  const [cameraMode, setCameraMode] = useState('orbit')   // orbit | top | track
  const [pane, setPane] = useState('display')   // the rail's section whose panel shows
  const [walkTrack, setWalkTrack] = useState('')
  const [walking, setWalking] = useState(null)    // { station, across } while walking
  const [trackLook, setTrackLook] = useState(loadTrackLook)
  const [clearanceOn, setClearanceOn] = useState(true)
  const [clearanceChoice, setClearanceChoice] = useState('')   // a profile of the catalogue; '' the project's
  const [tracksSampled, setTracksSampled] = useState([])   // geometryRef's tracks, as state for the drawing
  const [routesSampled, setRoutesSampled] = useState([])   // geometryRef's routes (Paket RT): { id, label, resolved, samples }
  // Measuring has two kinds, each its own tab: between points and between planes. A click in
  // the view measures while the measuring panel is open, the kind its tab says.
  const [measureKind, setMeasureKind] = useState('points')
  const measuring = pane === 'measure' && measureKind === 'points'   // a click picks a point
  const planeMode = pane === 'measure' && measureKind === 'planes'   // a click looks for planes around it
  const [measured, setMeasured] = useState([])
  const [planeRadius, setPlaneRadius] = useState(PLANE_RADIUS)
  const [planeThreshold, setPlaneThreshold] = useState(PLANE_THRESHOLD)
  const [found, setFound] = useState(null)            // { busy } or what findPlanes answered, where clicked last
  const [chosenPlanes, setChosenPlanes] = useState([]) // the two planes at most whose distance is measured — held only for that
  const [note, setNote] = useState(null)
  const [linkCopied, setLinkCopied] = useState(false)
  const [linkLang, setLinkLang] = useState(language)   // the language links copied here open in
  const linkApplied = useRef(false)                // the track view the address names, taken once
  const canvasRef = useRef(null)
  const viewerRef = useRef(null)
  const channelRef = useRef(null)
  const geometryRef = useRef(null)                 // { viewCrs, origin, tracks: [{ id, label, samples }] }
  const splitCanvasRef = useRef(null)
  const splitViewerRef = useRef(null)
  const regRef = useRef(null)
  const l0s = useRef(new Map())                    // cloud id → Promise<index of L0>
  const ifc = useIfcModels(viewerRef, geometryRef)  // the IFC models read into this window

  /**
   * The view through a read-only share link: no session, no main window —
   * the clouds the link names and its variant's checked-in head, read under
   * the link's token.
   */
  const openShared = () => {
    let live = true
    setShareLink(params.share)
    ;(async () => {
      let info
      try {
        info = await api.share(params.share)
      } catch (err) {
        if (live) setState({ phase: 'error', text: t(err.status === 404 ? 'cloud3d_share_gone' : 'cloud3d_share_failed') })
        return
      }
      if (!live) return
      const { share, clouds: rows } = info
      document.title = `3D · ${share.projectTitle} · Layout-Tool`
      setShareInfo(share)
      setParams(p => ({ ...p, projectId: share.projectId }))
      setAllRows(rows)
      const ready = rows.filter(readableOnServer)
      setClouds(ready.map((r, k) => ({ ...r, key: r.id, color: CLOUD_COLORS[k % CLOUD_COLORS.length], visible: true })))
      setCloudsKnown(true)
      const payload = share.variantName ? await api.head().then(r => r.payload).catch(() => null) : null
      if (live) setProject({ data: payload, from: payload ? 'server' : 'none' })
    })()
    return () => { live = false }
  }

  // ── the session, the clouds and the project ─────────────────────────────
  useEffect(() => {
    if (shared) return openShared()
    if (!params?.projectId) { setState({ phase: 'error', text: t('cloud3d_no_project') }); return }
    document.title = `3D · Layout-Tool`
    let live = true
    const ch = openChannel(params.projectId, (msg) => {
      if (!live) return
      if (msg.type === 'pong' || msg.type === 'project' || msg.type === 'section') setMainSeen(Date.now())
      if (msg.type === 'project') setProject({ data: msg.data, from: 'main' })
      if (msg.type === 'section') setSection(msg.at)
      if (msg.type === 'pair') regRef.current?.receive(msg.pair)
      if (msg.type === 'registration?') regRef.current?.announce()
    })
    channelRef.current = ch
    ch?.postMessage({ type: 'hello' })
    ;(async () => {
      try {
        setUser((await api.me()).user ?? null)
      } catch {
        if (live) setState({ phase: 'anon' })
        return
      }
      try {
        const { clouds: rows, mayEdit: may } = await api.clouds(params.projectId)
        const ready = rows.filter(readableOnServer)
        if (!live) return
        setAllRows(rows.filter(r => r.status === 'ready'))
        setMayEdit(Boolean(may))
        // Without clouds the window shows the model alone.
        const first = ready.find(r => r.id === params.cloudId) ?? ready[0]
        setClouds((first ? [first, ...ready.filter(r => r !== first)] : []).map((r, k) => ({
          ...r, key: r.id, color: CLOUD_COLORS[k % CLOUD_COLORS.length], visible: true,
        })))
        setCloudsKnown(true)
      } catch (err) {
        if (live) setState({ phase: 'error', text: err.code })
        return
      }
      // Without the main window the variant's checked-in head stands in.
      setTimeout(async () => {
        if (!live) return
        setProject(p => p ?? { data: null, from: 'pending' })
        if (!params.variantId) { setProject(p => (p?.from === 'pending' ? { data: null, from: 'none' } : p)); return }
        try {
          const { payload } = await api.head(params.variantId)
          setProject(p => (p?.from === 'main' ? p : { data: payload, from: 'server' }))
        } catch {
          setProject(p => (p?.from === 'main' ? p : { data: null, from: 'none' }))
        }
      }, MAIN_WAIT)
    })()
    const ping = setInterval(() => ch?.postMessage({ type: 'ping' }), MAIN_TIMEOUT / 2)
    return () => { live = false; clearInterval(ping); ch?.close(); if (channelRef.current === ch) channelRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 2000)
    return () => clearInterval(timer)
  }, [])
  const mainThere = now - mainSeen < MAIN_TIMEOUT

  // ── the viewer, once clouds and project are known ────────────────────────
  // Without clouds, the tracks give the view its frame.
  const ready = cloudsKnown && project && project.from !== 'pending'
  useEffect(() => {
    if (!ready || viewerRef.current) return
    let live = true
    ;(async () => {
      const data = project.data
      const tracks = data?.tracks ?? []
      const viewCrs = projectPlane(tracks) ?? (clouds[0] ? cloudPlane(clouds[0]) : null)
      const extent = tracksExtent(tracks, viewCrs)
      if (!viewCrs || (!clouds.length && !extent)) { setState({ phase: 'none' }); return }
      let origin, zRange, levels = [], gridBox = null
      if (clouds.length) {
        const b0 = clouds[0].bounds
        levels = await Promise.all(clouds.map(async (c) => {
          const ls = await Promise.all([1, 2, 3, 4].map(l => serverLevel(params.projectId, c, l)))
          return Object.fromEntries(ls.map((index, k) => [k + 1, index]))
        }))
        // Grids for the conversions, where planes of other datums meet: the
        // first cloud's corners as the view will show them.
        const datums = [...new Set([viewCrs, ...clouds.flatMap(c => [c.crs, c.transform?.crs])].map(crsDatum).filter(Boolean))]
        const first = cloudPlacement(levels[0][1], viewCrs)
        const lo = first.toView(b0.minE, b0.minN, b0.minZ), hi = first.toView(b0.maxE, b0.maxN, b0.maxZ)
        const [w, s] = utmToWgs84(Math.min(lo[0], hi[0]), Math.min(lo[1], hi[1]), viewCrs)
        const [e, n] = utmToWgs84(Math.max(lo[0], hi[0]), Math.max(lo[1], hi[1]), viewCrs)
        gridBox = [Math.min(w, e) - 0.05, Math.min(s, n) - 0.05, Math.max(w, e) + 0.05, Math.max(s, n) + 0.05]
        if (datums.length) await loadGridsFor(gridBox, datums).catch(() => {})
        const [ce, cn, cz] = first.toView((b0.minE + b0.maxE) / 2, (b0.minN + b0.maxN) / 2, b0.minZ)
        origin = [Math.round(ce / 10) * 10, Math.round(cn / 10) * 10, Math.floor(cz)]
        zRange = [Math.min(...clouds.map(c => c.bounds.minZ)), Math.max(...clouds.map(c => c.bounds.maxZ))]
      } else {
        origin = [Math.round((extent.min[0] + extent.max[0]) / 20) * 10, Math.round((extent.min[1] + extent.max[1]) / 20) * 10, Math.floor(extent.min[2])]
        zRange = [extent.min[2], extent.max[2]]
      }
      if (!live || !canvasRef.current) return
      const viewer = new Viewer(canvasRef.current, {
        projectId: params.projectId, origin, viewCrs, zRange,
        onStatus: setStatus,
        onDoubleClick: (hit) => onDoubleClickRef.current?.(hit),
      })
      clouds.forEach((c, k) => viewer.addCloud({
        key: c.key, row: c, levels: levels[k], place: cloudPlacement(levels[k][1], viewCrs), color: c.color,
      }))
      const box = new THREE.Box3()
      if (clouds.length) {
        viewer.initWorkers({ base: document.baseURI, box: gridBox })
        // The cloud asked for (or the first) fills the view; the others may lie
        // kilometres away.
        for (const r of viewer.clouds[0].roots) box.union(r.view)
      } else {
        box.set(new THREE.Vector3(...extent.min.map((v, i) => v - origin[i])), new THREE.Vector3(...extent.max.map((v, i) => v - origin[i])))
      }
      viewer.frame(box)
      viewer.setOptions({ coloring: clouds.some(c => c.rgb) ? 'rgb' : 'intensity', budget: 6e6 })
      viewerRef.current = viewer
      // For the checks in a headless browser (the dev server only).
      if (import.meta.env.DEV) window.__olt3d = { viewer, split: () => splitViewerRef.current }
      geometryRef.current = { viewCrs, origin, tracks: [], routes: [] }
      setOptions(o => ({ ...o, coloring: clouds.some(c => c.rgb) ? 'rgb' : 'intensity' }))
      setState({ phase: 'ready', viewCrs })
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  useEffect(() => () => viewerRef.current?.dispose(), [])

  // ── re-referencing (AP 13.13, 13.14) ─────────────────────────────────────
  /** The clouds again from the server — after a re-referencing was kept or put back. */
  const reloadRows = async () => {
    const { clouds: rows } = await api.clouds(params.projectId)
    const fresh = rows.filter(r => r.status === 'ready')
    setAllRows(fresh)
    setClouds(list => list.map(c => ({ ...c, ...(fresh.find(r => r.id === c.id) ?? {}), key: c.key, color: c.color, visible: c.visible })))
    // Clouds not being fitted move to where their re-referencing in force puts them.
    const viewer = viewerRef.current
    for (const r of fresh) {
      if (!viewer?.hasCloud(r.id) || r.id === regRef.current?.adjRow?.id) continue
      const levels = await Promise.all([1, 2, 3, 4].map(l => serverLevel(params.projectId, r, l)))
      viewer.setPlacement(r.id, cloudPlacement(levels[0], state.viewCrs))
    }
  }
  const reg = useRegistration({
    projectId: params?.projectId, rows: allRows, viewerRef, viewCrs: state.viewCrs, ready: state.phase === 'ready',
    channelRef, onSaved: reloadRows,
  })
  useEffect(() => { regRef.current = reg })

  // The pairs in the view: the reference's points, the fitted cloud's where the preview puts them.
  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    const { ref, src, pending } = reg.markers
    v.setOverlay('pairs', [
      ...(ref.length ? [v.markers(ref, LOOK.pairRef, 9)] : []),
      ...(src.length ? [v.markers(src, LOOK.pairSrc, 6)] : []),
      ...(pending?.length ? [v.markers(pending, LOOK.pick, 11)] : []),
    ])
  }, [reg.markers])

  // In the split view the main view shows the reference cloud alone.
  const splitOn = reg.split && !!reg.adjRow
  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    for (const c of v.clouds) {
      const row = clouds.find(x => x.key === c.key)
      v.setCloudVisible(c.key, splitOn ? c.key === reg.refRow?.id : (row?.visible ?? true))
    }
  }, [splitOn, reg.refRow?.id, clouds, state.phase, reg.adjRow?.id, reg.preview])

  // The cloud to be fitted on its own, in its own frame, beside the reference (AP 13.13).
  const adjForSplit = splitOn ? reg.adjRow : null
  useEffect(() => {
    if (!adjForSplit || !splitCanvasRef.current) return undefined
    let live = true, viewer = null
    ;(async () => {
      const levels = await Promise.all([1, 2, 3, 4].map(l => serverLevel(params.projectId, adjForSplit, l)))
      if (!live || !splitCanvasRef.current) return
      const index = { ...levels[0], transform: null }
      const place = cloudPlacement(index, null, null)
      const b = levels[0].bounds
      viewer = new Viewer(splitCanvasRef.current, {
        projectId: params.projectId, origin: place.preOrigin, viewCrs: null, zRange: [b.minZ, b.maxZ],
      })
      viewer.addCloud({ key: adjForSplit.id, row: adjForSplit, levels: Object.fromEntries(levels.map((l, k) => [k + 1, l])), place, color: LOOK.pairSrc })
      viewer.initWorkers({ base: document.baseURI, box: null })
      const box = new THREE.Box3()
      for (const r of viewer.clouds[0].roots) box.union(r.view)
      viewer.frame(box)
      viewer.setOptions({ ...options, coloring: adjForSplit.rgb ? 'rgb' : 'intensity', budget: 3e6 })
      splitViewerRef.current = viewer
    })()
    return () => { live = false; viewer?.dispose(); splitViewerRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjForSplit?.id])

  // ── the tracks and measured axes, whenever the project comes anew ───────
  const viewCrs = state.viewCrs
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !project?.data) return
    holdRecord(project.data)
    const { tracks = [], switches = [], axisSurveys = [] } = project.data
    const geo = geometryRef.current
    const sampled = tracks.filter(tr => tr.epsg).map(tr => ({
      id: tr.id, label: trackLabel(tr),
      samples: trackSamples(tr, { tracks, switches, toView: planeMapper(tr.epsg, viewCrs) }),
    }))
    geo.tracks = sampled
    // The routes walked as one: their tracks' samples one after the other (decision 253).
    const byId = new Map(sampled.map(tr => [tr.id, tr.samples]))
    geo.routes = (project.data.routes ?? []).map(r => {
      const resolved = resolveRoute(r, tracks, switches)
      return { id: r.id, key: `route:${r.id}`, label: r.name, resolved, samples: routeSamples(resolved.parts, byId) }
    }).filter(r => r.samples.length > 1)
    setRoutesSampled(geo.routes)
    viewer.setOverlay('surveys', axisSurveys.map(s => {
      const toView = planeMapper(s.epsg, viewCrs)
      const pts = surveyPoints(s).map(p => { const [e, n] = toView(p.easting, p.northing); return [e, n, (p.zLeft + p.zRight) / 2] })
      return viewer.markers(pts, LOOK.survey, 3)
    }))
    setTracksSampled(sampled)
  }, [project, viewCrs])

  // The axis and the two rails, each in its colour and as wide as chosen.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const objects = []
    for (const tr of trackLook.lines ? tracksSampled : []) {
      const lines = trackLines(tr.samples)
      for (const run of lines.axis) objects.push(viewer.fatLine(run, trackLook.axis, trackLook.width, { dash: AXIS_DASH }))
      for (const run of lines.left) objects.push(viewer.fatLine(run, trackLook.left, trackLook.width))
      for (const run of lines.right) objects.push(viewer.fatLine(run, trackLook.right, trackLook.width))
    }
    viewer.setOverlay('tracks', objects)
  }, [tracksSampled, trackLook])
  const changeTrackLook = (key, value) => setTrackLook(l => { const next = { ...l, [key]: value }; saveTrackLook(next); return next })

  // ── the model: rails, sleepers, ballast and what stands along the tracks ──
  // The core's model in the view's own plane and origin, computed anew when
  // the project comes anew; where its sleepers lie, for the points close to them.
  useEffect(() => {
    const viewer = viewerRef.current
    const geo = geometryRef.current
    if (!viewer || !geo || !project?.data) return undefined
    setModel(m => ({ ...m, busy: true }))
    const timer = setTimeout(() => {
      try {
        const scene = decodeScene(modelScene(project.data, { plane: { epsg: Number(geo.viewCrs), origin: geo.origin } }))
        const { groups, counts } = modelGroups(scene)
        viewer.setModel(groups)
        viewer.setSleeperMask(sleeperMask(sleeperBoxes(scene)))
        setModel({ busy: false, error: null, counts })
      } catch (err) {
        viewer.setModel(null)
        viewer.setSleeperMask(null)
        setModel({ busy: false, error: err.detail ?? err.message ?? String(err), counts: null })
      }
    }, MODEL_SETTLE)
    return () => clearTimeout(timer)
  }, [project, state.phase])

  // Each kind of the model shown or hidden — the choice kept in this browser.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    for (const kind of MODEL_KINDS) viewer.setModelVisible(kind, !trackLook.hidden.includes(kind))
  }, [trackLook.hidden, state.phase])
  const showKind = (kind, on) => changeTrackLook('hidden', on ? trackLook.hidden.filter(k => k !== kind) : [...trackLook.hidden, kind])

  useEffect(() => { viewerRef.current?.setHideNearSleepers(hideNear) }, [hideNear, state.phase])

  // The clearance envelope carried along while walking: the profile chosen
  // here, else the project's. The choice is this view's only — the project
  // keeps its own. The rails within it in the colours of their lines.
  const projectProfileId = gaugeProfile(project?.data?.gaugeProfile ?? DEFAULT_GAUGE_PROFILE).id
  const clearanceId = clearanceChoice || projectProfileId
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    viewer.setWalkClearance(clearanceOn ? gaugeProfileRing(gaugeProfile(clearanceId).points) : null, LOOK.outline,
      [trackLook.left, trackLook.right])
  }, [clearanceOn, clearanceId, state.phase, trackLook.left, trackLook.right])

  // ── the cross section of the main window as a plane ───────────────────────
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer) return
    const tr = geometryRef.current?.tracks.find(x => x.id === section?.trackId)
    if (!tr || !mainThere) { viewer.setOverlay('section', []); return }
    const profile = gaugeProfile(project?.data?.gaugeProfile ?? DEFAULT_GAUGE_PROFILE)
    const plane = sectionPlane(tr.samples, section.station, { ring: gaugeProfileRing(profile.points) })
    if (!plane?.quad) { viewer.setOverlay('section', []); return }
    viewer.setOverlay('section', [
      viewer.quad(plane.quad, LOOK.plane, 0.16),
      viewer.line(plane.quad, LOOK.plane, { loop: true, opacity: 0.7 }),
      viewer.line(plane.outline, LOOK.outline, { loop: true }),
    ])
  }, [section, project, mainThere, state.phase])

  // ── options ───────────────────────────────────────────────────────────────
  useEffect(() => {
    const v = viewerRef.current
    if (!v || !options.coloring) return
    v.setOptions({ ...options, budget: options.budget * 1e6 })
  }, [options])

  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    for (const c of clouds) v.setCloudVisible(c.key, c.visible)
  }, [clouds])

  // While walking, where the walk stands.
  useEffect(() => {
    if (!walking) return
    const timer = setInterval(() => setWalking(viewerRef.current?.walkState() ?? null), 250)
    return () => clearInterval(timer)
  }, [walking])

  // ── picking and measuring ─────────────────────────────────────────────────
  /** The original point under a pick, with where it lies along the tracks. */
  const resolve = async (hit) => {
    const geo = geometryRef.current
    const [oe, on, oz] = geo.origin
    const cloud = clouds.find(c => c.key === hit.node.cloud)
    const { place } = viewerRef.current.clouds.find(c => c.key === hit.node.cloud)
    const view = [hit.position[0] + oe, hit.position[1] + on, hit.position[2] + oz]
    const [ce, cn, cz] = place.toFile(...view)
    cloud.l0 ??= serverLevel(params.projectId, cloud, 0)
    const orig = await originalPoint(params.projectId, await cloud.l0, [ce, cn, cz]).catch(() => null)
    const [e, n, z] = orig ? place.toView(orig.e, orig.n, orig.z) : view
    const along = nearestOnTracks(geo.tracks, e, n)
    const track = along ? geo.tracks.find(x => x.id === along.id) : null
    return {
      e, n, z, original: !!orig, cloud: cloud.name,
      trackId: track?.id ?? null, track: track?.label ?? null, station: along?.station ?? null,
      offset: along?.offset ?? null, overSo: along?.z != null ? z - along.z : null,
    }
  }

  const onDoubleClickRef = useRef(null)
  onDoubleClickRef.current = async (hit) => {
    if (shared) return
    const p = await resolve(hit)
    if (!p.trackId) { setNote(t('cloud3d_no_track_here')); return }
    if (!mainThere) { setNote(t('cloud3d_station_needs_main')); return }
    channelRef.current?.postMessage({ type: 'station', trackId: p.trackId, station: p.station })
    setNote(fill('cloud3d_station_set', { track: p.track, station: p.station.toFixed(1) }))
  }

  /**
   * The original point under a pick in `viewer` (the main view or the split
   * one), in its cloud's file — what a pair of the re-referencing takes.
   */
  const resolveFile = async (hit, viewer) => {
    const vc = viewer.clouds.find(c => c.key === hit.node.cloud)
    const [oe, on, oz] = viewer.origin
    const view = [hit.position[0] + oe, hit.position[1] + on, hit.position[2] + oz]
    const guess = vc.place.toFile(...view)
    const row = allRows.find(r => r.id === vc.key) ?? vc.row
    if (!l0s.current.has(row.id)) l0s.current.set(row.id, serverLevel(params.projectId, row, 0))
    const orig = await originalPoint(params.projectId, await l0s.current.get(row.id), guess).catch(() => null)
    const along = viewer === viewerRef.current ? nearestOnTracks(geometryRef.current?.tracks ?? [], view[0], view[1], 10) : null
    return { cloudId: vc.key, file: orig ? [orig.e, orig.n, orig.z] : guess, original: !!orig, bearing: along?.bearing ?? null }
  }

  // ── planes ────────────────────────────────────────────────────────────────
  // The settings a click reads when it comes (the listener is set up once).
  const planeRef = useRef(null)
  planeRef.current = { mode: planeMode, radius: planeRadius, threshold: planeThreshold }
  const planeKey = useRef(1)

  /**
   * Choose a plane found to measure by, or let it go. Two are held at most, and
   * only for their distance: a third chosen pushes out the first.
   */
  const togglePlane = (plane, on = null) => setChosenPlanes((list) => {
    const has = list.some(x => x.key === plane.key)
    if (on ?? !has) return has ? list : [...list, plane].slice(-2)
    return list.filter(x => x.key !== plane.key)
  })

  /**
   * Look for planes around a point picked in the main view. None is chosen by
   * it: the user ticks one, may click elsewhere for more, and ticks another —
   * the panel then gives the two's mean perpendicular distance.
   */
  const lookForPlanes = async (hit) => {
    const viewer = viewerRef.current
    const [oe, on, oz] = viewer.origin
    const at = [hit.position[0] + oe, hit.position[1] + on, hit.position[2] + oz]
    const { radius, threshold } = planeRef.current
    setFound({ busy: true, at })
    try {
      const r = await findPlanes(viewer, at, { radius, threshold })
      const planes = r.planes.map((p, k) => ({ ...p, key: planeKey.current++, color: LOOK.planes[k % LOOK.planes.length] }))
      setFound({ ...r, planes, at })
      setNote(planes.length ? null : fill('cloud3d_planes_none', { points: r.points.toLocaleString() }))
    } catch (err) {
      setFound(null)
      setNote(fill('cloud3d_planes_failed', { error: err.message }))
    }
  }

  /**
   * A plane found around a point picked in `viewer` for the re-referencing:
   * in the clicked cloud only, the one the point lies on, carried into the
   * cloud's file — its centroid, and its normal through a point a metre off.
   */
  const pickPlaneFor = async (hit, viewer) => {
    const [oe, on, oz] = viewer.origin
    const at = [hit.position[0] + oe, hit.position[1] + on, hit.position[2] + oz]
    const vc = viewer.clouds.find(c => c.key === hit.node.cloud)
    const { radius, threshold } = planeRef.current
    setNote(t('cloud3d_planes_busy'))
    try {
      const r = await findPlanes(viewer, at, { radius, threshold, cloud: vc.key })
      const plane = r.hit >= 0 ? r.planes[r.hit] : null
      if (!plane) { setNote(fill('cloud3d_planes_none_here', { points: r.points.toLocaleString() })); return }
      setNote(null)
      const c = vc.place.toFile(...plane.centroid)
      const off = vc.place.toFile(...plane.centroid.map((x, i) => x + plane.normal[i]))
      const along = nearestOnTracks(geometryRef.current?.tracks ?? [], at[0], at[1], 10)
      regRef.current.pickPlane({
        cloudId: vc.key, point: c, normal: [0, 1, 2].map(i => off[i] - c[i]),
        // Its points are shown in the main view only: the split view's are in another frame.
        lever: Math.max(...plane.extent) / 2, drawn: viewer === viewerRef.current ? plane.drawn : [], bearing: along?.bearing ?? null,
      })
    } catch (err) {
      setNote(fill('cloud3d_planes_failed', { error: err.message }))
    }
  }

  // The planes found where clicked last, each in its colour, and those chosen outlined.
  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    const objects = (found?.planes ?? []).filter(p => p.drawn.length).map(p => v.markers(p.drawn, p.color, 3))
    for (const [i, p] of chosenPlanes.entries()) {
      const q = planeQuad(p)
      objects.push(v.quad(q, LOOK.chosen, 0.12), v.line(q, LOOK.chosen, { loop: true }))
      // The distance to the plane before, square from this one's centre down to it.
      const apart = i > 0 ? planeDistance(chosenPlanes[i - 1], p) : null
      if (apart) objects.push(v.line([p.centroid, apart.foot], LOOK.chosen), v.markers([p.centroid, apart.foot], LOOK.chosen, 6))
    }
    for (const d of reg.planeMarks ?? []) objects.push(v.markers(d.points, d.color, 3))
    v.setOverlay('planes', objects)
  }, [found, chosenPlanes, reg.planeMarks, state.phase])

  // A click (not a drag) while measuring picks a point, or looks for planes;
  // while pairs are picked it is one point (or plane) of a pair. The split
  // view picks pairs only.
  const picking = measuring || planeMode || reg.picking || reg.pickingPlanes
  useEffect(() => {
    const listen = (canvas, viewerOf) => {
      if (!canvas) return () => {}
      let down = null
      const onDown = (e) => { down = { x: e.clientX, y: e.clientY } }
      const onUp = async (e) => {
        if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down = null; return }
        down = null
        const viewer = viewerOf()
        const hit = viewer?.pickAt(e.offsetX, e.offsetY)
        if (!hit) { setNote(t('cloud3d_pick_none')); return }
        if (regRef.current?.pickingPlanes) {
          await pickPlaneFor(hit, viewer)
          return
        }
        if (regRef.current?.picking) {
          const p = await resolveFile(hit, viewer)
          setNote(p.original ? null : t('cloud3d_pick_not_original'))
          regRef.current.pick(p)
          return
        }
        if (viewer !== viewerRef.current) return
        if (planeRef.current.mode) { await lookForPlanes(hit); return }
        const p = await resolve(hit)
        setNote(p.original ? null : t('cloud3d_pick_not_original'))
        setMeasured(list => [...list, p])
      }
      canvas.addEventListener('pointerdown', onDown)
      canvas.addEventListener('pointerup', onUp)
      return () => { canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp) }
    }
    if (!picking) return undefined
    const offMain = listen(canvasRef.current, () => viewerRef.current)
    const offSplit = listen(splitCanvasRef.current, () => splitViewerRef.current)
    return () => { offMain(); offSplit() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking, state.phase, splitOn, allRows])

  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    const pts = measured.map(p => [p.e, p.n, p.z])
    v.setOverlay('picks', pts.length ? [v.markers(pts, LOOK.pick, 8), ...(pts.length > 1 ? [v.line(pts, LOOK.pick)] : [])] : [])
  }, [measured])

  // ── the walk ───────────────────────────────────────────────────────────────
  /**
   * What the track view walks along, by the key the choice holds: a track by
   * its id, a route (Paket RT) as `route:<id>` — each { samples } at its own
   * stations.
   */
  const walkable = (key) => (String(key).startsWith('route:')
    ? geometryRef.current?.routes.find(r => r.key === key)
    : geometryRef.current?.tracks.find(x => x.id === key)) ?? null

  /**
   * Where the track view of a track or route begins: at the cross section of
   * the main window where it is on it, else where it passes the clouds, else
   * at its start.
   */
  const firstStation = (tr) => {
    if (tr.resolved) {
      if (section?.routeId === tr.id && Number.isFinite(section.routeStation)) return section.routeStation
      const s = section ? routeStationOf(tr.resolved, section.trackId, section.station) : null
      if (s != null) return s
    }
    if (section?.trackId === tr.id) return section.station
    const v = viewerRef.current
    const box = new THREE.Box3()
    for (const r of v?.clouds[0]?.roots ?? []) box.union(r.view)
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3())
      const hit = nearestOnTracks([tr], c.x + v.origin[0], c.y + v.origin[1], Infinity)
      if (hit) return hit.station
    }
    return tr.samples.find(p => p.z != null)?.s ?? 0
  }

  /** Stand on a track or route in the track view, at `station` or where it begins. */
  const walkOn = (id, station = null) => {
    const viewer = viewerRef.current
    const tr = walkable(id)
    if (!viewer || !tr) { viewer?.stopWalk(); setWalking(null); return }
    if (viewer.startWalk(tr.samples, station ?? firstStation(tr))) {
      setWalking(viewer.walkState())
      setNote(null)
      canvasRef.current?.focus()
    } else {
      viewer.stopWalk()
      setWalking(null)
      setNote(t('cloud3d_walk_no_gradient'))
    }
  }

  // The track view the address names (Paket RT, decision 254): taken once the
  // tracks are drawn. A track or route the state shown does not have is said
  // — and looked for again when the main window's project comes.
  useEffect(() => {
    const walk = params?.walk
    if (!walk || linkApplied.current || state.phase !== 'ready' || !tracksSampled.length) return
    if (!walkable(walk.key)) {
      setNote(t('cloud3d_link_missing'))
      if (project?.from === 'main' || shared) linkApplied.current = true
      return
    }
    linkApplied.current = true
    setCameraMode('track')
    setWalkTrack(walk.key)
    walkOn(walk.key, walk.station)
    viewerRef.current?.setWalkPose(walk)
    setWalking(viewerRef.current?.walkState() ?? null)
    // walkable and walkOn read the geometry the samples come from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracksSampled, routesSampled, state.phase, project?.from])

  // Without a place in the address the window opens in the track view, on the
  // first route that has a gradient (else the first such track) — once; with
  // neither it stays orbiting.
  const defaultApplied = useRef(false)
  useEffect(() => {
    if (params?.walk || defaultApplied.current || state.phase !== 'ready' || !tracksSampled.length || !viewerRef.current) return
    defaultApplied.current = true
    const first = [...routesSampled.map(r => r.key), ...tracksSampled.map(tr => tr.id)]
      .find(key => walkable(key)?.samples.some(p => p.z != null))
    if (!first) return
    setCameraMode('track')
    setWalkTrack(first)
    walkOn(first)
    // walkable and walkOn read the geometry the samples come from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracksSampled, routesSampled, state.phase])

  /** Where the track view stands, as a link carries it — null while not walking. */
  const walkNow = () => {
    const pose = viewerRef.current?.walkPose()
    return pose && walkTrack ? { key: walkTrack, ...pose } : null
  }
  /** Copy the address of this place in the track view: under the share link where opened through one. */
  const copyWalkLink = async () => {
    const walk = walkNow()
    if (!walk) return
    const url = shared ? cloud3dShareUrl(params.share, walk, linkLang)
      : cloud3dUrl({ projectId: params.projectId, variantId: params.variantId, walk, lang: linkLang })
    try {
      await navigator.clipboard.writeText(url)
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2500)
    } catch {
      window.prompt(t('cloud3d_share_copy_manual'), url)
    }
  }

  const chooseCamera = (mode) => {
    const viewer = viewerRef.current
    setCameraMode(mode)
    if (mode === 'track') { if (walkTrack) walkOn(walkTrack); return }
    setWalking(null)
    if (mode === 'top') viewer?.topView()
    else viewer?.orbit()
  }

  // The stretch of the chosen track or route the slider spans: where it has a gradient.
  const walkRange = useMemo(() => {
    const chosen = String(walkTrack).startsWith('route:')
      ? routesSampled.find(r => r.key === walkTrack) : tracksSampled.find(x => x.id === walkTrack)
    const usable = chosen?.samples.filter(p => p.z != null) ?? []
    return usable.length > 1 ? [usable[0].s, usable[usable.length - 1].s] : null
  }, [tracksSampled, routesSampled, walkTrack])

  // ── the page ───────────────────────────────────────────────────────────────
  if (state.phase === 'anon') return <div className="cloud3d-message">{t('cloud3d_sign_in')}</div>
  if (state.phase === 'none') return <div className="cloud3d-message">{t('cloud3d_no_clouds')}</div>
  if (state.phase === 'error') return <div className="cloud3d-message">{state.text}</div>

  const tracks = geometryRef.current?.tracks ?? []
  const colorings = COLORINGS.filter(c => c !== 'rgb' || clouds.some(x => x.rgb))
  const heightName = clouds[0] ? heightDatumLabel(clouds[0].heightEpsg) : ''
  const clearance = { cm: Math.round(SLEEPER_CLEARANCE.side * 100), m: SLEEPER_CLEARANCE.height }
  // The rail's sections, as every tool has them: one panel at a time.
  const sections = [
    // The clouds, how their points are drawn, the model and the tracks: one panel.
    { id: 'display', icon: <SettingsIcon />, label: t('cloud3d_display') },
    {
      id: 'camera', icon: <CameraIcon />, label: t('cloud3d_camera'),
      info: <><p>{t(`cloud3d_view_${cameraMode}_hint`)}</p>{!shared && <p>{t('cloud3d_dblclick_hint')}</p>}</>,
    },
    { id: 'measure', icon: <MeasureIcon />, label: t('cloud3d_measure'), info: t('cloud3d_measure_hint') },
    ...(!shared ? [{ id: 'reg', icon: <ReferenceIcon />, label: t('cloud3d_reg_title') }] : []),
    // The IFC export of the model shown, with its settings, and IFC models read in beside it.
    ...(!shared ? [{ id: 'ifc', icon: <ModelIcon />, label: t('cloud3d_ifc'), info: t('cloud3d_ifc_hint') }] : []),
    ...(state.phase === 'ready' ? [{ id: 'share', icon: <ShareIcon />, label: t('cloud3d_share'), info: t(shared ? 'cloud3d_walk_link_shared' : 'cloud3d_share_hint') }] : []),
  ]
  const active = sections.find(x => x.id === pane) ?? sections[0]
  const mainUrl = params?.projectId && !shared
    ? `./?project=${encodeURIComponent(params.projectId)}${params.variantId ? `&variant=${encodeURIComponent(params.variantId)}` : ''}`
    : './'

  // Where the view stands — the main window, the server's head, a share link —, over the picture as every tool has it.
  const bar = shared ? (
    <>
      <span className="ui-topbar-title">{shareInfo?.projectTitle}</span>
      {shareInfo?.variantName && <span className="ui-muted">{shareInfo.variantName}</span>}
      <span className="ui-grow" />
      <span className="ui-muted">
        {fill('cloud3d_shared_view', {
          until: shareInfo?.expiresAt
            ? fill('cloud3d_share_until', { date: new Date(shareInfo.expiresAt).toLocaleDateString(language === 'de' ? 'de-DE' : 'en-GB') })
            : t('cloud3d_share_forever'),
        })}
      </span>
    </>
  ) : (
    <>
      <span className="ui-topbar-title">{project?.data?.title ?? t('cloud3d_title')}</span>
      <span className="ui-grow" />
      <span className={mainThere ? 'ui-muted cloud3d-bar-state' : 'cloud3d-bar-state cloud3d-bar-warn'}>
        {mainThere ? t('cloud3d_main_connected')
          : project?.from === 'server' ? t('cloud3d_main_missing_server') : t('cloud3d_main_missing')}
      </span>
    </>
  )

  const panels = {
    ifc: <IfcPanel project={project?.data} counts={model.counts} ready={state.phase === 'ready'} ifc={ifc} />,
    display: (
      <div className="cloud3d-divided">
        <Section title={t('cloud3d_clouds')}>
          {!clouds.length && <p className="ui-muted">{t('cloud3d_no_clouds_here')}</p>}
          {clouds.map(c => (
            <div key={c.key} className="cloud3d-row">
              {options.coloring === 'cloud' && <span className="cloud3d-swatch" style={{ background: c.color }} />}
              <Checkbox label={c.name} checked={c.visible}
                onChange={on => setClouds(list => list.map(x => (x.key === c.key ? { ...x, visible: on } : x)))} />
            </div>
          ))}
          {clouds.length > 0 && model.counts?.sleepers > 0 && (
            <div className="cloud3d-row">
              <Checkbox label={fill('cloud3d_hide_near_sleepers', clearance)} checked={hideNear} onChange={setHideNear} />
              <InfoTip text={fill('cloud3d_hide_near_sleepers_hint', clearance)} />
            </div>
          )}
          {state.viewCrs && (
            <p className="ui-muted">{fill('cloud3d_plane', { crs: crsName(state.viewCrs) ?? `EPSG ${state.viewCrs}`, height: heightName })}</p>
          )}
          {status && clouds.length > 0 && (
            <p className="ui-muted cloud3d-status">
              {fill('cloud3d_status', { points: status.points.toLocaleString(), tiles: status.tiles })}
              {status.loading > 0 && ` · ${fill('cloud3d_status_loading', { n: status.loading })}`}
            </p>
          )}
        </Section>
        {clouds.length > 0 && (
          <Section title={t('cloud3d_points_look')}>
            <Field label={t('cloud3d_coloring')}>
              <select value={options.coloring ?? 'intensity'} onChange={e => setOptions(o => ({ ...o, coloring: e.target.value }))}>
                {colorings.map(c => <option key={c} value={c}>{t(`cloud3d_coloring_${c}`)}</option>)}
              </select>
            </Field>
            <Field label={fill('cloud3d_budget', { n: options.budget })}>
              <input type="range" min={2} max={15} step={1} value={options.budget}
                onChange={e => setOptions(o => ({ ...o, budget: Number(e.target.value) }))} />
            </Field>
            <Field label={t('cloud3d_size')}>
              <input type="range" min={0.5} max={3} step={0.25} value={options.sizeFactor}
                onChange={e => setOptions(o => ({ ...o, sizeFactor: Number(e.target.value) }))} />
            </Field>
            <Checkbox label={t('cloud3d_edl')} checked={options.edl} onChange={on => setOptions(o => ({ ...o, edl: on }))} />
          </Section>
        )}
        <Section title={<>{t('cloud3d_model')}<InfoTip text={t('cloud3d_model_hint')} /></>}>
          {model.busy && <p className="ui-muted">{t('cloud3d_model_computing')}</p>}
          {model.error && <Message tone="error">{fill('cloud3d_model_failed', { error: model.error })}</Message>}
          {MODEL_KINDS.filter(kind => model.counts?.[kind]).map(kind => (
            <div key={kind} className="cloud3d-row">
              <Checkbox label={t(`cloud3d_model_${kind}`)} checked={!trackLook.hidden.includes(kind)} onChange={on => showKind(kind, on)} />
              <span className="cloud3d-count">{model.counts[kind].toLocaleString()}</span>
            </div>
          ))}
        </Section>
        <Section title={t('cloud3d_tracks_group')}>
          <Checkbox label={t('cloud3d_track_lines')} checked={trackLook.lines} onChange={on => changeTrackLook('lines', on)} />
          {trackLook.lines && (
            <>
              <div className="cloud3d-colors">
                {['axis', 'left', 'right'].map(k => (
                  <label key={k} className="cloud3d-color">
                    <input type="color" value={trackLook[k]} onChange={e => changeTrackLook(k, e.target.value)} />
                    <span>{t(`cloud3d_track_${k}`)}</span>
                  </label>
                ))}
              </div>
              <Field label={fill('cloud3d_line_width', { n: trackLook.width })}>
                <input type="range" min={1} max={10} step={0.5} value={trackLook.width}
                  onChange={e => changeTrackLook('width', Number(e.target.value))} />
              </Field>
            </>
          )}
        </Section>
      </div>
    ),
    camera: (
      <Section>
        <Field label={t('cloud3d_view')}>
          <select value={cameraMode} onChange={e => chooseCamera(e.target.value)}>
            {['track', 'orbit', 'top'].map(m => <option key={m} value={m}>{t(`cloud3d_view_${m}`)}</option>)}
          </select>
        </Field>
        {cameraMode === 'track' && (
          <>
            <Field label={t('cloud3d_walk_track')}>
              <select value={walkTrack} onChange={e => { setWalkTrack(e.target.value); walkOn(e.target.value) }}>
                <option value="">{t('cloud3d_choose')}</option>
                {routesSampled.length > 0 && (
                  <optgroup label={t('routes')}>
                    {routesSampled.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </optgroup>
                )}
                <optgroup label={t('cloud3d_tracks_group')}>
                  {tracks.map(tr => <option key={tr.id} value={tr.id}>{tr.label}</option>)}
                </optgroup>
              </select>
            </Field>
            {walking && walkRange && (
              <Field label={<>{fill('cloud3d_walk_station', { s: walking.station.toFixed(1) })}<InfoTip text={t('cloud3d_walk_keys')} /></>}>
                <input type="range" min={walkRange[0]} max={walkRange[1]} step={0.5} value={walking.station}
                  onChange={e => { viewerRef.current?.setWalkStation(Number(e.target.value)); setWalking(viewerRef.current?.walkState() ?? null) }} />
                <span className="cloud3d-range-ends">
                  <span>{`${walkRange[0].toFixed(0)} m`}</span><span>{`${walkRange[1].toFixed(0)} m`}</span>
                </span>
              </Field>
            )}
            <Checkbox label={fill('cloud3d_clearance', { m: CLEARANCE_LENGTH })} checked={clearanceOn} onChange={setClearanceOn} />
            {clearanceOn && (
              <Field label={<>{t('cloud3d_clearance_profile')}<InfoTip text={fill('cloud3d_clearance_hint', {
                profile: t(gaugeProfileLabelKey(clearanceId)), m: CLEARANCE_LENGTH, ahead: CLEARANCE_AHEAD,
              })} /></>}>
                <select value={clearanceChoice} onChange={e => setClearanceChoice(e.target.value)}>
                  <option value="">{fill('cloud3d_clearance_project', { profile: t(gaugeProfileLabelKey(projectProfileId)) })}</option>
                  {Object.keys(GAUGE_PROFILES).map(id => <option key={id} value={id}>{t(gaugeProfileLabelKey(id))}</option>)}
                </select>
              </Field>
            )}
          </>
        )}
      </Section>
    ),
    measure: (
      <>
      <Section>
        <Tabs label={t('cloud3d_measure')} value={measureKind} onChange={setMeasureKind} options={[
          { value: 'points', label: t('cloud3d_measure_points') },
          { value: 'planes', label: t('cloud3d_measure_planes') },
        ]} />
        <p className="ui-muted cloud3d-row">
          {t(measureKind === 'points' ? 'cloud3d_measure_points_hint' : 'cloud3d_measure_planes_hint')}
          <InfoTip text={t(measureKind === 'points' ? 'cloud3d_measure_hint' : 'cloud3d_planes_hint')} />
        </p>
        {measureKind === 'planes' && (
          <PlaneOptions radius={planeRadius} setRadius={setPlaneRadius} threshold={planeThreshold} setThreshold={setPlaneThreshold} />
        )}
        {measureKind === 'planes' && found?.busy && <p className="ui-muted">{t('cloud3d_planes_busy')}</p>}
        {measureKind === 'planes' && found?.planes?.length > 0 && (
          <>
            <p className="ui-muted">
              {fill('cloud3d_planes_found', { n: found.planes.length })}
            </p>
            <ul className="cloud3d-planes">
              {found.planes.map((p, k) => {
                const slot = chosenPlanes.findIndex(x => x.key === p.key)
                return (
                  <li key={p.key}>
                    <span className="cloud3d-swatch" style={{ background: p.color }} />
                    <span className="cloud3d-plane-text">
                      {k === found.hit && <strong>{`${t('cloud3d_planes_clicked')} · `}</strong>}<PlaneText plane={p} />
                    </span>
                    <button type="button" className={`cloud3d-plane-pick${slot >= 0 ? ' chosen' : ''}`} aria-pressed={slot >= 0}
                      title={t(slot >= 0 ? 'cloud3d_planes_unpick' : 'cloud3d_planes_pick_hint')} onClick={() => togglePlane(p)}>
                      {slot >= 0 ? `✓ ${fill('cloud3d_planes_slot', { n: slot + 1 })}` : t('cloud3d_planes_pick')}
                    </button>
                  </li>
                )
              })}
            </ul>
            {chosenPlanes.length === 0 && <p className="ui-muted">{t('cloud3d_planes_choose')}</p>}
          </>
        )}
        {measureKind === 'points' && measured.length > 0 && (() => {
          const m = (x) => num(x, { digits: 3, unit: 'm' })
          const legs = measured.slice(1).map((p, i) => between(measured[i], p))
          return (
            <>
              {legs.length === 0 ? <p className="ui-muted">{t('cloud3d_points_second')}</p> : (
                <ol className="cloud3d-legs">
                  {legs.map((d, i) => (
                    <li key={i}>
                      <strong>{fill('cloud3d_leg', { a: i + 1, b: i + 2, d: m(d.distance) })}</strong>
                      <span className="ui-muted">
                        {fill('cloud3d_leg_parts', { h: m(d.horizontal), dh: `${d.dh > 0 ? '+' : d.dh < 0 ? '−' : ''}${m(Math.abs(d.dh))}` })}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {legs.length > 1 && <strong>{fill('cloud3d_legs_total', { d: m(legs.reduce((sum, d) => sum + d.distance, 0)) })}</strong>}
              <div className="ui-row">
                <Button size="small" onClick={() => setMeasured([])}>{t('cloud3d_clear')}</Button>
              </div>
            </>
          )
        })()}
      </Section>
      {measureKind === 'planes' && chosenPlanes.length > 0 && (
        <Section title={t('cloud3d_planes_pair')}>
          {(() => {
            const [a, b] = chosenPlanes
            const apart = b ? planeDistance(a, b) : null
            const angle = b ? angleBetween(a, b) : null
            const m = (x) => num(x, { digits: 3, unit: 'm' })
            const plane = (p, i) => (
              <div className="cloud3d-plane-slot">
                <span className="cloud3d-plane-head">
                  <span className="cloud3d-swatch" style={{ background: p.color }} />
                  <strong>{fill('cloud3d_planes_slot', { n: i + 1 })}</strong>
                  <button type="button" className="ui-link" aria-label={t('btn_remove')} onClick={() => togglePlane(p, false)}>✕</button>
                </span>
                <span className="ui-muted"><PlaneText plane={p} /></span>
              </div>
            )
            return (
              <div className="cloud3d-plane-pair">
                {plane(a, 0)}
                {apart ? (
                  <div className="cloud3d-plane-apart">
                    <span>{fill('cloud3d_planes_apart', { d: m(apart.mean) })}</span>
                    <span>{fill('cloud3d_planes_angle', { angle: num(angle, { digits: 3 }) })}</span>
                  </div>
                ) : (
                  <p className="ui-muted cloud3d-plane-apart">{t('cloud3d_planes_next')}</p>
                )}
                {b && plane(b, 1)}
              </div>
            )
          })()}
          <div className="ui-row">
            <Button size="small" onClick={() => setChosenPlanes([])}>{t('cloud3d_clear')}</Button>
          </div>
        </Section>
      )}
      </>
    ),
    reg: !shared && (
      <RegistrationPanel reg={reg} rows={allRows} mayEdit={mayEdit} userName={user?.name ?? ''}
        projectTitle={project?.data?.title ?? ''} heightName={heightName}
        planeOptions={{ radius: planeRadius, setRadius: setPlaneRadius, threshold: planeThreshold, setThreshold: setPlaneThreshold }} />
    ),
    // Everything about links: the language they open in, the link to the place in the track view, and
    // (the project's creator and the admins) the share links for outsiders.
    share: state.phase === 'ready' && (
      <>
        <Section>
          <LinkLanguage value={linkLang} onChange={setLinkLang} />
        </Section>
        <Section title={t('cloud3d_walk_link_title')}>
          {walking ? (
            <div className="ui-row">
              <Button size="small" onClick={copyWalkLink}>{t(linkCopied ? 'cloud3d_share_copied' : 'cloud3d_walk_link')}</Button>
              <InfoTip text={t(shared ? 'cloud3d_walk_link_shared' : 'cloud3d_walk_link_hint')} />
            </div>
          ) : <p className="ui-muted">{t('cloud3d_walk_link_none')}</p>}
        </Section>
        {/* Share links need the online server, which those who open them reach (greyed out in the local version). */}
        {!shared && (
          <OnlineOnly>
            <SharePanel projectId={params.projectId} variantId={params.variantId} rows={allRows}
              walking={!!walking} walkNow={walkNow} linkLang={linkLang} />
          </OnlineOnly>
        )}
      </>
    ),
  }

  return (
    <Shell>
      <Rail label={t('cloud3d_title')}
        brand={<RailBrand href={mainUrl} label={t('cloud3d_title')} name={t('cloud3d_title')}><LogoIcon /></RailBrand>}
        top={sections.map(x => (
          <RailButton key={x.id} icon={x.icon} label={x.label} pressed={active.id === x.id} onClick={() => setPane(x.id)} />
        ))}
        bottom={shared ? (
          // Whoever opens a link may not have chosen a language in this app yet.
          <div className="cloud3d-langs">
            {Object.keys(languageLabels).map(lang => (
              <button key={lang} type="button" className={language === lang ? 'active' : undefined} onClick={() => setLanguage(lang)}>
                {languageLabels[lang]}
              </button>
            ))}
          </div>
        ) : null}
      />
      <Panel title={<>{active.label}{active.info && <InfoTip text={active.info} />}</>} label={active.label}>
        {panels[active.id]}
        {note && <Message tone="warn">{note}</Message>}
      </Panel>
      <Workspace bar={bar}>
        <div className="cloud3d-canvas">
          <div className="cloud3d-view">
            <canvas ref={canvasRef} tabIndex={0} />
            {splitOn && <span className="cloud3d-view-label">{reg.refRow?.name}</span>}
          </div>
          {splitOn && (
            <div className="cloud3d-view cloud3d-view-split">
              <canvas ref={splitCanvasRef} tabIndex={0} />
              <span className="cloud3d-view-label">{reg.adjRow?.name}</span>
            </div>
          )}
          {state.phase !== 'ready' && <div className="cloud3d-loading">{t('cloud3d_loading')}</div>}
          {walking && (
            <div className="cloud3d-walk-hud">
              {fill('cloud3d_walk_hud', { station: walking.station.toFixed(1), across: walking.across.toFixed(1) })}
            </div>
          )}
        </div>
      </Workspace>
    </Shell>
  )
}

/**
 * Where the tracks lie in the plane `viewCrs`: `{ min, max }` of their
 * elements' ends [e, n] and of their heights [z] — null without a track in a
 * plane. A track without heights spans the others' heights, or 0.
 */
function tracksExtent(tracks, viewCrs) {
  if (!viewCrs) return null
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const tr of tracks) {
    if (!tr.epsg) continue
    const toView = planeMapper(tr.epsg, viewCrs)
    for (const el of tr.elements ?? []) {
      for (const p of [el.startNode, el.endNode]) {
        if (!p) continue
        const [e, n] = toView(p[0], p[1])
        if (!Number.isFinite(e) || !Number.isFinite(n)) continue
        min[0] = Math.min(min[0], e); min[1] = Math.min(min[1], n)
        max[0] = Math.max(max[0], e); max[1] = Math.max(max[1], n)
      }
    }
    for (const h of tr.heights ?? []) {
      const z = h?.z ?? h?.height
      if (Number.isFinite(z)) { min[2] = Math.min(min[2], z); max[2] = Math.max(max[2], z) }
    }
  }
  if (!Number.isFinite(min[0])) return null
  if (!Number.isFinite(min[2])) { min[2] = 0; max[2] = 0 }
  return { min, max }
}
