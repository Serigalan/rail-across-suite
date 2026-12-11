import { useEffect, useState } from 'react'
import { Button } from './Button.jsx'
import { Dialog } from './Dialog.jsx'
import { CommitIcon, DownloadIcon, UndoIcon, UploadIcon } from './icons.jsx'

/**
 * The four ways to act on what is changed, the same in every tool of the suite
 * (decision 0017): each `kind` has its symbol and its look — the commit one
 * button that looks the same wherever it is.
 */
const KINDS = {
  update: <DownloadIcon size={15} />,
  discard: <UndoIcon size={15} />,
  commit: <CommitIcon size={15} />,
  checkin: <UploadIcon size={15} />,
}

/** Their words, the suite's in every tool. */
export const CONTROL_TEXTS = {
  de: {
    update: 'Aktualisieren', discard: 'Verwerfen', commit: 'Übernehmen', checkin: 'Einchecken',
    leaveTitle: 'Nicht übernommene Änderungen', leaveAsk: 'Hier gibt es Änderungen, die nicht übernommen sind. Beim Verlassen gehen sie sonst verloren.',
    leaveCommit: 'Übernehmen', leaveDiscard: 'Verwerfen', stay: 'Bleiben',
    open: 'Noch nicht übernommen: {what}', count: '{n} Änderung(en)', none: 'Keine offenen Änderungen',
  },
  en: {
    update: 'Update', discard: 'Discard', commit: 'Commit', checkin: 'Check in',
    leaveTitle: 'Changes not committed', leaveAsk: 'There are changes here that are not committed. Leaving loses them otherwise.',
    leaveCommit: 'Commit', leaveDiscard: 'Discard', stay: 'Stay',
    open: 'Not committed yet: {what}', count: '{n} change(s)', none: 'No open changes',
  },
}

// Set once the page is left on purpose (leavePage): what was not committed has been asked about already.
let leaving = false

/**
 * Leaving the page for another (the suite's start page, say) once the suite's
 * own dialog has asked: the browser does not ask a second time.
 */
export function leavePage(url) {
  leaving = true
  location.assign(url)
}

/**
 * While `active` (changes not committed), closing or reloading the tab asks in
 * the browser's dialog — the one place the suite's own cannot; a page left
 * with leavePage is not asked again.
 */
export function useUnloadGuard(active) {
  useEffect(() => {
    if (!active) return undefined
    const stay = (e) => { if (leaving) return; e.preventDefault(); e.returnValue = '' }
    addEventListener('beforeunload', stay)
    return () => removeEventListener('beforeunload', stay)
  }, [active])
}

/**
 * Leaving a tab — or the tool — with changes not committed, asked in the
 * suite's own dialog rather than the browser's (decisions 0017):
 * *Bleiben*, *Verwerfen*, *Übernehmen*. `ask({ onCommit, onDiscard, go })`
 * opens it — `go` runs once the changes are committed (`onCommit`, left out
 * where the tab cannot commit from here) or thrown away (`onDiscard`); `dialog`
 * is what the tool renders, null while nothing is asked.
 */
export function useLeaveDraft(language = 'de') {
  const [asked, setAsked] = useState(null)
  const words = CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de
  const close = () => setAsked(null)
  const then = (act) => async () => {
    const { go } = asked
    close()
    await act?.()
    go?.()
  }
  const dialog = asked ? (
    <Dialog title={words.leaveTitle} onClose={close}
      actions={<>
        <Button onClick={close}>{words.stay}</Button>
        <Button variant="danger" onClick={then(asked.onDiscard)}>{words.leaveDiscard}</Button>
        {asked.onCommit && <Button variant="primary" onClick={then(asked.onCommit)}>{words.leaveCommit}</Button>}
      </>}>
      <p>{words.leaveAsk}</p>
    </Dialog>
  ) : null
  return { ask: setAsked, dialog }
}

/**
 * The commit button, the same wherever a change is committed — the bar's, and
 * the foot of a form or panel where a change is made: filled, its symbol
 * before the word. `label` only where a screen has no language of the suite.
 */
export function CommitButton({ language = 'de', onClick, disabled, title, compact = false, className = '' }) {
  const word = (CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de).commit
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title ?? (compact ? word : undefined)} aria-label={compact ? word : undefined}
      className={`ui-wc-btn ui-wc-btn-commit${className ? ` ${className}` : ''}`}>
      {KINDS.commit}{!compact && word}
    </button>
  )
}

/** Its neighbour at the foot of a form or panel: what is changed there thrown away. */
export function DiscardButton({ language = 'de', onClick, disabled, title, compact = false, className = '' }) {
  const word = (CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de).discard
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title ?? (compact ? word : undefined)} aria-label={compact ? word : undefined}
      className={`ui-wc-btn ui-wc-btn-discard${className ? ` ${className}` : ''}`}>
      {KINDS.discard}{!compact && word}
    </button>
  )
}

