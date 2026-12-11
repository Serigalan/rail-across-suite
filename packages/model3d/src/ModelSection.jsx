import { Button, InfoTip, Section } from '@rail-across/ui'
import { model3dText } from './texts.js'

/**
 * The 3D model's place in a tool's map layers (Kartenebenen): the button that
 * opens the 3D viewer — the model and the point clouds in a window of their
 * own (viewer.js), where the IFC export and the IFC models read in are —,
 * what it shows behind the ⓘ of its heading. `onOpen` opens the viewer (none:
 * no section), `live` whether the viewer shows the tool's state as it is (the
 * layout tool's) or the variant's checked-in head; `project` whether there is
 * a model to show.
 */
export function ModelSection({ language = 'de', onOpen = null, live = false, project }) {
  const t = (key, params) => model3dText(language, key, params)
  if (!onOpen) return null
  return (
    <Section title={t('title')} actions={<InfoTip label={t('info')} text={<><p>{t('how')}</p><p>{t('ifc_there')}</p></>} />}>
      <div style={{ display: 'grid', gap: 8 }} lang={language}>
        <div className="ui-row">
          <Button variant="primary" onClick={onOpen} disabled={!project}>{t('open')}</Button>
        </div>
        {!live && <p className="ui-muted">{t('shows_head')}</p>}
      </div>
    </Section>
  )
}
