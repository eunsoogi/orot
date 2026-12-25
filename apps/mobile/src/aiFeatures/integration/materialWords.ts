import { t } from '../../i18n';
import { recordKindLabels } from './evidenceFieldLabels';
import {
  knownEvidenceConceptLabel,
  visibleValue,
} from './evidenceSourceValues';
import { healthContextMetricLabel } from './healthContextDisplay';

/** The few fields that a person reads by name: a moment, an amount, a severity,
 * what was written and the counts of doses, whose name stands directly before
 * a bare number. Every other field keeps its stored name, which costs a
 * model less than half of a translated one. Its value is still in words. */
const materialFieldWords: Readonly<Record<string, string>> = {
  amount: t('evidenceValue.fieldLabels.amount'),
  description: t('evidenceValue.fieldLabels.description'),
  effectiveAt: t('evidenceValue.fieldLabels.effectiveAt'),
  occurredAt: t('sourceDisplay.measurementAt'),
  severity: t('evidenceValue.fieldLabels.severity'),
  skipped: t('healthRecords.medicationStatus.skipped'),
  taken: t('healthRecords.medicationStatus.taken'),
};

/** The name of one field in the material for a model. */
export const materialFieldWord = (field: string): string =>
  Object.hasOwn(materialFieldWords, field) ? materialFieldWords[field]! : field;

/** The value of a field in material, by its stored name or by the name that a
 * model reads. */
export const materialFieldValue = (
  row: Readonly<Record<string, unknown>>,
  field: string,
): unknown => row[field] ?? row[materialFieldWord(field)];

/** App-authored notes name fields. Name them there as the material does. */
export const withMaterialFieldWords = (text: string) =>
  text.replace(/\b[a-z]+(?:[A-Z][a-z]+)+\b/gu, materialFieldWord);

/** Stored codes with a word in the app, by field. */
const codes: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  kind: recordKindLabels,
  source: {
    healthkit_registration: t('healthContextCopy.registeredMedication'),
    current_user_confirmation: t('healthContextCopy.confirmedMedication'),
    prescription_record: t('healthContextCopy.prescription'),
  },
  context: {
    workout_overlap: t('healthContextCopy.workoutOverlap'),
    no_recorded_workout_overlap: t('healthContextCopy.noWorkoutOverlap'),
    unknown: t('healthContextCopy.activityUnknown'),
  },
  category: {
    ordinary_average: t('healthContextCopy.ordinaryHeartRate'),
    resting_heart_rate: t('healthContextCopy.restingHeartRate'),
    walking_heart_rate_average: t('healthContextCopy.walkingHeartRate'),
  },
  status: {
    active: t('legacySymptom.active'),
    resolved: t('legacySymptom.resolved'),
  },
};

export const materialConceptWord = (concept: string): string =>
  knownEvidenceConceptLabel(concept) ??
  healthContextMetricLabel(concept) ??
  concept;

/** The word for a stored code of this field, or the code when it has none. */
export function materialCodeWord(field: string, code: string): string {
  if (field === 'concept') return materialConceptWord(code);
  const own = codes[field];
  return own && Object.hasOwn(own, code)
    ? own[code]!
    : (visibleValue(code, field) ?? code);
}

/** `system:origin:group_1`; the group only tells two sources apart. */
export function materialSourceLabel(label: string) {
  const [system, origin, ...group] = label.split(':');
  return [
    materialCodeWord('system', system ?? ''),
    ...(origin === undefined ? [] : [materialCodeWord('origin', origin)]),
    ...group,
  ].join(':');
}

/** The unit of a known measurement. A count is steps only for the step count,
 * and any other unit stays as its source recorded it. */
export function materialUnitWord(unit: string, concept?: string): string {
  if (unit === 'count/min' || unit === 'bpm' || unit === 'BPM')
    return t('sourceDisplay.perMinute');
  if (unit === 'count' && concept === 'step_count')
    return t('sourceDisplay.steps');
  return unit;
}

/** Whether a request names this series, by its stored names or by the words in
 * which the model read it. */
export function namesMaterialSeries(
  request: { readonly concept: string; readonly unit: string },
  concept: string,
  unit: string,
): boolean {
  const word =
    concept === 'sleep_asleep'
      ? t('healthPatterns.metric.asleep')
      : materialConceptWord(concept);
  const units = [
    unit,
    materialUnitWord(unit, concept),
    ...(unit === 'min' ? [t('overview.metricUnit.minutes')] : []),
  ];
  return (
    [concept, word].includes(request.concept) && units.includes(request.unit)
  );
}
