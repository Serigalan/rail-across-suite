import { useEffect } from 'react'
import { roadLength } from '@rail-across/core/road'
import { useRoads } from '../../../hooks/useStore'
import { useI18n } from '../../../locales/i18nContext'
import { roadName, useRoadPick } from './roadPick'

/**
 * "Elemente tabellarisch bearbeiten" (decision 0027): a road picked on the map
 * or from the list opens its element table over the map (RoadTableOverlay),
 * as a track's opens from Gleise bearbeiten; a click on one of its elements
 * on the map picks that row. `road` opens at once where the panel was opened
 * on one.
 */
export default function RoadTableForm({ road, tableRoadId, onShowTable, onDone }) {
  const { t, num } = useI18n()
  const roads = useRoads()
  const givenId = road?.id ?? null
  useEffect(() => { if (givenId) onShowTable?.(givenId) }, [givenId]) // eslint-disable-line react-hooks/exhaustive-deps

  useRoadPick({ hover: 'element', onPick: ({ road: r, elementIndex }) => onShowTable?.(r.id, elementIndex) })

  return (
    <>
      <p className="selecting-hint">{t('road_table_pick')}</p>
      <div className="create-element-options">
        {roads.map(r => (
          <button key={r.id} className={`ui-btn ui-btn-option${tableRoadId === r.id ? ' active' : ''}`}
            onClick={() => onShowTable?.(tableRoadId === r.id ? null : r.id)}>
            {roadName(r)} — {num(roadLength(r), { digits: 1 })} m
          </button>
        ))}
      </div>
      <button className="ui-btn ui-btn-block mt-8" onClick={() => { onShowTable?.(null); onDone?.() }}>{t('road_gradient_done')}</button>
    </>
  )
}
