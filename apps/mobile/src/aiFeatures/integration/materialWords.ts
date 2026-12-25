import { t } from '../../i18n';
import { fieldLabels, recordKindLabels } from './evidenceFieldLabels';
import {
  knownEvidenceConceptLabel,
  visibleValue,
} from './evidenceSourceValues';
import { healthContextMetricLabel } from './healthContextDisplay';

/** Smallest and largest sample are one reading for a person, so one word. */
export const materialRangeWord = t('healthContextCopy.sampleRange');

/** Words that the app already shows for a field of the material. A field without
 * a word is absent here and keeps its name; no word is made up for a model. */
const materialFieldWords: Readonly<Record<string, string>> = {
  ...fieldLabels,
  period: t('healthContextCopy.period'),
  timeZone: t('healthContextCopy.timeZone'),
  fromInclusive: t('evidenceValue.fieldLabels.startedAt'),
  toExclusive: t('evidenceValue.fieldLabels.endedAt'),
  toInclusive: t('evidenceValue.fieldLabels.endedAt'),
  occurredAt: t('sourceDisplay.measurementAt'),
  medications: t('healthRecords.category.medications'),
  sleep: t('healthContextCopy.sleepRecords'),
  symptoms: t('healthContextCopy.symptomRecords'),
  recordedDays: t('healthContextCopy.recordedDays'),
  sampleCount: t('healthContextCopy.sampleCount'),
  samples: t('healthContextCopy.sampleCount'),
  meanOfRecordedDailyMeans: t('healthContextCopy.meanDailyMeans'),
  meanRecordedDailySampleSum: t('healthContextCopy.meanDailySampleSum'),
  meanRecordedDailyMinutes: t('healthContextCopy.meanSleepMinutes'),
  meanBpm: t('overview.metricHeartRate'),
  comparison: t('healthContextCopy.comparisonWeek'),
  entryCount: t('healthContextCopy.periodRecords'),
  daysWithDoseRecords: t('healthContextCopy.daysWithDoseRecords'),
  taken: t('evidenceValue.enumLabels.eventKind.taken'),
  skipped: t('evidenceValue.enumLabels.observationStatus.skipped'),
  otherDoseRecords: t('evidenceValue.enumLabels.observationKind.other'),
  source: t('healthContextCopy.informationKind'),
  category: t('evidenceValue.fieldLabels.concept'),
  latest: t('healthContextCopy.latestMeasurement'),
  scheduleRegistered: t('evidenceValue.fieldLabels.hasSchedule'),
  archived: t('evidenceValue.fieldLabels.isArchived'),
  asleepSeconds: t('healthPatterns.metric.asleep'),
  minutes: t('healthPatterns.metric.asleep'),
  sourceLabel: t('evidenceValue.fieldLabels.sourceName'),
};

/** The name of one field in the material for a model. */
export const materialFieldWord = (field: string): string =>
  Object.hasOwn(materialFieldWords, field) ? materialFieldWords[field]! : field;

/** The name under which this material holds a stored field: a word of the app,
 * or the stored name in material that an earlier app version saved. */
export function materialKey(
  material: Readonly<Record<string, unknown>>,
  field: string,
): string {
  const word = materialFieldWord(field);
  return Object.hasOwn(material, word) ? word : field;
}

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
