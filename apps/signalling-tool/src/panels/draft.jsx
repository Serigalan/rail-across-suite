import { CommitFoot, Panel as Frame } from '@rail-across/ui'
import { useDraft } from './draftContext.js'

/**
 * A panel of the tool: the suite's, with Verwerfen and Committen at its foot
 * where it changes the domain — the commit button every tool has. What is
 * changed is drawn as a preview while the tab is open and is kept in the
 * working copy once committed (decision 0017).
 */
export function Panel({ foot, ...props }) {
  const draft = useDraft()
  return <Frame {...props} foot={draft ? <CommitBar draft={draft} /> : foot} />
}

/** The suite's foot: what is not committed said above Verwerfen and Committen — the draft of the step being made, else the steps counted. */
function CommitBar({ draft: { open, pending, count, what, commit, cancel, language } }) {
  return <CommitFoot language={language} what={open ? what : null} draft={pending ? count : 0} onDiscard={cancel} onCommit={commit} />
}
