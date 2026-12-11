// rules — DB Ril 800.0110 as a catalogue of rules in a small expression
// language, its evaluation, and the alignment checks built on it (cant, speed,
// element length, transition length, LP.*).
//
// This file is the module's public face: code outside packages/core/src/rules/
// imports from here and nowhere else (tools/modules.mjs). What is not listed is
// the module's own business. See docs/modules/rules.md.

export {
  AUTO_CANT_MODEL, CANT_STEP, cantDefLevel, cantExceedsLimit, cantExceptionFields,
  cantExceptionOf, cantFromInput, cantLimit, cantSign, clampCant, computeAutoC, computeCantDef,
  computeCantDefSigned, computeSwitchCant, limitCantDef, MAX_CANT, MAX_SWITCH_CANT,
  MAX_SWITCH_CANT_DEF, MAX_SWITCH_CANT_EXCEPTION, standardCant,
  switchCantError, worstCantOf,
} from './cant.js'
export { BUNDLED_CATALOGUE_VERSION, LIMIT_SEVERITIES, optimizerLimitRows, PHYSICS } from './constraintsView.js'
export { comparisonRadiusLimits, minElementLength } from './elementLength.js'
export {
  CATALOG_ID, catalogLimit, evaluateRules, CATALOGUE, ruleById, rulesForScope,
  severityLabelKey, severityRank, worstSeverity,
} from './ruleCatalogue.js'
export { CANT_DEFICIENCY_COEFF } from './rulebookDefaults.js'
export { fieldFindings } from './ruleFields.js'
export { governing, maxSpeeds, ruleMaxSpeedsOf, SPEED_STEP } from './speed.js'
export {
  connectTransitionLengths, lengthRuleFormula, transitionChain, transitionHasError,
  transitionLengths,
} from './transitionLength.js'
export { boundaryScope, checkTrack, endRun, hasRuleError, rampsMeet, runBeside } from './alignmentCheck.js'
