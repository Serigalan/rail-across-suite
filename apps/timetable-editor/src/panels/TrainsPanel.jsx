import { useState } from 'react'
import { Badge, Button, CommitFoot, Message, PlusIcon, Section, SelectField } from '@rail-across/ui'
import { InfoPanel } from '../Info.jsx'
import { categoryColor, formatClock, taktGroups, trainTitle } from '@rail-across/timetables'
import { groupedByRelation } from '../rows.js'

/**
 * The trains of a timetable: the timetable chosen, a new train, and its
 * trains grouped by where they begin and end, each group by departure, each
 * train with when it leaves and arrives, marked where it cannot be run, where
 * it conflicts with another and where it waits for a block; a Takt shown as
 * its first train, the others folded under it. Making, renaming
 * and deleting a timetable are the panel Fahrplan's. Verwerfen and Committen
 * stand beside the open train's actions, at the foot while none is open
 * (decision 0017).
 */
export default function TrainsPanel({ t, language, timetables, sorted, train, setTrainId, runs, stations, mayEdit, addTrain }) {
  const { list, loading, draft, error } = timetables
  const groups = groupedByRelation(sorted, runs, stations)
  const item = (tr) => {
    const run = runs.get(tr.id)
    const bad = run && !run.rows
    const rows = run?.rows
    return {
      id: tr.id,
      mark: <span className="tt-dot" style={{ background: categoryColor(tr.category) }} />,
      title: trainTitle(tr) || t('train_unnamed'),
      sub: rows?.length ? `${formatClock(rows[0].departure)} → ${formatClock(rows[rows.length - 1].arrival)}` : formatClock(tr.departure),
      end: bad ? <Badge tone="warn" title={t('train_cannot_run')}>!</Badge>
        : run?.conflicts?.length ? <Badge tone="danger" title={t('conflicts_n', { n: run.conflicts.length })}>!</Badge>
          : run?.waits?.length ? <Badge title={t('waits_blocks', { time: Math.round(run.delay ?? 0) })}>+{Math.round((run.delay ?? 0) / 60)}′</Badge> : null,
    }
  }
  return (
    <InfoPanel title={t('section_trains')} info={t('section_trains_intro')} label={t('info')}
      foot={mayEdit && draft && !train && <CommitFoot language={language} draft={timetables.drafted} busy={timetables.busy} onDiscard={timetables.dropDraft} onCommit={() => timetables.commit()} />}>
      {error && <Message tone="error">{t('error_save', { error })}</Message>}
      <Section title={t('timetable')}>
        {loading ? <p className="ui-muted">{t('loading')}</p> : list.length > 0
          ? (
            <div className="ui-fields">
              <SelectField wide label={t('timetable')} value={timetables.selected} onChange={(id) => id && timetables.select(id)}
                options={list.map(tt => ({ value: tt.id, label: tt.name }))} />
            </div>
          )
          : <p className="ui-muted">{t('timetables_none_trains')}</p>}
        {mayEdit && draft && <Button size="small" variant="primary" icon={<PlusIcon size={14} />} onClick={addTrain}>{t('train_new')}</Button>}
      </Section>
      {draft && (
        <Section title={t('trains_n', { n: sorted.length })}>
          {!groups.length && <p className="ui-list-empty">{t('trains_none')}</p>}
          {groups.map(g => (
            <div key={g.key} className="tt-group">
              <h4 className="tt-group-head">
                <span>{g.from} → {g.to}</span>
                <span className="ui-muted">{g.trains.length}</span>
              </h4>
              <TrainList t={t} label={t('trains_group', { from: g.from, to: g.to })} trains={g.trains} item={item} selected={train?.id} onSelect={setTrainId} />
            </div>
          ))}
        </Section>
      )}
    </InfoPanel>
  )
}

/** One row of the list: a train to pick. */
function Row({ it, selected, onSelect }) {
  return (
    <button type="button" role="option" className="ui-list-row" aria-selected={it.id === selected} onClick={() => onSelect(it.id)}>
      <span className="ui-list-mark" aria-hidden="true">{it.mark}</span>
      <span className="ui-list-text">
        <span className="ui-list-title">{it.title}</span>
        {it.sub && <span className="ui-list-sub">{it.sub}</span>}
      </span>
      {it.end && <span className="ui-list-end">{it.end}</span>}
    </button>
  )
}

/**
 * The trains of a group to pick one from, a Takt (taktGroups) as its first
 * train with the others folded under it — unfolded by its toggle, and while
 * one of them is the train chosen.
 */
function TrainList({ t, label, trains, item, selected, onSelect }) {
  const [open, setOpen] = useState(() => new Set())
  const toggle = (id) => setOpen(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  return (
    <ul className="ui-list" role="listbox" aria-label={label}>
      {taktGroups(trains).map(({ train, followers, every }) => {
        const it = item(train)
        if (!followers.length) return <li key={train.id} role="none"><Row it={it} selected={selected} onSelect={onSelect} /></li>
        const unfolded = open.has(train.id) || followers.some(f => f.id === selected)
        const takt = t('takt_every', { min: Math.round(every / 60) })
        return (
          <li key={train.id} role="none" className="tt-takt">
            <div className="tt-takt-head">
              <Row it={{ ...it, sub: it.sub ? `${it.sub} · ${takt}` : takt }} selected={selected} onSelect={onSelect} />
              <button type="button" className="tt-takt-toggle" aria-expanded={unfolded} title={t('takt_more', { n: followers.length })}
                onClick={() => toggle(train.id)}>
                <span aria-hidden="true">{unfolded ? '▾' : '▸'}</span> +{followers.length}
              </button>
            </div>
            {unfolded && (
              <ul className="ui-list tt-takt-rest" role="group" aria-label={t('takt_more', { n: followers.length })}>
                {followers.map(f => <li key={f.id} role="none"><Row it={item(f)} selected={selected} onSelect={onSelect} /></li>)}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}
