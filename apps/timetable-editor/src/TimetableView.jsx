import Graph from './Graph.jsx'
import TimetableTable from './TimetableTable.jsx'
import MapView from './map/MapView.jsx'

const NO_POINTS = []

/**
 * The timetable chosen, in the middle, in three windows one under the other:
 * the tabular timetable, the graphical timetable — both along the way of the
 * axis train —, and a plain map of the infrastructure it is laid on, the
 * axis train's way marked. A click on a train opens it (`onSelect`).
 */
export default function TimetableView({ t, timetables, trains, runs, axisTrain, view, selected, onSelect, record, net, stations }) {
  if (!timetables.loading && !timetables.draft) {
    return (
      <div className="tt-scroll"><div className="tt-page tt-empty">
        <p className="ui-muted">{t(timetables.list.length ? 'timetable_choose' : 'timetables_none_lead')}</p>
      </div></div>
    )
  }
  const axisPath = axisTrain ? runs.get(axisTrain.id)?.route?.path ?? null : null
  return (
    <div className="tt-panes">
      <section className="tt-pane tt-pane-table" aria-label={t('pane_table')}>
        <h2 className="tt-pane-head">{t('pane_table')}</h2>
        <div className="tt-pane-body">
          <TimetableTable t={t} trains={trains} runs={runs} axisTrain={axisTrain} selected={selected} onSelect={onSelect} />
        </div>
      </section>
      <section className="tt-pane tt-pane-graph" aria-label={t('section_graph')}>
        <h2 className="tt-pane-head">{t('section_graph')}</h2>
        <div className="tt-pane-body tt-pane-fill">
          <Graph t={t} trains={trains} runs={runs} axisTrain={axisTrain} view={view} selected={selected} onSelect={onSelect} />
        </div>
      </section>
      <section className="tt-pane tt-pane-map" aria-label={t('pane_map')}>
        <h2 className="tt-pane-head">{t('pane_map')}</h2>
        <div className="tt-pane-body">
          <MapView t={t} record={record} net={net} stations={stations} path={axisPath} points={NO_POINTS} wholeNet />
        </div>
      </section>
    </div>
  )
}
