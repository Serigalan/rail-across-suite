import { useEffect } from 'react'
import { roadLength } from '@rail-across/core/road'
import { useRoads } from '../../../hooks/useStore'
import { useI18n } from '../../../locales/i18nContext'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

/**
 * "Straßengradiente bearbeiten" (decision 0027): a road picked on the map or
 * from the list opens its gradient over the map (RoadProfileOverlay), as a
 * track's Höhenplan opens from the panel Höhenplan — the longitudinal section
 * over the terrain, the table of its points. What is edited there waits for
 * Committen at the panel's foot. `road` opens at once where the panel was
 * opened on one.
 */
export default function RoadGradientForm({ road, profileRoadId, onShowProfile, onDone }) {
  const { t, num } = useI18n()
  const roads = useRoads()
  const givenId = road?.id ?? null
  useEffect(() => { if (givenId) onShowProfile?.(givenId) }, [givenId]) // eslint-disable-line react-hooks/exhaustive-deps

  useRoadPick({ hover: 'track', onPick: ({ road: r }) => onShowProfile?.(r.id) })
  useRoadSelected(profileRoadId ? { trackId: profileRoadId } : null)

  return (
    <>
      <p className="selecting-hint">{t('road_gradient_pick')}</p>
      <div className="create-element-options">
        {roads.map(r => (
          <button key={r.id} className={`ui-btn ui-btn-option${profileRoadId === r.id ? ' active' : ''}`}
            onClick={() => onShowProfile?.(profileRoadId === r.id ? null : r.id)}>
            {roadName(r)} — {num(roadLength(r), { digits: 1 })} m{(r.heights?.length ?? 0) >= 2 ? '' : ` · ${t('road_no_gradient')}`}
          </button>
        ))}
      </div>
      <button className="ui-btn ui-btn-block mt-8" onClick={() => { onShowProfile?.(null); onDone?.() }}>{t('road_gradient_done')}</button>
    </>
  )
}
