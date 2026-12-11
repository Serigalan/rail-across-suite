// common — small helpers without a railway in them: number formatting, files,
// keyboard, the user's own settings, chart axes.
//
// This file is the module's public face: code outside src/core/utils/common/
// imports from here and nowhere else (tools/modules.mjs). What is not listed is
// the module's own business. See docs/modules/common.md.

export { niceStep, stepDecimals, ticks } from './chartAxes'
export { downloadBlob, downloadContainer, downloadJSON, downloadText, readFileBuffer, readFileText, readProjectFileText } from './fileUtils'
export { clamp } from './format'
export { isMultilineTarget, isProjectRedo, isProjectUndo } from './keyboard'
export { MAPTILER_KEY } from './mapTiler'
export { loadSettings, saveSettings, SETTINGS_KEY } from './settings'
