import { useState } from 'react'
import { deleteRoad, saveRoad } from '../../../storage'
import { roadLength } from '@rail-across/core/road'
import { useRoads } from '../../../hooks/useStore'
import { useI18n } from '../../../locales/i18nContext'
import {
  CreateLineIcon, CreateArcIcon, CreateParallelIcon, CreateParallelTrackIcon, SpliceJoinIcon, ConnectStraightIcon,
  ConnectCurvedIcon, TerrainLoadIcon, RoadSectionIcon, EarthworkIcon, RoadBridgeIcon, EditTracksIcon, ChangeDirectionIcon,
} from '../../icons'
import BackButton from '../BackButton'
import InfoTip from '../../form/InfoTip'
import RoadLineForm from './RoadLineForm'
import RoadArcForm from './RoadArcForm'
import RoadParallelForm from './RoadParallelForm'
import RoadJoinForm from './RoadJoinForm'
import RoadConnectForm from './RoadConnectForm'
import RoadGradientForm from './RoadGradientForm'
import RoadSectionForm from './RoadSectionForm'
import RoadEarthworkForm from './RoadEarthworkForm'
import RoadBridgeForm from './RoadBridgeForm'
import RoadTableForm from './RoadTableForm'
import RoadReverseForm from './RoadReverseForm'
import { roadName, useRoadSelected } from './roadPick'

/** The tools of the panel, by group, in the order of the work. */
const GROUPS = [
  { key: 'road_group_create', tools: [['line', CreateLineIcon], ['arc', CreateArcIcon], ['parallel_element', CreateParallelIcon], ['parallel', CreateParallelTrackIcon]] },
  { key: 'road_group_connect', tools: [['join', SpliceJoinIcon], ['connect_straight', ConnectStraightIcon], ['connect_arc', ConnectCurvedIcon]] },
  { key: 'road_group_edit', tools: [['table', EditTracksIcon], ['reverse', ChangeDirectionIcon]] },
  { key: 'road_group_heights', tools: [['gradient', TerrainLoadIcon]] },
  { key: 'road_group_section', tools: [['section', RoadSectionIcon], ['bridge', RoadBridgeIcon], ['earthwork', EarthworkIcon]] },
]

/**
 * "Straßenachse" (decision 0027): road axes in the Civil-Tool, drawn
 * with the Layout-Tool's basic tools — a straight, an arc, a parallel element
 * or axis, two axes joined, an axis continued by a straight or an arc — and
 * their gradient; then their lanes, edges and slopes, a bridge where one
 * crosses tracks, and the earthwork against the ground. Below the tools the roads there are, each to be
 * renamed or deleted. The gradient is edited over the map (RoadProfileOverlay), opened by
 * `onShowProfile(roadId)` and closed by `onShowProfile(null)`; the element table so too (RoadTableOverlay,
 * `onShowTable(roadId, row?)`).
 */
export default function RoadPanel({ profileRoadId = null, onShowProfile, tableRoadId = null, onShowTable }) {
  const { t, num } = useI18n()
  const roads = useRoads()
  const [page, setPage] = useState({ tool: null })   // { tool, road? }
  const [chosen, setChosen] = useState(null)       // a road's id in the list
  const [renaming, setRenaming] = useState(null)   // { id, name }
  const back = () => {
    if (page.tool === 'gradient') onShowProfile?.(null)
    if (page.tool === 'table') onShowTable?.(null)
    setPage({ tool: null })
  }
  const chosenRoad = roads.find(r => r.id === chosen) ?? null
  useRoadSelected(page.tool == null && chosenRoad ? { trackId: chosenRoad.id } : null)

  if (page.tool) {
    const forms = {
      line: <RoadLineForm onDone={back} />,
      arc: <RoadArcForm onDone={back} />,
      parallel_element: <RoadParallelForm onDone={back} />,
      parallel: <RoadParallelForm whole onDone={back} />,
      join: <RoadJoinForm onDone={back} />,
      connect_straight: <RoadConnectForm onDone={back} />,
      connect_arc: <RoadConnectForm arc onDone={back} />,
      table: <RoadTableForm road={page.road} tableRoadId={tableRoadId} onShowTable={onShowTable} onDone={back} />,
      reverse: <RoadReverseForm road={page.road} onDone={back} />,
      gradient: <RoadGradientForm road={page.road} profileRoadId={profileRoadId} onShowProfile={onShowProfile} onDone={back} />,
      section: <RoadSectionForm road={page.road} onDone={back} />,
      bridge: <RoadBridgeForm road={page.road} onDone={back} />,
      earthwork: <RoadEarthworkForm road={page.road} onShowGradient={(road) => setPage({ tool: 'gradient', road })} />,
    }
    return (
      <>
        <BackButton onBack={back} />
        <h2>{t(`road_tool_${page.tool}`)}</h2>
        {/* a form of its own per road, so a road chosen anew starts afresh */}
        <div key={`${page.tool}|${page.road?.id ?? ''}`}>{forms[page.tool]}</div>
      </>
    )
  }

  return (
    <>
      <h2>{t('road_title')}<InfoTip text={t('road_title_hint')} /></h2>
      {GROUPS.map((g, i) => (
        <div key={g.key}>
          {i > 0 && <hr className="divider divider-wide" />}
          <h3>{t(g.key)}</h3>
          <div className="create-element-options">
            {g.tools.map(([tool, Icon]) => (
              <button key={tool} className="ui-btn ui-btn-option" onClick={() => setPage({ tool, road: chosenRoad ?? undefined })}>
                <Icon />
                {t(`road_tool_${tool}`)}
              </button>
            ))}
          </div>
        </div>
      ))}
      <hr className="divider divider-wide" />
      <h3>{t('road_list')}</h3>
      {!roads.length && <p className="msg-hint">{t('road_none')}</p>}
      <div className="create-element-options">
        {roads.map(r => (renaming?.id === r.id ? (
          <div className="form-field" key={r.id}>
            <input type="text" value={renaming.name} autoFocus onChange={e => setRenaming({ ...renaming, name: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Enter') { saveRoad({ ...r, name: renaming.name.trim() || undefined }); setRenaming(null) }
                if (e.key === 'Escape') setRenaming(null)
              }} />
          </div>
        ) : (
          <button key={r.id} className={`ui-btn ui-btn-option${chosen === r.id ? ' active' : ''}`} onClick={() => setChosen(chosen === r.id ? null : r.id)}>
            {roadName(r)} — {num(roadLength(r), { digits: 1 })} m{(r.heights?.length ?? 0) >= 2 ? '' : ` · ${t('road_no_gradient')}`}
          </button>
        )))}
      </div>
      {chosenRoad && (
        <div className="create-element-options mt-8">
          <button className="ui-btn" onClick={() => setRenaming({ id: chosenRoad.id, name: chosenRoad.name ?? '' })}>{t('road_rename')}</button>
          <button className="ui-btn ui-btn-danger" onClick={() => { deleteRoad(chosenRoad.id); setChosen(null) }}>{t('road_delete')}</button>
        </div>
      )}
      {chosenRoad && <p className="msg-hint">{t('road_chosen_hint')}</p>}
    </>
  )
}
