// The words of the way to the 3D viewer and of the IFC export (in the viewer), in the suite's languages.

export const MODEL3D_TEXTS = {
  de: {
    title: '3D-Modell',
    info: 'Erklärung',
    open: '3D-Viewer öffnen',
    how: 'Der 3D-Viewer zeigt das Modell der Variante in einem eigenen Fenster: Schienen, Schwellen, Schotter und was an den Gleisen steht, jede Art einzeln ein- und ausblendbar, dazu die Punktwolken des Projekts. Gleise ohne Gradiente haben keine Höhe und fehlen darin.',
    shows_head: 'Der 3D-Viewer zeigt den eingecheckten Stand der Variante – oder den des Layout-Tools, wo es für das Projekt offen ist.',
    export: 'Als IFC exportieren',
    export_hint: 'IFC 4.3 mit der Trassierung jedes Gleises (Lage, Höhe, Überhöhung) und dem Modell als Dreiecksnetze: Schienen, Schwellen, Schotter, Bahnsteige, Prellböcke, Signale, Masten, Fahrdraht und Bauwerke.',
    ifc_there: 'Im 3D-Viewer wird das Modell als IFC exportiert – mit Einstellungen zu Bauteilen, Trassierung und Stand –, und dort lassen sich IFC-Modelle anderer Programme dazu einladen.',
    written: '{file} geschrieben: {alignments} Trassen, {elements} Bauteile.',
    not_written: '{n} Objekte nicht geschrieben (ohne Gleis oder Geometrie).',
    defaulted: '{n} Gleise ohne Gradiente mit der Höhe 0 geschrieben.',
    export_failed: 'Die IFC-Datei konnte nicht geschrieben werden: {error}',
  },
  en: {
    title: '3D model',
    info: 'Explanation',
    open: 'Open the 3D viewer',
    how: 'The 3D viewer shows the variant\'s model in a window of its own: rails, sleepers, ballast and what stands along the tracks, each kind to be shown or hidden, and the project\'s point clouds. Tracks without a gradient have no height and are left out.',
    shows_head: 'The 3D viewer shows the variant\'s checked-in state — or the layout tool\'s, where it is open for the project.',
    export: 'Export as IFC',
    export_hint: 'IFC 4.3 with every track\'s alignment (horizontal, vertical, cant) and the model as triangle meshes: rails, sleepers, ballast, platforms, buffer stops, signals, masts, contact wire and structures.',
    ifc_there: 'The 3D viewer exports the model as IFC – with settings for the elements, the alignment and the state –, and there IFC models from other programs can be loaded beside it.',
    written: '{file} written: {alignments} alignments, {elements} elements.',
    not_written: '{n} objects not written (no track or no geometry).',
    defaulted: '{n} tracks without a gradient written at height 0.',
    export_failed: 'The IFC file could not be written: {error}',
  },
}

/** A text of the 3D model in `language` (German where there is none), its `{name}`s filled. */
export function model3dText(language, key, params = {}) {
  const table = MODEL3D_TEXTS[language] ?? MODEL3D_TEXTS.de
  return (table[key] ?? MODEL3D_TEXTS.de[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`))
}
