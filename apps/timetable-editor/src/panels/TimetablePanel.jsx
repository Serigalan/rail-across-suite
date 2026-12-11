import { Button, CommitFoot, Message, PlusIcon, Section, SelectField, SelectList } from '@rail-across/ui'
import { InfoPanel, InfoTitle } from '../Info.jsx'
import DispatchSection from './DispatchSection.jsx'
import GraphSections from './GraphSections.jsx'

/**
 * The timetables of the project in the sidebar — the one shown, a new one,
 * another name, deleting it —; the infrastructure it is laid on, a variant
 * of the project (a timetable belongs to none: it names the net by id, and
 * is checked where it is laid); and its settings: what is done where trains
 * would hold the same block, and the axis and window of the table and the
 * graphical timetable shown in the middle. At its foot Verwerfen and
 * Committen (decision 0017).
 */
export default function TimetablePanel({ t, language, timetables, sorted, runs, stations, mayEdit, setDialog, variants, variant, onVariant, axis, setAxisId, view, setView }) {
  const { list, loading, mayAdd, draft, error } = timetables
  const items = list.map(tt => {
    const n = tt.data?.trains?.length ?? 0
    return { id: tt.id, title: tt.name, sub: t('trains_count', { n }) }
  })
  const choices = (variants ?? []).filter(v => !v.archived || v.id === variant?.id)
  return (
    <InfoPanel title={t('section_timetable')} info={t('section_timetable_intro')} label={t('info')}
      foot={mayEdit && draft && <CommitFoot language={language} draft={timetables.drafted} busy={timetables.busy} onDiscard={timetables.dropDraft} onCommit={() => timetables.commit()} />}
      actions={mayAdd && !loading && <Button size="small" icon={<PlusIcon size={14} />} onClick={() => setDialog({ kind: 'new' })}>{t('timetable_new')}</Button>}>
      {error && <Message tone="error">{t('error_save', { error })}</Message>}
      <Section title={t('timetables')}
        actions={mayEdit && draft && <span className="ui-row">
          <Button size="small" variant="ghost" onClick={() => setDialog({ kind: 'rename' })}>{t('rename')}</Button>
          <Button size="small" variant="ghost" onClick={() => setDialog({ kind: 'delete' })}>{t('delete')}</Button>
        </span>}>
        {loading
          ? <p className="ui-muted">{t('loading')}</p>
          : <SelectList label={t('timetables')} items={items} selected={timetables.selected} onSelect={(id) => id && timetables.select(id)} empty={t('timetables_none')} />}
      </Section>
      <Section title={<InfoTitle text={t('infrastructure')} info={t('infrastructure_note')} label={t('info')} />}>
        <div className="ui-fields">
          <SelectField wide label={t('infrastructure_variant')} value={variant?.id ?? null} disabled={choices.length < 2}
            onChange={(id) => id && id !== variant?.id && onVariant?.(id)}
            options={choices.map(v => ({ value: v.id, label: v.name }))} />
        </div>
        {!stations.some(s => s.kind !== 'halt') && <Message tone="warn">{t('no_stations')}</Message>}
      </Section>
      {draft && <DispatchSection t={t} timetables={timetables} mayEdit={mayEdit} />}
      {draft && <GraphSections t={t} sorted={sorted} runs={runs} axis={axis} setAxisId={setAxisId} view={view} setView={setView} />}
    </InfoPanel>
  )
}
