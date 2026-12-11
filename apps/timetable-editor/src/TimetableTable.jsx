import { categoryColor, formatClock, trainTitle } from '@rail-across/timetables'
import { axisOf, tableOn } from './rows.js'

/**
 * The tabular timetable, as a timetable book prints it: the stations along
 * the way of one train down the side — the axis the graphical timetable has
 * too —, every train that runs along it a column, its time at each station:
 * where it stops its departure (its arrival where it ends, both where it
 * stands longer), where it passes the time in italics. The trains running
 * the other way in a table of their own, the stations read upwards. A click
 * on a train's number opens it.
 */
export default function TimetableTable({ t, trains, runs, axisTrain, selected, onSelect }) {
  const axisRun = axisTrain ? runs.get(axisTrain.id) : null
  if (!axisRun?.rows) {
    return <p className="ui-muted tt-pane-empty">{t(trains.length ? 'graph_no_axis' : 'trains_none_lead')}</p>
  }
  const axis = axisOf(axisRun.rows)
  const { forward, backward } = tableOn(axis, trains, runs)
  const down = axis.map((s, i) => i)
  return (
    <div className="tt-ktables">
      {forward.length > 0 && <Direction t={t} axis={axis} order={down} columns={forward} selected={selected} onSelect={onSelect} />}
      {backward.length > 0 && <Direction t={t} axis={axis} order={[...down].reverse()} columns={backward} selected={selected} onSelect={onSelect} />}
    </div>
  )
}

/** One direction's table: its stations in the order run, a column per train. */
function Direction({ t, axis, order, columns, selected, onSelect }) {
  const to = axis[order[order.length - 1]].name
  return (
    <table className="tt-ktable">
      <caption>{t('table_direction', { from: axis[order[0]].name, to })}</caption>
      <thead>
        <tr>
          <th scope="col">{t('table_station')}</th>
          {columns.map(({ train }) => (
            <th key={train.id} scope="col" className={train.id === selected ? 'tt-ktable-chosen' : undefined}>
              <button type="button" className="tt-ktable-train" style={{ color: categoryColor(train.category) }}
                title={trainTitle(train) || t('train_unnamed')} onClick={() => onSelect(train.id)}>
                {train.number || trainTitle(train) || t('train_unnamed')}
              </button>
              {train.category && <span className="tt-ktable-kind">{train.category}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {order.map(i => (
          <tr key={`${axis[i].key}-${i}`}>
            <th scope="row">{axis[i].name}</th>
            {columns.map(({ train, at }) => (
              <td key={train.id} className={train.id === selected ? 'tt-ktable-chosen' : undefined}>
                <Cell t={t} row={at.get(i)} first={i === firstOf(order, at)} last={i === lastOf(order, at)} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const firstOf = (order, at) => order.find(i => at.has(i))
const lastOf = (order, at) => [...order].reverse().find(i => at.has(i))

/** A train's time at a station: departure, arrival where it ends, both where it stands; a pass in italics; nothing off its way. */
function Cell({ t, row, first, last }) {
  if (!row) return null
  if (!row.stop && !first && !last) return <span className="tt-pass" title={t('table_pass')}>{formatClock(row.departure ?? row.arrival)}</span>
  if (last || row.departure == null) return <span title={t('arrival')}>{t('table_arrival_short')} {formatClock(row.arrival)}</span>
  if (!first && row.arrival != null && row.departure - row.arrival >= 60) {
    return <span className="tt-ktable-both">
      <span title={t('arrival')}>{t('table_arrival_short')} {formatClock(row.arrival)}</span>
      <span title={t('departure')}>{formatClock(row.departure)}</span>
    </span>
  }
  return <span title={t('departure')}>{formatClock(row.departure)}</span>
}
