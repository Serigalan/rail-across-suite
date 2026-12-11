// The plan model: sheets along the track, the drawing primitives, the title
// block, the schematic overview, and the PDF and SVG backends.

export { assembleSchematic, assembleSite, BACKGROUNDS, compactLines, planFileBase } from './planAssemble'
export { OVERVIEW_SCALES, PAPER_FORMATS, PAPER_HEIGHTS, PAPER_WIDTHS, paperKeyOf, SCALES } from './planExport'
export { headerFilled, normalizeHeader, PARTIES, STAFF } from './planHeader'
export { PRIO, STYLE, circlePath, line, path, readable, pageLeft, text, textWidth } from './planItems'
export { buildPlan, sheetContext } from './planModel'
export { kmMarksOnRuns } from './planKmItems'
export { renderPdf } from './planPdf'
export { DEFAULT_CORRIDOR } from '@rail-across/core/schematic'
export { SCHEMATIC_SCALES } from './planSchematicPlan'
export { renderSvg, renderSvgPages } from './planSvg'
export { BRAND_LOGO_HEIGHT } from './planTitleBlock'
export { gradientColor, speedScale } from './speedColors'
