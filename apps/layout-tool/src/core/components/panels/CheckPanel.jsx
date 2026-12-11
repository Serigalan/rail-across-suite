import { Suspense, lazy, useState } from 'react'
import ShiftValuesPage from './shift/ShiftValuesPage'
import RidePage from './ride/RidePage'
import GroupedTrackList from './GroupedTrackList'
import {
  RulebookIcon, BandsIcon, ShiftValuesIcon, OptimizeTrackModeIcon, OptimizeElementModeIcon, AxisFitModeIcon, RideIcon,
} from '../icons'
import { useTracks } from '../../hooks/useStore'
import { useI18n } from '../../locales/i18nContext'
import useMapPick from '../../map/useMapPick'
import BackButton from './BackButton'
import PanelToolButtons from './PanelTools'
import { extensionsOf } from '../../extensions'
import InfoTip from '../form/InfoTip'

// The optimizer is its own chunk, loaded the first time it is opened.
const OptimizeTrackPanel = lazy(() => import('./optimize/OptimizeTrackPanel'))

// The optimizer's three ways in: a track, an element, the alignment fit.
const OPTIMIZE_MODES = [
  { id: 'track', icon: OptimizeTrackModeIcon, titleKey: 'optimize_mode_track' },
  { id: 'element', icon: OptimizeElementModeIcon, titleKey: 'optimize_mode_element' },
  { id: 'axis', icon: AxisFitModeIcon, titleKey: 'optimize_mode_axis' },
]

/**
 * The bands of a track: pick one from the list or on the map, and its
 * curvature, cant, height plan and speed stand under each other in the
 * overlay. A click on another track swaps the overlay over to it.
 */
function BandsPage({ trackId, onShow, onExit }) {
  const { t } = useI18n()
  const tracks = useTracks()
  useMapPick({ active: true, hover: 'track', onPick: ({ trackId: id }) => onShow?.(id) })
  return (
    <>
      <BackButton onBack={onExit} />
      <h2>{t('check_bands')}<InfoTip text={t('bands_hint')} /></h2>
      <p className="selecting-hint">{t('bands_pick')}</p>
      {tracks.length === 0 && <p className="form-error">{t('plan_no_tracks')}</p>}
      <GroupedTrackList tracks={tracks}
        isActive={(track) => track.id === trackId}
        onPick={(track) => onShow?.(track.id)} />
    </>
  )
}

/**
 * Checking the design (R10.7): the rulebook it is held to — a popup over the
 * map, as wide as its tables — and the optimizer that holds a track or an
 * element to it, the one place it is offered; beside it
 * the alignment fit from a measured axis (AP 12.5). Last the bands of a track,
 * to read its alignment along it at one glance, and the shift values of a
 * track against a reference axis (Paket V). The optimizer and the alignment
 * fit run in the browser, in the optimizer module (decision 0005 of the
 * suite); a server may put more tools in (`panelTools` of 'check', Paket L).
 * Last the physical figures (decision 0015 of the suite): every way over the
 * net, read for a reference coach and a reference wagon, its diagrams over
 * the map.
 */
export default function CheckPanel({ onShowRulebook, bandsTrackId, onShowBands, rideShown, onShowRide }) {
  const { t } = useI18n()
  const [page, setPage] = useState('menu')
  const [shiftTrackId, setShiftTrackId] = useState(null)

  if (page === 'bands') {
    // Leaving the page takes the bands with it: they belong to it.
    return (
      <BandsPage trackId={bandsTrackId} onShow={onShowBands}
        onExit={() => { onShowBands?.(null); setPage('menu') }} />
    )
  }
  if (page === 'ride') {
    // Leaving the page takes the diagrams with it; the run stays (rideStore).
    return (
      <>
        <BackButton onBack={() => { onShowRide?.(null); setPage('menu') }} />
        <RidePage shown={rideShown} onShowRide={onShowRide} />
      </>
    )
  }
  if (page === 'shift') {
    return (
      <>
        <BackButton onBack={() => setPage('menu')} />
        <ShiftValuesPage trackId={shiftTrackId} onPick={setShiftTrackId} />
      </>
    )
  }
  const mode = OPTIMIZE_MODES.find(m => `optimize-${m.id}` === page)
  if (mode) {
    return (
      <Suspense fallback={<p className="selecting-hint">…</p>}>
        <OptimizeTrackPanel initialPage={mode.id} onExit={() => setPage('menu')} onShowRulebook={onShowRulebook} />
      </Suspense>
    )
  }
  const tools = extensionsOf('panelTools').filter(x => x.panel === 'check')
  const tool = tools.find(x => x.id === page)
  if (tool) {
    const Tool = tool.Component
    return <Tool onExit={() => setPage('menu')} onShowRulebook={onShowRulebook} />
  }
  return (
    <>
      <h2>{t('check_title')}<InfoTip text={t('check_hint')} /></h2>
      <div className="create-element-options">
        <button className="ui-btn ui-btn-option" onClick={() => onShowRulebook?.()}>
          <RulebookIcon />
          {t('constraints_regelwerk')}
        </button>
        <span className="create-element-section">{t('check_optimize')}</span>
        {OPTIMIZE_MODES.map(({ id, icon: Icon, titleKey }) => (
          <button key={id} className="ui-btn ui-btn-option" onClick={() => setPage(`optimize-${id}`)}>
            <Icon />
            {t(titleKey)}
          </button>
        ))}
        <PanelToolButtons panel="check" onPick={setPage} />
        <span className="create-element-section">{t('check_bands')}</span>
        <button className="ui-btn ui-btn-option" onClick={() => setPage('bands')}>
          <BandsIcon />
          {t('check_bands_show')}
        </button>
        <span className="create-element-section">{t('shift_title')}</span>
        <button className="ui-btn ui-btn-option" onClick={() => setPage('shift')}>
          <ShiftValuesIcon />
          {t('shift_check')}
        </button>
        <span className="create-element-section">{t('check_ride')}</span>
        <button className="ui-btn ui-btn-option" onClick={() => setPage('ride')}>
          <RideIcon />
          {t('check_ride_show')}
        </button>
      </div>
    </>
  )
}
