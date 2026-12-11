import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../locales/i18nContext'
import useEscape from '../../shell/useEscape'
import { CommitIcon, CONTROL_TEXTS, TrashIcon, UndoIcon } from '@rail-across/ui'
import { commitProject, hasUncommitted } from '../../storage'
import { ConfirmIcon, CancelIcon } from '../icons'

/**
 * Whether every button of `bar` has room for its words: each label is set on
 * one line, and its natural width (scrollWidth, which a clipped label still
 * reports) must fit the button's inner width. The buttons share the bar in
 * equal parts whether they show words or icons, so the answer does not flip
 * back and forth with what it changes.
 */
function labelsFit(bar) {
  for (const btn of bar.querySelectorAll('.commit-bar-btn')) {
    const label = btn.querySelector('.commit-bar-label')
    if (!label) continue
    const cs = getComputedStyle(btn)
    const inner = btn.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    if (label.scrollWidth > inner) return false
  }
  return true
}

/**
 * Words while they fit, icons once the bar is too narrow for them. Measured
 * when the words change (`labels`) and whenever the bar changes its width; a
 * hidden bar has none to judge.
 */
function useCompact(labels) {
  const ref = useRef(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar) return undefined
    const measure = () => { if (bar.clientWidth > 0) setCompact(!labelsFit(bar)) }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [labels])
  return [ref, compact]
}

/**
 * Verwerfen and Committen at the foot of a form (R4.3, decision 0017), side
 * by side — Verwerfen on the left, Committen on the right, the commit button
 * every tool of the suite has: a change is a preview while the form is open,
 * and Committen makes it and keeps it in the working copy at once — there is
 * no step between. With their words while the bar has room for them, as their
 * symbols when it has not — the words then stay on the button as its title
 * and for screen readers. `disabled` locks Committen; `reason` says why, on
 * the button itself (its title) — a locked button that does not say why is a
 * dead end. A `reason` alone locks it too, and is said under the bar as well
 * (R10.4).
 *
 * `onOverride`, given while Committen is locked, puts a "commit anyway" link
 * under it (Entscheidung 361): what only the rulebook holds back may be
 * committed all the same — the track check goes on reporting it. A form
 * passes it only where every reason left is a rule's, never where there is
 * nothing to build.
 *
 * `plain` for a form that changes nothing of the project (a point cloud sent
 * to the server): its own words, `commitLabel` and `cancelLabel`, and no commit.
 * A form whose change is a deletion says so (`commitLabel`, `danger`: *Löschen*,
 * red, a trash can) — it commits all the same (decision 0017), the button only
 * names what it does.
 */
export default function CommitBar({
  onCommit, onCancel, onOverride = null, disabled: locked, reason = null, commitLabel, cancelLabel, danger = false,
  className = 'mt-8', plain = false,
}) {
  const { t, language } = useI18n()
  const disabled = locked ?? !!reason
  const words = CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de
  const commitText = commitLabel ?? (plain ? t('btn_commit') : words.commit)
  const cancelText = plain ? (cancelLabel ?? t('btn_cancel')) : words.discard
  const [ref, compact] = useCompact(`${commitText}|${onCancel ? cancelText : ''}`)
  // Escape is Verwerfen (R10.2).
  useEscape(onCancel, !!onCancel)
  // What the form did, committed: what it changed is in the working copy at once.
  const run = async (act) => {
    await act()
    if (!plain && hasUncommitted()) await commitProject().catch(err => console.error('not committed', err))
  }
  if (plain) {
    return (
      <div className={`commit-bar${compact ? ' commit-bar-compact' : ''} ${className}`.trim()}>
        <div className="commit-bar-row" ref={ref}>
          {onCancel && (
            <button type="button" className="ui-btn commit-bar-btn" onClick={onCancel} title={compact ? cancelText : undefined}>
              <span className="commit-bar-icon"><CancelIcon /></span>
              <span className="commit-bar-label">{cancelText}</span>
            </button>
          )}
          <button type="button" className={`ui-btn commit-bar-btn ${danger ? 'ui-btn-danger' : 'ui-btn-primary'}`}
            onClick={() => onCommit()} disabled={disabled}
            title={disabled && reason ? reason : compact ? commitText : undefined}>
            <span className="commit-bar-icon"><ConfirmIcon /></span>
            <span className="commit-bar-label">{commitText}</span>
          </button>
        </div>
        {disabled && reason && <p className="msg-hint msg-small commit-reason">{reason}</p>}
      </div>
    )
  }
  return (
    <div className={`commit-bar${compact ? ' commit-bar-compact' : ''} ${className}`.trim()}>
      <div className="commit-bar-row" ref={ref}>
        {onCancel && (
          <button type="button" className="ui-wc-btn ui-wc-btn-discard commit-bar-btn" onClick={onCancel} title={compact ? cancelText : undefined}>
            <UndoIcon size={15} />
            <span className="commit-bar-label">{cancelText}</span>
          </button>
        )}
        <button type="button" className={danger ? 'ui-wc-btn ui-wc-btn-delete commit-bar-btn' : 'ui-wc-btn ui-wc-btn-commit commit-bar-btn'}
          onClick={() => run(onCommit)} disabled={disabled}
          title={disabled && reason ? reason : compact ? commitText : undefined}>
          {danger ? <TrashIcon size={15} /> : <CommitIcon size={15} />}
          <span className="commit-bar-label">{commitText}</span>
        </button>
      </div>
      {disabled && onOverride && (
        <button type="button" className="ui-link commit-override" onClick={() => run(onOverride)}
          title={t('commit_override_hint')}>
          {t('commit_override')}
        </button>
      )}
      {disabled && reason && <p className="msg-hint msg-small commit-reason">{reason}</p>}
    </div>
  )
}