/**
 * The four ways to act, with the suite's one set of rules (decision 0017):
 * `draft` how many changes are not committed yet, `changes` how many are
 * committed and not checked in, `busy` while one is at work, `hold` while a
 * step of the page is open that has to be confirmed or dropped first.
 * Committing takes what is not committed; updating and checking in wait for
 * it; Verwerfen throws away what is not committed first, else what is
 * committed. A way the tool has not (no `onUpdate`; no `onCommit` where its
 * forms and panels commit, decision 0017) is left out.
 */
export function commitActions({ language = 'de', draft = 0, changes = 0, busy = false, hold = false, onUpdate, onDiscard, onCommit, onCheckIn }) {
  const words = CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de
  return [
    onUpdate && { kind: 'update', label: words.update, onClick: onUpdate, disabled: busy || hold || draft > 0 },
    { kind: 'discard', label: words.discard, onClick: onDiscard, disabled: busy || !(changes || draft) },
    onCommit && { kind: 'commit', label: words.commit, onClick: onCommit, disabled: busy || hold || !draft },
    { kind: 'checkin', label: words.checkin, onClick: onCheckIn, disabled: busy || hold || draft > 0 || !changes },
  ].filter(Boolean)
}

/**
 * The bar of the open working copy over the map or plan, as the Layout-Tool
 * has it: which project (`title`) and variant (`subtitle`), the revision it
 * rests on (`revision`, its words), and its state as a pill — `state` clean,
 * draft (changes not committed yet, kept nowhere), local or newer, `stateLabel` its words, `stateNote` a stronger word after
 * them (the server is newer), `onState` what a click on it does (showing the
 * changes; without it the pill only says) —, or `note` where it has no state
 * (read-only). `actions` [{ kind, label, onClick, disabled, primary }] the ways to
 * act on it: `kind` update, discard, commit, checkin — in this order, each with
 * its symbol and look, the commit filled; `commitActions` makes them —, or a
 * plain one (back). `aside` an overlay of the
 * same kind beside the bar — the construction stage the map shows, say.
 */
export function WorkingCopyBar({ title, subtitle, revision, state, stateLabel, stateNote, stateTitle, onState, note, actions = [], aside = null }) {
  const bar = (
    <div className="ui-wc-bar" role="status">
      <span className="ui-wc-head">
        <span className="ui-wc-where">
          <strong>{title}</strong>
          {subtitle && <><span className="ui-wc-sep">›</span><span>{subtitle}</span></>}
          {revision && <span className="ui-wc-rev">{revision}</span>}
        </span>
        {state && (
          <button type="button" className={`ui-wc-state ui-wc-state-${state}`} title={stateTitle} onClick={onState} disabled={!onState}>
            {stateLabel}
            {stateNote && <span className="ui-wc-newer">{stateNote}</span>}
          </button>
        )}
        {note && <span className="ui-wc-rev">{note}</span>}
      </span>
      {actions.length > 0 && (
        <span className="ui-wc-actions">
          {actions.map(a => (
            <button key={a.kind ?? a.label} type="button" onClick={a.onClick} disabled={a.disabled}
              className={`ui-wc-btn${a.kind ? ` ui-wc-btn-${a.kind}` : ''}${a.primary && !a.kind ? ' ui-wc-btn-primary' : ''}`}>
              {a.icon ?? KINDS[a.kind]}{a.label}
            </button>
          ))}
        </span>
      )}
    </div>
  )
  if (!aside) return bar
  return <div className="ui-wc-row">{bar}<div className="ui-wc-aside">{aside}</div></div>
}

/**
 * The foot of every panel where something is changed (decision 0017): what is
 * not committed yet said in a line — `what` the tool's words for it, else
 * `draft` counted —, Verwerfen and Committen under it. What is changed is a
 * preview while the tab is open; Committen keeps it, Verwerfen throws it away.
 * `discardable` false where Verwerfen has nothing of its own to throw away.
 */
export function CommitFoot({ language = 'de', draft = 0, what = null, busy = false, discardable = true, onDiscard, onCommit }) {
  const words = CONTROL_TEXTS[language] ?? CONTROL_TEXTS.de
  const open = draft > 0 || Boolean(what)
  const line = open ? words.open.replace('{what}', what ?? words.count.replace('{n}', draft)) : words.none
  return (
    <div className="ui-commit">
      <p className={`ui-commit-what${open ? '' : ' ui-muted'}`} role="status">{line}</p>
      <div className="ui-commit-foot">
        <DiscardButton language={language} disabled={busy || !open || !discardable} onClick={onDiscard} />
        <CommitButton language={language} disabled={busy || !open} title={open ? undefined : words.none} onClick={onCommit} />
      </div>
    </div>
  )
}
