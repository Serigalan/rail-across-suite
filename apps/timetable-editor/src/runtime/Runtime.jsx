import { IconButton, FitIcon, Message } from '@rail-across/ui'
import { pathLength } from '@rail-across/running-times'
import RuntimeMap from './RuntimeMap.jsx'
import RunChart from './RunChart.jsx'
import RuntimeTrain from './RuntimeTrain.jsx'
import RuntimeResult from './RuntimeResult.jsx'

// Computing a running time on its own, in the Fahrplan-Editor: its state is useRuntime.js's.

/** Its panel: the train to compute and, under it, the result. */
export function RuntimePanel({ panelProps }) {
  return <RuntimeTrain {...panelProps}><RuntimeResult {...panelProps} bare /></RuntimeTrain>
}

/** Its workspace, under the page's header: the map with the train's path, its places and the train played, the speed and the height under it. */
export function RuntimeView({ viewProps: v }) {
  const { t } = v
  return (
    <div className="sim-stack">
      <div className="sim-map-wrap">
        <div className="tool-fit"><IconButton label={t('fit')} icon={<FitIcon />} onClick={() => v.setFitKey(k => k + 1)} /></div>
        {v.picking && (
          <div className="tool-mode" role="status">
            <span>{t(`picking_${v.picking}`)}</span>
            <button type="button" className="ui-btn ui-btn-small" onClick={() => v.setPicking(null)}>{t('cancel')}</button>
          </div>
        )}
        {v.netNotice && <div className="tool-notice"><Message tone={v.netNotice === 'net_failed' ? 'error' : 'info'}>{t(v.netNotice)}</Message></div>}
        <RuntimeMap net={v.net} pathData={v.pathData} points={v.mapPoints} train={v.train} picking={v.picking} onPick={v.pickOnMap} onChoose={v.choose} fitKey={v.fitKey} t={t} />
      </div>
      {v.way && <RunChart run={v.ok} profile={v.profile} length={v.ok ? v.ok.request.path.length : pathLength(v.way.path)} offsets={v.way.offsets} labels={v.way.labels} at={v.at} t={t} language={v.language} />}
    </div>
  )
}
