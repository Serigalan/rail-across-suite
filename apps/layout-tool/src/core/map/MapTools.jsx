import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../locales/i18nContext'
import { useMapStage } from '../hooks/useStore'
import StagePicker from '../components/StagePicker'
import { stageText } from '../utils/stage'
import MeasureCard from './MapMeasure'

/**
 * The map's tools below its 3D toggle (`tilt.node`, a group of MapLibre's
 * controls): the ruler — measuring (MapMeasure) — and below it the clock —
 * the point in time the map shows (StagePicker). Each opens a card at the
 * bottom of the map, in the middle, one at a time; the clock is marked while
 * the map shows another point in time than every stage at once, so the
 * filter is not forgotten.
 */
export default function MapTools({ tilt }) {
  const { t, language } = useI18n()
  const stage = useMapStage()
  const [open, setOpen] = useState(null) // 'measure' | 'stage' | null
  const toggle = (kind) => setOpen(o => (o === kind ? null : kind))

  // The time card goes with Escape (measuring handles its own: what is measured goes first).
  useEffect(() => {
    if (open !== 'stage') return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  const when = `${t('stage_picker')}: ${stageText(stage, t, language)}`
  return (
    <>
      {tilt.node && createPortal(
        <>
          <button type="button" className={`map-tool-toggle${open === 'measure' ? ' active' : ''}`}
            title={t('measure_hint')} aria-label={t('measure_hint')} aria-pressed={open === 'measure'} onClick={() => toggle('measure')}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 15.5 L15.5 2.5 L21.5 8.5 L8.5 21.5 Z" />
              <path d="M6.5 11.5 L9 14 M9.5 8.5 L11 10 M12.5 5.5 L15 8" />
            </svg>
          </button>
          <button type="button" className={`map-tool-toggle${open === 'stage' ? ' active' : ''}${stage != null ? ' map-tool-set' : ''}`}
            title={when} aria-label={when} aria-pressed={open === 'stage'} onClick={() => toggle('stage')}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7 V12 L15.5 14" />
            </svg>
          </button>
        </>,
        tilt.node,
      )}
      {open === 'measure' && <MeasureCard onClose={() => setOpen(null)} />}
      {open === 'stage' && <StagePicker onClose={() => setOpen(null)} />}
    </>
  )
}
