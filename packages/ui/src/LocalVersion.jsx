// The local version of the suite (decision 0028): the same build under
// /local/, its project server a WebAssembly module in the browser's service
// worker, one user, the data in this browser. What needs the online server —
// point clouds, share links, the MDB conversion, the Länder's terrain, OSRD's
// nets — is shown greyed out there, with a note, rather than left out.

import { keptLanguage } from './language.js'

/** Whether this page is one of the local version's (under /local/). */
export function inLocalVersion() {
  const path = globalThis.location?.pathname ?? ''
  return path === '/local' || path.startsWith('/local/')
}

const TEXTS = {
  de: { only: 'Nur in der Online-Version', why: 'Braucht den Server der Online-Version; die lokale Version läuft allein in diesem Browser.' },
  en: { only: 'Online version only', why: 'Needs the online version\'s server; the local version runs in this browser alone.' },
}

/** The note on what the local version does not offer, in the suite's language. */
export const onlineOnlyText = (language = keptLanguage()) => TEXTS[language] ?? TEXTS.de

/**
 * Its children as they are — in the local version greyed out, out of reach of
 * mouse and keyboard (inert), with the note that only the online version has
 * it (`note` false: the note only as the tooltip).
 */
export function OnlineOnly({ children, note = true, className = '' }) {
  if (!inLocalVersion()) return children
  const text = onlineOnlyText()
  return (
    <div className={`ui-online-only ${className}`.trim()} title={text.why}>
      <div className="ui-online-only-body" inert aria-disabled="true">{children}</div>
      {note && <p className="ui-online-only-note">{text.only}</p>}
    </div>
  )
}

/** A component that, in the local version, is shown greyed out (OnlineOnly). */
export function onlineOnly(Component) {
  const Wrapped = (props) => <OnlineOnly><Component {...props} /></OnlineOnly>
  Wrapped.displayName = `OnlineOnly(${Component.displayName ?? Component.name ?? 'Component'})`
  return Wrapped
}
