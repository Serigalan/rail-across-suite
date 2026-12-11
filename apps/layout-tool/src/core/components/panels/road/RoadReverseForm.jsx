import { useState } from 'react'
import { roadLength } from '@rail-across/core/road'
import { reverseRoad } from '../../../storage'
import { useRoads } from '../../../hooks/useStore'
import { useI18n } from '../../../locales/i18nContext'
import CommitBar from '../../form/CommitBar'
import { roadName, useRoadPick, useRoadSelected } from './roadPick'

/**
 * "Achse umdrehen" (decision 0027): a road picked on the map or from the list
 * runs the other way once committed — its stationing from the other end, its
 * gradient with it, its lanes and edges on the other side by name (left is
 * right looking along the new stationing), its bridges stationed anew.
 */
export default function RoadReverseForm({ road: given, onDone }) {
  const { t, num } = useI18n()
  const roads = useRoads()
  const [roadId, setRoadId] = useState(given?.id ?? null)
  const road = roads.find(r => r.id === roadId) ?? null
  useRoadPick({ hover: 'track', onPick: ({ road: r }) => setRoadId(r.id) })
  useRoadSelected(road ? { trackId: road.id } : null)

  return (
    <>
      <p className="selecting-hint">{t(road ? 'road_reverse_hint' : 'road_pick_road')}</p>
      <div className="create-element-options">
        {roads.map(r => (
          <button key={r.id} className={`ui-btn ui-btn-option${roadId === r.id ? ' active' : ''}`}
            onClick={() => setRoadId(roadId === r.id ? null : r.id)}>
            {roadName(r)} — {num(roadLength(r), { digits: 1 })} m
          </button>
        ))}
      </div>
      <CommitBar onCommit={() => { reverseRoad(road.id); onDone?.() }} onCancel={onDone} disabled={!road} />
    </>
  )
}
