import { InfoTip, Panel } from '@rail-across/ui'

/**
 * The Fahrplan-Sim's texts that explain fold away behind an ⓘ beside their
 * heading (InfoTip): a panel, section or card shows what one works with, and
 * says why only when asked. `info` the text, `label` what the ⓘ is called.
 */

/** A heading with its explanation behind an ⓘ. */
export function InfoTitle({ text, info, label }) {
  if (!info) return text
  return <span className="tt-info-title">{text}<InfoTip text={info} label={label} /></span>
}

/** A panel whose intro (`info`) stands behind an ⓘ beside its title. */
export function InfoPanel({ title, info, label, ...rest }) {
  return <Panel {...rest} label={title} title={<InfoTitle text={title} info={info} label={label} />} />
}
